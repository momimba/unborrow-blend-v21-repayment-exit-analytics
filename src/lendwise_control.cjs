'use strict';
// Extra measurements only. No second APY/price query. Hour keys are retained only
// as aggregate counts in the outputs. The published sample was prepared by Lendwise.
const fs=require('node:fs'),path=require('node:path');
const assert=require('node:assert/strict');
const {setTimeout:pause}=require('node:timers/promises');
const {ids,dates,query}=require('./lendwise.cjs');
const {assets}=require('./config.cjs');
const {read,iso,hash,END,POOL}=require('./source.cjs');
const launch='https://raw.githubusercontent.com/lendwise-fi/lendwise/65072b13db1792eecf3ae5330cf4dbc8ec1cb4bd/docs/data/stellar-history/blend_v2.1-CBAKAZUEJBAFA2DCGBRS2WKJT3FNIMJBHTFL76AY7XMAVEINQNNIQWAO-hour-2026-09-09_2026-10-09.csv';
const checksum='00eeb9d3dbd73b92d89e8ca9011a7b597092dcf2929dad7ac1f624a9b75073bc';
const hourKey=t=>iso(t).slice(0,13);
const day=t=>iso(t).slice(0,10);
function missingRanges(tail){
 const omit=new Set(dates);
 const result=[];
 const to=tail?END:END-86400;
 for(let t=tail?END-86400:Date.parse('2026-10-09')/1e3;t<to;t+=3600){
    if(omit.has(hourKey(t)))continue;
    const prev=result.at(-1);
    if(!prev||prev.to!==t||prev.to-prev.from>=6*86400) result.push({from:t,to:t+3600});
    else prev.to+=3600;
 }
 return result;
}
const operation=(side,frequency,from,to,fields,products=ids(side))=>side+'Apy'+frequency+'(filters:{productIds:'+JSON.stringify(products)+',from:"'+from+'",to:"'+to+'",minTvlUsd:0,maxAbsNetApy:10000000},first:500,orderBy:time,orderDirection:asc){items{'+fields+'} pagination{countTotal}}';
async function collect(folder,tail=false){
 const dir=path.join(folder,'control');fs.mkdirSync(dir,{recursive:true,mode:0o700});
 const file=path.join(dir,'launch.csv');
 if(!fs.existsSync(file))fs.writeFileSync(file,await read(launch));
 assert.equal(hash(fs.readFileSync(file)),checksum);
 const run=async(k,body)=>{
   const response=await query('{'+body+'}');
   const obj={};
   for(const [side,v]of Object.entries(response)){
     assert(v.items.length===v.pagination.countTotal);
     obj[side]=v.items;
   }
   console.log(k,Object.values(obj).map(a=>a.length));await pause(1300);
   return obj;
 };
 const f=path.join(dir,tail?'daily_end.json':'daily.json');
 const from=tail?'2026-12-29':'2026-10-06',to=tail?from:'2026-12-28';
 let rows=fs.existsSync(f)?JSON.parse(fs.readFileSync(f)):[];
 if(!fs.existsSync(f)||tail&&rows.length<3){
    const products=ids('borrow').filter(id=>!tail||!rows.some(r=>r.productId===id));
    const q=operation('borrow','Daily',from,to,'date asset productId market{supplyAssets borrowAssets}',products);
    rows=rows.concat((await run('Daily reserves',q)).borrowApyDaily);
    const seen=new Set();
    for(const r of rows){
      const k=r.date+' '+r.asset;
      assert(!seen.has(k)&&ids('borrow')[assets.indexOf(r.asset)]===r.productId);seen.add(k);
    }
    fs.writeFileSync(f,JSON.stringify(rows));
 }
 for(const {from,to}of missingRanges(tail)){
   const fn=path.join(dir,'times_'+from+'_'+to+'.json');
   if(fs.existsSync(fn))continue;
   const body=['borrow','supply'].map(side=>operation(side,'Hourly',iso(from),iso(to-1),'hour asset')).join('\n');
   const obj=await run([iso(from),iso(to-1)].join(' '),body);
   for(const v of Object.values(obj)){
     const seen=new Set();
     for(const r of v){
       const t=Date.parse(r.hour)/1000,k=r.hour+' '+r.asset;
       assert(!seen.has(k)&&t>=from&&t<to&&assets.includes(r.asset)&&!dates.includes(hourKey(t)));seen.add(k);
     }
   }
   fs.writeFileSync(fn,JSON.stringify(obj));
 }
}
function coverage(folder,h){
 const dir=path.join(folder,'control'),counts=new Map(),tokens=new Map(),seen=new Set();
 function add(hour,asset,direction){
   const id=[hour.slice(0,13),asset,direction].join(' ');
   assert(!seen.has(id),'Duplicate hourly observation');seen.add(id);
   const k=[hour.slice(0,10),asset].join(' ');
   const c=counts.get(k)||{supply:0,borrow:0};
   c[direction]++;assert(c[direction]<=24);counts.set(k,c);
 }
 for(const r of h.values())for(const k of ['borrow','supply'])if(r[k])add(r.date,r.asset,k);
 for(const fn of fs.readdirSync(dir).filter(v=>v.endsWith('.json'))){
    const doc=JSON.parse(fs.readFileSync(path.join(dir,fn)));
    if(fn.startsWith('times_')){
      for(const [key,rows]of Object.entries(doc)){
        const d=key.startsWith('supply')?'supply':'borrow';
        for(const row of rows)add(row.hour,row.asset,d);
      }
    }else if(fn.startsWith('daily')){
      for(const row of doc){
        const id=row.date.slice(0,10)+' '+row.asset;
        assert(!tokens.has(id)&&ids('borrow')[assets.indexOf(row.asset)]===row.productId);
        tokens.set(id,row.market);
      }
    }
 }
 return {tokens,counts};
}
if(require.main===module)collect(process.argv[2],process.argv[3]==='--tail').catch(e=>{console.error(e.message.slice(0,300));process.exitCode=1;});
module.exports={coverage,missingRanges,launch,checksum,operation};
