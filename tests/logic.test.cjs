'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {classify,timeline}=require('../src/classify.cjs');
const {R,SCALE,contracts,assets,pair,empty}=require('../src/config.cjs');
const {START,END,POOL}=require('../src/source.cjs');
const Z=require('../src/measures.cjs');
const {bracket}=require('../src/cutoff.cjs');
const {debt,utilization}=require('../src/rates.cjs');
const {constraint}=require('../src/market.cjs');
const {buildPrice}=require('../src/prices.cjs');
const {phase}=require('../src/funding.cjs');
const {flow}=require('../src/controls.cjs');
const {histogram,quant}=require('../src/table.cjs');
const who='G_example',filler='C_test';
const position=(liabilities={},collateral={0:100n})=>({liabilities,collateral,supply:{}});
const act=(k,i,x,id=who)=>({k,i,who:id,shares:BigInt(x),amount:BigInt(x)});
const payment=(i,x,id=who)=>act('repay',i,x,id);
const draw=(i,x)=>act('borrow',i,x);
const flash=(i,x)=>act('flash_loan',i,x);
function transaction(pre,post,events,t=0,ord=0) {
 const ts=1795000000+t;
 const res=new Map([0,1,2].map(i=>[i,{post:{d_rate:R,b_rate:R,last_time:BigInt(ts),d_supply:post?.liabilities[i]||0n}}]));
 return {ts,n:START+100+t,id:t+'_'+ord,ord,events,positions:new Map([[who,{pre,post}]]),
  res,cfg:new Map(),auction:new Map(),status:new Map(),usdc:new Map(),xlm:new Map(),cash:new Map(),transfers:[],externalFlash:[],otherOps:[]};
}
const run=(a,b,...ev)=>classify(transaction(position(a),position(b),ev),who);
test('asset payoff with another reserve open remains partial',()=>{
 const r=run({1:45n,2:2n},{2:2n},payment(1,45));
 assert.equal(r.outcome,'partial');assert(r.legs[0].assetCleared);assert(!r.cleared);
});
test('positive former debt ends at zero across three reserves',()=>{
 const r=run({0:1n,1:2n,2:3n},{},payment(0,1),payment(1,2),payment(2,3));
 assert(r.real&&r.cleared);assert.equal(r.classification,'full');assert.equal(r.legs.length,3);
});
test('repay alone and inconsistent XDR cannot prove repayment',()=>{
 const bad=run({1:7n},{1:7n},payment(1,7));
 assert.equal(bad.outcome,'unclassified');assert(!bad.real);
 const missing=classify(transaction(undefined,position(),[payment(1,7)]),who);
 assert.equal(missing.outcome,'unclassified');assert(!missing.real);
});
test('zero-zero, growing and no-change debt stay outside reductions',()=>{
 for(const r of [run({},{},flash(1,9),payment(1,9)),run({1:4n},{1:4n},flash(1,9),payment(1,9)),run({},{1:1n},flash(1,9),payment(1,8))]){
   assert(!r.real);assert.equal(r.classification,'flash_no_reduction');assert.equal(r.legs[0].amount,0n);
 }
});
test('an atomic same-asset flash plus payoff is full, without inflating volume',()=>{
 const r=run({1:40n},{},flash(1,80),payment(1,120));
 assert(r.real&&r.cleared&&r.anyFlash);assert.equal(r.outcome,'full');
 assert.equal(r.legs[0].gross,120n);assert.equal(r.legs[0].amount,40n);assert(!r.legs[0].exact);
});
test('flash in one reserve plus partial repayment in another',()=>{
 const r=run({0:25n},{0:20n},flash(1,80),payment(0,3),payment(0,2),payment(1,80));
 assert(r.anyFlash&&r.real);assert.equal(r.classification,'partial');
 assert.equal(r.legs.length,2);assert.equal(r.legs[0].amount,5n);assert.equal(r.legs[1].amount,0n);
 assert.equal(r.legs[0].mechanism,'same_position_other_asset');
});
test('another position or external flash marker cannot erase a genuine close',()=>{
 const t=transaction(position({1:4n}),position(),[payment(1,4)]);
 t.externalFlash=[{}];const r=classify(t,who);
 assert.equal(r.scope,'other_contract_in_tx');assert(r.cleared&&r.real);
 t.events.push(act('flash_loan',0,50,filler));
 assert.equal(classify(t,who).scope,'pool_other_position');
});
test('simultaneous rotation across currencies is isolated',()=>{
 const r=run({1:25n},{2:40n},draw(2,40),payment(1,25));
 assert.equal(r.classification,'rotation');assert(!r.real);
});
test('liquidation relocates shares and a recipient can pay in the same tx',()=>{
 const e={k:'fill_auction',kind:0,filler,who,filled:{bid:{[contracts[1]]:60n},lot:{}}};
 const t=transaction(position({1:60n}),position(),[e,payment(1,60,filler)]);
 t.positions.set(filler,{pre:position(),post:position()});
 const a=classify(t,who),b=classify(t,filler);
 assert(a.cleared&&!a.real);assert.equal(a.classification,'liquidation');
 assert(!b.had&&!b.real);assert.equal(b.classification,'liquidation');
 assert.equal(b.legs[0].amount,0n);
});
test('separate transactions in one ledger preserve order and restarts',()=>{
 const a=position(),b=position({1:100n}),c=position({1:40n});
 const raw={txs:[transaction(a,b,[draw(1,100)],1,1),transaction(b,c,[payment(1,60)],1,2),
  transaction(c,a,[payment(1,40)],1,3),transaction(a,b,[draw(1,100)],1,4)]};
 const t=timeline(raw);
 assert.equal(t.active,1);assert.equal(t.loans.length,2);assert(t.loans[0].end.cleared);
 assert.deepEqual(t.repayments.map(x=>x.outcome),['partial','full']);assert.equal(t.checks.continuity,0);
});
test('continuous post-close withdrawal, re-borrow and new supply are distinct',()=>{
 const build=(extra=[])=>{
   const a=position(),b=position({1:100n}),z=position({},{});
   const t=timeline({txs:[transaction(a,b,[draw(1,100)],0),transaction(b,a,[payment(1,100)],10),
     ...extra,transaction(a,z,[act('withdraw_collateral',0,100)],310)]},{partial:true});
   Z.attach(t,()=>null);return t.repayments[0];
 };
 assert(build().after[300]);
 assert(!build([transaction(position(),position({1:1n}),[draw(1,1)],12)]).after[300]);
 assert(!build([transaction(position(),position(),[act('supply_collateral',0,5)],12)]).after[300]);
});
test('a deposit during close must not be interpreted as later liquidation of old collateral',()=>{
 const a=position(),b=position({1:40n}),c=position({},{0:110n});
 const A=timeline({txs:[transaction(a,b,[draw(1,40)]),transaction(b,c,[payment(1,40),act('supply_collateral',0,10)],5),
  transaction(c,a,[act('withdraw_collateral',0,10)],30)]});
 Z.attach(A,()=>null,A.repayments[0].ts+300);
 assert(!A.repayments[0].after[300]);assert(!A.repayments[0].observed[300]);
 const z=Z.closeRows(A).find(r=>r.cohort==='pool'&&r.window==='same_or_after_5m');
 assert.equal(z.denominator,0);assert.equal(z.pct,'');
});
test('fee proxy screen excludes absent or unauthorized lines from zero balances',()=>{
 assert.equal(phase(null,10n),'unknown');assert.equal(phase({absent:true},10n),'no_line');
 assert.equal(phase({balance:0n,free:0n,authorized:false},10n),'not_authorized');
 assert.equal(phase({balance:0n,free:0n,authorized:true},10n),'zero');
 assert.equal(phase({balance:100n,free:2n,authorized:true},10n),'partial');
});
test('ceil debt, pool cash and minimum collateral affect the screen',()=>{
 const b={d_rate:R+1n,b_rate:R,d_supply:0n,b_supply:1000n*SCALE};
 assert.equal(debt(b,7n),8n);assert.equal(utilization(b),0n);
 const p=position({1:60n*SCALE},{0:110n*SCALE});assert(pair(p));
 const go=cash=>constraint(p,b,b,SCALE,SCALE,{c_factor:7500000},{l_factor:9500000},5n*SCALE,cash);
 assert(go(1000n*SCALE).blocked);assert(!go(1n).liquid);assert(!go(1n).blocked);
});
test('price selection respects publication order, previous round and age',()=>{
 const assets2=assets.map(code=>({asset:['Other',code],max_dev:20}));
 const items=[1,2,3].map(n=>({n,pub:n*300+12,stamp:n*300,ord:2,prices:['100000000000000','100000000000000','100000000000000']}));
 items[2].prices[0]='130000000000000';
 const f=buildPrice({items,settings:{assets:assets2,maxAge:900}},Object.fromEntries(items.map(r=>[r.n,r])));
 assert.equal(f(612,2,2),null);assert.equal(f(612,2,3).val[0],SCALE);
 assert.equal(f(911).val[0],SCALE);assert.equal(f(912).val[0],null);assert.equal(f(1801),null);
});
test('the cutoff excludes a ledger precisely at midnight',async()=>{
 const get=async n=>({n,ts:END+(n-100)*5});
 const [lo,hi]=await bracket(END,await get(4),await get(404),get);
 assert.equal(lo.n,99);assert.equal(hi.n,100);
});
test('loan-size boundaries are lower-inclusive and quantiles use nearest rank',()=>{
 const v=[0n,10n*SCALE,100n*SCALE,1_000_000n*SCALE];
 const a=histogram(v.map(v=>({v,who})));assert.equal(a[0].count,1);assert.equal(a[8].count,1);
 assert.equal(quant(v,.5),10n*SCALE);
});
test('repayment and same-asset withdrawal are netted for SAC conservation',()=>{
 const t=transaction(position({1:3n}),position(),[payment(1,3),act('withdraw_collateral',1,5)]);
 t.transfers.push({i:1,from:POOL,to:who,amount:2n});t.cash.set(1,{pre:{amount:10n},post:{amount:8n}});
 const check=flow({raw:{scoped:[t]}})[1];
 assert.equal(check.mismatch,0);assert.equal(check.ledger_cash_mismatches,0);
 t.transfers[0].amount=5n;assert.equal(flow({raw:{scoped:[t]}})[1].mismatch,1);
});

