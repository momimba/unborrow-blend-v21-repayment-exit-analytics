'use strict';
// Work file = one entry per ledger with event counts & verification digests only.
// Never persist the event topics, position identifiers or transactions from the API.
const fs=require('node:fs');
const assert=require('node:assert/strict');
const {setTimeout:pause}=require('node:timers/promises');
const {POOL,SI,iso,hash,read,count}=require('./source.cjs');
const bodyKeys=r=>r.tx_hash+':'+r.topic_0;
const target=process.argv[2]; assert(target,'node src/index.cjs <scratch-file> [oldest-ledger]');
const floor=Number(process.argv[3]||0);
async function run(){
 const byLedger=new Map(), seen=new Set(), dupes=new Set();
 let cursor='',pages=0,stale=0,first,asOf,activity,prior=Infinity,low,other=0;
 for(;;) {
  let obj=JSON.parse(await read(SI+'?limit=500'+(cursor?'&cursor='+encodeURIComponent(cursor):'')));
  let d=obj.data;
  assert.equal(d.contract_id,POOL);
  if(!pages){first=d.events[0].close_time;asOf=obj.as_of;activity=d.activity;}
  if(obj.flags.stale)stale++;
  pages++;
  for(const r of d.events) {
   if(r.event_type!=='contract'){other++;continue}
   assert.equal(typeof r.topic_0,'string');assert(/^[a-z_0-9]+$/i.test(r.topic_0));
   assert(Number.isInteger(r.ledger)&&r.ledger<=prior);
   low=r.close_time; prior=r.ledger;
   if(r.ledger<floor)continue;
   const key=[r.ledger,r.tx_hash,r.op_index,r.event_index].join('.');
   if(seen.has(key)){dupes.add(key);continue}seen.add(key);
   if(!byLedger.has(r.ledger))byLedger.set(r.ledger,{ts:Date.parse(r.close_time)/1000,events:[]});
   const v=byLedger.get(r.ledger);assert.equal(v.ts,Date.parse(r.close_time)/1000);
   v.events.push({topic:r.topic_0,id:bodyKeys(r)});
  }
  if(pages%10===1)console.log(pages,seen.size,low);
  if(!d.next_cursor||prior<floor)break;
  assert(cursor!==d.next_cursor&&pages<2000); cursor=d.next_cursor; await pause(450);
 }
 const rows=[...byLedger].sort(([a],[b])=>a-b).map(([n,{ts,events}])=>{
   const counts=count(events,e=>e.topic);
   return {n,ts,counts,digest:hash(events.map(e=>e.id).sort().join('\n'))};
 });
 const audit={fetched:new Date().toISOString(),asOf,first,low,pages,stale,duplicates:dupes.size,nonContract:other,ledgers:rows.length,events:seen.size,floor,
 firstSeen:activity?.first_seen,lastSeen:activity?.last_seen,activeLedgers:activity?.active_ledgers_total};
 const totals=count([...byLedger.values()].flatMap(e=>e.events),e=>e.topic);
 console.log(audit,totals,'debt or management',rows.filter(r=>Object.keys(r.counts).some(k=>!['supply','withdraw','claim','gulp_emissions','supply_collateral','withdraw_collateral'].includes(k))).length);
 fs.writeFileSync(target,JSON.stringify({audit,totals,rows}),'utf8');
}
run().catch(e=>{console.error(e.message);process.exitCode=1});
