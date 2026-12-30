'use strict';
// Temporary byte-for-byte copies of public ledger files, in a private scratch directory.
// The cache is disposable. Nothing from this directory is included in the release.
const fs=require('node:fs');
const path=require('node:path');
const zlib=require('node:zlib');
const assert=require('node:assert/strict');
const {setTimeout:pause}=require('node:timers/promises');
const {read,pathFor,END,START}=require('./source.cjs');
const hours=new Set(require('./lendwise.cjs').dates.map(t=>Date.parse(t+':00:00Z')/3600000));
const related=row=>Object.keys(row.counts).some(k=>!['supply','withdraw','claim'].includes(k));
const relevant=row=>row.ts<END && (related(row)||hours.has(Math.floor(row.ts/3600))||row.extra);
function plan(file) {
 const all=JSON.parse(fs.readFileSync(file,'utf8')).rows;
 return [...new Set([...all.filter(relevant).map(x=>x.n),64793964])];
}
function getName(dir,n) {assert(Number.isInteger(n));return path.join(dir,n+'.xdr.zst');}
async function download(dir,seqs,workers=4) {
 fs.mkdirSync(dir,{recursive:true,mode:0o700});
 assert(!(fs.statSync(dir).mode&0o077),'Use a private scratch directory (0700)');
 const queue=[...new Set(seqs)].filter(n=>!fs.existsSync(getName(dir,n)));
 let ix=0,done=0,bytes=0;
 const t0=Date.now();
 async function worker() {
  while(ix<queue.length) {
    const n=queue[ix++],file=getName(dir,n);
    const raw=await read(pathFor(n));
    const b=zlib.zstdDecompressSync(raw);
    assert(b.readUInt32BE(0)===n && b.readUInt32BE(4)===n && b.readUInt32BE(8)===1);
    fs.writeFileSync(file+'.part',raw,{mode:0o600});
    fs.renameSync(file+'.part',file);bytes+=raw.length;done++;
    if(done%500===0)console.log('ledgers',done,queue.length,'MB',Math.round(bytes/1e6),'s',Math.round((Date.now()-t0)/1e3));
    await pause(120);
  }
 }
 console.log('Requested ledgers',seqs.length,'new',queue.length);
 await Promise.all(Array.from({length:workers},worker));
 console.log('Read',done,'ledgers',bytes,'bytes');
}
if(require.main===module) {
 const [index,dir,mode='all']=process.argv.slice(2);
 const rows=JSON.parse(fs.readFileSync(index,'utf8')).rows;
 const need=mode==='census'?[...rows.filter(r=>r.ts<END).map(r=>r.n),64793964]:plan(index);
 download(dir,need).catch(e=>{console.error(e.message);process.exitCode=1;});
}
module.exports={plan,related,relevant,getName,download};
