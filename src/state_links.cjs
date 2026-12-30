'use strict';
// State audit independent of the event arithmetic. Never export keys of positions.
const fs=require('node:fs');
const {isDeepStrictEqual:same}=require('node:util');
const assert=require('node:assert/strict');
const {Address,scValToNative:nat}=require('@stellar/stellar-sdk');
const {getName,download}=require('./archive.cjs');
const {success,eventCheck,isPool}=require('./extract.cjs');
const {POOL,START,hash}=require('./source.cjs');
const {assets,contracts}=require('./config.cjs');
const {readBlock}=require('./funding.cjs');
const digest=value=>hash(JSON.stringify(value,(k,v)=>typeof v==='bigint'?String(v):v));
// Every successful write to the requested existing key. This includes transactions
// which did not emit any pool event and therefore do not occur in the event index.
function writes(block,field,key,lower=-1,upper=Infinity){
 const name=field==='res'?'ResData':'Positions',subject=field==='res'?contracts[key]:key;
 const hits=[];
 for(let ord=lower+1;ord<Math.min(upper,block.txs.length);ord++){
   const tx=block.txs[ord];if(!success(tx))continue;
   for(const op of tx.txApplyProcessing.value.operations){
     let before,after,modified;
     for(const c of op.changes){
       const entry=c.value,data=c.type==='ledgerEntryRemoved'?entry:entry.data;
       if(data.type!=='contractData')continue;
       const cd=data.value;
       if(cd.key.type!=='scvVec'||cd.contract.type!=='scAddressTypeContract'||Address.fromScAddress(cd.contract).toString()!==POOL)continue;
       const [k,w]=nat(cd.key);
       if(k!==name||w!==subject)continue;
       if(c.type==='ledgerEntryState'){assert(!before);before=cd.val;modified=entry.lastModifiedLedgerSeq}
       else if(c.type==='ledgerEntryUpdated'){assert(!after);after=cd.val;assert.equal(entry.lastModifiedLedgerSeq,block.n)}
       else throw Error('Unexpected non-update in linked state history');
     }
     if(!before&&!after)continue;
     assert(before&&after);eventCheck(tx);
     hits.push({ord,modified,pre:nat(before),post:nat(after),unchanged:before.toXDR('base64')===after.toXDR('base64'),
        emitted:op.events.some(isPool)});
   }
 }
 return hits;
}
function listLinks(raw){
 assert(raw.fullHistory);
 const all=[],gaps=[],lastRes=[];
 for(const [field,i]of [['positions',-1],['res',0],['res',1],['res',2]]){
  const marks=new Map(),row={entry_type:field==='res'?'ResData':'Positions',asset:assets[i]||'all',
    indexed_writes:0,scope_writes:0,created:0,prestate_comparisons:0,direct_links:0,extra_links:0,
    same_ledger_pairs:0,additional_unchanged_writes:0,state_mismatches:0};
  for(const t of raw.txs)for(const [key,r]of t[field]){
    if(i>=0&&key!==i)continue;
    row.indexed_writes++;if(t.n>=START)row.scope_writes++;
    const prior=marks.get(key);
    assert(r.post&&!r.removed&&!r.restored,'unexpected entry lifespan');
    if(r.created){assert(!prior);row.created++}
    else{
      assert(r.pre&&prior&&Number.isSafeInteger(r.modified),'missing pre-state');
      assert(t.n>prior.n||t.n===prior.n&&t.ord>prior.ord,'execution order');
      row.prestate_comparisons++;
      if(!same(prior.post,r.pre))row.state_mismatches++;
      if(prior.n===t.n)row.same_ledger_pairs++;
      if(r.modified===prior.n)row.direct_links++;
      else{
        assert(r.modified>prior.n&&r.modified<=t.n,'invalid pointer order');
        gaps.push({prior,field,key,n:r.modified,until:t,row});
        row.extra_links++;
      }
    }
    marks.set(key,{n:t.n,ord:t.ord,post:r.post});
  }
  assert.equal(row.state_mismatches,0,'prior post-state differs from next pre-state');
  if(i>=0)lastRes[i]=marks.get(i);
  all.push(row);
 }
 return {all,gaps,lastRes};
}
async function prove(raw,dir,remote=false,end=null){
 const {all,gaps,lastRes}=listLinks(raw);
 const supplemental={table:'ResData at cutoff',asset:'all',extra_links:0,additional_unchanged_writes:0};
 if(end)for(const [key,t]of end.reserves.entries()){
    const prior=lastRes[key];assert.equal(t.asset,assets[key]);
    assert(digest(prior.post)===t.stored_state_hash,'terminal reserve data differ');
    if(t.modified_ledger===prior.n)continue;
    assert(prior.n<t.modified_ledger&&t.modified_ledger<=end.through_ledger);
    supplemental.extra_links++;
    gaps.push({prior,field:'res',key,n:t.modified_ledger,until:{n:Infinity},row:supplemental});
 }
 const cache=new Map();
 for(const x of gaps){
   let ordAbove=x.until,previous=x.n;
   while(previous>x.prior.n){
     if(!cache.has(previous)){
       if(!fs.existsSync(getName(dir,previous))){
         if(!remote)throw Error('Missing archival reference at ledger '+previous);
         await download(dir,[previous],1);
       }
       cache.set(previous,readBlock(dir,previous));
     }
     const b=cache.get(previous);
     const found=writes(b,x.field,x.key,-1,ordAbove.n===previous?ordAbove.ord:Infinity);
     assert(found.length,'Missing linked state write');
     for(const [j,z]of found.entries()){
       assert(z.unchanged&&!z.emitted&&same(z.pre,x.prior.post),'Unexpected intermediate write');
       assert(j?z.modified===previous:z.modified>=x.prior.n&&z.modified<previous,'invalid intermediate pointer');
       x.row.additional_unchanged_writes++;
     }
     ordAbove={n:previous};previous=found[0].modified;
   }
   assert.equal(previous,x.prior.n);
 }
 return {rows:all,extra_ledgers:cache.size,terminal:end?supplemental:null};
}
module.exports={writes,digest,listLinks,prove};