test('ordinary repeated withdrawals preserve multiplicity and bToken class',()=>{
 const {checkAssets}=require('../src/classify.cjs');
 const pre={...position(),supply:{1:20n}},post={...position(),supply:{1:10n}};
 const e=act('withdraw',1,5);
 const t=transaction(pre,post,[e,e]);
 assert.equal(checkAssets(classify(t,who)),0);
 t.events.pop();assert.equal(checkAssets(classify(t,who)),1);
});
test('auction moves collateral shares in kind, not ordinary supply',()=>{
 const {checkAssets}=require('../src/classify.cjs');
 const e={k:'fill_auction',kind:0,filler,who,filled:{bid:{[contracts[1]]:60n},lot:{[contracts[0]]:10n}}};
 const t=transaction(position({1:60n}),position({},{0:90n}),[e]);
 t.positions.set(filler,{pre:position(),post:position({1:60n},{0:110n})});
 for(const w of [who,filler])assert.equal(checkAssets(classify(t,w)),0);
 t.positions.get(filler).post={...position({1:60n}),supply:{0:10n}};
 assert.equal(checkAssets(classify(t,filler)),2);
});
test('first midnight retains open cases and ignores short right-censored follow-up',()=>{
 const {follow}=require('../src/cohort.cjs');
 const entry=END-8*86400;
 const earlier={ts:entry-10,outcome:'partial'},part={ts:entry+100,outcome:'partial'};
 const close={ts:entry+7*86400,real:true,outcome:'full',g:true,pair:true,sameX:true};
 const rows=[
   {who:'G_a',group:'blocked',ts:entry,auctions:[],loan:{payments:[earlier,part,close],end:close}},
   {who:'G_b',group:'blocked',ts:entry,auctions:[part],loan:{payments:[earlier]}},
   {who:'G_c',group:'blocked',ts:entry+86400,auctions:[],loan:{payments:[close],end:close}}
 ];
 const out=follow(rows);
 const r=out.find(x=>x.entry==='blocked'&&x.horizon_days===7);
 assert.deepEqual([r.unique_positions,r.eligible,r.censored,r.full,r.partial_only,r.no_payment_open,r.ever_liquidated],[3,2,1,1,0,1,1]);
 assert.equal(out.find(x=>x.entry==='all'&&x.horizon_days===1).partial_only,1);
 assert.equal(out.find(x=>x.entry==='all'&&x.horizon_days===30).eligible,0);
 assert.throws(()=>follow([...rows,rows[0]]));
});

