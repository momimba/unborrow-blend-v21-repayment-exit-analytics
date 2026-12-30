'use strict';
// Local pass only. Verify each AWS ledger and retain a short-lived binary XDR cache
// of the original transaction metadata for the pool. No address index or event export.
const {xdr,StrKey,scValToNative:native}=require('@stellar/stellar-sdk');
const fs=require('node:fs'),path=require('node:path');
const {zstdCompressSync:zip,zstdDecompressSync:unzip}=require('node:zlib');
const assert=require('node:assert/strict');
const {readFileSync:load}=fs;
const {hash,POOL,iso,count}=require('./source.cjs');
const {relevant,getName}=require('./archive.cjs');
const poolId=Buffer.from(StrKey.decodeContract(POOL));
const isPool=e=>e.type.name==='contract' && e.contractId && poolId.equals(e.contractId.value);
function success(tx){
 const r=tx.result.result.result;
 return r.type==='txSuccess' || r.type==='txFeeBumpInnerSuccess';
}
function eventCheck(tx) {
 const result=tx.result.result.result, meta=tx.txApplyProcessing.value;
 const ops=result.type==='txSuccess'?result.results:result.value.result.result.results;
 assert.equal(ops.length,1);assert.equal(meta.operations.length,1);
 const op=ops[0].value.value;
 assert.equal(op.type,'invokeHostFunctionSuccess');
 const pre=new xdr.InvokeHostFunctionSuccessPreImage({returnValue:meta.sorobanMeta.returnValue,events:meta.operations[0].events});
 assert(hash(pre.toXDR())===op.value.toString(),'event commitment mismatch');
}
function packet(buf,n) {
 const batch=xdr.LedgerCloseMetaBatch.fromXDR(unzip(buf));
 assert.equal(batch.startSequence,n);assert.equal(batch.endSequence,n);assert.equal(batch.ledgerCloseMetas.length,1);
 const l=batch.ledgerCloseMetas[0].value;
 const head=l.ledgerHeader.header;
 assert.equal(n,head.ledgerSeq);
 const hh=hash(head.toXDR());
 assert(hh===l.ledgerHeader.hash.toString(),'ledger header mismatch');
 const txs=l.txProcessing;
 const rs=new xdr.TransactionResultSet({results:txs.map(t=>t.result)});
 assert(hash(rs.toXDR())===head.txSetResultHash.toString(),'result set hash mismatch');
 const p={n,hh,prev:head.previousLedgerHash.toString(),version:head.ledgerVersion,ts:Number(head.scpValue.closeTime),base:head.baseReserve,txs:[]};
 const tags=[],counts=[];
 txs.forEach((tx,i)=>{
   if(!success(tx))return;
   const m=tx.txApplyProcessing;
   assert.equal(m.type,'v4');
   const events=m.value.operations.flatMap(o=>o.events.filter(isPool));
   if(!events.length)return;
   eventCheck(tx);
   const id=tx.result.transactionHash.toString();
   events.forEach(e=>{const code=native(e.body.value.topics[0]);tags.push(id+':'+code);counts.push(code)});
   p.txs.push([i,tx.toXDR('base64')]);
 });
 p.digest=hash(tags.sort().join('\n'));p.counts=count(counts,x=>x);return p;
}
function validate(p,row) {
 assert.equal(p.n,row.n);assert.equal(p.ts,row.ts);
 assert.deepEqual(p.counts,row.counts,'pool event type counts differ at '+row.n);
 assert(p.digest===row.digest,'transaction/topic digest differs at '+row.n);
}
const pkt=(dir,n)=>path.join(dir,n+'.meta.zst');
function unpack(dir,row){
 const p=JSON.parse(unzip(load(pkt(dir,row.n))));
 validate(p,row);
 return p;
}
function extract(index,xdrDir,dir,opts={}) {
 const rows=JSON.parse(load(index)).rows.filter(relevant);
 fs.mkdirSync(dir,{recursive:true,mode:0o700});
 assert(!(fs.statSync(dir).mode&0o077),'Private scratch directory required');
 let fresh=0, matched=0, missing=0,txs=0,bad=0;
 const t0=Date.now();
 for(const r of rows) {
   if(opts.parts && r.n%opts.parts!==opts.part) continue;
   const dest=pkt(dir,r.n),file=getName(xdrDir,r.n);
   if(!opts.verifyAgain && fs.existsSync(dest)) {matched++;continue;}
   if(!fs.existsSync(file)){missing++;continue}
   try {
    const p=packet(load(file),r.n);validate(p,r);
    const raw=zip(Buffer.from(JSON.stringify(p)));
    fs.writeFileSync(dest+'.part',raw,{mode:0o600});fs.renameSync(dest+'.part',dest);
    fresh++;txs+=p.txs.length;
    if(fresh%500===0) console.log({fresh,txs,seconds:Math.round((Date.now()-t0)/1000)});
   } catch(e) {
    bad++;
    if(bad<=4)console.error('Validation failed',r.n,e.message.replace(/\b[CG][A-Z2-7]{55}\b/g,'<redacted>').slice(0,200));
    if(bad>12)break;
   }
 }
 console.log({fresh,matched,missing,txs,bad});
 if(bad||(!opts.allowMissing&&missing))process.exitCode=1;
}
if(require.main===module){
 const [index,xdrDir,dir,...flags]=process.argv.slice(2);
 extract(index,xdrDir,dir,{allowMissing:flags.includes('--partial'),verifyAgain:flags.includes('--verify-again')});
}
module.exports={extract,packet,validate,pkt,unpack,isPool,success,eventCheck};
