'use strict';
// Lendwise already published these market aggregates. No BigQuery execution.
// Compare complete hour buckets [start, end), independent of live hourly averages.
const fs=require('node:fs'),path=require('node:path');
const assert=require('node:assert/strict');
const {ids}=require('./lendwise.cjs');
const {checksum}=require('./lendwise_control.cjs');
const {hash,iso,START}=require('./source.cjs');
const {assets,fmt}=require('./config.cjs');
const {apy,debt,supply}=require('./rates.cjs');
const {fixed}=require('./table.cjs');
function sample(M,folder){
 const b=fs.readFileSync(path.join(folder,'control','launch.csv'));
 assert.equal(hash(b),checksum);
 const lines=b.toString('utf8').trim().split(/\r?\n/);
 assert.equal(lines.shift(),'hour,product_id,kind,asset,apy_base,apy_fees,apy_net,supply_assets,borrow_assets,utilization');
 const matches=new Map(),res=[];
 for(const line of lines){
   const [stamp,id,side,asset,base,fees,net,s,b,u]=line.split(',');
   const t=Date.parse(stamp)/1000,i=assets.indexOf(asset);
   if(t<M.A.status.find(r=>r.n===START).ts)continue;
   assert.equal(ids(side)[i],id);
   const k=[stamp,i].join(' ');
   const v=matches.get(k)||{t,i,asset};
   assert(!v[side]);v[side]={net:Number(net),s:Number(s),b:Number(b),u:Number(u)};matches.set(k,v);
 }
 for(const v of matches.values()){
    const {t,i,asset,supply:s,borrow:b}=v;
    // n = 0 excludes any transaction exactly at the exclusive end.
    const r=M.B.at(i,t+3600,0,0);
    assert(r&&s&&b&&b.s===s.s&&b.u===s.u);
    const u=apy(r,M.A.configs[i],M.A.cfg.bstop_rate).util;
    const a=Number(supply(r))/1e7,d=Number(debt(r))/1e7;
    res.push({hour_utc:iso(t),asset,local_supply:fmt(supply(r)),lw_supply:b.s,local_debt:fmt(debt(r)),lw_debt:b.b,
      supply_diff:fixed(a-b.s,7),debt_diff:fixed(d-b.b,7),
      local_util:u,lw_util:b.u,util_diff_bp:fixed(10000*(u-b.u),7),
      local_borrow_apy:fixed(r.quoted.borrowApy,12),lw_borrow_apy:b.net,borrow_diff_bp:fixed(10000*(r.quoted.borrowApy-b.net),7),
      local_supply_apy:fixed(r.quoted.supplyDaily,12),lw_supply_apy:s.net,supply_diff_bp:fixed(10000*(r.quoted.supplyDaily-s.net),7)});
 }
 assert.equal(res.length,70*3);
 return res;
}
module.exports={sample};
