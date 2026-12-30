'use strict';
const {END,START,iso,POOL,count}=require('./source.cjs');
const {SCALE,assets,fmt,sum,by,distinct,shares,nz,pair}=require('./config.cjs');
const {csv,frac,fixed,group,quant,totals,txCount,people,histogram}=require('./table.cjs');
const {debt}=require('./rates.cjs');
const assert=require('node:assert/strict');
const bands=['full','partial','flash_no_reduction','liquidation','other_zero_zero','other_no_reduction','rotation','mixed_transfer','unclassified'];
const bin=(a,b)=>a.t.n-b.t.n||a.t.ord-b.t.ord;
function attach(A,price,end=END) {
 A.cutoff=end;
 const changes=by(A.changes,x=>x.who);
 const wdBy=by(A.withdrawals,x=>x.rec.who);
 const ws=[300,3600,86400];
 for(const r of A.repayments){
   const initial=nz(r.pre?.collateral||{}).map(Number);
   const other=(wdBy.get(r.who)||[]).filter(f=>initial.includes(f.i));
   const seq=changes.get(r.who)||[];
   const reopen=seq.find(q=>bin(q,r)>0&&(r.cleared?q.has:q.loan!==r.loan||q.repay.length||q.borrow.length||q.liquidation!=='none'));
   const same=other.filter(f=>f.rec.id===r.id);
   r.same=same.length>0;
   r.sameNet=same.some(f=>(r.pre.collateral[f.i]||0n)>(r.post.collateral[f.i]||0n));
   r.sameAll=r.same&&nz(r.post?.collateral||{}).length===0;
   r.sameX=same.some(f=>f.i===0);
   r.after={};r.observed={};
   for(const w of ws) {
     r.observed[w]=r.ts+w<end;
     r.after[w]=other.some(f=>bin(f.rec,r)>0&&f.rec.ts<=r.ts+w&&(!reopen||bin(f.rec,reopen)<0)&&
        (r.post.collateral[f.i]||0n)>0n && (f.rec.pre.collateral[f.i]||0n)>(f.rec.post.collateral[f.i]||0n) &&
        !seq.some(q=>bin(q,r)>=0&&bin(q,f.rec)<=0&&q.t.events.some(e=>e.k==='supply_collateral'&&e.who===r.who&&e.i===f.i&&e.amount>0n)));
   }
   r.before5=other.some(f=>bin(f.rec,r)<0&&f.rec.ts>=r.ts-300&&f.rec.loan===r.loan);
   r.near5=other.some(f=>Math.abs(f.rec.ts-r.ts)<=300);
   r.repaidAfterPartial=r.loan?.payments.some(q=>q!==r&&bin(q,r)<0&&q.outcome==='partial')||false;
   r.staged=r.loan?.payments.some(q=>q!==r&&bin(q,r)<0&&q.outcome==='partial'&&q.ts>=r.ts-3600&&
     other.some(f=>bin(f.rec,q)>=0&&bin(f.rec,r)<0))||false;
   r.samePool=r.flash.length>0;
   r.plain=r.loan?.origin==='borrow' && !r.priorFiller;
   r.age=r.loan?r.ts-r.loan.start.ts:null;
   r.paidUSD=0n;r.priceOk=true;
   const q=price(r.ts,r.n,r.ord);
   for(const l of r.legs.filter(x=>x.reduction)){
     if(q?.val[l.i]){l.usd=l.amount*q.val[l.i];r.paidUSD+=l.usd}
     else r.priceOk=false;
   }
 }
}
function mechanismRows(A) {
 const output=[];
 for(const [a,v] of [['pool',A.repayments],['USDC',A.repayments.filter(x=>x.repay.some(e=>e.i===1))],['pair_G',A.repayments.filter(x=>x.pair&&x.g)]]){
  for(const [key,g] of group(v,x=>[x.outcome,x.scope,x.liquidation,x.classification].join('|'))){
    const [debt_result,flash_evidence,auction_role,payment_result]=key.split('|');
    output.push({scope:a,debt_result,flash_evidence,auction_role,payment_result,...totals(g),
      raw_repay_events:g.reduce((n,x)=>n+x.repay.filter(e=>a!=='USDC'||e.i===1).length,0)});
  }
 }
 return output;
}
function amountRows(A) {
 const output=[];
 for(const [i,asset] of assets.entries()){
  const all=A.legs.filter(l=>l.i===i);
  for(const name of ['raw',...bands,'real','real_borrow_origin','real_pair_G']){
   const g=all.filter(l=>name==='raw'||name===l.bucket||name==='real'&&l.reduction||
        name==='real_borrow_origin'&&l.reduction&&l.rec.plain||name==='real_pair_G'&&l.reduction&&l.rec.g&&l.rec.pair);
   const actions=g.map(x=>x.rec);
   const priced=g.filter(x=>x.usd!=null);
   output.push({asset,category:name,repay_events:g.reduce((n,l)=>n+l.events,0),...totals(actions),
     event_tokens:fmt(sum(g,l=>l.gross)),prior_payment_tokens:fmt(sum(g,l=>l.amount)),
     debt_decrease_tokens:fmt(sum(g.filter(l=>l.reduction),l=>l.netRetired)),mixed_amount_legs:g.filter(l=>l.reduction&&!l.exact).length,
     priced_legs:priced.length,prior_payment_usd:fmt(sum(priced,l=>l.usd),14),same_position_flash:actions.filter(r=>r.samePool).length,
     any_flash_tx:actions.filter(r=>r.anyFlash).length,reserve_cleared:g.filter(l=>l.reduction&&l.assetCleared).length,
     all_debts_cleared:g.filter(l=>l.reduction&&l.rec.classification==='full').length});
  }
 }
 return output;
}
function coverage(A){
 const out=[];
 const groups=by(A.raw.ix.rows.filter(r=>r.n>=START&&r.ts<END),r=>iso(r.ts).slice(0,10));
 for(const [day,g] of groups){
   const z={};for(const r of g)for(const [k,v]of Object.entries(r.counts))z[k]=(z[k]||0)+v;
   const u=A.raw.scoped.filter(t=>iso(t.ts).slice(0,10)===day);
   const h=count(u.flatMap(t=>t.events),e=>e.k);
   out.push({day,active_ledgers:g.length,checked_ledgers:distinct(u,t=>t.n),index_events:Object.values(z).reduce((a,b)=>a+b,0),
     xdr_checked_events:Object.values(h).reduce((a,b)=>a+b,0),repay_index:z.repay||0,repay_xdr:h.repay||0,flash_loan:z.flash_loan||0,
     borrow:z.borrow||0,withdraw_collateral:z.withdraw_collateral||0,fill_auction:z.fill_auction||0});
 }
 return out;
}
function closeGroups(A){
 const all=A.repayments.filter(r=>r.real&&r.outcome==='full');
 return {pool:all,borrow_origin:all.filter(r=>r.plain),usdc_among_debts:all.filter(r=>shares(r.pre,1)>0n),
  pair:all.filter(r=>r.pair),pair_G:all.filter(r=>r.pair&&r.g),
  pair_G_constrained:all.filter(r=>r.pair&&r.g&&r.market?.blocked),
  non_pair:all.filter(r=>!r.pair)};
}
function closeRows(A){
 const output=[];
 for(const [cohort,s] of Object.entries(closeGroups(A))) {
  const tests=[['same_tx',a=>a.same],['same_tx_net',a=>a.sameNet],['same_tx_all_collateral',a=>a.sameAll],
    ['same_tx_xlm',a=>a.sameX],['before_5m_only_direction',a=>a.before5],['near_pm5m',a=>a.near5],
    ['after_5m_only_direction',a=>a.after[300]],['same_or_after_5m',a=>a.same||a.after[300]],
    ['same_or_after_1h',a=>a.same||a.after[3600]],['same_or_after_24h',a=>a.same||a.after[86400]]];
  for(const [window,match] of tests){
    const horizon=window.endsWith('24h')?86400:window.endsWith('1h')?3600:window.includes('5m')&&!window.startsWith('before')?300:0;
    const eligible=s.filter(a=>!horizon||a.observed[horizon]);
    const yes=eligible.filter(match);
    const priced=eligible.every(x=>x.priceOk);
    const marked=priced?sum(eligible,x=>x.paidUSD):null,matched=priced?sum(yes,x=>x.paidUSD):null;
    output.push({cohort,window,all_closures:s.length,denominator:eligible.length,censored:s.length-eligible.length,matched:yes.length,
      pct:frac(yes.length,eligible.length),unique_positions:people(eligible),unique_matched:people(yes),
      position_pct:frac(people(yes),people(eligible)),eligible_usd:fmt(marked,14),matched_usd:fmt(matched,14),
      volume_pct:priced?frac(matched,marked):'',
      matched_to_cutoff:s.filter(match).length});
  }
 }
 return output;
}
function sizes(A){
 const bins=[],summary=[];
 for(let i=0;i<3;i++){
   const asset=assets[i];
   const draw=A.raw.scoped.flatMap(t=>t.events.filter(e=>e.k==='borrow'&&e.i===i).map(e=>({who:e.who,v:e.amount})));
   const initial=A.loans.filter(l=>l.origin==='borrow'&&l.assetOpen[i]>0n);
   const amounts=A.legs.filter(l=>l.i===i&&l.reduction);
   const drawsByEpisode=A.loans.filter(l=>l.origin==='borrow'&&l.draws.some(x=>x.i===i));
   const sets={borrow_draw:draw,opening_debt:initial.map(l=>({who:l.who,v:l.assetOpen[i]})),
     cumulative_draws_per_episode:drawsByEpisode.map(l=>({who:l.who,v:sum(l.draws.filter(x=>x.i===i),e=>e.amount)})),
     prepayment_debt:amounts.map(l=>({who:l.rec.who,v:l.payoff})),
     payment:amounts.map(l=>({who:l.rec.who,v:l.amount})),
     full_payoff:amounts.filter(l=>l.rec.outcome==='full').map(l=>({who:l.rec.who,v:l.payoff}))};
   if(i===1){
     sets.opening_pair_G=initial.filter(l=>l.start.g&&pair(l.start.post)).map(l=>({who:l.who,v:l.assetOpen[i]}));
     sets.full_pair_G=amounts.filter(l=>l.rec.outcome==='full'&&l.rec.pair&&l.rec.g).map(l=>({who:l.rec.who,v:l.payoff}));
   }
   for(const [measure,values]of Object.entries(sets)){
    bins.push(...histogram(values).map(v=>({asset,measure,...v})));
    const vals=values.map(x=>x.v),total=sum(values,x=>x.v),byPos=group(values,x=>x.who).map(([,g])=>sum(g,x=>x.v));
    summary.push({asset,measure,n:vals.length,unique_positions:people(values),total:fmt(total),
      p10:fmt(quant(vals,0.1)),p25:fmt(quant(vals,0.25)),p50:fmt(quant(vals,0.5)),p75:fmt(quant(vals,0.75)),p90:fmt(quant(vals,0.9)),
      top_item_pct:frac(quant(vals,1),total),top_position_pct:frac(quant(byPos,1),total),
      excl_top_position:fmt(byPos.length?total-quant(byPos,1):null)});
   }
 }
 return {bins,summary};
}
function summary(A){
 const all=A.repayments,real=all.filter(r=>r.real);
 const out=[];
 const sets={all_repay:all,prior_debt:real,borrow_origin:real.filter(r=>r.plain),prior_with_filler_history:real.filter(r=>r.priorFiller),
     any_usdc:real.filter(r=>r.legs.some(l=>l.i===1&&l.reduction)),pair:real.filter(r=>r.pair),
     pair_G:real.filter(r=>r.pair&&r.g),not_pair:real.filter(r=>!r.pair)};
 for(const [scope,q] of Object.entries(sets)){
  for(const outcome of ['all','full','partial']){
    const s=outcome==='all'?q:q.filter(x=>x.outcome===outcome);
    const valid=s.filter(x=>x.real),usd=valid.filter(x=>x.priceOk);
    const ep=new Set(valid.map(x=>x.loan));
    out.push({scope,outcome,...totals(s),raw_repay_events:s.reduce((n,r)=>n+r.repay.length,0),net_payments:valid.length,
      debt_episodes:ep.size,g_positions:people(s.filter(x=>x.g)),contract_positions:people(s.filter(x=>!x.g)),
      repeat_positions:[...by(s,x=>x.who).values()].filter(v=>v.length>1).length,with_pool_flash_same_position:s.filter(x=>x.samePool).length,
      with_any_flash:s.filter(r=>r.anyFlash).length,priced_payments:usd.length,paid_usd:fmt(sum(usd,x=>x.paidUSD),14),
      ...Object.fromEntries(assets.map((a,i)=>['paid_'+a.toLowerCase(),fmt(sum(valid.flatMap(r=>r.legs.filter(l=>l.i===i)),l=>l.amount))]))});
  }
 }
 return out;
}
module.exports={attach,mechanismRows,amountRows,coverage,closeGroups,closeRows,sizes,summary,bands};
