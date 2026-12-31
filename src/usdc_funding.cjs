'use strict';
// Appendix A. All amounts stay in integer 10^-7 USDC until CSV formatting.
// Each row in memory is a USDC leg. Only distributions and totals leave this module.
const assert=require('node:assert/strict');
const {sum,fmt,distinct,by}=require('./config.cjs');
const {inspect}=require('./payment_evidence.cjs');
const {frac}=require('./table.cjs');
const WINDOW=300;
const windows=[60,180,WINDOW,600,3600];

function select(actions){
 const seen=new Set(),counts=new Map(),accounts=[];
 let events=0,reductions=0,usdc=0,contracts=0,offsets=0;
 for(const r of actions){
   assert(r.valid&&r.repay.length,'Unresolved repayment state');
   assert(!seen.has(r.id),'Duplicate transaction-position action');
   seen.add(r.id);events+=r.repay.length;
   counts.set(r.classification,(counts.get(r.classification)||0)+1);
   if(!r.real)continue;
   reductions++;
   const legs=r.legs.filter(l=>l.i===1&&l.reduction);
   if(!legs.length)continue;
   assert.equal(legs.length,1,'Duplicate USDC leg');
   const [l]=legs;
   assert(l.amount>0n,'Nonpositive reduction');
   usdc++;
   if(!r.g){assert(r.who.startsWith('C'),'Unknown position key');contracts++;continue}
   const x=inspect(l),direct=l.route==='position_address';
   assert(r.tf?.authorized&&x.observed&&x.balanced===true,'Unreconciled USDC payment');
   if(direct){
     assert(x.mode==='enough_no_prior_inflow'&&x.paid>0n&&x.paid<=r.tf.free,
       'Direct payment is not fully covered at transaction start');
   }else{
     assert(l.route==='same_asset_withdrawal_no_inbound'&&x.mode==='withdrawal_offset'&&x.paid===0n,
       'Unexpected account payment route');
     offsets++;
   }
   accounts.push({who:r.who,n:r.n,ord:r.ord,ts:r.ts,tf:r.tf,outcome:r.outcome,amount:l.amount,paid:x.paid,direct});
 }
 const flashes=counts.get('flash_no_reduction')||0,liquidations=counts.get('liquidation')||0;
 assert.equal(actions.length,reductions+flashes+liquidations,'Unexplained repayment exclusions');
 assert.equal(usdc,contracts+accounts.length);
 return {accounts,stages:{raw_repay_events:events,position_actions:actions.length,
   flash_returns_excluded:flashes,liquidations_excluded:liquidations,
   prior_debt_reductions:reductions,usdc_reductions:usdc,contract_legs_excluded:contracts,
   account_legs:accounts.length,withdrawal_offsets_excluded:offsets}};
}

