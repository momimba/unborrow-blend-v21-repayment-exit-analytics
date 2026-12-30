'use strict';
// Half-open time range. Prove the UTC boundary by two consecutive headers,
// even if the pool is idle for hours around midnight.
const fs=require('node:fs'),path=require('node:path');
const assert=require('node:assert/strict');
const {iso,rpc,END,START,read}=require('./source.cjs');
const {getName,download}=require('./archive.cjs');
const {packet}=require('./extract.cjs');
const ledger=async n=>{
  assert(Number.isSafeInteger(n)&&n>0);
  const a=JSON.parse(await read('https://horizon.stellar.org/ledgers/'+n));
  assert.equal(a.sequence,n);
  return {n,ts:Date.parse(a.closed_at)/1000,hh:a.hash};
};
async function bracket(utc,first,last,get) {
  assert(first.ts<utc && last.ts>=utc && first.n<last.n,'cutoff is outside the available history');
  while(first.n+1<last.n) {
    const near=first.n+Math.round((last.n-first.n)*(utc-first.ts)/(last.ts-first.ts));
    const n=Math.max(first.n+1,Math.min(last.n-1,near));
    const a=await get(n);
    assert(a.ts>first.ts&&a.ts<last.ts&&a.n===n);
    if(a.ts<utc)first=a;else last=a;
  }
  return [first,last];
}
async function boundary(work,knownLast=0,utc=END) {
 const file=path.join(work,'cut.json'),raw=path.join(work,'xdr');
 if(fs.existsSync(file)&&utc===END)knownLast=JSON.parse(fs.readFileSync(file)).last_ledger;
 const get=async n=>{
    const f=getName(raw,n);return fs.existsSync(f)?packet(fs.readFileSync(f),n):ledger(n);
 };
 let a,b;
 if(knownLast){a=await get(knownLast);b=await get(knownLast+1)}
 else {
   const h=await rpc('getHealth');
   const upper=h.latestLedgerCloseTime?{n:+h.latestLedger,ts:+h.latestLedgerCloseTime}:await get(+h.latestLedger);
   const lower=await get(START);
   [a,b]=await bracket(utc,lower,upper,get);
 }
 assert(a.ts<utc&&b.ts>=utc&&b.n===a.n+1);
 await download(raw,[a.n,b.n],2);
 const x=await get(a.n),y=await get(b.n);
 assert(x.ts===a.ts && y.ts===b.ts && x.hh===y.prev && (!a.hh||a.hh===x.hh)&&(!b.hh||b.hh===y.hh));
 const proof={complete:utc===END,exclusive:iso(utc),last_ledger:a.n,last_utc:iso(a.ts),next_ledger:b.n,next_utc:iso(b.ts),
     last_header:x.hh,next_header:y.hh,adjacent_hash_link:true};
 if(utc===END)fs.writeFileSync(file,JSON.stringify(proof));
 return proof;
}
function merge(parts,cut) {
 const rows=[],totals={};let prior=0,priorTs=0;
 const sources=[];
 for(const p of parts){
  assert(p.audit.floor===0&&prior===0||p.audit.floor===prior+1,'non-contiguous discovery intervals');
  assert.equal(p.audit.stale,0);assert.equal(p.audit.duplicates,0);
  assert.equal(p.audit.nonContract,0);
  assert.equal(p.audit.ledgers,p.rows.length);
  assert.equal(p.audit.events,p.rows.reduce((a,x)=>a+Object.values(x.counts).reduce((n,k)=>n+k,0),0));
  for(const r of p.rows){
    assert(r.n>prior&&r.ts>priorTs);
    prior=r.n;priorTs=r.ts;
    if(r.ts>=END)continue;
    assert(r.n<=cut.last_ledger);rows.push(r);
    for(const [k,v]of Object.entries(r.counts))totals[k]=(totals[k]||0)+v;
  }
  const {fetched,asOf,first,low,pages,stale,duplicates,nonContract,ledgers,events,floor,activeLedgers}=p.audit;
  sources.push({fetched,asOf,first,low,pages,stale,duplicates,nonContract,ledgers,events,floor,activeLedgers});
 }
 const recent=parts.at(-1).audit;
 assert(Date.parse(recent.asOf)>=END*1000,'Index is not at cutoff');
 assert.equal(parts[0].rows[0].n,64698893,'missing pool initialization');
 const nAll=parts.reduce((n,x)=>n+x.rows.length,0);
 if(recent.activeLedgers!=null)assert.equal(recent.activeLedgers,nAll,'stale aggregate or missing ledgers');
 assert(cut.complete&&cut.next_ledger===cut.last_ledger+1&&Date.parse(cut.next_utc)/1000>=END&&Date.parse(cut.last_utc)/1000<END);
 const audit={segments:sources,ledgers:rows.length,events:Object.values(totals).reduce((n,k)=>n+k,0),
              post_cutoff_ledgers:nAll-rows.length,first_utc:iso(rows[0].ts),last_event_utc:iso(rows.at(-1).ts)};
 return {audit,totals,rows};
}
if(require.main===module){
 const [work,command,...args]=process.argv.slice(2);
 if(command==='boundary')boundary(work,+args[0]||0).then(console.log).catch(e=>{console.error(e.message);process.exitCode=1;});
 else if(command==='merge'){
   const load=f=>JSON.parse(fs.readFileSync(path.join(work,f)));
   const ix=merge(args.map(load),load('cut.json'));
   fs.writeFileSync(path.join(work,'merged.json'),JSON.stringify(ix));console.log(ix.audit,ix.totals);
 }else throw Error('Expected boundary or merge');
}
module.exports={ledger,bracket,boundary,merge};
