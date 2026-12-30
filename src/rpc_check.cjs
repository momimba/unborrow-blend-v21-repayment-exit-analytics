'use strict';
// Recent independent coverage check only. No account reads, historical API or credentials.
const fs=require('node:fs');
const {setTimeout:pause}=require('node:timers/promises');
const assert=require('node:assert/strict');
const {xdr,scValToNative:nat}=require('@stellar/stellar-sdk');
const {hash,rpc,iso,count,POOL}=require('./source.cjs');
async function collect(first,stop){
 const health=await rpc('getHealth');
 first=first||health.oldestLedger+500;
 stop=stop||health.latestLedger;
 if(first<health.oldestLedger||stop>health.latestLedger+1)throw Error('Range not in current RPC window. Historical comparison must use the recorded aggregate.');
 const groups=new Map(),seen=new Set();let pages=0,limit=900;
 for(let a=first;a<stop;){
   const b=Math.min(a+1300,stop);
   let r;
   try{r=await rpc('getEvents',{startLedger:a,endLedger:b,filters:[{type:'contract',contractIds:[POOL]}],pagination:{limit}});}
   catch(e){if(limit===900&&e.message.toLowerCase().includes('limit')){limit=300;continue}throw e}
   assert(Number(r.latestLedger)>=b-1,'RPC did not cover requested ledgers');
   pages++;
   const events=r.events||[],next=events.length===limit?events.at(-1).ledger:b;
   // If a page fills, restart at its last ledger so no transaction is split.
   assert(next>a && next<=b,'need finer pagination');
   for(const e of events){
     assert(e.ledger>=a&&e.ledger<b&&e.type==='contract'&&e.contractId===POOL);
     if(e.ledger>=next||e.inSuccessfulContractCall===false)continue;
     assert(!seen.has(e.id));seen.add(e.id);
     const k=nat(xdr.ScVal.fromXDR(e.topic[0],'base64'));
     if(!groups.has(e.ledger))groups.set(e.ledger,{ts:Date.parse(e.ledgerClosedAt)/1000,tags:[],topics:[]});
     const row=groups.get(e.ledger);row.tags.push(e.txHash+':'+k);row.topics.push(k);
   }
   a=next;await pause(220);
 }
 const rows=[...groups].map(([n,x])=>({n,ts:x.ts,counts:count(x.topics,x=>x),digest:hash(x.tags.sort().join('\n'))})).sort((a,b)=>a.n-b.n);
 return {audit:{first,stop,pages,limit,events:seen.size,ledgers:rows.length,queried:new Date().toISOString()},rows};
}
// Build the comparison from decoded archived events, independently of the
// discovery list. In a recent extension that list itself may come from RPC.
function archived(raw){
 const rows=[];
 for(const t of raw.txs){
   if(!rows.length||rows.at(-1).n!==t.n){
     assert(!rows.length||rows.at(-1).n<t.n);
     rows.push({n:t.n,ts:t.ts,tags:[]});
   }
   const r=rows.at(-1);
   assert.equal(t.ts,r.ts);
   for(const e of t.events)r.tags.push(t.id+':'+e.k);
 }
 return {rows:rows.map(r=>({n:r.n,ts:r.ts,digest:hash(r.tags.sort().join('\n'))})),audit:raw.ix.audit};
}
function compare(ix,rr){
 const x=ix.rows.filter(r=>r.n>=rr.audit.first&&r.n<rr.audit.stop);
 const a=new Map(rr.rows.map(r=>[r.n,r]));
 const mismatches=x.filter(r=>!a.has(r.n)||a.get(r.n).ts!==r.ts||a.get(r.n).digest!==r.digest).length;
 const y=new Set(x.map(r=>r.n));
 const missing=rr.rows.filter(r=>!y.has(r.n)).length;
 const {first,stop,pages,limit,events,ledgers,queried}=rr.audit;
 const suffix=ix.audit?.segments?.find(s=>s.provider==='stellar_rpc'&&s.first_inclusive===first&&s.end_exclusive===stop);
 return {first_inclusive:first,end_exclusive:stop,pages,page_limit:limit,rpc_events:events,rpc_ledgers:ledgers,
   discovery_source:suffix?'stellar_rpc':'stellar_index',
   indexed_ledgers:x.length,mismatched_or_only_index:mismatches,only_rpc:missing,queried_utc:queried};
}
if(require.main===module){
 const [index,file,start,end]=process.argv.slice(2);
 const ix=JSON.parse(fs.readFileSync(index));
 collect(Number(start)||0,Number(end)||ix.rows.at(-1).n+1).then(x=>{
   fs.writeFileSync(file,JSON.stringify(x));console.log(compare(ix,x));
 }).catch(e=>{console.error(e.message.slice(0,240));process.exitCode=1;});
}
module.exports={collect,compare,archived};
