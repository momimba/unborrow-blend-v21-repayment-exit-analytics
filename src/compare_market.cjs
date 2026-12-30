'use strict';
// External rates and reserve reconstruction, always separated from the payment ledger.
const fs=require('node:fs'),path=require('node:path');
const assert=require('node:assert/strict');
const {iso,END,START}=require('./source.cjs');
const {avg,fixed,frac}=require('./table.cjs');
const {assets,fmt,sum,shares,pair,allZero,nz,contracts}=require('./config.cjs');
const {debt,supply,apy}=require('./rates.cjs');
const {deepDive,controls,snapTimes}=require('./prices.cjs');
const {constraint}=require('./market.cjs');
const {ids}=require('./lendwise.cjs');
function dataset(folder){
 const d=new Map(),h=new Map(),avail=JSON.parse(fs.readFileSync(path.join(folder,'availability.json'))).data;
 for(const f of fs.readdirSync(folder).filter(n=>n.endsWith('.json')&&!['products.json','availability.json'].includes(n))){
   const q=JSON.parse(fs.readFileSync(path.join(folder,f))).data;
   for(const [key,v]of Object.entries(q)){
     assert(v.pagination.countTotal===v.items.length);
     for(const r of v.items){
       const dir=key.startsWith('supply')?'supply':'borrow';
       const i=assets.indexOf(r.asset); assert(r.productId===ids(dir)[i]);
       const time=r.hour||r.date; const ts=Date.parse(time)/1000;
       if(ts>=END)continue;
       const map=r.hour?h:d,key2=[time.slice(0,r.hour?13:10),r.asset].join(' ');
       const row=map.get(key2)||{date:time.slice(0,r.hour?13:10),asset:r.asset,ts};
       assert(!row[dir],'Repeated Lendwise observation');row[dir]=r;
       map.set(key2,row);
     }
   }
 }
 const daily=[];
 for(let ts=Date.parse('2026-10-06')/1000;ts<END;ts+=86400)for(const [i,asset] of assets.entries()){
  const day=iso(ts).slice(0,10),r=d.get(day+' '+asset);
  const span=['borrow','supply'].every(dir=>avail[dir+i].some(x=>
       Date.parse(x.activatedAt)/1000<=ts&&(!x.deactivatedAt||Date.parse(x.deactivatedAt)/1000>=ts+86400)));
  const b=r?.borrow,s=r?.supply,m=b?.market;
  daily.push({day,asset,observed:b&&s?1:0,listing_entire_day:span?1:0,high_rate_filter:asset==='USDC'&&deepDive.includes(day)?1:0,
    borrow_base:b?.apy.base,borrow_net:b?.apy.net,borrow_rewards:b?.apy.rewards,
    supply_base:s?.apy.base,supply_net:s?.apy.net,supply_fees:s?.apy.fees,supply_rewards:s?.apy.rewards,
    utilization:m?.utilizationRate,supply_usd:m?.supplyAssetsUsd,borrow_usd:m?.borrowAssetsUsd,
    supply_minus_debt_usd:m?fixed(m.supplyAssetsUsd-m.borrowAssetsUsd,4):null});
 }
 const availability=[];
 for(const [id,v]of Object.entries(avail).sort()){
    for(const r of v)availability.push({asset:assets[Number(id.at(-1))],side:id.slice(0,-1),active_from_utc:r.activatedAt,inactive_from_utc:r.deactivatedAt,source:r.detectedBy});
 }
 return {d,h,daily,availability};
}
function marketCompare(M,folder){
 const {d,h,daily,availability}=dataset(folder),A=M.A;
 const checks=[];
 for(const y of M.series){
   const z=h.get(y.h+' '+y.asset),s=y.samples;
   const o=z?.borrow,p=z?.supply;
   const u=avg(s,x=>x.util),br=avg(s,x=>x.borrowApy),sr=avg(s,x=>x.supplyDaily);
   const v=avg(s,x=>x.liquidity);
   const b=o?.market,l=b?b.supplyAssetsUsd-b.borrowAssetsUsd:null;
   const lwSupply=p?p.apy.base-p.apy.fees:null;
   checks.push({hour_utc:y.h+':00:00Z',asset:y.asset,samples:s.length,lendwise_hour:z?1:0,
    local_util:fixed(u),lw_util:b?.utilizationRate,util_diff_bp:b&&u!=null?fixed((u-b.utilizationRate)*10000,4):'',
    local_borrow_apy:fixed(br,10),lw_base_borrow:o?.apy.base,borrow_diff_bp:o&&br!=null?fixed((br-o.apy.base)*10000,4):'',
    local_supply_apy:fixed(sr,10),blend_weekly_supply_apy:fixed(avg(s,x=>x.supplyApy),10),
    lw_post_fee_supply:fixed(lwSupply,10),supply_diff_bp:p&&sr!=null?fixed((sr-lwSupply)*10000,4):'',
    local_supply_usd:fixed(avg(s,x=>x.supply),4),lw_supply_usd:b?.supplyAssetsUsd,local_debt_usd:fixed(avg(s,x=>x.borrow),4),lw_debt_usd:b?.borrowAssetsUsd,
    local_liquidity_proxy_usd:fixed(v,4),lw_liquidity_proxy_usd:fixed(l,4),diff_liquidity_pct:l&&v!=null?fixed((v-l)/l*100,5):''});
 }
 const spikes=[];
 for(const day of deepDive){
    const t=Date.parse(day)/1e3,s=[];
    for(let i=0;i<144;i++){
     const q=M.B.at(1,t+600*i);
     if(q)s.push({...q.quoted,util:apy(q,A.configs[1],A.cfg.bstop_rate).util});
    }
    const b=d.get(day+' USDC')?.borrow;
    spikes.push({day,asset:'USDC',samples:s.length,above_95pct:s.filter(q=>q.util>.95).length,peak_util:Math.max(...s.map(x=>x.util)),
       local_mean_borrow_apy:fixed(avg(s,x=>x.borrowApy),10),lw_borrow_apy:b?.apy.base,local_util:fixed(avg(s,x=>x.util)),lw_util:b?.market.utilizationRate});
 }
 const references=M.reference.flatMap((s,ix)=>assets.map((asset,i)=>{
  const q=s.res[i];const rates=q?.quoted;
  return {ledger:[66172327,66197951][ix],ts:iso(s.ts),asset,d_supply:q?.d_supply,b_supply:q?.b_supply,d_rate:q?.d_rate,b_rate:q?.b_rate,
    outstanding:q?fmt(debt(q)):'',supply:q?fmt(supply(q)):'',util:q?apy(q,A.configs[i],A.cfg.bstop_rate).util:'',
    borrow_apy:rates?.borrowApy,supply_apy:rates?.supplyApy,supply_apy_daily:rates?.supplyDaily,price_usd:fmt(s.prices?.[i])};
 }));
 const periods=[],launch=[];
 if(A.raw.fullHistory){
   launch.push(...require('./launch_sample.cjs').sample(M,folder));
   const {counts,tokens}=require('./lendwise_control.cjs').coverage(folder,h);
   const first=A.status.find(t=>t.n===START).ts;
   for(const r of daily){
     const i=assets.indexOf(r.asset),start=Date.parse(r.day)/1000;
     if(start+86400>A.cutoff)continue;
     const pts=[];
     for(let t=start;t<start+86400;t+=600){
       if(t<first)continue;
       const q=M.B.at(i,t);
       if(q)pts.push({...q.quoted,util:apy(q,A.configs[i],A.cfg.bstop_rate).util,
          supplied:supply(q),borrowed:debt(q),available:supply(q)-debt(q)});
     }
     if(!pts.length)continue;
     const u=avg(pts,x=>x.util),br=avg(pts,x=>x.borrowApy),sr=avg(pts,x=>x.supplyDaily);
     const id=r.day+' '+r.asset,tm=tokens.get(id),clock=counts.get(id);
     const reason=pts.length!==144?'incomplete_local_day':!r.listing_entire_day?'listing_not_continuous':
       !r.observed?'missing_daily':clock?.supply!==24||clock?.borrow!==24?'incomplete_hourly':
       tm?.supplyAssets==null||tm?.borrowAssets==null?'missing_tokens':'paired';
     const comparable=reason==='paired';
     const diff=(a,b)=>comparable?fixed((a-b)*1e4,5):'';
     const meanValue=f=>Number(sum(pts,f))/pts.length/1e7;
     const v=meanValue(x=>x.available),external=tm?.supplyAssets!=null&&tm?.borrowAssets!=null?tm.supplyAssets-tm.borrowAssets:null;
     periods.push({day:r.day,asset:r.asset,local_points:pts.length,paired_full_day:comparable?1:0,comparison:reason,
       lw_supply_hours:r.day<'2026-10-09'?'':clock?.supply??0,lw_borrow_hours:r.day<'2026-10-09'?'':clock?.borrow??0,
       mean_util:fixed(u,10),mean_borrow_apy:fixed(br,10),mean_supply_apy:fixed(sr,10),
       blend_weekly_supply_apy:fixed(avg(pts,x=>x.supplyApy),10),
       mean_supply_tokens:fixed(meanValue(x=>x.supplied),7),mean_debt_tokens:fixed(meanValue(x=>x.borrowed),7),
       lw_supply_tokens:tm?.supplyAssets,lw_debt_tokens:tm?.borrowAssets,
       mean_supply_less_debt_tokens:fixed(v,7),lw_supply_less_debt_tokens:fixed(external,7),
       diff_liquidity_tokens:comparable&&external!=null?fixed(v-external,7):'',
       diff_liquidity_pct:comparable&&external?fixed(100*(v-external)/external,7):'',
       above_95pct:pts.filter(x=>x.util>.95).length,peak_util:fixed(Math.max(...pts.map(x=>x.util)),10),
       util_diff_bp:diff(u,r.utilization),borrow_diff_bp:diff(br,r.borrow_base),
       supply_diff_bp:diff(sr,r.supply_base-r.supply_fees)});
   }
 }
 return {daily,checks,spikes,references,availability,periods,launch};
}
function asOf(M) {
 const result=[];
 for(const c of M.A.checkpoints.slice(0,2)){
   const A=M.A,prior=A.changes.filter(x=>x.n<=c.n);
   const current=new Map(prior.map(x=>[x.who,x.post]));
   const s=M.reference[c.n===66172327?0:1];
   const p=[...current].filter(([w,p])=>shares(p,1)>0n);
   const single=p.filter(([w,p])=>w.startsWith('G')&&pair(p));
   const constrained=[];
   let healthy=0;
   for(const [w,pos]of single){
    if(!s.res[0]||!s.res[1]||!s.prices)continue;
    const m=constraint(pos,s.res[0],s.res[1],s.prices[0],s.prices[1],A.configs[0],A.configs[1],A.cfg.min_collateral,s.cash);
    if(m.healthy)healthy++;
    if(m.blocked)constrained.push(w);
   }
   // Follow the same open episode only, never a later re-borrow at this address.
   const subsequent=A.repayments.filter(x=>x.n>c.n&&x.real&&constrained.includes(x.who)&&x.loan?.start.n<=c.n);
   const ref=c.n===66172327;
   result.push({ledger:c.n,utc:iso(s.ts),reference_usdc_shares:ref?'232722438921834':'232724297639409',
     replay_usdc_shares:c.shares[1],reference_usdc_positions:ref?23:'',replay_usdc_positions:p.length,
     reference_pair_G:ref?10:'',last_observed_pair_G:single.length,healthy_last_observed:healthy,
     reference_constrained:6,model_constrained:constrained.length,xlm_pool_cash:fmt(s.cash),
     prior_screen_wallet_candidates:ref?4:3,prior_screen_wallet_debt_usdc:ref?'11075.8389237':'10513.1430018',
     later_paying_positions:new Set(subsequent.map(x=>x.who)).size,
     later_closing_positions:new Set(subsequent.filter(x=>x.cleared).map(x=>x.who)).size});
 }
 return result;
}
module.exports={marketCompare,asOf,dataset};
