'use strict';
// Historical reserve / collateral screen. No swap or wallet simulation.
const assert=require('node:assert/strict');
const {findLast,controls,snapTimes}=require('./prices.cjs');
const {SCALE:S,R,ceil,nz,assets,contracts,fmt,pair,by}=require('./config.cjs');
const {accrue,debt,supply,apy}=require('./rates.cjs');
const {iso,END}=require('./source.cjs');
const {relevant}=require('./archive.cjs');
// Pool.require_action_allowed applies status limits to borrow/auction
// cancellation and supply. Repay and withdraw_collateral remain allowed.
const repayStatus=s=>Number.isInteger(s)&&s>=0&&s<=5;
function lookup(A) {
 const history=A.raw.ix.rows,notRead=history.filter(r=>!relevant(r));
 const checks={uncertain:0,carried:0,observed:0,cash_observed:0,cash_unknown:0},need=new Set();
 const indexed=new Map(history.map(r=>[r.n,r]));
 const cashUpdates=A.raw.txs.filter(t=>t.cash.get(0)?.post);
 function cashAt(ts,n=Infinity,ord=Infinity) {
   const k=findLast(cashUpdates,t=>t.ts<ts||t.ts===ts&&(t.n<n||t.n===n&&t.ord<ord));
   const prev=cashUpdates[k],next=cashUpdates[k+1],before=next?.cash.get(0)?.pre;
   const mark=indexed.get(before?.modified);
   let cash;
   // Exact state at the target, bracketed by a certified last-modified pointer.
   if(before&&(next.n===n&&next.ord===ord||mark&&(mark.ts<ts||mark.ts===ts&&n===Infinity)))cash=before;
   else if(before&&prev&&before.modified===prev.n)cash=prev.cash.get(0).post;
   else if(mark&&!relevant(mark))need.add(mark.n);
   if(cash?.authorized){checks.cash_observed++;return cash.amount}
   checks.cash_unknown++;return null;
 }
 function at(i,ts,n=Infinity,ord=Infinity){
    const rows=A.reserves[i],idx=findLast(rows,r=>r.ts<ts || (r.ts===ts&&(r.n<n||r.n===n&&r.ord<ord)));
    const prev=rows[idx],next=rows[idx+1];
    // Reserve.accrue() sets displayed APRs from the stored state, before
    // projection. Balances and utilization are then taken after accrual.
    const project=r=>({...accrue(r,A.configs[i],A.cfg.bstop_rate,ts),quoted:apy(r,A.configs[i],A.cfg.bstop_rate)});
    if(next?.pre&&(next.n===n&&next.ord===ord || Number(next.pre.last_time)<ts || (Number(next.pre.last_time)===ts&&n===Infinity))){
      checks.observed++;return project(next.pre);
    }
    const last=findLast(notRead,r=>r.ts<ts || (r.ts===ts &&r.n<n));
    if(prev?.post && (last<0||notRead[last].n<prev.n)){
      checks.carried++;return project(prev.post);
    }
    if(!prev?.post)return null;
    // A non-debt supply operation might have updated this reserve. Follow the
    // last_time pointer from the next observed state instead of assuming continuity.
    if(next?.pre){
      const target=Number(next.pre.last_time);
      const ix=findLast(notRead,r=>r.ts<=target);
      if(ix>=0 && notRead[ix].ts===target)need.add(notRead[ix].n);
      else if(last>=0)need.add(notRead[last].n);
    }else if(last>=0)need.add(notRead[last].n);
    checks.uncertain++;return null;
 }
 return {at,cashAt,checks,need};
}
function constraint(p,x,u,px,pu,cX,cU,minimum,cash=null) {
 const b=p.collateral[0],d=p.liabilities[1];
 const cf=BigInt(cX.c_factor),lf=BigInt(cU.l_factor);
 const payoff=debt(u,d),coll=supply(x,b),cost=ceil(payoff*pu,px);
 const val=ceil(ceil(payoff*S,lf)*pu,S);
 function after(out) {
   const burn=ceil(out*R,x.b_rate);
   if(burn>b)return {valid:false,liquid:false,hf:0n,left:0n};
   const left=supply(x,b-burn),effective=left*cf/S*px/S;
   const hf=effective*S/val;
   const available=supply(x,x.b_supply-burn);
   const liquid=(cash==null||out<=cash)&&(debt(x)===0n||debt(x)*S<=available*(S-1n));
   return {valid:liquid&&hf>=10000100n&&effective>=minimum,liquid,hf,left,effective};
 }
 const before=after(0n),target=after(cost);
 let lo=0n,hi=coll;
 while(lo<hi){const mid=(lo+hi+1n)/2n;if(after(mid).valid)lo=mid;else hi=mid-1n}
 return {payoff,coll,cost,headroom:lo,shortfall:cost>lo?cost-lo:0n,hf:before.hf,
     healthy:before.valid,passes:target.valid,liquid:target.liquid,
     blocked:before.valid&&!target.valid&&target.liquid&&target.left>0n,
     cause:target.hf<10000100n?'health':'minimum'};
}
function addMarket(A,price){
 const B=lookup(A);
 const tested=[];
 const pub=new Map(A.raw.ix.rows.map(x=>[x.n,x]));
 const changes=by(A.changes,x=>x.who);
 const st=ts=>A.status.findLast(x=>x.ts<=ts)?.after;
 for(const a of A.repayments.filter(x=>x.real&&x.pair&&x.g)){
   const q=price(a.ts,a.n,a.ord);
   const x=B.at(0,a.ts,a.n,a.ord),u=B.at(1,a.ts,a.n,a.ord);
   a.priced=!!(q?.val[0]&&q?.val[1]);a.haveRes=!!(x&&u);
   const cash=B.cashAt(a.ts,a.n,a.ord);
   if(a.priced&&x&&u&&cash!=null) {
    const m=constraint(a.pre,x,u,q.val[0],q.val[1],A.configs[0],A.configs[1],A.cfg.min_collateral,cash);
    const valid=!a.inAuction&&A.configs[0].enabled&&A.configs[1].enabled&&repayStatus(a.status);
    const wallet=a.tf;
    const line=(!wallet||!wallet.authorized)?'unobserved':wallet.balance===0n&&wallet.free===0n?'zero':wallet.free>=m.payoff?'covers':'partial';
    const blocked=m.blocked&&valid;
    a.market={...m,blocked,valid,line,stamp:q.stamp,px:q.val[0],pu:q.val[1],x,u,cash};
   }
   a.history={};
   for(const [k,seconds] of [['m5',300],['h1',3600]]){
     const ts=a.ts-seconds;
     if(!a.loan||a.loan.start.ts>ts){a.history[k]={known:false,reason:'episode_not_open'};continue}
     const seq=changes.get(a.who),next=seq[findLast(seq,x=>x.ts<=ts)+1];
     const modified=pub.get(next?.t.positions.get(a.who)?.modified);
     if(!modified||modified.ts>ts){
       if(modified&&!relevant(modified))B.need.add(modified.n);
       a.history[k]={known:false,reason:'unverified_position'};continue;
     }
     if(!pair(next.pre)){a.history[k]={known:false,reason:'not_single_pair'};continue}
     const spot=price(ts),X=B.at(0,ts),U=B.at(1,ts);
     const cashAt=B.cashAt(ts);
     if(!spot?.val[0]||!spot?.val[1]||!X||!U||cashAt==null){a.history[k]={known:false,reason:'input_gap'};continue}
     const measure=constraint(next.pre,X,U,spot.val[0],spot.val[1],A.configs[0],A.configs[1],A.cfg.min_collateral,cashAt);
     const auc=A.raw.scoped.findLast(t=>t.ts<=ts&&t.auction.has(a.who))?.auction.get(a.who);
     const auction=!!auc?.post&&!auc.removed;
     a.history[k]={known:true,reason:'observed',status:st(ts),...measure,unchanged:next===a,cash:cashAt,px:spot.val[0],pu:spot.val[1],
        x:X,u:U,p:next.pre,
        blocked:measure.blocked&&!auction&&A.configs[0].enabled&&A.configs[1].enabled&&repayStatus(st(ts))};
   }
   tested.push(a);
 }
 const series=[];
 for(const h of controls){
   if(h+3600>(A.cutoff??Math.min(END,Date.now()/1000)))continue;
   for(let i=0;i<3;i++){
     const samples=[];
     for(let t=h;t<h+3600;t+=600){
       const r=B.at(i,t),p=price(t)?.val[i];
       if(!r||!p)continue;
       const s=Number(supply(r)*p)/1e14,d=Number(debt(r)*p)/1e14;
       samples.push({ts:t,...r.quoted,util:apy(r,A.configs[i],A.cfg.bstop_rate).util,supply:s,borrow:d,liquidity:s-d});
     }
     series.push({h:iso(h).slice(0,13),asset:assets[i],samples});
   }
 }
 const reference=snapTimes.map(ts=>({ts,prices:price(ts)?.val,res:assets.map((_,i)=>B.at(i,ts)),cash:B.cashAt(ts)}));
 return {A,B,tested,series,reference,price};
}
module.exports={lookup,constraint,addMarket,repayStatus};
