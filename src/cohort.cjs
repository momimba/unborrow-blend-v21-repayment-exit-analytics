'use strict';
// A separate denominator: the first midnight at which a strict G pair is
// outstanding. Each position enters once, irrespective of future outcomes.
const assert=require('node:assert/strict');
const {END,iso}=require('./source.cjs');
const {pair,shares,allZero,sum,fmt,by}=require('./config.cjs');
const {frac,people}=require('./table.cjs');
const {landmarks}=require('./prices.cjs');
const {constraint,repayStatus}=require('./market.cjs');
const groups=['all','blocked','initial_withdrawal_possible','other','unknown'];
function follow(rows,cutoff=END){
 const out=[];
 assert.equal(rows.length,people(rows));
 for(const days of [1,7,30])for(const entry of groups){
   const pool=rows.filter(v=>entry==='all'||v.group===entry);
   // Window (entry, entry + days], fixed ex ante even for early payments.
   const g=pool.filter(x=>x.ts+days*86400<cutoff);
   let full=0,partialOnly=0,otherEnd=0,noPayment=0,flash=0,strict=0,liquidated=0,strictAfter=0,partialThenClose=0;
   for(const v of g){
     const isIn=p=>p&&p.ts>v.ts&&p.ts<=v.ts+days*86400;
     const ps=v.loan.payments.filter(isIn),last=v.loan.end,closed=isIn(last);
     const ever=ps.some(p=>p.outcome==='partial');
     if(ps.some(p=>p.anyFlash))flash++;
     if(v.auctions.some(isIn))liquidated++;
     if(closed&&last.real&&last.outcome==='full'){
       full++;if(ever)partialThenClose++;
       if(last.g&&last.pair){
          strict++;
          if(last.sameX||last.observed[300]&&last.after[300])strictAfter++;
       }
     }else if(closed)otherEnd++;
     else if(ever)partialOnly++;
     else noPayment++;
   }
   assert.equal(full+partialOnly+otherEnd+noPayment,g.length);
   out.push({horizon_days:days,entry,unique_positions:pool.length,eligible:g.length,censored:pool.length-g.length,
     full,partial_only:partialOnly,nonpayment_end:otherEnd,no_payment_open:noPayment,full_pct:frac(full,g.length),
     full_still_pair:strict,full_pair_with_visible_out_5m:strictAfter,full_after_partial:partialThenClose,
     ever_liquidated:liquidated,payment_with_flash:flash,admin_active_at_entry:g.filter(r=>r.status===0).length,
     active_at_entry:g.filter(r=>r.status===1).length});
 }
 return out;
}
function cohort(M,dates=landmarks){
 const {A,B,price}=M;
 assert(A.raw.fullHistory);
 let j=0,k=0;
 const current=new Map(),auctions=new Set(),first=new Map(),panels=[];
 const fills=by(A.liquidations,x=>x.a.loan);
 for(const ts of dates.filter(v=>v<A.cutoff)){
    while(j<A.changes.length&&A.changes[j].ts<=ts){
       const r=A.changes[j++];
       if(r.has)current.set(r.who,r);else current.delete(r.who);
    }
    while(k<A.raw.scoped.length&&A.raw.scoped[k].ts<=ts){
       for(const [w,v] of A.raw.scoped[k++].auction){
          if(v.post&&!v.removed)auctions.add(w);else if(v.removed)auctions.delete(w);
       }
    }
    const status=A.status.findLast(r=>r.ts<=ts)?.after;
    const px=price(ts),X=B.at(0,ts),U=B.at(1,ts),cash=B.cashAt(ts);
    const set=[...current.values()],pairs=set.filter(r=>r.g&&pair(r.post));
    let blocked=0,can=0,other=0,unknown=0,added=0;
    for(const a of pairs){
       assert(a.loan&&a.loan.start.ts<=ts&&(!a.loan.end||a.loan.end.ts>ts));
       const p=a.post;
       const m=px?.val[0]&&px?.val[1]&&X&&U&&cash!=null?
          constraint(p,X,U,px.val[0],px.val[1],A.configs[0],A.configs[1],A.cfg.min_collateral,cash):null;
       const ok=m?.healthy&&!auctions.has(a.who)&&A.configs[0].enabled&&A.configs[1].enabled&&repayStatus(status);
       let group;
       if(!m||!repayStatus(status)){group='unknown';unknown++}
       else if(ok&&m.blocked){group='blocked';blocked++}
       else if(ok&&m.passes){group='initial_withdrawal_possible';can++}
       else {group='other';other++}
       if(!first.has(a.who)){
          first.set(a.who,{ts,group,status,who:a.who,loan:a.loan,auctions:(fills.get(a.loan)||[]).map(x=>x.t)});added++;
       }
    }
    assert.equal(pairs.length,blocked+can+unknown+other);
    panels.push({day:iso(ts).slice(0,10),status,open_positions:current.size,usdc_positions:set.filter(a=>shares(a.post,1)>0n).length,
      strict_pair_G:pairs.length,blocked,initial_withdrawal_possible:can,other,unknown,new_positions:added});
 }
 return {panels,results:follow([...first.values()],A.cutoff)};
}
module.exports={cohort,follow};
