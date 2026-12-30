'use strict';
const {A,fmt,sum,src,atoms}=require('./support.cjs');
const {summary,run}=require('./model.cjs');

function compare(data){
 const {metrics, sensitivities}=summary(data);
 const tests=[
  ['payment',0,300,0,502973,0],
  ['first_minute_book',0,60,0,502973,0],
  ['five_minutes_before',5,300,0,502973,0],
  ['headroom_90pct',0,300,1000,502973,0],
  ['headroom_80pct',0,300,2000,502973,0],
  ['guard_v21_high',0,300,0,2957751,0],
  ['guard_legacy',0,300,0,436238,0],
  ['later_sales_minus25',0,300,0,502973,-25],
  ['later_sales_plus25',0,300,0,502973,25]
 ];
 const checks=[];
 for(const [key,prior,dt,buffer,guard,late] of tests){
   const rows=data.map(x=>run(prior?{...x,...x.early}:x,dt,BigInt(guard),BigInt(buffer),true,BigInt(late)));
   const m=f=>fmt(sum(rows,f));
   const n=f=>rows.reduce((s,r)=>s+Number(f(r)),0);
   const q=r=>r.quote(0n);
   checks.push({scenario:key,minutes_earlier:prior,book_evidence_seconds:dt,headroom_holdback_bp:buffer,
    guard_net_per_position_xlm:fmt(guard),later_price_bp:late,owed_usdc:m(r=>r.a.due),starting_xlm:m(r=>r.a.coll),
    direct_input_xlm:m(r=>r.q.x),stage_sales:n(r=>r.st.steps),stage_lp_uses:n(r=>r.st.pools),stage_network_xlm:m(r=>r.fstage),
    self_net_xlm:m(r=>r.self),stage_net_xlm:m(r=>r.stageNet),guard_net_xlm:m(r=>q(r).net),guard_less_stage_xlm:m(r=>q(r).vsStaged),
    matches_stage:n(r=>q(r).canStage),matches_both:n(r=>q(r).canBoth)});
 }
 const dealer=sensitivities.map(q=>({cost_bp:q.k,relative_hedge_price_bp:q.h,extra_usdc:q.addUSDC,min_payout_xlm:q.payout,
  over_book_cost_bp:q.hedgeBps,over_oracle_bp:q.spread,borrower_net_xlm:q.net,over_stage_xlm:q.deltaStage,over_self_xlm:q.deltaSelf,
  matches_stage:q.stage,matches_both:q.both}));
 const a=checks[0],mid=dealer[0];
 A.equal(metrics.payment,a.owed_usdc);A.equal(metrics.guardProxy,a.guard_net_per_position_xlm);
 A.equal(metrics.staged,a.stage_net_xlm);A.equal(metrics.self,a.self_net_xlm);
 A.equal(mid.borrower_net_xlm,a.guard_net_xlm);
 A.equal(mid.over_stage_xlm,a.guard_less_stage_xlm);
 A.equal(metrics.payment,fmt(atoms(metrics.observed_incoming)-atoms(metrics.observed_excess)));
 A.equal(metrics.total_fee,fmt(atoms(metrics.repay_fee)+atoms(metrics.withdraw_fee)));
 A.equal(atoms(metrics.observed_net)+atoms(metrics.total_fee),atoms(metrics.actual_withdrawn));
 A.equal(metrics.three,2);A.equal(metrics.poolLegs,0);
 A.equal(metrics.bidInput,checks[1].direct_input_xlm);
 A.equal(metrics.staged,checks[1].stage_net_xlm);
 A.equal(metrics.self,checks[1].self_net_xlm);
 A.equal(atoms(mid.min_payout_xlm),atoms(metrics.bidInput)+atoms(metrics.s));
 for(const test of checks)A.equal(atoms(test.guard_net_xlm)-atoms(test.stage_net_xlm),atoms(test.guard_less_stage_xlm));
 for(const row of dealer){
   A.equal(atoms(row.borrower_net_xlm)-atoms(metrics.self),atoms(row.over_self_xlm));
   A.equal(atoms(row.borrower_net_xlm)-atoms(metrics.staged),atoms(row.over_stage_xlm));
   A(row.matches_both<=row.matches_stage&&row.matches_stage<=2);
 }
 return {metrics,checks,dealer};
}
function outputs(data){
 const {metrics,checks,dealer}=compare(data);
 function csv(rows){
  const keys=Object.keys(rows[0]);
  const values=rows.map(row=>keys.map(k=>row[k]));
  A(values.flat().every(x=>Number.isFinite(x)||typeof x==='string'&&/^[a-z0-9._-]+$/.test(x)));
  return [keys,...values].map(line=>line.join(',')).join('\n')+'\n';
 }
 return {'metrics.json':JSON.stringify(metrics,null,2)+'\n','scenarios.csv':csv(checks),'dealer.csv':csv(dealer)};
}
module.exports={compare,outputs};