test('funding evidence uses the transfer order and never changes the debt outcome',()=>{
 const {inspect}=require('../src/payment_evidence.cjs');
 const t=transaction(position({1:13n}),position(),[payment(1,13)]);
 t.payerBooks=[new Map(),new Map([[who,{pre:{free:9n,balance:9n,authorized:true},post:{balance:0n}}]]),new Map()];
 t.transfers=[{i:1,seq:1,from:filler,to:who,amount:4n},{i:1,seq:5,from:who,to:POOL,amount:13n}];
 t.externalWithdraw=new Set([filler]);
 const l=classify(t,who).legs[0];
 const v=inspect(l);assert.equal(v.mode,'inflow_initially_short');assert(v.balanced&&v.prior&&l.rec.cleared&&l.rec.real);
 t.transfers[0].seq=8;assert(!inspect(l).hasIn);
 t.payerBooks[1].get(who).pre.free=14n;assert.equal(inspect(l).mode,'enough_no_prior_inflow');
});
test('Lendwise audit time ranges have no overlap with preselected hourly checks',()=>{
 const {dates}=require('../src/lendwise.cjs');
 const {missingRanges}=require('../src/lendwise_control.cjs');
 const times=[...dates.slice(1)];
 for(const window of [...missingRanges(false),...missingRanges(true)]){
   assert((window.to-window.from)*3/3600<=500);
   for(let t=window.from;t<window.to;t+=3600)times.push(new Date(t*1000).toISOString().slice(0,13));
 }
 assert.equal(times.length,new Set(times).size);
 assert.equal(times.length,82*24);
});

