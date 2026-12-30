'use strict';
const fs=require('node:fs');
const {zstdDecompressSync:unzip}=require('node:zlib');
const assert=require('node:assert/strict');
const {xdr,StrKey,scValToNative:nat}=require('@stellar/stellar-sdk');
const {packet,success,eventCheck}=require('./extract.cjs');
const {iso,START,POOL}=require('./source.cjs');
const {getName}=require('./archive.cjs');
const BACKSTOP='CCS4AZ5ORM6VLLPJTJUFRNXWBMHOO3L5WHHRPL2ZMILE35ZDMQFHOQMJ';
function verify(A,dir) {
 const result=[];
 const status=A.status.find(s=>s.after<=1);
 assert(status.n===START&&status.before===3&&status.after===1);
 const first=A.raw.txs.find(t=>t.events.some(e=>e.k==='borrow'));
 for(const n of [64698893,START,first.n,64793964]){
    const buf=fs.readFileSync(getName(dir,n)),p=packet(buf,n);
    const l=xdr.LedgerCloseMetaBatch.fromXDR(unzip(buf)).ledgerCloseMetas[0].value;
    const pool=[],backstop=[];
    for(const t of l.txProcessing.filter(success)){
       for(const e of t.txApplyProcessing.value.operations.flatMap(o=>o.events)){
         if(e.type.name!=='contract'||!e.contractId)continue;
         const contract=StrKey.encodeContract(e.contractId.value);
         if(![POOL,BACKSTOP].includes(contract))continue;
         eventCheck(t);
         const key=nat(e.body.value.topics[0]);
         (contract===POOL?pool:backstop).push(key);
       }
    }
    result.push({ledger:n,utc:iso(p.ts),pool_topics:pool,backstop_topics:backstop,header:p.hh});
 }
 assert(result[1].pool_topics.includes('set_status')&&result[2].pool_topics.includes('borrow'));
 assert(!result[3].pool_topics.includes('set_status')&&result[3].backstop_topics.includes('distribute'));
 return {pool:POOL,backstop:BACKSTOP,status_change:[3,1],records:result};
}
module.exports={verify};
