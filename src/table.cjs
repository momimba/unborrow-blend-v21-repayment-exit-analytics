'use strict';
const fs=require('node:fs'),path=require('node:path');
const assert=require('node:assert/strict');
const {by,sum,fmt,distinct}=require('./config.cjs');
const frac=(num,den,dp=4)=>den?Number((100*Number(num)/Number(den)).toFixed(dp)):'';
const fixed=(n,k=8)=>Number.isFinite(n)?Number(n.toFixed(k)):'';
const avg=(xs,f=x=>x)=>xs.length?xs.reduce((v,r)=>v+f(r),0)/xs.length:null;
const group=(xs,f)=>[...by(xs,f).entries()].sort(([a],[b])=>String(a).localeCompare(String(b),'en'));
const quant=(vals,p)=>[...vals].sort((a,b)=>a>b?1:a<b?-1:0)[Math.max(0,Math.ceil(vals.length*p)-1)];
function csv(file,rows){
 assert(rows.length,'empty '+path.basename(file));
 const fields=Object.keys(rows[0]);
 const encode=v=>{
   if(v==null)return '';
   assert(typeof v!=='object'&&!(typeof v==='number'&&!Number.isFinite(v)));
   let s=String(v);
   assert(!/(?:^|\W)[GCM][A-Z2-7]{55}(?:$|\W)/.test(s),'address in export');
   assert(!/[a-f0-9]{64}/i.test(s),'possible tx reference in export');
   return /[,\n\r"]/.test(s)?'"'+s.replaceAll('"','""')+'"':s;
 };
 const content=[fields.join(','),...rows.map(r=>{assert.deepEqual(Object.keys(r),fields);return fields.map(f=>encode(r[f])).join(',')})].join('\n')+'\n';
 fs.writeFileSync(file,content);
}
const txCount=r=>distinct(r,x=>x.t.id);
const people=r=>distinct(r,x=>x.who);
const totals=r=>({position_actions:r.length,transactions:txCount(r),unique_positions:people(r)});
function histogram(values){
 const labels=['0-10','10-100','100-500','500-1000','1000-5000','5000-10000','10000-100000','100000-1000000','1000000+'];
 const edges=[0,10,100,500,1000,5000,10000,100000,1000000].map(x=>BigInt(x)*10000000n);
 return labels.map((band,j)=>{
  const cells=values.filter(x=>x.v>=edges[j]&&(j+1===edges.length||x.v<edges[j+1]));
  return {band_order:j+1,band,count:cells.length,unique_positions:people(cells),volume:fmt(sum(cells,x=>x.v)),pct_count:frac(cells.length,values.length)};
 });
}
module.exports={csv,fixed,frac,avg,group,quant,totals,txCount,people,histogram};
