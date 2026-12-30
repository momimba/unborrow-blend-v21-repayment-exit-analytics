'use strict';
// Extend the debt event replay to every remaining indexed pool ledger, including
// supply-only changes required to independently reconstruct the strict pair in SQL.
// Additional raw archives are processed as streams in memory and never exported.
const fs=require('node:fs'),path=require('node:path');
const assert=require('node:assert/strict');
const {setTimeout:pause}=require('node:timers/promises');
const {zstdCompressSync:zip}=require('node:zlib');
const {read,pathFor,END}=require('./source.cjs');
const {pkt,packet,validate}=require('./extract.cjs');
const {getName}=require('./archive.cjs');
async function complete(work,index='index.json',target='full.json',workers=4){
 const dir=path.join(work,'meta'),raw=path.join(work,'xdr'),input=path.join(work,index);
 fs.mkdirSync(dir,{mode:0o700,recursive:true});
 assert(!(fs.statSync(dir).mode&0o077),'Private work directory required');
 const ix=JSON.parse(fs.readFileSync(input));
 const todo=ix.rows.filter(r=>r.ts<END&&!fs.existsSync(pkt(dir,r.n)));
 let cursor=0,bytes=0,reused=0,done=0,txs=0;
 const t0=Date.now();
 async function workOne(){
  while(cursor<todo.length){
   const r=todo[cursor++],n=r.n,local=getName(raw,n),dest=pkt(dir,n);
   const reuse=fs.existsSync(local);
   const buf=reuse?fs.readFileSync(local):await read(pathFor(n));
   if(reuse)reused++;else bytes+=buf.length;
   const p=packet(buf,n);validate(p,r);
   fs.writeFileSync(dest+'.part',zip(Buffer.from(JSON.stringify(p))),{mode:0o600});
   fs.renameSync(dest+'.part',dest);
   done++;txs+=p.txs.length;
   if(done%1000===0)console.log({done,remaining:todo.length-done,reused,seconds:Math.round((Date.now()-t0)/1000)});
   if(!reuse)await pause(155);
  }
 }
 console.log('Unverified pool ledgers',todo.length);
 await Promise.all(Array.from({length:workers},workOne));
 for(const r of ix.rows.filter(r=>r.ts<END)){
  assert(fs.existsSync(pkt(dir,r.n)));r.extra=true;
 }
 fs.writeFileSync(path.join(work,target),JSON.stringify(ix));
 console.log({done,reused,bytes,txs,seconds:Math.round((Date.now()-t0)/1000)});
}
if(require.main===module)complete(...process.argv.slice(2)).catch(e=>{console.error(e.message.slice(0,200),e.stack?.split('\n')[1]);process.exitCode=1;});
module.exports={complete};