function observation(row,change){
 const {pre,post,ts,tx}=change,tf=row.tf;
 assert(pre?.authorized&&post?.authorized&&tf.authorized,'Missing or unauthorized predecessor');
 assert(post.modified===tf.modified&&post.balance===tf.balance&&post.free===tf.free,
   'Previous write does not reconcile to the repayment snapshot');
 const dt=row.ts-ts;
 assert(tf.modified<row.n&&Number.isSafeInteger(dt)&&dt>0,'Expected a strictly earlier ledger');
 return {...row,dt,tx,freeBefore:pre.free,freeAfter:post.free,increase:post.balance-pre.balance};
}
function qualifies(r,seconds=WINDOW,threshold=r.amount){
 return r.direct&&r.dt>0&&r.dt<=seconds&&r.increase>0n&&r.freeBefore<threshold&&threshold<=r.freeAfter;
}
function disposition(r){
 if(r.dt>WINDOW)return 'outside_window';
 if(r.freeBefore>=r.amount)return 'already_sufficient';
 if(qualifies(r))return 'shortfall_covered';
 assert(r.increase===0n&&r.freeAfter>=r.amount,'Unexpected uncovered shortfall');
 return 'balance_neutral_release';
}
function cluster(rows,gap){
 // Group all payments, including non-matches. Adjacent gaps form a rolling chain.
 let groups=0,any=0,first=0;
 for(const same of by(rows,x=>x.who).values()){
   same.sort((a,b)=>a.ts-b.ts||a.n-b.n||a.ord-b.ord);
   let last=null,matched=false;
   for(const r of same){
     const start=last===null||r.ts-last>gap;
     if(start){groups++;matched=false}
     if(qualifies(r)){
       if(!matched)any++;
       if(start)first++;
       matched=true;
     }
     last=r.ts;
   }
 }
 return {group_gap_seconds:gap,funding_window_seconds:WINDOW,groups,
   groups_with_match:any,groups_starting_with_match:first};
}
function median(values){
 if(!values.length)return '';
 const a=values.sort((x,y)=>x<y?-1:x>y?1:0),i=Math.floor(a.length/2);
 const v=a[i],u=a[a.length-1-i];
 if(typeof v==='number')return (u+v)/2;
 // Keep an extra decimal when the two middle amounts differ by an odd number of units.
 return (u+v)%2n?fmt((u+v)*5n,8):fmt((u+v)/2n);
}
const paid=rows=>fmt(sum(rows,r=>r.amount));
const accounts=rows=>distinct(rows,r=>r.who);
const days=rows=>distinct(rows,r=>Math.floor(r.ts/86400));
const split=(rows,outcome)=>outcome==='all'?rows:rows.filter(r=>r.outcome===outcome);
function summarize(direct,outcome){
 const rows=split(direct,outcome),good=rows.filter(r=>qualifies(r));
 return {outcome,direct_repayments:rows.length,qualifying_repayments:good.length,
   qualifying_share_pct:frac(good.length,rows.length,1),direct_payment_usdc:paid(rows),
   qualifying_payment_usdc:paid(good),direct_accounts:accounts(rows),qualifying_accounts:accounts(good),
   direct_utc_dates:days(rows),qualifying_utc_dates:days(good),
   direct_median_usdc:median(rows.map(r=>r.amount)),qualifying_median_usdc:median(good.map(r=>r.amount)),
   qualifying_median_seconds:median(good.map(r=>r.dt)),zero_available_before:good.filter(r=>r.freeBefore===0n).length};
}
function aggregate(stages,rows){
 assert.equal(rows.length,stages.account_legs,'Unresolved account histories');
 const direct=rows.filter(r=>r.direct),matched=direct.filter(r=>qualifies(r));
 assert.equal(direct.length+stages.withdrawal_offsets_excluded,rows.length);
 assert(matched.every(r=>r.source),'Missing operation classification');
 const cases=by(direct,disposition);
 const funnel={...stages,direct_repayments:direct.length};
 for(const k of ['outside_window','already_sufficient','balance_neutral_release','shortfall_covered'])
   funnel[k]=cases.get(k)?.length||0;
 const tables={
   usdc_funding:['all','partial','full'].map(k=>summarize(direct,k)),
   usdc_funding_funnel:Object.entries(funnel).map(([stage,count])=>({stage,count})),
   usdc_funding_windows:windows.map(seconds=>{
     const good=direct.filter(r=>qualifies(r,seconds));
     return {window_seconds:seconds,direct_repayments:direct.length,
       modifications_in_window:direct.filter(r=>r.dt<=seconds).length,
       qualifying_repayments:good.length,qualifying_partial:split(good,'partial').length,
       qualifying_full:split(good,'full').length,qualifying_share_pct:frac(good.length,direct.length,1)};
   }),
   usdc_funding_sources:[...by(matched,r=>r.source)].sort(([a],[b])=>a<b?-1:a>b?1:0)
     .map(([source,group])=>({source,repayments:group.length})),
   usdc_funding_groups:[300,900,3600].map(gap=>cluster(direct,gap))
 };
 const gross=r=>qualifies(r,WINDOW,r.paid);
 const checks={window_seconds:WINDOW,reconciled_snapshots:rows.length,
   unresolved_snapshots:stages.account_legs-rows.length,
   distinct_preceding_transactions:distinct(matched,r=>r.tx),
   qualifying_payment_usdc:paid(matched),net_balance_increase_usdc:fmt(sum(matched,r=>r.increase)),
   shortfall_before_usdc:fmt(sum(matched,r=>r.amount-r.freeBefore)),
   increase_below_payment:matched.filter(r=>r.increase<r.amount).length,
   increase_below_shortfall:matched.filter(r=>r.increase<r.amount-r.freeBefore).length,
   gross_transfers_usdc:fmt(sum(matched,r=>r.paid)),gross_above_payment:matched.filter(r=>r.paid>r.amount).length,
   gross_threshold_matches:direct.filter(gross).length,
   gross_threshold_membership_changes:direct.filter(r=>gross(r)!==qualifies(r)).length,
   include_flat_balance:direct.filter(r=>r.dt<=WINDOW&&r.increase>=0n&&r.freeBefore<r.amount&&r.amount<=r.freeAfter).length,
   offset_usdc:paid(rows.filter(r=>!r.direct))};
 return {tables,checks};
}
module.exports={select,observation,qualifies,disposition,cluster,aggregate,median};
