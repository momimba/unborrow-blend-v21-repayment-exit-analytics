'use strict';
const {group,totals,people,txCount,avg,frac,fixed,quant}=require('./table.cjs');
const {fmt,sum,assets,contracts,shares,allZero,pair,by,distinct,SCALE}=require('./config.cjs');
const {iso,START,END,count}=require('./source.cjs');
const {debt,supply}=require('./rates.cjs');
const sumU=s=>fmt(sum(s.flatMap(r=>r.legs.filter(l=>l.i===1)),l=>l.amount));
function screen(M) {
 const out=[],balance=[],paths=[],history=[];
 const {tested,A}=M;
 const base=A.repayments.filter(x=>x.real);
 for(const side of ['all','full','partial']){
   const select=r=>side==='all'||r.outcome===side;
   const s=tested.filter(select);
   const v=s.filter(r=>r.market?.blocked);
   const nested=[
    ['all_reserves',base.filter(select)],
    ['usdc_reduction',base.filter(r=>select(r)&&r.legs.some(l=>l.i===1&&l.reduction))],
    ['single_pair',base.filter(r=>select(r)&&r.pair)],
    ['single_pair_G',s],
    ['market_observed',s.filter(r=>r.market)],
    ['healthy_no_auction',s.filter(r=>r.market?.valid&&r.market.healthy)],
    ['constrained',v],
    ['constrained_line_zero_now',v.filter(r=>r.market.line==='zero')],
    ['constrained_line_below_payoff',v.filter(r=>['zero','partial'].includes(r.market.line))],
    ['joint_5m',s.filter(r=>r.history.m5.blocked&&r.balances.m5==='zero')],
    ['joint_60m',s.filter(r=>r.history.h1.blocked&&r.balances.h1==='zero')],
    ['joint_5m_and_60m',s.filter(r=>r.history.h1.blocked&&r.balances.h1==='zero'&&r.history.m5.blocked&&r.balances.m5==='zero')],
    ['joint_5m_and_same_or_after_5m',s.filter(r=>r.history.m5.blocked&&r.balances.m5==='zero'&&(r.sameX||r.after[300]))],
    ['partial_then_withdraw_then_close_1h',s.filter(r=>r.outcome==='full'&&r.staged)],
   ];
   for(const [stage,g] of nested)out.push({outcome:side,stage,...totals(g),prior_usdc:sumU(g),same_tx_xlm:g.filter(x=>x.sameX).length,
       before_5m:g.filter(x=>x.before5).length,after_5m:g.filter(x=>x.after[300]).length,
       any_observed_flash:g.filter(x=>x.anyFlash).length,with_filler_history:g.filter(x=>x.priorFiller).length});
   for(const [offset,key] of [[0,'immediate'],[5,'m5'],[60,'h1']]){
     const status=r=>!offset?r.market:r.history[key].known?r.history[key]:null;
     const m=s.filter(r=>status(r));
     const w=m.filter(r=>status(r).blocked);
     const both=w.filter(r=>r.balances[key]==='zero');
     const missing=s.filter(r=>r.balances[key]==='unknown');
     history.push({outcome:side,minutes_before:offset,actions:s.length,unique_positions:people(s),market_observed:m.length,
       episode_not_open:offset?s.filter(r=>r.history[key].reason==='episode_not_open').length:0,
       single_pair_changed:offset?s.filter(r=>r.history[key].reason==='not_single_pair').length:0,
       unknown:offset?s.filter(r=>['input_gap','unverified_position'].includes(r.history[key].reason)).length:s.length-m.length,
       unchanged_position:offset?m.filter(r=>r.history[key].unchanged).length:m.length,
       wallet_observed:s.length-missing.length,line_zero:s.filter(r=>r.balances[key]==='zero').length,
       line_partial:s.filter(r=>r.balances[key]==='partial').length,line_covers:s.filter(r=>r.balances[key]==='covers').length,
       no_authorized_line:s.filter(r=>['no_line','not_authorized'].includes(r.balances[key])).length,
       constrained:w.length,constrained_zero:both.length,constrained_zero_positions:people(both),
       constrained_zero_unchanged:offset?both.filter(r=>r.history[key].unchanged).length:both.length,
       joint_payment_usdc:sumU(both),joint_payoff_usdc:fmt(sum(both,r=>status(r).payoff)),joint_status_0:both.filter(r=>(offset?status(r).status:r.status)===0).length,
       joint_status_1:both.filter(r=>(offset?status(r).status:r.status)===1).length,
       joint_withdraw_same_or_after_5m:both.filter(r=>r.sameX||r.after[300]).length});
     for(const [state,g] of group(s,r=>r.balances[key]))balance.push({outcome:side,minutes_before:offset,wallet_usdc:state,...totals(g),
       constrained:g.filter(r=>status(r)?.blocked).length,market_known:g.filter(r=>status(r)).length,prior_usdc:sumU(g)});
   }
 }
 for(const [cohort,s]of Object.entries({pool:base,pair_G:tested,USDC:base.filter(x=>x.legs.some(l=>l.i===1&&l.reduction))})){
   const full=s.filter(x=>x.outcome==='full');
   for(const [action,g]of Object.entries({all:full,prior_partial:full.filter(x=>x.repaidAfterPartial),
      staged_pattern_1h:full.filter(x=>x.staged),same_tx:full.filter(x=>x.same),
      after_5m_no_same:full.filter(x=>!x.same&&x.after[300]),
      before_only_5m:full.filter(x=>!x.same&&!x.after[300]&&x.before5),
      none_in_5m:full.filter(x=>!x.near5),any_flash:full.filter(x=>x.anyFlash)}))
    paths.push({cohort,pattern:action,...totals(g),prior_usdc:sumU(g)});
 }
 return {out,balance,paths,history};
}
function cross(A){
 const rows=[];
 for(const [k,g] of group(A.legs,l=>[l.asset,l.bucket,l.rec.outcome,l.mechanism,l.rec.otherFlash?'yes':'no',l.rec.liquidation].join('|'))){
  const [asset,reserve_result,position_result,pool_or_tx_flash,external_flash_tx,liquidation_role]=k.split('|');
  rows.push({asset,reserve_result,position_result,pool_or_tx_flash,external_flash_tx,liquidation_role,repay_events:g.reduce((v,l)=>v+l.events,0),
    ...totals(g.map(x=>x.rec)),event_tokens:fmt(sum(g,l=>l.gross)),prior_payment_tokens:fmt(sum(g,l=>l.amount))});
 }
 const routes=[];
 for(const [k,g]of group(A.legs.filter(l=>l.reduction),l=>[l.asset,l.bucket,l.route].join('|'))){
  const [asset,outcome,observed_transfer]=k.split('|');
  routes.push({asset,outcome,observed_transfer,...totals(g.map(x=>x.rec)),prior_payment_tokens:fmt(sum(g,l=>l.amount)),with_any_flash:g.filter(l=>l.rec.anyFlash).length});
 }
 const flash=[];
 for(const [k,g]of group(A.flash,f=>[assets[f.i],f.rec.outcome,f.rec.repay.length?'yes':'no',f.rec.real?'yes':'no'].join('|'))){
  const [asset,debt_result,also_repay,prior_reduction]=k.split('|');
  const z=[...new Set(g.map(v=>v.rec))];
  flash.push({asset,debt_result,also_repay,prior_reduction,flash_events:g.length,...totals(z),issued_tokens:fmt(sum(g,f=>f.amount)),
     same_asset_repay_events:z.reduce((a,r)=>a+r.repay.filter(e=>assets[e.i]===asset).length,0)});
 }
 return {rows,routes,flash};
}
function liquidation(A){
 const auctions=[];
 for(const [kind,name] of [[0,'user_liquidation'],[1,'bad_debt'],[2,'interest']]){
    const all=A.raw.scoped.flatMap(t=>t.events.filter(e=>e.kind===kind).map(e=>({t,e})));
    const items=k=>all.filter(x=>x.e.k===k);const fill=items('fill_auction');
    auctions.push({kind,name,created:items('new_auction').length,deleted:items('delete_auction').length,
       fills:fill.length,fill_transactions:txCount(fill),unique_targets:distinct(fill,r=>r.e.who),unique_fillers:distinct(fill,r=>r.e.filler),
       fill_tx_with_repay:txCount(fill.filter(r=>r.t.events.some(e=>e.k==='repay'))),
       fill_tx_with_flash:txCount(fill.filter(r=>r.t.externalFlash.length||r.t.events.some(e=>e.k==='flash_loan'))),
       debtor_no_debt_after:kind===0?A.liquidations.filter(l=>l.a.cleared).length:''});
 }
 const bids=assets.map((asset,i)=>{
   const lots=A.liquidations.flatMap(z=>z.legs.filter(x=>x.i===i).map(x=>({...x,z})));
   return {asset,fills_with_asset:lots.length,liquidated_positions:distinct(lots,x=>x.z.a.who),debt_shares_raw:sum(lots,x=>x.shares),
    face_at_fill:fmt(sum(lots,x=>x.amount)),same_tx_repay_by_filler:lots.filter(x=>x.z.b.repay.some(e=>e.i===i)).length,
    collateral_shares_raw:sum(A.liquidations,l=>l.lot[contracts[i]]||0n)};
 });
 return {auctions,bids};
}
function episodes(A){
 const out=[];
 const sets={all:A.loans,borrow:A.loans.filter(x=>x.origin==='borrow'),borrow_no_filler:A.loans.filter(x=>x.origin==='borrow'&&!x.hadFiller),
     flash_remainder:A.loans.filter(x=>x.origin==='flash_remainder'),mixed:A.loans.filter(x=>x.origin==='mixed'),
     liquidation:A.loans.filter(x=>x.origin==='liquidation'),pair_G_at_open:A.loans.filter(x=>x.start.g&&pair(x.start.post))};
 for(const [scope,g]of Object.entries(sets)){
    const end=g.filter(ep=>ep.end?.real),d=end.map(ep=>ep.end.ts-ep.start.ts);
  out.push({scope,opened:g.length,unique_positions:people(g),closed_by_prior_payment:end.length,zero_other:g.filter(l=>l.end&&!l.end.real).length,
    still_open:g.filter(l=>!l.end).length,had_auction:g.filter(l=>l.hadAuction).length,received_liquidated_debt:g.filter(l=>l.hadFiller).length,
    repeated_draws:g.filter(l=>l.draws.length>1).length,closed_after_partial:end.filter(l=>l.payments.length>1).length,
    median_hours_among_payment_closes:fixed(quant(d,.5)/3600,3),p90_hours_among_payment_closes:fixed(quant(d,.90)/3600,3)});
 }
 return out;
}
function trend(A){
 const t=[];
 const day=86400;
 const monday=s=>Math.floor((s+3*day)/(7*day))*7*day-3*day;
 for(const type of ['month','week']){
   const key=s=>type==='month'?iso(s).slice(0,7):iso(monday(s)).slice(0,10);
   for(const [period,tx]of group(A.raw.scoped,x=>key(x.ts))){
    const s=A.repayments.filter(r=>key(r.ts)===period);
    const real=s.filter(r=>r.real),full=real.filter(r=>r.classification==='full'),partial=real.filter(r=>r.classification==='partial');
    const events=tx.flatMap(x=>x.events);
    t.push({grain:type,period,raw_repay_events:s.reduce((n,x)=>n+x.repay.length,0),positions_with_repay:people(s),position_actions:s.length,
     flash_loan_events:events.filter(e=>e.k==='flash_loan').length,
     liquidation_fills:events.filter(e=>e.k==='fill_auction'&&e.kind===0).length,
     reductions:real.length,full:full.length,partial:partial.length,unique_positions:people(real),
     full_same_tx_wd:full.filter(r=>r.same).length,full_any_flash:full.filter(r=>r.anyFlash).length,partial_any_flash:partial.filter(r=>r.anyFlash).length,
     usdc_paid:sumU(real),usdc_closed:sumU(full),pair_G_closed:full.filter(r=>r.pair&&r.g).length,unclassified:s.filter(r=>!r.valid).length,
     same_ledger_closures:full.filter(r=>r.age===0).length,
     small_closures:full.filter(r=>r.priceOk&&r.paidUSD<SCALE*SCALE).length,
     aged_over_5m_ge_1usd:full.filter(r=>r.age>300&&r.priceOk&&r.paidUSD>=SCALE*SCALE).length,
     payments_usd:fmt(sum(real.filter(r=>r.priceOk),r=>r.paidUSD),14),
     closures_usd:fmt(sum(full.filter(r=>r.priceOk),r=>r.paidUSD),14)});
   }
 }
 return t;
}
module.exports={screen,cross,liquidation,episodes,trend};
