'use strict';
// A counterfactual feasibility check, never joined to on-chain movement counts.
// No order book, borrower funds, signatures, execution API or simulated transactions.
const assert=require('node:assert/strict');
const {constraint}=require('./market.cjs');
const {R,ceil,pair}=require('./config.cjs');
const {totals}=require('./table.cjs');
const {shortage}=require('./wallet.cjs');
function ladder(q,cX,cU,min,haircut=0,limit=12){
 assert(Number.isSafeInteger(haircut)&&haircut>=0&&haircut<10000);
 assert(pair(q.p)&&q.px>0n&&q.pu>0n&&q.cash!=null);
 let b=q.p.collateral[0],d=q.p.liabilities[1],cash=q.cash;
 const X={...q.x},U={...q.u};
 const bid=q.px*BigInt(10000-haircut),ask=q.pu*10000n;
 let steps=0;
 while(d>0n&&steps<limit){
   const p={liabilities:{1:d},collateral:{0:b},supply:{}};
   const v=constraint(p,X,U,q.px,q.pu,cX,cU,min,cash);
   if(!v.healthy)return {steps,reason:'invalid_state'};
   const target=ceil(v.payoff*ask,bid);
   const withdrawal=target<=v.headroom?target:v.headroom;
   const sold=withdrawal*bid/ask;
   const pay=sold>v.payoff?v.payoff:sold;
   const burnB=ceil(withdrawal*R,X.b_rate),burnD=pay*R/U.d_rate;
   if(!burnD||!burnB)return {steps,reason:'no_progress'};
   assert(burnB<=b&&withdrawal<=cash&&burnB<=X.b_supply&&d<=U.d_supply);
   b-=burnB;X.b_supply-=burnB;cash-=withdrawal;
   const retired=burnD>d?d:burnD;
   d-=retired;U.d_supply-=retired;
   steps++;
 }
 return {steps,reason:d===0n?'zero':'iteration_limit'};
}
function staged(M){
 const {A}=M,closed=M.tested.filter(a=>a.outcome==='full');
 const joint=a=>['m5','h1'].every(k=>shortage(a,k,0));
 const out=[];
 for(const [minutes_before,k]of [[5,'m5'],[60,'h1']]){
   const stable=closed.filter(a=>a.history[k].blocked&&a.history[k].unchanged);
   const groups=[['blocked_unchanged',stable],['short_both',stable.filter(joint)]];
   for(const [scope,records]of groups)for(const price_haircut_bps of [0,100,500]){
     const v=records.map(a=>ladder(a.history[k],A.configs[0],A.configs[1],A.cfg.min_collateral,price_haircut_bps));
     const ends=v.filter(r=>r.reason==='zero');
     assert(ends.every(r=>r.steps>1));
     out.push({scope,minutes_before,price_haircut_bps,...totals(records),zero_in_model:ends.length,
        two_sales:ends.filter(r=>r.steps===2).length,three_sales:ends.filter(r=>r.steps===3).length,
        four_to_twelve_sales:ends.filter(r=>r.steps>=4).length,
        no_progress:v.filter(r=>r.reason==='no_progress').length,invalid_state:v.filter(r=>r.reason==='invalid_state').length,
        limit_reached:v.filter(r=>r.reason==='iteration_limit').length});
   }
 }
 return out;
}
module.exports={ladder,staged};
