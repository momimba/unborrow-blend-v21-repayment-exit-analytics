'use strict';
// Exact inclusive ledger windows from docs/market-fit/method.md.
const {people,txCount,frac,totals,group}=require('./table.cjs');
const {sum,fmt,nz,by,shares,assets,contracts,distinct}=require('./config.cjs');
const {POOL,START,END,iso,count}=require('./source.cjs');
const samples=[
 ['original',66003353,66093352,{repay_events:263,repay_transactions:263,unique_positions:13,xlm_withdrawals:58,matched_repay:11,matched_positions:4,matched_wd:13,pairs:14,before_only:4,after_only:5,both:2,same_tx:0}],
 ['previously_unknown',66003353,66079352,{repay_events:211}],
 ['known_suffix',66079353,66093352,{repay_events:52,flash_same:51,prior_reductions:1,pair_closes:0,xlm_withdrawals:0,matched_repay:0}],
 ['later_sample',66107952,66197951,{repay_events:71,unique_positions:11,flash_same:67,prior_reductions:4,prior_positions:3,pair_closes:1,xlm_withdrawals:13,matched_repay:3,matched_positions:2,same_tx:0}],
 ['activation_delta',START,64793963,{}]
];
function previous(A){
 const compare=[],replay=[];
 for(const [sample,from,to,expected] of samples) {
   const inRange=r=>r.n>=from&&r.n<=to;
   const us=A.legs.filter(l=>l.i===1&&inRange(l.rec));
   const used=us.map(l=>l.rec);
   const wd=A.withdrawals.filter(w=>w.i===0&&inRange(w.rec));
   const prior=us.filter(l=>l.reduction).map(l=>l.rec);
   const matched=new Set(),who=new Set(),pairs=[],matchedW=new Set();
   let beforeOnly=0,afterOnly=0,both=0,same=0;
   for(const r of used) {
     const hit=wd.filter(w=>r.who===w.rec.who&&Math.abs(r.ts-w.rec.ts)<=300);
     if(!hit.length)continue;
     matched.add(r.id);who.add(r.who);
     if(hit.some(w=>w.rec.t.id===r.t.id))same++;
     const before=hit.some(w=>w.rec.ts<r.ts),after=hit.some(w=>w.rec.ts>r.ts);
     if(before&&after)both++;else if(before)beforeOnly++;else if(after)afterOnly++;
     for(const w of hit){pairs.push(1);matchedW.add(w)}
   }
   const data={sample,first_ledger:from,last_ledger:to,repay_events:us.reduce((n,x)=>n+x.events,0),repay_transactions:txCount(used),unique_positions:people(used),
    flash_same:us.filter(l=>l.mechanism==='same_position_asset').length,
    flash_zero_zero:us.filter(l=>l.mechanism==='same_position_asset'&&!l.pre&&!l.post).length,
    prior_reductions:prior.length,prior_positions:people(prior),full:prior.filter(r=>r.classification==='full').length,
    partial:prior.filter(r=>r.classification==='partial').length,pair_closes:prior.filter(r=>r.pair&&r.classification==='full').length,
    prior_usdc:fmt(sum(us,l=>l.amount)),xlm_withdrawals:wd.length,matched_repay:matched.size,matched_positions:who.size,matched_wd:matchedW.size,
    pairs:pairs.length,before_only:beforeOnly,after_only:afterOnly,both,same_tx:same,
    all_asset_borrows:A.raw.scoped.filter(inRange).flatMap(t=>t.events).filter(e=>e.k==='borrow').length,
    all_asset_repay_events:A.repayments.filter(inRange).reduce((n,r)=>n+r.repay.length,0),
    all_asset_real:A.repayments.filter(r=>inRange(r)&&r.real).length};
   replay.push(data);
   for(const [k,v] of Object.entries(expected))compare.push({sample,metric:k,original:v,rerun:data[k],delta:data[k]-v});
 }
 return {replay,compare};
}
function flow(A) {
 const stats=assets.map(asset=>({asset,transactions:0,with_repay:0,mismatch:0,repay_mismatch:0,ledger_cash_tests:0,ledger_cash_mismatches:0}));
 for(const t of A.raw.scoped) for(let i=0;i<3;i++){
   const ev=t.events.filter(e=>e.i===i);
   const trade=t.transfers.filter(f=>f.i===i&&(f.to===POOL||f.from===POOL));
   const rewards=t.events.filter(e=>e.k==='fill_auction'&&e.kind===2);
   const extra=sum(rewards,e=>e.filled.lot[contracts[i]]||0n);
   if(!trade.length&&!ev.length&&!extra)continue;
   const expected=sum(ev,e=>['supply','supply_collateral','repay'].includes(e.k)?e.amount:-e.amount)-extra;
   const actual=sum(trade,f=>f.to===POOL?f.amount:-f.amount);
   const row=stats[i],p=ev.some(e=>e.k==='repay');
   row.transactions++;if(p)row.with_repay++;
   if(actual!==expected){row.mismatch++;if(p)row.repay_mismatch++}
   const c=t.cash.get(i);
   if(c||actual!==0n){
     row.ledger_cash_tests++;
     if(!c||!c.post||(!c.pre&&!c.created)||c.post.amount-(c.pre?.amount||0n)!==actual)row.ledger_cash_mismatches++;
   }
 }
 return stats;
}
function statuses(A){
 const rows=[];
 for(const [idx,s] of A.status.entries()){
  const next=A.status[idx+1],end=next?.ts||A.cutoff||END;
  const before=(a,b)=>a.n<b.n||a.n===b.n&&a.ord<b.ord;
  // Classify at the start of each transaction, preserving intra-ledger order.
  const inRange=r=>before(s,r)&&(!next||!before(next,r));
  const g=A.repayments.filter(inRange),real=g.filter(r=>r.real);
  if(!g.every(r=>r.status===s.after))throw Error('Pool status disagrees with XDR execution order');
  const pair=real.filter(r=>r.g&&r.pair);
  rows.push({ledger:s.n,at_utc:iso(s.ts),status_before:s.before,status_after:s.after,until_utc_exclusive:iso(end),
    repay_events:g.reduce((v,r)=>v+r.repay.length,0),net_payments:real.length,full:real.filter(r=>r.outcome==='full').length,
    partial:real.filter(r=>r.outcome==='partial').length,flash_loan_events:A.flash.filter(f=>inRange(f.rec)).length,
    positive_usdc_payments:real.filter(r=>r.legs.some(l=>l.i===1&&l.reduction)).length,
    pair_G_payments:pair.length,pair_G_full:pair.filter(r=>r.cleared).length,
    pair_G_full_constrained:pair.filter(r=>r.cleared&&r.market?.blocked).length});
 }
 return rows;
}
function eventProfile(A){
 const stats=new Map();
 for(const t of A.raw.txs){
   const day=iso(t.ts).slice(0,10),period=t.n<START?'pre':'scope';
   const seen=new Map(),types=new Set();
   for(const e of t.events){
     const kind=e.kind??'',status=e.k==='set_status'?e.data:'';
     const key=[day,period,e.k,kind,status].join('|');
     if(!stats.has(key))stats.set(key,{day,period,event_name:e.k,auction_type:kind,new_status:status,first_ledger:t.n,
        last_ledger:t.n,transactions:0,source_rows:0,distinct_xdr_in_tx:0,max_copies:0});
     const r=stats.get(key);
     const c=(seen.get(e.xid)||0)+1;seen.set(e.xid,c);
     r.source_rows++;r.last_ledger=t.n;
     if(c===1)r.distinct_xdr_in_tx++;
     if(!types.has(key))r.transactions++;
     types.add(key);r.max_copies=Math.max(r.max_copies,c);
   }
 }
 return [...stats.values()].sort((a,b)=>a.first_ledger-b.first_ledger||a.event_name.localeCompare(b.event_name,'en'));
}
module.exports={previous,flow,statuses,samples,eventProfile};
