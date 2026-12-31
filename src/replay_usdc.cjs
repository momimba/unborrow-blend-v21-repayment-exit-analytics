'use strict';
// A separate archive replay for Appendix A. No oracle, borrower lookup, private
// input list or prior outcome table. The original 143-file baseline stays intact.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {parseArgs}=require('node:util');
const {execFileSync}=require('node:child_process');
const assert=require('node:assert/strict');
const {POOL,START,END,hash,iso}=require('./source.cjs');
const {getName,download}=require('./archive.cjs');
const {packet,unpack,pkt,validate}=require('./extract.cjs');
const {complete}=require('./complete.cjs');
const {decodeTx}=require('./decode.cjs');
const {classify}=require('./classify.cjs');
const {select,aggregate}=require('./usdc_funding.cjs');
const {histories}=require('./usdc_history.cjs');
const {csv}=require('./table.cjs');
const ROOT=path.resolve(__dirname,'..');
const read=f=>JSON.parse(fs.readFileSync(f,'utf8'));
// All pre-cutoff pool event ledgers from initialization, including non-repayments.
// This pins the event locator, never a list of selected borrowers or outcomes.
const LOCATOR='b3f8a8a2dd1f971bcd2dc0e433460bdd9300601b02d05a97b8a7c8b5bf03e421';
function fingerprint(rows){
 return hash(rows.map(r=>JSON.stringify([r.n,r.ts,Object.entries(r.counts).sort(),r.digest])).join('\n'));
}
function locate(ix,coverage){
 const rows=ix.rows.filter(r=>r.ts<END);
 assert(!ix.audit?.duplicates&&!ix.audit?.nonContract,'Invalid locator audit');
 assert(rows.length===coverage.ledgers_checked&&fingerprint(rows)===LOCATOR,
   'Pool index differs from the frozen window. Check coverage before continuing.');
 if(ix.audit?.stale)console.log('Stale page flag. All pre-cutoff locator rows match the frozen fingerprint.');
 return rows.filter(r=>r.n>=START&&r.counts.repay>0);
}
async function boundaries(dir,coverage,remote){
 const c=coverage.cut,ns=[START,c.last_ledger,c.next_ledger];
 if(remote)await download(dir,ns);
 const [first,end,next]=ns.map(n=>packet(fs.readFileSync(getName(dir,n)),n));
 assert(iso(first.ts)===coverage.activation_utc&&c.complete&&c.exclusive===iso(END));
 assert(end.n+1===next.n&&end.hh===next.prev&&end.ts<END&&next.ts>=END);
 assert(end.hh===c.last_header&&next.hh===c.next_header,'Different UTC boundary');
 return {first_ledger:first.n,first_utc:iso(first.ts),last_ledger:end.n,last_utc:iso(end.ts)};
}
function actionsFromPackets(rows,work){
 const dir=path.join(work,'meta'),raw=path.join(work,'xdr'),actions=[],proof=[],metadata=[],ids=new Set();
 let last;
 for(const r of rows){
   // A saved standard replay has compressed metadata. A raw archive cache also works.
   const p=fs.existsSync(pkt(dir,r.n))?unpack(dir,r):packet(fs.readFileSync(getName(raw,r.n)),r.n);
   validate(p,r);
   if(last&&last.n+1===p.n)assert(last.hh===p.prev,'Adjacent headers do not link');
   last=p;
   const topics=[];let prior=-1;
   for(const [ord,blob] of p.txs){
     assert(Number.isSafeInteger(ord)&&ord>prior,'Invalid transaction application order');prior=ord;
     const t=decodeTx(p,ord,blob);
     assert(!ids.has(t.id),'Duplicate transaction');ids.add(t.id);
     for(const e of t.events)topics.push(t.id+':'+e.k);
     const positions=new Set(t.events.filter(e=>e.k==='repay').map(e=>e.who));
     if(positions.size)metadata.push(p.n+':'+ord+':'+hash(Buffer.from(blob,'base64')));
     for(const who of positions)actions.push(classify(t,who));
   }
   assert(hash(topics.sort().join('\n'))===r.digest,'XDR event inventory mismatch');
   proof.push(p.n+':'+p.hh+':'+p.digest);
 }
 return {actions,commitment:hash(proof.join('\n')),metaProof:hash(metadata.join('\n'))};
}
async function replay(work,remote){
 const dir=path.join(work,'xdr'),coverage=read(path.join(ROOT,'checks/coverage.json'));
 const boundary=await boundaries(dir,coverage,remote);
 // Prefer the merged, cutoff-bounded version in an existing full-study cache.
 let index=['merged.json','full.json','index.json'].map(f=>path.join(work,f)).find(f=>fs.existsSync(f));
 if(!index){
   assert(remote,'Missing index. Run --network first.');
   index=path.join(work,'index.json');
   execFileSync(process.execPath,[path.join(__dirname,'index.cjs'),index],{stdio:'inherit'});
 }
 const rows=locate(read(index),coverage);
 console.log('Repayment ledgers',rows.length);
 if(remote){
   const file='appendix-index.json';
   fs.writeFileSync(path.join(work,file),JSON.stringify({rows}),{mode:0o600});
   await complete(work,file,'appendix-ready.json');
 }
 const {actions,commitment,metaProof}=actionsFromPackets(rows,work);
 const {accounts,stages}=select(actions);
 assert.equal(stages.raw_repay_events,coverage.xdr_repay_count,'Missing repayment events');
 const linked=await histories(accounts,dir,remote);
 const result=aggregate(stages,linked.rows);
 result.checks={network:'Stellar Mainnet',pool:POOL,asset:'USDC',asset_decimals:7,...boundary,
   pool_event_ledgers:coverage.ledgers_checked,locator_sha256:LOCATOR,
   repayment_ledgers:rows.length,repayment_proof_sha256:commitment,repayment_metadata_sha256:metaProof,
   ...linked.proof,...result.checks};
 return result;
}
function write(out,result){
 fs.mkdirSync(out,{mode:0o700});
 for(const [name,rows] of Object.entries(result.tables))csv(path.join(out,name+'.csv'),rows);
 fs.writeFileSync(path.join(out,'checks.json'),JSON.stringify(result.checks,null,2)+'\n');
}
function outside(name){
 const target=path.resolve(name);
 const p=fs.existsSync(target)?fs.realpathSync(target):path.join(fs.realpathSync(path.dirname(target)),path.basename(target));
 assert(p!==ROOT&&!p.startsWith(ROOT+path.sep),'Choose a directory outside the project');
 return p;
}
async function main(){
 const {values:v}=parseArgs({options:{network:{type:'boolean'},cached:{type:'boolean'},
    scratch:{type:'string'},out:{type:'string'}}});
 assert(v.out&&Boolean(v.network)!==Boolean(v.cached)&&(!v.cached||v.scratch),
   'node src/replay_usdc.cjs (--network | --cached) [--scratch PRIVATE_DIR] --out NEW_DIR');
 process.umask(0o077);
 const out=outside(v.out);
 assert(!fs.existsSync(out),'Choose a new output directory');
 const work=v.scratch?outside(v.scratch):fs.mkdtempSync(path.join(os.tmpdir(),'appendix-a-'));
 try{
   assert(out!==work&&!out.startsWith(work+path.sep),'Separate the export and private cache');
   if(!fs.existsSync(work)&&v.network)fs.mkdirSync(work,{mode:0o700});
   assert(!(fs.statSync(work).mode&0o077),'Use a private cache directory (0700)');
   if(v.network){
     const marker=path.join(work,'.appendix-a-work');
     assert(fs.readdirSync(work).length===0||fs.existsSync(marker)||
       fs.existsSync(path.join(work,'.blend-research-work')),'Use an empty or recognized private cache');
     fs.closeSync(fs.openSync(marker,'a',0o600));
   }
   const result=await replay(work,Boolean(v.network));
   write(out,result);
   const a=result.tables.usdc_funding[0];
   console.log('Appendix A:',a.qualifying_repayments,'of',a.direct_repayments,'direct USDC repayments');
 }finally{
   if(!v.scratch)fs.rmSync(work,{recursive:true,force:true});
 }
}
if(require.main===module)main().catch(e=>{
 // Do not leak IDs from SDK errors or assertions.
 console.error(e.message.replace(/\b[CGM][A-Z2-7]{55,68}\b|\b[0-9a-f]{64}\b/gi,'[redacted]').slice(0,200));
 process.exitCode=1;
});
module.exports={fingerprint,locate,actionsFromPackets,replay,write};
