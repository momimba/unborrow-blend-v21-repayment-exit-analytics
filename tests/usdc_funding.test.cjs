'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {spawnSync}=require('node:child_process');
const {StrKey,nativeToScVal}=require('@stellar/stellar-sdk');
const {POOL}=require('../src/source.cjs');
const {R,contracts,USD_ISSUER}=require('../src/config.cjs');
const {classify}=require('../src/classify.cjs');
const {select,observation,qualifies,disposition,cluster,aggregate,median}=require('../src/usdc_funding.cjs');
const {previous,decodeEvents,netTransfers,source,line}=require('../src/usdc_history.cjs');
const {fingerprint,locate}=require('../src/replay_usdc.cjs');

const wallet=StrKey.encodeEd25519PublicKey(Buffer.alloc(32,7));
const state=(balance,free=balance)=>({balance,free,modified:9,authorized:true});
const base={who:wallet,n:10,ts:400,ord:0,direct:true,tf:state(12n),amount:10n,paid:12n,outcome:'partial'};
const change={ts:100,tx:'a',pre:state(9n),post:state(12n)};
const row=observation(base,change);

test('the last write must make the payment affordable within (0, 300] seconds',()=>{
 assert(qualifies(row));
 assert(qualifies({...row,freeAfter:10n,dt:1}));
 for(const patch of [{dt:301},{dt:0},{dt:-1},{freeBefore:10n},{freeAfter:9n},
     {increase:0n},{increase:-1n},{direct:false}])assert(!qualifies({...row,...patch}));
 assert(qualifies({...row,dt:301},600));
});
test('a sell offer can release available USDC without increasing the balance',()=>{
 const r=observation(base,{...change,pre:state(12n,8n)});
 assert.equal(r.increase,0n);
 assert.equal(disposition(r),'balance_neutral_release');
 assert.equal(disposition({...r,freeBefore:10n}),'already_sufficient');
 assert.equal(disposition({...r,dt:301}),'outside_window');
 assert.equal(disposition(row),'shortfall_covered');
});
test('reconciliation fails closed for missing, unauthorized or inconsistent snapshots',()=>{
 for(const patch of [{pre:null},{post:null},{pre:{...state(1n),authorized:false}},
     {post:{...state(12n),authorized:false}},{post:state(12n,11n)},{post:state(13n,12n)},
     {post:{...state(12n),modified:8}},{ts:400},{ts:405}])
   assert.throws(()=>observation(base,{...change,...patch}));
 assert.throws(()=>observation({...base,n:9},change));
});
test('integer precision survives amounts larger than safe floating-point integers',()=>{
 const v=9007199254740993n;
 assert(qualifies({...row,amount:v,freeBefore:v-1n,freeAfter:v,increase:1n}));
 assert.equal(median([3n,2n]),'0.00000025');
 assert.equal(median([3n,1n,2n]),'0.0000002');
 assert.equal(median([30,31]),30.5);
});
function reduction(who=wallet,offset=false){
 const stateOf=v=>({liabilities:{1:v},collateral:{2:88n},supply:{}});
 const event=(k,amount)=>({who,k,i:1,shares:amount,amount});
 const usdc=new Map([[who,{pre:state(12n),post:state(offset?12n:0n)}]]);
 const t={ts:400,n:10,ord:0,id:'case',positions:new Map([[who,{pre:stateOf(100n),post:stateOf(90n)}]]),
   events:[event('repay',7n),event('repay',3n)],res:new Map([[1,{post:{d_rate:R,last_time:400n}}]]),
   usdc,payerBooks:[null,usdc],xlm:new Map(),externalFlash:[],otherOps:[],
   transfers:[{from:who,to:POOL,i:1,amount:12n,seq:1}]};
 if(offset){t.events.push(event('withdraw_collateral',10n));t.transfers=[]}
 return classify(t,who);
}
test('multiple logs become one leg across collateral types, using prior debt instead of payoff or gross transfer',()=>{
 const action=reduction();
 assert(!action.pair);
 const {stages,accounts}=select([action]);
 assert.equal(stages.raw_repay_events,2);assert.equal(accounts.length,1);
 assert.equal(accounts[0].amount,10n);assert.equal(accounts[0].paid,12n);
 assert.equal(accounts[0].outcome,'partial');
 assert.throws(()=>select([action,action]),/Duplicate/);
});
test('contract debt reductions and withdrawal offsets leave the direct denominator',()=>{
 const {stages,accounts}=select([reduction('C_contract'),reduction(wallet,true)]);
 assert.equal(stages.usdc_reductions,2);
 assert.equal(stages.contract_legs_excluded,1);assert.equal(stages.withdrawal_offsets_excluded,1);
 assert.equal(accounts.length,1);assert(!accounts[0].direct);
});
test('a transfer mismatch or unexpected payment route cannot silently shrink the sample',()=>{
 const a=reduction();
 a.t.usdc.get(wallet).post.balance=1n;
 assert.throws(()=>select([a]),/Unreconciled/);
 const b=reduction();b.legs[0].route='different_address';
 assert.throws(()=>select([b]),/route/);
});
const accountId=address=>({value:{value:StrKey.decodeEd25519PublicKey(address)}});
function entry(balance,issuer=USD_ISSUER,code='USDC'){
 return {lastModifiedLedgerSeq:9,data:{type:'trustline',value:{accountId:accountId(wallet),
   asset:{type:'assetTypeCreditAlphanum4',value:{assetCode:{value:Buffer.from(code)},issuer:accountId(issuer)}},
   balance,flags:1,ext:{value:{liabilities:{selling:2n}}}}}};
}
test('match the entire trustline key and deduct selling liabilities',()=>{
 assert.equal(line(entry(10n),wallet).free,8n);
 assert(!line(entry(10n,wallet),wallet));
 assert(!line(entry(10n,USD_ISSUER,'EURC'),wallet));
 assert(!line(entry(10n),USD_ISSUER));
});
function operation(a,b){
 return {changes:[{type:'ledgerEntryState',value:entry(a)},
   ...(b==null?[]:[{type:'ledgerEntryUpdated',value:entry(b)}])]};
}
function tx(id,ops,kind='txSuccess'){
 const results=ops.map((_,i)=>({value:{value:{type:'op'+i}}}));
 const r=kind==='txFeeBumpInnerSuccess'?{type:kind,value:{result:{result:{results}}}}:{type:kind,results};
 return {result:{transactionHash:id,result:{result:r}},txApplyProcessing:{value:{operations:ops}}};
}
test('reverse application order skips failed transactions and read-only state entries',()=>{
 const ops=[operation(7n,11n),operation(11n,12n),operation(12n)];
 const p=previous([tx('earlier',[operation(1n,7n)]),tx('last',ops,'txFeeBumpInnerSuccess'),
   tx('ignored',[operation(12n,20n)],'txFailed')],wallet);
 assert.equal(p.tx,'last');assert.equal(p.pre.balance,11n);assert.equal(p.post.balance,12n);
 assert.equal(p.code,'op1');
 assert.throws(()=>previous([tx('read',[operation(2n)])],wallet),/not found/);
});
test('a later write blocks a match even when an earlier operation would have qualified',()=>{
 const p=previous([tx('last',[operation(3n,15n),operation(15n,12n)])],wallet);
 assert(!qualifies(observation({...base,tf:state(12n,10n)},{...p,ts:100})));
});
test('source labels require matching asset, position and emitter, with the final pool action taking precedence',()=>{
 const emit=(k,asset=1,who=wallet)=>({contract:POOL,topics:[k,contracts[asset],who]});
 const call=(events,app=POOL)=>source('invokeHostFunctionSuccess',{app,fn:'submit'},events,wallet);
 const ev=[emit('repay'),emit('withdraw_collateral'),emit('borrow',0),emit('borrow',1,'other')];
 assert.equal(call(ev),'same_pool_collateral_withdrawal');
 assert.equal(call(ev,'unrecognized'),'unclassified');
 assert.equal(call([emit('borrow',0)]),'unclassified');
 assert.equal(call([emit('borrow'),emit('repay')]),'unclassified');
 assert.equal(source('paymentSuccess',{},[],wallet),'classic_payment');
 assert.equal(source('manageSellOfferSuccess',{},[],wallet),'classic_path_payment_or_offer');
});
test('USDC transfer data may be a scalar or an amount field',()=>{
 const transfer=data=>({type:{name:'contract'},contractId:{value:StrKey.decodeContract(contracts[1])},
   body:{value:{topics:['transfer','source',wallet].map(x=>nativeToScVal(x)),data:nativeToScVal(data)}}});
 const events=decodeEvents({events:[transfer(2n),transfer({amount:3n})]});
 assert.equal(netTransfers(events,wallet),5n);
});
test('reconcile all USDC flows, including self-transfers, mixed actions and unrelated assets',()=>{
 const transfer=(from,to,amount,i=1)=>({contract:contracts[i],topics:['transfer',from,to],amount});
 const events=[transfer(wallet,wallet,100n),transfer(wallet,POOL,12n),transfer(POOL,wallet,17n),
   transfer(POOL,wallet,99n,0),transfer('other',wallet,1n)];
 assert.equal(netTransfers(events,wallet),6n);
});
test('groups include unmatched first payments, adjacent five-minute gaps and different keys',()=>{
 const at=(ts,pass,who=wallet)=>({...row,ts,who,dt:pass?5:600});
 const a=[at(600,true),at(0,false),at(300,true),at(901,false),at(300,true,'other')];
 const g=cluster(a,300);
 assert.deepEqual([g.groups,g.groups_with_match,g.groups_starting_with_match],[3,2,1]);
 assert.equal(cluster(a,900).groups,2);
});
test('gross sensitivity compares membership and cannot conceal a swap of matched observations',()=>{
 const rows=[{...row,source:'unclassified',freeAfter:11n},{...row,freeBefore:10n,tx:'b'}];
 const {tables,checks}=aggregate({account_legs:2,withdrawal_offsets_excluded:0},rows);
 assert.equal(tables.usdc_funding[0].qualifying_repayments,1);
 assert.equal(checks.gross_threshold_matches,1);
 assert.equal(checks.gross_threshold_membership_changes,2);
 assert.equal(checks.increase_below_payment,1);
 assert.equal(checks.increase_below_shortfall,0);
});
test('a locator with missing events or an altered topic digest cannot pass',()=>{
 const r={n:1,ts:10,counts:{repay:2,borrow:1},digest:'initial'};
 assert.equal(fingerprint([r]),fingerprint([{...r,counts:{borrow:1,repay:2}}]));
 assert.notEqual(fingerprint([r]),fingerprint([{...r,digest:'different'}]));
 assert.throws(()=>locate({rows:[r]},{ledgers_checked:1}),/differs/);
});
test('the offline CLI rejects missing inputs and unsafe destinations without exporting anything',t=>{
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'funding-check-'));
 t.after(()=>fs.rmSync(temp,{recursive:true,force:true}));
 const cache=path.join(temp,'private'),out=path.join(temp,'result');
 fs.mkdirSync(cache,{mode:0o700});
 const script=path.resolve(__dirname,'../src/replay_usdc.cjs');
 const run=(dest,pattern)=>{
   const r=spawnSync(process.execPath,[script,'--cached','--scratch',cache,'--out',dest],{encoding:'utf8'});
   assert.equal(r.status,1);
   assert.match(r.stderr,pattern);
 };
 run(path.resolve(__dirname,'..','appendix'),/outside the project/);
 run(path.join(cache,'out'),/Separate the export/);
 run(temp,/new output/);
 run(out,/ENOENT|Missing/);
 assert(!fs.existsSync(out));
 assert.deepEqual(fs.readdirSync(cache),[]);
});
