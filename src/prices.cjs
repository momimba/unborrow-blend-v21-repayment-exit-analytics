'use strict';
// Keep public oracle prices in scratch, separately from any transaction data.
const fs=require('node:fs'),path=require('node:path');
const assert=require('node:assert/strict');
const {priceAt}=require('./feed.cjs');
const {download}=require('./archive.cjs');
const {dates}=require('./lendwise.cjs');
const {iso,START,END}=require('./source.cjs');
const {SCALE}=require('./config.cjs');
const controls=dates.map(h=>Date.parse(h+':00:00Z')/1000);
const snapTimes=[1798153067,Date.parse('2026-12-26T10:33:34Z')/1e3];
const deepDive=['2026-10-22','2026-11-02','2026-12-03'];
// Midnight UTC after each day, sampled without conditioning on a future repayment.
const landmarks=Array.from({length:84},(_,j)=>Date.parse('2026-10-07T00:00:00Z')/1000+86400*j);
function findLast(a,ok){
 let l=-1,h=a.length;
 while(l+1<h){const mid=(l+h)>>1;if(ok(a[mid]))l=mid;else h=mid}
 return l;
}
function needed(A){
 const until=A.cutoff??Math.min(END,Date.now()/1000);
 const requests=[...snapTimes,...landmarks.filter(t=>t<=until)];
 for(const h of controls)for(let t=h-300;t<h+3600;t+=300)if(t<until)requests.push(t);
 for(const t of A.scoped || A.raw.scoped){
   if(t.events.some(e=>['borrow','fill_auction','new_auction'].includes(e.k)))requests.push(t.ts);
 }
 for(const r of A.repayments)if(r.had||r.real||!r.flash.length)requests.push(r.ts);
 for(const ep of A.loans)requests.push(ep.start.ts);
 for(const r of A.repayments)if(r.real&&r.g&&r.pair)requests.push(r.ts-300,r.ts-3600);
 return [...new Set(requests)];
}
function select(items,requests) {
 const want=new Set();
 for(const ts of requests){
   const k=findLast(items,r=>r.pub<=ts);
   if(k<0)continue;
   for(let j=k;j>=0&&j>=k-1;j--)want.add(items[j]);
   if(items[k].pub===ts&&items[k-2])want.add(items[k-2]);
 }
 return [...want].sort((a,b)=>a.n-b.n);
}
async function loadPrices(feedfile,cache,xdir,requests,{remote=false}={}){
 const feed=JSON.parse(fs.readFileSync(feedfile));
 const r=select(feed.items,requests);
 const saved=fs.existsSync(cache)?JSON.parse(fs.readFileSync(cache)):{};
 const pending=r.filter(x=>!saved[x.n]);
 if(remote)await download(xdir,pending.map(x=>x.n),3);
 if(pending.length){
   console.log('Oracle rounds required',r.length,'new',pending.length);
   for(const [i,x] of pending.entries()){
     const dat=priceAt(x,xdir);saved[x.n]=dat;
     if(i%200===199)fs.writeFileSync(cache,JSON.stringify(saved));
   }
   fs.writeFileSync(cache,JSON.stringify(saved));
 }
 return buildPrice(feed,saved);
}
function buildPrice(feed,saved) {
 const {items,settings}=feed;
 for(const [i,k] of ['XLM','USDC','EURC'].entries())assert.deepEqual(settings.assets[i].asset,['Other',k]);
 return (ts,n=Infinity,ord=Infinity)=>{
   const k=findLast(items,r=>r.pub<=ts && (r.n<n||r.n===n&&(saved[r.n]?.ord??Infinity)<ord));
   const a=saved[items[k]?.n],prev=saved[items[k-1]?.n];
   if(!a||ts-a.stamp>settings.maxAge||a.stamp>ts||!prev||prev.stamp>=a.stamp||a.stamp-prev.stamp>settings.maxAge)return null;
   const val=settings.assets.map((c,i)=>{
    const x=BigInt(a.prices[i]||0),y=BigInt(prev.prices[i]||0);
    if(!x||!y||(x>y?x-y:y-x)>y*BigInt(c.max_dev)/100n)return null;
    return x/SCALE;
   });
   return {val,stamp:a.stamp,pub:a.pub};
 };
}
if(require.main===module){
 const [work,file='index.json',mode='local']=process.argv.slice(2);
 const {decode}=require('./decode.cjs'),{timeline}=require('./classify.cjs');
 const partial=mode.includes('partial');
 const a=timeline(decode(path.join(work,file),path.join(work,'meta'),{partial}),{partial});
 if(!fs.existsSync(path.join(work,'cut.json')))a.cutoff=a.raw.ix.rows.at(-1).ts+1;
 const req=needed(a);
 loadPrices(path.join(work,'feed.json'),path.join(work,'prices.json'),path.join(work,'xdr'),req,{remote:mode.includes('remote')})
   .then(f=>console.log('Prices checked',req.length,'unavailable',req.filter(t=>!f(t)).length,'24 December',f(snapTimes[0])?.val))
   .catch(e=>{console.error(e.message,e.stack?.split('\n')[1]);process.exitCode=1});
}
module.exports={needed,loadPrices,buildPrice,findLast,controls,deepDive,snapTimes,select,landmarks};
