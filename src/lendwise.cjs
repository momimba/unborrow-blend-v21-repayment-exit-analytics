'use strict';
// Anonymous aggregate-only GraphQL. Split queries into non-overlapping UTC dates.
const fs=require('node:fs'),path=require('node:path');
const assert=require('node:assert/strict');
const {setTimeout:pause}=require('node:timers/promises');
const {POOL,iso}=require('./source.cjs');
const {assets,contracts}=require('./config.cjs');
const URL='https://lendwise.fi/api/graphql';
const ids=direction=>contracts.map(c=>('blend:v2.1:stellar:pool:'+POOL+':'+c+':'+direction).toLowerCase());
const dates=['2026-10-06T02','2026-11-05T15','2026-12-24T22','2026-12-26T10','2026-12-29T23'];
const products='{ products(filters:{protocol:blend,chainId:-1},first:500){items{id asset{symbol}} pagination{countTotal} } }';
function series(direction,hour,from,to,productIds=ids(direction)) {
 return direction+(hour?'ApyHourly':'ApyDaily')+'(filters:{productIds:'+JSON.stringify(productIds)+',from:"'+from+'",to:"'+to+'",minTvlUsd:0,maxAbsNetApy:10000000},first:500,orderBy:time,orderDirection:asc){items{'+(hour?'hour':'date')+' productId asset apy{base net rewards fees}'+(direction==='borrow'?' market{supplyAssetsUsd borrowAssetsUsd utilizationRate}':'')+'} pagination{countTotal}}';
}
const availability='{'+['borrow','supply'].flatMap(d=>ids(d).map((id,i)=>d+i+': productAvailability(productId:"'+id+'"){activatedAt deactivatedAt detectedBy}')).join('\n')+'}';
const daily=(from,to)=>'{'+['borrow','supply'].map(d=>series(d,false,from,to)).join('\n')+'}';
const hourly=h=>'{'+['borrow','supply'].map(d=>series(d,true,h+':00:00Z',h+':59:59Z')).join('\n')+'}';
async function query(q){
 for(let a=0;a<5;a++){
   const r=await fetch(URL,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({query:q}),signal:AbortSignal.timeout(30000)});
   if(r.status===429 || r.status>=500){await pause(2000*2**a);continue}
   assert(r.ok,'Lendwise HTTP '+r.status);
   const v=await r.json();
   if(v.errors)throw Error(JSON.stringify(v.errors).slice(0,480));
   return v.data;
 }
 throw Error('Lendwise unavailable');
}
async function collect(folder,tail=false){
 fs.mkdirSync(folder,{mode:0o700,recursive:true});
 async function take(k,q){
   const f=path.join(folder,k+'.json');
   let partial=null;
   if(fs.existsSync(f)){
      const old=JSON.parse(fs.readFileSync(f)).data;
      if(!tail||Object.values(old).every(v=>v.items?.length===3))return old;
      if(Object.values(old).some(v=>v.items?.length)){
        partial=old;
        const h=k!=='daily_end',a=h?k+':00:00Z':'2026-12-29',b=h?k+':59:59Z':'2026-12-29';
        const ops=[];
        for(const [key,v]of Object.entries(old)){
          const d=key.startsWith('supply')?'supply':'borrow';
          const remain=ids(d).filter(id=>!v.items.some(r=>r.productId===id));
          if(remain.length)ops.push(series(d,h,a,b,remain));
        }
        q='{'+ops.join('\n')+'}';
      }
   }
   const obj=await query(q);const n=[];
   for(const [k,v] of Object.entries(obj)){
     if(v.items){
       assert.equal(v.items.length,v.pagination.countTotal);
       for(const r of v.items)if(r.productId)assert.equal(ids(k.startsWith('borrow')?'borrow':'supply')[assets.indexOf(r.asset)],r.productId);
       n.push(v.items.length);
     }
   }
   if(partial)for(const [key,v] of Object.entries(partial)){
      const items=[...v.items,...(obj[key]?.items||[])];
      assert.equal(new Set(items.map(x=>x.productId)).size,items.length);
      obj[key]={items,pagination:{countTotal:items.length}};
   }
   fs.writeFileSync(f,JSON.stringify({query:q,utc:new Date().toISOString(),data:obj}));
   console.log(k,n);await pause(1250);return obj;
 }
 if(!tail){
   const d=await take('products',products);
   for(const id of [...ids('borrow'),...ids('supply')])assert(d.products.items.some(t=>t.id===id));
   await take('availability',availability);
   await take('daily',daily('2026-10-06','2026-12-28'));
   for(const h of dates.slice(0,-1))await take(h,hourly(h));
 }else{
   await take('daily_end',daily('2026-12-29','2026-12-29'));
   await take(dates.at(-1),hourly(dates.at(-1)));
 }
}
if(require.main===module)collect(process.argv[2],process.argv[3]==='--tail').catch(e=>{console.error(e.message);process.exitCode=1});
module.exports={collect,dates,daily,hourly,ids,query,series};