test('last-modified audit checks complete entry values independently of changes in debt',()=>{
 const {listLinks}=require('../src/state_links.cjs');
 const pre=position({1:70n});
 const a={n:START,ord:2,positions:new Map([[who,{created:true,post:pre}]]),res:new Map()};
 const b={n:START+1,ord:3,positions:new Map([[who,{modified:START,pre,post:position()}]]),res:new Map()};
 const raw={txs:[a,b],fullHistory:true};
 assert.equal(listLinks(raw).all[0].direct_links,1);
 b.positions.get(who).modified=START+1;
 assert.equal(listLinks(raw).gaps.length,1);
 b.positions.get(who).pre={...pre,collateral:{0:99n}};
 assert.throws(()=>listLinks(raw),/post-state differs/);
});
test('terminal lookup keys refer only to this pool and the three reserves',()=>{
 const {key}=require('../src/terminal.cjs');
 const {xdr,scValToNative:nat,Address}=require('@stellar/stellar-sdk');
 const keys=contracts.map(key);
 assert.equal(new Set(keys).size,3);
 for(const [i,k]of keys.entries()){
   const q=xdr.LedgerKey.fromXDR(k,'base64');
   assert.equal(q.type,'contractData');
   assert.equal(Address.fromScAddress(q.value.contract).toString(),POOL);
   assert.deepEqual(nat(q.value.key),['ResData',contracts[i]]);
   assert.equal(q.value.durability.name,'persistent');
 }
});
test('non-overlapping index segments, exact UTC cutoff, rejected gap or stale page',()=>{
 const {merge}=require('../src/cutoff.cjs'),{iso}=require('../src/source.cjs');
 const first=64698893,k=START+200;
 const seg=(floor,points,size)=>({audit:{floor,stale:0,duplicates:0,nonContract:0,ledgers:points.length,
      events:points.length,asOf:iso(END+180),activeLedgers:size},rows:points.map(([n,ts])=>({n,ts,counts:{repay:1}}))});
 const a=seg(0,[[first,END-100],[k,END-10]],2),b=seg(k+1,[[k+2,END-1],[k+3,END]],4);
 const c={complete:true,last_ledger:k+2,next_ledger:k+3,last_utc:iso(END-1),next_utc:iso(END)};
 assert.equal(merge([a,b],c).totals.repay,3);
 b.audit.stale=1;assert.throws(()=>merge([a,b],c));
 b.audit.stale=0;b.audit.floor++;assert.throws(()=>merge([a,b],c),/non-contiguous/);
});
test('price improvement tests only execution proceeds, equality is sufficient',()=>{
 const {shortage}=require('../src/wallet.cjs');
 const q={px:SCALE,pu:SCALE,payoff:101n,headroom:70n,blocked:true,screen:true,unchanged:true};
 const a={history:{m5:q},balances:{m5:'zero'},owner:{m5:{free:30n}}};
 assert(shortage(a,'m5',99));assert(!shortage(a,'m5',100));
 q.unchanged=false;assert(!shortage(a,'m5',0));
});
test('a blocked initial sale can still allow a sequence of smaller withdrawals',()=>{
 const {ladder}=require('../src/staging.cjs');
 const reserve={d_rate:R,b_rate:R,d_supply:0n,b_supply:1500n*SCALE};
 const q={p:position({1:60n*SCALE},{0:110n*SCALE}),x:reserve,u:{...reserve,d_supply:80n*SCALE},
     cash:500n*SCALE,px:SCALE,pu:SCALE};
 const cfg=[{c_factor:7500000},{l_factor:9500000},5n*SCALE];
 const saved=structuredClone(q);
 assert.deepEqual(ladder(q,...cfg),{reason:'zero',steps:2});
 assert.equal(ladder(q,...cfg,0,1).reason,'iteration_limit');
 assert.deepEqual(q,saved);
 assert.equal(ladder({...q,cash:0n},...cfg).reason,'no_progress');
});
test('repayment and collateral withdrawal can be analyzed when the pool is frozen',()=>{
 const {repayStatus}=require('../src/market.cjs');
 assert([0,1,2,3,4,5].every(repayStatus));
 assert(!repayStatus(6)&&!repayStatus(undefined));
});
test('status transitions within a ledger use execution order',()=>{
 const {statuses}=require('../src/controls.cjs');
 const status=[{n:START,ts:1234,ord:2,before:3,after:1},{n:START,ts:1234,ord:4,before:1,after:3}];
 const payments=[{n:START,ord:3,status:1,real:false,repay:[{}]},{n:START,ord:5,status:3,real:false,repay:[{},{}]}];
 const r=statuses({status,repayments:payments,flash:[]});
 assert.deepEqual(r.map(x=>x.repay_events),[1,2]);
});
