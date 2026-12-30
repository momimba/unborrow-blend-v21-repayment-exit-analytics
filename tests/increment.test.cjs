'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {END,iso,hash}=require('../src/source.cjs');
const {merge}=require('../src/increment.cjs');
const {archived,compare}=require('../src/rpc_check.cjs');
const row=(n,ts)=>({n,ts,digest:hash('example:repay'),counts:{repay:1}});
const first=64698893;
function seed(){
 const audit={floor:0,asOf:iso(END-121),stale:0,duplicates:0,nonContract:0,
              events:1,ledgers:1,activeLedgers:1,pages:1};
 return {audit,rows:[row(first,END-125)]};
}
function tail(){
 return {audit:{first:first+1,stop:first+3,ledgers:1,events:1,pages:1,limit:900,queried:iso(END+10)},
   rows:[row(first+1,END-120)]};
}
const cut={complete:true,adjacent_hash_link:true,next_ledger:first+3,last_ledger:first+2,
  last_utc:iso(END-2),next_utc:iso(END+3)};
test('a stale index is never accepted as an empty period or used as a verified base',()=>{
 const b=seed();b.audit.stale=1;
 assert.throws(()=>merge(b,[tail()],cut));
 const wrong=seed();wrong.audit.activeLedgers++;
 assert.throws(()=>merge(wrong,[tail()],cut));
});
test('non-overlapping RPC extension covers through midnight, even with no events in the last ledger',()=>{
 const out=merge(seed(),[tail()],cut);
 assert.equal(out.audit.events,2);assert.equal(out.audit.ledgers,2);
 assert.equal(out.audit.segments[0].end_exclusive,out.audit.segments[1].first_inclusive);
 assert.equal(out.audit.segments.at(-1).end_exclusive,cut.next_ledger);
 assert.throws(()=>merge(seed(),[tail(),tail()],cut));
 const gap=tail();gap.audit.first++;
 assert.throws(()=>merge(seed(),[gap],cut));
 const early=tail();early.audit.stop--;
 assert.throws(()=>merge(seed(),[early],cut));
 const late=tail();late.rows[0].ts=END;
 assert.throws(()=>merge(seed(),[late],cut));
});
test('RPC reconciliation is rebuilt from the archive and detects a missing event or extra identical log',()=>{
 const rpc=tail(),ix=merge(seed(),[rpc],cut);
 const raw={ix,txs:[{n:first+1,ts:END-120,id:'example',events:[{k:'repay'}]}]};
 const match=compare(archived(raw),rpc);
 assert.equal(match.discovery_source,'stellar_rpc');
 assert.equal(match.only_rpc+match.mismatched_or_only_index,0);
 raw.txs[0].events.push({k:'repay'});
 assert.equal(compare(archived(raw),rpc).mismatched_or_only_index,1);
 raw.txs.length=0;
 assert.equal(compare(archived(raw),rpc).only_rpc,1);
});
