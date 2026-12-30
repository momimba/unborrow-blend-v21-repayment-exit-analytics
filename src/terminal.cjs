'use strict';
// Check the state at midnight using the pre-state of a later reserve write.
// The pointer to the most recent writer proves which side of the boundary it is on.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {Address,xdr,scValToNative:nat}=require('@stellar/stellar-sdk');
const {rpc,POOL,iso}=require('./source.cjs');
const {assets,contracts}=require('./config.cjs');
const {download}=require('./archive.cjs');
const {readBlock}=require('./funding.cjs');
const {writes,digest}=require('./state_links.cjs');
const key=id=>xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({
 contract:new Address(POOL).toScAddress(),
 key:xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('ResData'),new Address(id).toScVal()]),
 durability:xdr.ContractDataDurability.persistent
})).toXDR('base64');
function previous(n,value,updates){
 assert(updates.length&&updates[0].pre&&Number.isSafeInteger(updates[0].modified)&&updates[0].modified<n);
 for(let i=1;i<updates.length;i++){
   assert.equal(updates[i].modified,n);
   assert.deepEqual(updates[i].pre,updates[i-1].post);
 }
 if(value!==null)assert.deepEqual(value,updates.at(-1).post);
 return {n:updates[0].modified,value:updates[0].pre};
}
async function rewind(entries,limit,get){
 for(const r of entries){
   r.witness=null;
   while(r.n>limit){
     const n=r.n;
     const before=previous(n,r.value,await get(n,r.i));
     r.witness=n;r.n=before.n;r.value=before.value;r.steps++;
   }
   assert(r.value&&r.n<=limit);
 }
}
// Only fetch the first usable update of each reserve, with no borrower filter.
// The discovery event need not be the first write. The state links are decisive.
async function anchors(entries,limit,tip){
 const pending=new Set(entries.filter(r=>r.n>limit).map(r=>r.i));
 const tags=new Set(['supply','withdraw','supply_collateral','withdraw_collateral','borrow','repay','flash_loan']);
 for(let a=limit+1;a<=tip&&pending.size;){
   const b=Math.min(a+350,tip+1);
   const r=await rpc('getEvents',{startLedger:a,endLedger:b,filters:[{type:'contract',contractIds:[POOL]}],pagination:{limit:300}});
   assert(r.latestLedger>=b-1);
   const events=r.events||[],next=events.length===300?events.at(-1).ledger:b;
   assert(next>a&&next<=b);
   for(const e of events){
     assert(e.ledger>=a&&e.ledger<b&&e.type==='contract'&&e.contractId===POOL);
     if(e.ledger>=next||e.inSuccessfulContractCall===false)continue;
     if(!tags.has(nat(xdr.ScVal.fromXDR(e.topic[0],'base64'))))continue;
     const i=contracts.indexOf(nat(xdr.ScVal.fromXDR(e.topic[1],'base64')));
     if(!pending.has(i))continue;
     const row=entries[i];assert(e.ledger<=row.n);
     if(e.ledger!==row.n){row.n=e.ledger;row.value=null;}
     pending.delete(i);
   }
   for(const i of pending)if(entries[i].n<next)pending.delete(i);
   a=next;
 }
}
async function terminal(work,limit,prior=null) {
 const file=path.join(work,'terminal.json'),raw=path.join(work,'xdr');
 const cached=fs.existsSync(file)?JSON.parse(fs.readFileSync(file)):null;
 if(cached?.through_ledger===limit)return cached;
 let entries,tip=null;
 if(prior){
   const old=JSON.parse(fs.readFileSync(prior)).cut.pool_entry_check;
   assert.equal(old.through_ledger,limit);
   entries=assets.map((asset,i)=>{
     const r=old.reserves[i],n=r.first_write_after;
     assert(r.asset===asset&&Number.isSafeInteger(n)&&n>limit);
     return {i,n,value:null,steps:0};
   });
 }else{
   const keys=contracts.map(key);
   const response=await rpc('getLedgerEntries',{keys});
   tip=response.latestLedger;
   assert(tip>=limit);
   entries=keys.map((k,i)=>{
     const row=response.entries.find(x=>x.key===k);
     const cd=xdr.LedgerEntryData.fromXDR(row.xdr,'base64').value;
     assert.deepEqual(nat(cd.key),['ResData',contracts[i]]);
     assert(Number.isSafeInteger(row.lastModifiedLedgerSeq)&&row.lastModifiedLedgerSeq<=tip);
     return {i,n:row.lastModifiedLedgerSeq,value:nat(cd.val),steps:0};
   });
   if(tip-limit>50)await anchors(entries,limit,tip);
 }
 const cache=new Map();
 await rewind(entries,limit,async(n,i)=>{
   if(!cache.has(n)){
     await download(raw,[n],1);
     cache.set(n,readBlock(raw,n));
   }
   return writes(cache.get(n),'res',i);
 });
 const answer={observed_ledger:tip,through_ledger:limit,
    reserves:entries.map(r=>({asset:assets[r.i],modified_ledger:r.n,first_write_after:r.witness,updates_back:r.steps,shares_raw:String(r.value.d_supply),
       deposit_shares_raw:String(r.value.b_supply),stored_time:iso(Number(r.value.last_time)),stored_state_hash:digest(r.value)}))};
 fs.writeFileSync(file,JSON.stringify(answer));return answer;
}
if(require.main===module){
 const [work,n,prior]=process.argv.slice(2);
 terminal(work,Number(n)||JSON.parse(fs.readFileSync(path.join(work,'cut.json'))).last_ledger,prior)
    .then(x=>console.log(x))
    .catch(e=>{console.error(e.message.slice(0,200),e.stack?.split('\n')[1]);process.exitCode=1;});
}
module.exports={terminal,key,previous,rewind};
