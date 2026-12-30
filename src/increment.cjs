'use strict';
// A non-overlapping RPC extension if the discovery service's latest page is stale.
// One set of archived transaction metadata drives all the calculations.
const fs=require('node:fs'),path=require('node:path');
const assert=require('node:assert/strict');
const {setTimeout:pause}=require('node:timers/promises');
const {xdr,scValToNative:nat}=require('@stellar/stellar-sdk');
const {END,START,hash,rpc,iso}=require('./source.cjs');
const {FEED}=require('./config.cjs');
const {getSettings}=require('./feed.cjs');
const {collect}=require('./rpc_check.cjs');
const load=f=>JSON.parse(fs.readFileSync(f));
function put(f,o){
 fs.writeFileSync(f+'.part',JSON.stringify(o),{mode:0o600});
 fs.renameSync(f+'.part',f);
}
function merge(base,parts,boundary=null) {
 const totals={},rows=[],segments=[];
 let n=0,ts=0;
 const {floor,asOf,stale,duplicates,nonContract,events,ledgers,activeLedgers,pages}=base.audit;
 assert.equal(floor,0);assert.equal(base.rows[0].n,64698893);
 assert(!stale&&!duplicates&&!nonContract&&base.rows.length===ledgers&&activeLedgers===ledgers);
 function add(input,from,to,expected){
   let count=0;
   for(const r of input){
     assert(Number.isSafeInteger(r.n)&&r.n>=from&&r.n<to&&r.n>n&&Number.isSafeInteger(r.ts)&&r.ts>ts,'ledger out of range or out of order');
     assert(r.ts<END&&/^[0-9a-f]{64}$/.test(r.digest)&&Object.keys(r.counts).length);
     n=r.n;ts=r.ts;rows.push(r);
     for(const [k,v]of Object.entries(r.counts)){
       assert(Number.isSafeInteger(v)&&v>0);totals[k]=(totals[k]||0)+v;count+=v;
     }
   }
   assert.equal(count,expected,'event count');
 }
 add(base.rows,0,Infinity,events);
 let next=n+1;
 segments.push({provider:'stellar_index',asOf,pages,ledgers,activeLedgers,events,stale,duplicates,nonContract,first_inclusive:rows[0].n,end_exclusive:next});
 for(const p of parts){
   const {first,stop,pages,limit,events,ledgers,queried}=p.audit;
   assert.equal(first,next,'gap or overlap in RPC extension');
   assert(Number.isSafeInteger(stop)&&stop>first&&Number.isInteger(pages)&&pages>0);
   assert.equal(p.rows.length,ledgers);add(p.rows,first,stop,events);
   segments.push({provider:'stellar_rpc',first_inclusive:first,end_exclusive:stop,pages,limit,ledgers,events,queried});
   next=stop;
 }
 if(boundary){
    assert(boundary.complete&&boundary.adjacent_hash_link&&boundary.last_ledger+1===boundary.next_ledger);
    assert(boundary.last_utc<iso(END)&&boundary.next_utc>=iso(END));
    assert.equal(next,boundary.next_ledger,'Incomplete RPC coverage through midnight');
    assert(ts<=Date.parse(boundary.last_utc)/1e3);
 }
 const audit={segments,ledgers:rows.length,events:Object.values(totals).reduce((a,b)=>a+b,0),
   post_cutoff_ledgers:0,first_utc:iso(rows[0].ts),last_event_utc:iso(ts)};
 return {audit,totals,rows};
}
async function prices(file,stop,final=false){
 const feed=load(file),items=feed.items;
 assert.equal(feed.stale,0);
 const prior=items.at(-1),first=feed.rpc_stop||prior.n+1;
 assert(Number.isSafeInteger(first)&&Number.isSafeInteger(stop)&&stop>=first&&first>prior.n);
 if(final){
   const current=await getSettings(),{ledger:old,...baseline}=feed.settings,{ledger,...cfg}=current;
   assert(ledger>=stop-1&&ledger>=old);assert.deepEqual(cfg,baseline,'Oracle configuration changed');
   feed.settings=current;
 }
 let pages=0,rounds=0,other=0;
 for(let a=first;a<stop;){
   const b=Math.min(a+1300,stop);
   const answer=await rpc('getEvents',{startLedger:a,endLedger:b,filters:[{type:'contract',contractIds:[FEED]}],pagination:{limit:300}});
   const events=answer.events||[];
   assert(answer.latestLedger>=b-1 && events.length<300,'Feed page not complete');pages++;
   for(const e of events){
     assert(e.ledger>=a&&e.ledger<b&&e.type==='contract'&&e.contractId===FEED);
     if(e.inSuccessfulContractCall===false)continue;
     const t=e.topic.map(v=>nat(xdr.ScVal.fromXDR(v,'base64')));
     if(String(t[0])!=='REFLECTOR'||String(t[1])!=='update'){other++;continue}
     const pub=Date.parse(e.ledgerClosedAt)/1000,stamp=Number(t[2])/1000;
     const prev=items.at(-1);
     assert(Number.isInteger(stamp)&&stamp<=pub&&pub<END&&e.ledger>prev.n&&pub>prev.pub&&stamp>prev.stamp);
     assert(/^[a-f0-9]{64}$/.test(e.txHash));
     items.push({n:e.ledger,pub,stamp,check:hash(e.txHash)});rounds++;
   }
   a=b;await pause(220);
 }
 const tail=items.at(-1);
 if(stop>first)assert(rounds>0||stop-first<100,'Missing Reflector events');
 if(final)assert(END-tail.pub<=feed.settings.maxAge);
 feed.rpc_stop=stop;
 if(pages)(feed.rpc_segments??=[]).push({first_inclusive:first,end_exclusive:stop,pages,rounds,other});
 put(file,feed);
 return {first,stop,pages,rounds,other,last:iso(tail.stamp)};
}
async function run(work,action,...args){
 const file=name=>path.join(work,name),read=name=>load(file(name));
 const cut=fs.existsSync(file('cut.json'))?read('cut.json'):null;
 if(action==='merge'){
   const [dest,base,...names]=args;
   const ix=merge(read(base),names.map(read),cut);
   put(file(dest),ix);console.log(ix.audit,ix.totals);
 }else if(action==='prices')console.log(await prices(file('feed.json'),cut?.next_ledger||Number(args[0]),!!cut));
 else if(action==='recent'){
   const [name,first,stop]=args;
   assert(!fs.existsSync(file(name))&&Number(first)>START);
   const v=await collect(Number(first),cut?.next_ledger||Number(stop));
   put(file(name),v);console.log(v.audit);
 }else throw Error('Expected merge, prices or recent');
}
if(require.main===module)run(...process.argv.slice(2)).catch(e=>{console.error(e.message.slice(0,200),e.stack?.split('\n')[1]);process.exitCode=1;});
module.exports={merge,prices};
