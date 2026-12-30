'use strict';
// A single raw repay log, a reserve leg and the change in overall position
// are three different units. Keep all denominators explicit in the exports.
const {sum,fmt,assets,by,distinct,SCALE,shares,nz}=require('./config.cjs');
const {totals,group,people,quant,fixed,frac}=require('./table.cjs');
const {bands}=require('./measures.cjs');
const {iso,START,END}=require('./source.cjs');
const USD=SCALE*SCALE;
function reconcile(A){
 const paid=A.repayments.filter(x=>x.real);
 const raw=[],actions=[];
 for(const category of ['all',...bands]){
    const legs=A.legs.filter(l=>category==='all'||l.bucket===category);
    const recs=[...new Set(legs.map(l=>l.rec))];
    raw.push({category,raw_repay_events:legs.reduce((s,l)=>s+l.events,0),reserve_legs:legs.length,...totals(recs),
      reserve_to_zero:legs.filter(l=>l.assetCleared&&l.reduction).length,
      position_to_zero:recs.filter(x=>x.cleared&&x.real).length,
      with_same_asset_flash_legs:legs.filter(x=>x.mechanism==='same_position_asset').length,
      in_tx_with_flash_actions:recs.filter(x=>x.anyFlash).length});
    const g=A.repayments.filter(r=>category==='all'||r.classification===category);
    actions.push({category,...totals(g),raw_repay_events:g.reduce((n,r)=>n+r.repay.length,0),
      logs_for_old_debt:g.flatMap(r=>r.legs).filter(l=>l.reduction).reduce((n,l)=>n+l.events,0),
      logs_for_flash_leg:g.flatMap(r=>r.legs).filter(l=>l.bucket==='flash_no_reduction').reduce((n,l)=>n+l.events,0),
      flash_same_position:g.filter(x=>x.samePool).length,flash_elsewhere:g.filter(x=>x.anyFlash&&!x.samePool).length,
      cleared_one_reserve_only:g.filter(x=>x.has&&x.legs.some(l=>l.assetCleared&&l.reduction)).length});
 }
 const matrix=[];
 for(const key of ['full','partial','zero_zero','opened','unchanged','increased','rotation','unclassified']){
   const g=A.repayments.filter(x=>x.outcome===key);
   matrix.push({debt_result:key,...totals(g),
       actual_reductions:g.filter(x=>x.real).length,raw_repay_events:g.reduce((n,r)=>n+r.repay.length,0),
       pool_same_position:g.filter(x=>x.scope==='pool_same_position').length,
       pool_other_position:g.filter(x=>x.scope==='pool_other_position').length,
       external_marker_only:g.filter(x=>x.scope==='other_contract_in_tx').length,
       no_marker:g.filter(x=>!x.anyFlash).length,
       liquidation_participant:g.filter(x=>['liquidated','filler'].includes(x.liquidation)).length});
 }
 const byOrigin=[];
 for(const [code,g]of group(paid,x=>x.loan.origin)){
    byOrigin.push({episode_origin:code,...totals(g),episodes:distinct(g,x=>x.loan),full:g.filter(x=>x.cleared).length,
      partial:g.filter(x=>!x.cleared).length,flash_same_transaction:g.filter(x=>x.anyFlash).length,
      usd:fmt(sum(g,x=>x.paidUSD),14),...Object.fromEntries(assets.map((asset,i)=>[asset.toLowerCase(),fmt(sum(g.flatMap(x=>x.legs.filter(l=>l.i===i)),l=>l.amount))]))});
 }
 const flashMix=[];
 for(const [k,g] of group(paid.filter(x=>x.anyFlash),r=>[r.outcome,r.scope,r.loan.origin,r.flash.map(f=>assets[f.i]).join('+')||'external',r.legs.filter(l=>l.reduction).map(l=>l.asset).join('+')].join('|'))){
    const [result,flash_evidence,origin,flash_asset,debt_asset]=k.split('|');
    const one=new Set(g.flatMap(r=>r.legs.filter(l=>l.reduction).map(l=>l.i))).size===1;
    flashMix.push({result,flash_evidence,origin,flash_asset,debt_asset,...totals(g),repay_events:g.reduce((n,r)=>n+r.repay.length,0),
       swap_marker:g.filter(r=>r.t.otherOps.some(k=>/swap|exchange|trade/i.test(k))).length,
       repayment_tokens:one?fmt(sum(g.flatMap(r=>r.legs),l=>l.amount)):'',marked_usd:fmt(sum(g,r=>r.paidUSD),14)});
 }
 return {raw,actions,matrix,byOrigin,flashMix};
}
function robustness(A){
 const rows=[],ages=[],exposure=[];
 const paid=A.repayments.filter(x=>x.real);
 for(const [cohort,s]of Object.entries({pool:paid,USDC:paid.filter(x=>x.legs.some(l=>l.i===1&&l.reduction)),pair_G:paid.filter(x=>x.g&&x.pair)})){
   const full=s.filter(r=>r.cleared);
   const sets={all:full,from_borrow:full.filter(x=>x.plain),
     account_G:full.filter(x=>x.g),contract_C:full.filter(x=>!x.g),no_auction_history:full.filter(x=>!x.loan.hadAuction&&!x.loan.hadFiller),
     under_1_usd:full.filter(x=>x.priceOk&&x.paidUSD<USD),under_1_after_partial:full.filter(x=>x.priceOk&&x.paidUSD<USD&&x.repaidAfterPartial),
     under_1cent_after_partial:full.filter(x=>x.priceOk&&x.paidUSD<USD/100n&&x.repaidAfterPartial),
     same_ledger_separate_tx:full.filter(x=>x.n===x.loan.start.n),prior_ledger:full.filter(x=>x.n>x.loan.start.n),
     age_le_5m:full.filter(x=>x.age<=300),age_le_5m_at_least_1usd:full.filter(x=>x.age<=300&&x.priceOk&&x.paidUSD>=USD),
     age_gt_5m:full.filter(x=>x.age>300),age_gt_1h:full.filter(x=>x.age>3600),
     age_gt_24h:full.filter(x=>x.age>86400),age_gt_5m_at_least_1usd:full.filter(x=>x.age>300&&x.priceOk&&x.paidUSD>=USD),
     age_gt_1h_at_least_10usd:full.filter(x=>x.age>3600&&x.priceOk&&x.paidUSD>=10n*USD),
     age_gt_24h_at_least_100usd:full.filter(x=>x.age>86400&&x.priceOk&&x.paidUSD>=100n*USD),
     age_gt_5m_ge_1usd_G_clean:full.filter(x=>x.age>300&&x.priceOk&&x.paidUSD>=USD&&x.g&&x.plain&&!x.loan.hadAuction),
     staged_1h:full.filter(x=>x.staged),staged_1h_at_least_1usd:full.filter(x=>x.staged&&x.priceOk&&x.paidUSD>=USD)};
   for(const [filter,g] of Object.entries(sets)){
     const selected=g.filter(x=>x.priceOk),v=sum(selected,x=>x.paidUSD);
     const z=[...by(selected,x=>x.who).values()].map(gr=>sum(gr,x=>x.paidUSD));
     const w=g.filter(x=>x.observed[300]);
     rows.push({cohort,filter,...totals(g),percent_of_closures:frac(g.length,full.length),
        priced:selected.length,closing_usd:fmt(v,14),largest_position_pct_usd:frac(quant(z,1),v),
        closing_usdc:fmt(sum(g.flatMap(x=>x.legs.filter(l=>l.i===1)),l=>l.amount)),
        with_earlier_partial:g.filter(r=>r.repaidAfterPartial).length,
        same_tx:g.filter(x=>x.same).length,window_5m_eligible:w.length,same_or_after_5m:w.filter(x=>x.same||x.after[300]).length,
        median_seconds:quant(g.map(r=>r.age),.5)??'',after_user_liquidation:g.filter(x=>x.loan.hadAuction).length});
   }
   for(const [i,band]of ['0-5m','5m-1h','1h-1d','1d-7d','7d-30d','30d+'].entries()){
      const bounds=[-1,300,3600,86400,604800,2592000,Infinity];
      const g=full.filter(x=>x.age>bounds[i]&&x.age<=bounds[i+1]);
      ages.push({cohort,band_order:i+1,band,...totals(g),same_tx:g.filter(x=>x.same).length,
        under_1_usd:g.filter(x=>x.priceOk&&x.paidUSD<USD).length,closing_usd:fmt(sum(g.filter(x=>x.priceOk),x=>x.paidUSD),14)});
   }
   for(const [metric,g]of Object.entries({all:s,full,partial:s.filter(x=>!x.cleared)})){
     const v=[...by(g,x=>x.who).values()];
     const usd=group(g.filter(x=>x.priceOk),x=>x.who).map(([,q])=>sum(q,x=>x.paidUSD)).sort((a,b)=>a>b?-1:a<b?1:0);
     const usdTotal=sum(usd,x=>x),n=v.map(u=>u.length).sort((a,b)=>b-a);
     exposure.push({cohort,metric,...totals(g),largest_position_count:n[0]??0,top1_count_pct:frac(n[0],g.length),
      top3_count_pct:frac(n.slice(0,3).reduce((p,x)=>p+x,0),g.length),
      marked_usd:fmt(usdTotal,14),top1_usd_pct:frac(usd[0],usdTotal),top3_usd_pct:frac(sum(usd.slice(0,3),x=>x),usdTotal),
      marked_usd_ex_top1:fmt(usdTotal-(usd[0]||0n),14),unique_repeat:v.filter(q=>q.length>1).length});
   }
 }
 return {rows,ages,exposure};
}
function onset(A) {
 const t=A.raw.txs,first=k=>t.find(r=>r.events.some(e=>e.k===k));
 const status=A.status.find(s=>s.after<=1);
 const firstPre=first('borrow');
    const points=[['first_pool_event',A.raw.ix.rows[0]],['first_status',A.status[0]],['first_active',status],['first_borrow',firstPre],['backstop_distribute',{n:64793964,ts:Date.parse('2026-10-06T03:00:02Z')/1000}]];
 return points.map(([milestone,r])=>({milestone,ledger:r.n,utc:iso(r.ts),status_before:r.before??'',status_after:r.after??''}));
}
module.exports={reconcile,robustness,onset};
