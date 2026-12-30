'use strict';
const byId=id=>document.getElementById(id);
const db=JSON.parse(byId('data').textContent);
const set=(id,html)=>{byId(id).innerHTML=html;};
const txt=(id,value)=>{byId(id).textContent=value;};
const n=(v,d=0)=>v===''||v==null?'—':Number(v).toLocaleString('en-US',{minimumFractionDigits:d,maximumFractionDigits:d,useGrouping:'always'});
const pct=(v,d=1)=>v===''||v==null?'—':n(v,d)+'%';
const ratio=(a,b)=>+b?pct(100*a/b):'—';
const rows=(table,w={})=>db[table].filter(r=>Object.entries(w).every(([k,v])=>String(r[k])===String(v)));
const get=(table,w)=>{const a=rows(table,w);if(a.length!==1)throw new Error('row '+table);return a[0];};
const f=(name,key,w)=>Number(get(name,w)[key]);
const sum=(arr,key)=>arr.reduce((v,r)=>v+Number(r[key]),0);
const s=(scope,outcome='all')=>get('summary',{scope,outcome});
const dataTable=(labels,values,classes=[])=>'<table><thead><tr>'+labels.map(a=>'<th scope="col">'+a+'</th>').join('')+'</tr></thead><tbody>'+
  values.map((arr,i)=>'<tr class="'+(classes[i]||'')+'">'+arr.map((x,j)=>'<td data-label="'+labels[j]+'">'+x+'</td>').join('')+'</tr>').join('')+'</tbody></table>';
const dl=items=>'<dl class="statrow">'+items.map(([a,b])=>'<div><dt>'+a+'</dt><dd>'+b+'</dd></div>').join('')+'</dl>';
const bar=(label,value,total,suffix,extra='')=>'<div class="hrow '+extra+'"><span>'+label+'</span><span class="htrack" aria-hidden="true"><i style="width:'+(total?100*value/total:0)+'%"></i></span><b>'+suffix+'</b></div>';
const day=iso=>Number(iso.slice(8,10))+' '+['','Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][Number(iso.slice(5,7))];
const raw=s('all_repay'),paid=s('prior_debt'),full=s('prior_debt','full'),partial=s('prior_debt','partial'),pair=s('pair_G','full');
const win=(window,cohort='pool')=>get('closure_windows',{cohort,window});
const sensitivity=(filter,cohort='pool')=>get('closure_sensitivity',{cohort,filter});
const counts=x=>n(x.position_actions);
const marked=v=>'$'+n(v);
const dots=(all,active,cols,color='--ok')=>{
 const height=Math.ceil(all/cols)*10;
 const marks=Array.from({length:all},(_,i)=>'<circle cx="'+((i%cols)*10+5)+'" cy="'+(Math.floor(i/cols)*10+5)+'" r="3.5" fill="var('+(i<active?color:'--line')+')"/>').join('');
 return '<svg aria-hidden="true" viewBox="0 0 '+(cols*10)+' '+height+'">'+marks+'</svg>';
};
const money=v=>'$'+n(v,2);
function start(){
 txt('when',db.period);txt('state',db.stage);
 if(!db.complete)byId('state').classList.remove('sr');
 txt('total',counts(paid));txt('denom','From '+counts(raw)+' repay actions');
 txt('position-count',n(paid.unique_positions));txt('repeat',n(paid.repeat_positions)+' with repeat payments');
 set('volume','<span class="money">$</span>'+n(paid.paid_usd,2));
 set('outcome-table',dataTable(['Outcome','Count','USD'],[
   ['<span class="swatch">Full</span>',counts(full),money(full.paid_usd)],
   ['<span class="swatch part">Partial</span>',counts(partial),money(partial.paid_usd)]]));
 set('debt-share','<i style="width:'+100*full.position_actions/paid.position_actions+'%"></i>');
 const tx=win('same_tx');
 set('wd-matrix',dots(+tx.denominator,+tx.matched,21));
 txt('wd-pct',pct(tx.pct));txt('wd-fraction',n(tx.matched)+' of '+n(tx.denominator)+' closes');
 const names={full:'Fully repaid',partial:'Reduced',zero_zero:'Zero to zero',opened:'Opened',increased:'Increased',unchanged:'Unchanged',rotation:'Reserve change',unclassified:'Unclassified'};
 const m=rows('result_by_flash').filter(x=>+x.position_actions||x.debt_result==='unclassified');
 const data=m.map(r=>[names[r.debt_result],n(r.pool_same_position),n(+r.external_marker_only + +r.pool_other_position),n(r.no_marker),counts(r)]);
 data.push(['Total',n(sum(m,'pool_same_position')),n(sum(m,'external_marker_only')+sum(m,'pool_other_position')),n(sum(m,'no_marker')),counts(raw)]);
 set('matrix',dataTable(['Debt','Same','Other','None','Total'],data,m.map(r=>['full','partial'].includes(r.debt_result)?'em':'').concat('sum')));
 const groups={full:'Full',partial:'Partial',flash_no_reduction:'Flash only',liquidation:'Liquidation',unclassified:'Unclassified',rotation:'Reserve change',mixed_transfer:'Mixed transfer',other_zero_zero:'Other zero to zero',other_no_reduction:'Other, no reduction'};
 const v=rows('repay_action_bridge').filter(x=>x.category!=='all'&&(+x.position_actions||x.category==='unclassified'));
 const body=v.map(r=>[groups[r.category],n(r.raw_repay_events),counts(r),n(r.unique_positions)]);
 body.push(['Total',n(raw.raw_repay_events),counts(raw),n(raw.unique_positions)]);
 set('bridge',dataTable(['Outcome','Events','Actions','Positions'],body,v.map(()=> '').concat('sum')));
 const a=get('repay_action_bridge',{category:'partial'});
 const flow=[[n(raw.raw_repay_events),'Repay events'],[counts(raw),'Actions'],[n(f('repay_action_bridge','position_actions',{category:'flash_no_reduction'})),'Flash, no reduction'],[n(f('repay_action_bridge','position_actions',{category:'liquidation'})),'Liquidation actions'],[counts(paid),'Debt reductions']];
 set('flow',flow.map(([value,name],i)=>(i?'<span class="operator" aria-hidden="true">'+['','→','−','−','='][i]+'</span>':'')+'<div><strong class="'+(i===4?'green':'blue')+'">'+value+'</strong><span>'+name+'</span></div>').join(''));
 txt('bridge-note','Partial actions contain '+n(a.logs_for_old_debt)+' prior-debt events and '+n(a.logs_for_flash_leg)+' flash returns. '+n(+full.unique_positions + +partial.unique_positions - +paid.unique_positions)+' positions had both full and partial payments.');
 set('concentration','One position accounted for <strong>'+pct(db.top_close_usd_pct)+'</strong> of full repayment volume in USD.');
 txt('flash-insight','Flash markers appeared in '+n(partial.with_any_flash)+' partial repayments and '+n(full.with_any_flash)+' full closes.');
 const L=get('auction_types',{kind:0}),I=get('auction_types',{kind:2});
 txt('liq',n(L.fills)+' liquidation fills affected '+n(L.unique_targets)+' positions. '+n(L.fill_tx_with_repay)+' fills included repay. Debt transfers and '+n(I.fills)+' interest fills are excluded from volume.');
 const routes=rows('payment_routes');
 const routeCount=k=>n(sum(routes.filter(x=>x.observed_transfer===k),'position_actions'));
 txt('routes','Across reserve payments, '+routeCount('position_address')+' had no visible same-token inflow, '+routeCount('position_with_inflow')+' had one and '+routeCount('same_asset_withdrawal_no_inbound')+' offset a withdrawal.');
 const fp=get('funding_indicators',{scope:'all',outcome:'full'});
 txt('funding',n(fp.earlier_inflow)+' closes had an earlier inflow in the same transaction. '+n(fp.earlier_inflow_initially_short)+' started short and '+n(fp.earlier_inflow_initially_enough)+' had enough. '+n(fp.no_prior_inflow_all_covered)+' were covered without a prior inflow and '+n(fp.withdrawal_offset)+' used an offset. Ownership of funds is unknown.');
 txt('relevance',n(a.cleared_one_reserve_only)+' partial repayments cleared a reserve while other debt remained. A flash loan can fund a real debt reduction.');
 const fast=sensitivity('same_ledger_separate_tx'),small=sensitivity('under_1_usd');
 txt('fast',counts(fast)+' closes followed a separate draw in the same ledger. They came from '+n(fast.unique_positions)+' position and represented '+ratio(fast.closing_usd,full.paid_usd)+' of full repayment volume in USD. '+counts(small)+' final payments were under $1.');
 const amounts=['XLM','USDC','EURC'].map(asset=>{
   const a=category=>get('amounts',{asset,category});
   return [asset,counts(a('real')),n(a('real').unique_positions),n(a('full').prior_payment_tokens,2),n(a('partial').prior_payment_tokens,2),n(a('real').prior_payment_tokens,2),marked(a('real').prior_payment_usd)];
 });
 set('amounts',dataTable(['Asset','Payments','Positions','Full','Partial','Total tokens','Est. USD'],amounts));
 const compare=[['all','All closes'],['prior_ledger','Earlier ledger'],['age_gt_5m_at_least_1usd','> 5 min, ≥ $1'],['age_gt_1h_at_least_10usd','> 1 h, ≥ $10'],['age_gt_24h_at_least_100usd','> 24 h, ≥ $100']];
 set('sensitivity',dataTable(['Filter','Closes','Positions','Est. USD'],compare.map(([key,label])=>{let r=sensitivity(key);return [label,counts(r),n(r.unique_positions),marked(r.closing_usd)];})));
 const timing=win('same_or_after_5m','pair_G');
 set('exit-note','<strong>XLM / USDC accounts</strong> withdrew collateral in '+n(win('same_tx','pair_G').matched)+' closing transactions and in '+n(timing.matched)+' of '+n(timing.denominator)+' closes including the next five minutes. Timing alone cannot establish intent.');
 const labels={original:'15–20 Dec',previously_unknown:'Previously unclassified',known_suffix:'Previously reviewed',later_sample:'21–26 Dec'};
 const w=rows('market_fit_windows').filter(x=>x.sample in labels);
 set('history',dataTable(['Window','Repay events','Flash USDC','Full','Partial','Pair closes','USDC repaid'],w.map(r=>[labels[r.sample],n(r.repay_events),n(r.flash_zero_zero),n(r.full),n(r.partial),n(r.pair_closes),n(r.prior_usdc,2)]),['','em','','']));
 txt('history-note','The middle rows split the first window. Flash USDC requires zero USDC debt before and after on the same position. The last window is separate.');
 set('audit',dl([['Event-bearing ledgers checked',n(db.verified)],['Local SQL mismatches',n(db.mismatches)],['Unclassified actions',n(f('repay_action_bridge','position_actions',{category:'unclassified'}))]])+
  '<p class="fine">Status 3 changed to 1 at ledger 64,792,948 on 6 Oct at 01:35:22 UTC. '+(db.complete?'Adjacent headers confirm the cutoff.':'29 Dec is incomplete.')+' SQL ran locally only.</p>');
 for(const id of ['bridge','matrix','amounts','sensitivity','week-table','followup','hourly','history','strict-table'])byId(id).classList.add('responsive');
}
function weeks(){
 const r=rows('series',{grain:'week'}),usd=byId('week-mode').value==='usd';
 const y=r.map(t=>usd?[+t.closures_usd/1000,(+t.payments_usd-t.closures_usd)/1000]:[+t.full,+t.partial]);
 const max=Math.max(...y.map(([a,b])=>a+b)),step=Math.ceil(max/20)*5,hi=step*4;
 const lines=[0,1,2,3,4].map(v=>'<div class="gridline" aria-hidden="true" style="bottom:'+25*v+'%"><span>'+n(v*step)+'</span></div>').join('');
 const details=i=>{
   const [a,b]=y[i],fmt=v=>usd?money(v*1000):n(v);
   return day(r[i].period)+' week, '+fmt(a)+' full, '+fmt(b)+' partial, '+fmt(a+b)+' total';
 };
 const cols=y.map(([a,b],i)=>{
    const label=day(r[i].period);
    return '<button type="button" class="wcol '+(i%3===0?'show':'')+'" aria-pressed="false" aria-label="'+details(i)+'"><span class="value" style="bottom:calc('+100*(a+b)/hi+'% + 4px)">'+n(a+b,usd?1:0)+'</span><span class="seg p" style="height:'+100*b/hi+'%"></span><span class="seg" style="height:'+100*a/hi+'%"></span><span class="wk">'+label.replace(' ','<br>')+'</span></button>';
 }).join('');
 set('week-chart','<div class="weekly '+(usd?'usd':'')+'" role="group" aria-label="Weekly repayment totals">'+lines+cols+'</div>');
 txt('week-unit',usd?'USD in thousands':'Actions');
 const caption='Weeks start Monday. First and last weeks are partial.';
 const btns=[...document.querySelectorAll('.wcol')];
 let active=-1;
 const show=i=>txt('week-caption',i<0?caption:details(i));
 show(active);
 btns.forEach((b,i)=>{
   b.addEventListener('focus',()=>show(i));
   b.addEventListener('blur',()=>show(active));
   b.addEventListener('pointerenter',()=>show(i));
   b.addEventListener('pointerleave',()=>show(active));
   b.addEventListener('click',()=>{
     active=active===i?-1:i;show(active);
     btns.forEach((el,j)=>el.setAttribute('aria-pressed',String(j===active)));
   });
 });
 set('week-table',dataTable(['Week of','Full','Partial','Positions','Est. USD','Pair closes'],r.map(z=>[day(z.period),z.full,z.partial,z.unique_positions,marked(z.payments_usd),z.pair_G_closed])));
}
function sizes(){
 const asset=byId('token').value,measure=byId('metric').value;
 const q=get('loan_size_summary',{asset,measure}),r=rows('loan_size_bins',{asset,measure});
 txt('hist-title',byId('metric').selectedOptions[0].text+' in '+asset);
 const hi=Math.max(...r.map(x=>+x.count));
 set('hist',r.map((v,j)=>bar(db.bands[j],+v.count,hi,n(v.count),measure==='borrow_draw'?'alt':'')).join(''));
 set('distribution',dl([['Observations',n(q.n)],['Positions',n(q.unique_positions)],['Median',n(q.p50,2)]])+
   dataTable(['Percentile',asset],[['10%',n(q.p10,7)],['25%',n(q.p25,7)],['75%',n(q.p75,7)],['90%',n(q.p90,7)]]));
 const c=measure==='prepayment_debt'?'Balances can repeat across payments.':'Excluding it leaves '+n(q.excl_top_position,2)+' '+asset+'.';
 set('hist-note','The largest position accounts for <strong>'+pct(q.top_position_pct,2)+'</strong> of the total. '+c);
}
function windows(){
 const group=byId('cohort').value,items=[['same_tx','Same transaction'],['same_tx_all_collateral','All collateral at once'],['same_or_after_5m','Through 5 min'],['same_or_after_1h','Through 1 hour'],['same_or_after_24h','Through 24 hours']];
 set('window-bars',items.map(([k,label])=>{
   const w=win(k,group);return bar(label,+w.matched,+w.denominator,'<span class="muted">'+n(w.matched)+' / '+n(w.denominator)+'</span> '+pct(w.pct),'wide');
 }).join(''));
 const z=win('same_or_after_24h',group),immediate=win('same_tx',group);
 txt('window-note',n(immediate.unique_matched)+' of '+n(immediate.unique_positions)+' positions withdrew in the closing transaction, covering '+pct(immediate.volume_pct)+' of final payment value. Windows overlap and stop at reborrowing or a new deposit of the same asset. We excluded '+n(z.censored)+' incomplete 24-hour windows.');
}
function fit(){
 const m=byId('lookback').value;
 const p=get('prefunding',{outcome:'full',minutes_before:m});
 const q=step=>get('historical_screen',{outcome:'full',minutes_before:m,step});
 const k=q('stable_both_horizons'),h=q('below_oracle_with_wallet');
 const v=[['Full closes',p.actions],['Same debt open',p.market_observed],
  ['Withdrawal constrained',p.constrained],['Also zero USDC',p.constrained_zero],
  ['Signing threshold and fee buffer',q('threshold_and_fee').position_actions],['Still short with free XLM',h.position_actions]];
 set('steps',v.map(([key,a],i)=>'<div><span>'+dots(+p.actions,+a,10,i===v.length-1?'--ok':'--blue')+'</span><strong class="'+(i===v.length-1?'green':'blue')+'">'+n(a)+'</strong><span>'+key+'</span></div>').join(''));
 txt('step-note',m+' min before repayment. Debt had yet to open in '+n(p.episode_not_open)+' cases. '+n(p.unknown)+' states were unknown.');
 const now=get('prefunding',{outcome:'full',minutes_before:0});
 set('signal',dl([['Closes',counts(k)],['Positions',n(k.unique_positions)],['USDC repaid',n(k.payment_usdc,2)]])+
   '<p class="fine">Both lookbacks show a one-step shortfall. '+n(k.prior_liquidation)+' episode had a prior liquidation.</p>'+ 
   '<p class="fine">At '+m+' min, '+counts(h)+' of '+n(p.market_observed)+' open debts passed. USDC covered '+n(now.line_covers)+' of '+n(now.actions)+' closes at payment.</p>'+
   '<p class="fine status"><strong>'+n(k.admin_active)+' of '+counts(k)+' closes were at status 0</strong> (Admin Active). The current V2.1 Testnet Guard flow requires <strong>status 1</strong> (Active).</p>');
 txt('status-note',counts(q('stable_both_status_1'))+' of '+counts(k)+' strict closes met the status 1 rule at both snapshots. The Testnet interface enforces this rule. The Guard contract checks the configured debt reserve without independently checking pool status. This study checks all reserves.');
 const remaining=bps=>n(get('price_sensitivity',{improvement_bps:bps}).short_both);
 txt('observed-exits',counts(full)+' of '+counts(paid)+' repayments cleared all debt. In '+n(k.increase_via_classic_payment)+' strict closes, USDC arrived in the final five minutes.');
 txt('staged-exits',n(db.ladder.zero_in_model)+' of '+counts(k)+' could close in stages at fixed oracle prices before fees. Demand remains unproven.');
 txt('price-test','With 1% more USDC per XLM, '+remaining(100)+' remain short at both snapshots. At 5%, '+remaining(500)+' remain short. Risk settings and oracle prices stay fixed.');
 const {m:stats,base}=db.strict;
 set('strict-table',dataTable(['Route','Free XLM','Evidence'],[
   ['Prefund and restore',n(stats.self,7),'Modeled restoration'],
   ['Staged',n(stats.staged,7),'Modeled sales'],
   ['Flash loan','≤ '+n(stats.flashRem,7),'Before network fees'],
   ['Unborrow',n(base.guard_net_xlm,7),'Dealer break-even']]));
}
function followup(){
 const horizon_days=byId('horizon').value;
 const pick=entry=>get('first_observed_pair',{entry,horizon_days});
 const sample=pick('all'),items=[['all','All positions'],['blocked','Constrained'],['initial_withdrawal_possible','Initial withdrawal possible'],['other','Other'],['unknown','Unknown']];
 const v=items.filter(([key])=>+pick(key).unique_positions).map(([key,title])=>{
    const r=pick(key);
    return [title,n(r.eligible),n(r.full),n(r.partial_only),n(r.no_payment_open),n(r.nonpayment_end),n(r.censored)];
 });
 set('followup',dataTable(['At entry','Eligible','Full','Partial only','Open, no payment','Other exit','Censored'],v,['em']));
 txt('cohort-note',horizon_days+'-day window. '+n(sample.full)+' of '+n(sample.eligible)+' eligible positions closed by repayment ('+pct(sample.full_pct)+'). '+n(sample.unique_positions)+' positions entered. The same debt episode is tracked. Intraday loans can be missed. Entry balances are unknown.');
}
function spark(id,r,col,kind){
 const values=r.map(z=>z[col]===''?null:+z[col]*100);
 const peak=Math.max(...values.filter(v=>v!=null));
 const scale=peak>1000?500:peak>100?50:peak>10?5:peak>1?1:.1;
 const max=col==='utilization'?100:Math.max(scale,Math.ceil(peak/scale)*scale);
 const W=Math.max(234,Math.floor(byId(id).getBoundingClientRect().width)),H=176,x0=50,x1=W-16,y0=15,y1=148;
 const X=i=>x0+(x1-x0)*i/(r.length-1),Y=t=>y1-(y1-y0)*t/max;
 let g='<svg role="img" aria-label="Maximum '+pct(peak,2)+'" viewBox="0 0 '+W+' '+H+'">';
 for(const t of [0,max/2,max]){
   g+='<line x1="'+x0+'" y1="'+Y(t)+'" x2="'+x1+'" y2="'+Y(t)+'" stroke="var(--line)"/><text x="'+(x0-6)+'" y="'+(Y(t)+4)+'" text-anchor="end">'+n(t,max<1?2:max<10?1:0)+'</text>';
 }
 for(const i of W<440?[0,42,84]:[0,21,42,63,84]){
   g+='<text x="'+X(i)+'" y="169" text-anchor="'+(i===84?'end':'middle')+'">'+day(r[i].day)+'</text>';
 }
 const path=values.map((v,i)=>v===null?'':(i&&values[i-1]!==null?'L':'M')+X(i).toFixed(2)+','+Y(v).toFixed(2)).join('');
 g+='<path d="'+path+'" stroke="var(--'+kind+')" fill="none" stroke-width="2.1" stroke-linejoin="round"/>';
 set(id,g+'</svg>');
}
function rates(){
 const asset=byId('rate-asset').value,r=rows('lendwise_daily',{asset});
 spark('util',r,'utilization','full');spark('apy',r,'borrow_base','part');
 const known=r.filter(z=>+z.observed);
 const peak=known.reduce((a,b)=>+a.borrow_base>+b.borrow_base?a:b);
 const sorted=known.map(x=>+x.borrow_base*100).sort((a,b)=>a-b),mid=(sorted.length-1)/2;
 const median=(sorted[Math.floor(mid)]+sorted[Math.ceil(mid)])/2;
 set('rate-note','<strong>Lendwise covered '+known.length+' of '+r.length+' days for '+asset+'.</strong> Median borrow APY was '+pct(median,2)+'. It peaked at '+pct(+peak.borrow_base*100,2)+' on '+day(peak.day)+'. Rates are annualized.');
 const checks=db.daily_checks[asset];
 const v=checks.levels;
 txt('liquidity-title','Supply less debt ('+asset+')');
 set('liquidity-note',dl([['XDR median',n(v.local,2)],['Lendwise median',n(v.external,2)],['XDR minimum on '+day(v.day),n(v.minimum,2)]])+'<p class="fine">Daily means in '+asset+'. Actual withdrawals face additional limits.</p>');
 const values=[['util_diff_bp','Utilization'],['borrow_diff_bp','Borrow APY'],['supply_diff_bp','Net supply APY'],['diff_liquidity_pct','Supply less debt']];
 set('daily-gap',dataTable(['Measure','Absolute gap','UTC'],values.map(([k,label])=>{
   const z=checks[k];return [label,k==='diff_liquidity_pct'?pct(z.gap,4):n(z.gap,4)+' bp',day(z.day)];
 })));
 txt('daily-check-note',n(checks.count)+' matched days with 144 XDR samples and 24 hours on both sides. APY uses daily compounding. The supply less debt gap is relative to Lendwise. All '+n(db.start_checks)+' launch snapshots matched across the three reserves.');
 const q=rows('lendwise_hourly_check',{asset});
 const compare=(v,a,b,d,scale)=>n(v[a]*scale,d)+' / '+(v[b]===''?'—':n(v[b]*scale,d));
 set('hourly',dataTable(['Hour UTC','Utilization (%)','Borrow APY (%)','Net supply APY (%)','Supply less debt (USD)'],q.map(z=>[day(z.hour_utc)+' '+z.hour_utc.slice(11,16),compare(z,'local_util','lw_util',3,100),compare(z,'local_borrow_apy','lw_base_borrow',3,100),compare(z,'local_supply_apy','lw_post_fee_supply',4,100),compare(z,'local_liquidity_proxy_usd','lw_liquidity_proxy_usd',2,1)]))+'<p class="fine">Net supply APY excludes incentives. A dash indicates missing coverage.</p>');
}
start();
for(const [fn,ids] of [[weeks,['week-mode']],[sizes,['token','metric']],[windows,['cohort']],[fit,['lookback']],[followup,['horizon']],[rates,['rate-asset']]]){
 fn();ids.forEach(id=>byId(id).addEventListener('change',fn));
}
let width=window.innerWidth;
window.addEventListener('resize',()=>{if(width!==window.innerWidth){width=window.innerWidth;rates();}});
const links=[...document.querySelectorAll('.tabs a')];
function displayView(){
 const hash=location.hash;
 const id=links.find(link=>link.hash===hash)?.hash||'#overview';
 for(const link of links){
   const active=id===link.hash;
   byId(link.hash.slice(1)).hidden=!active;
   if(active)link.setAttribute('aria-current','page');
   else link.removeAttribute('aria-current');
 }
 if(id==='#rates')rates();
 if(hash==='#debt'||hash==='#trend')byId(hash.slice(1)).scrollIntoView();
 else if(hash!=='#main')window.scrollTo(0,0);
}
for(const anchor of document.querySelectorAll('a[href^="#"]')){
 anchor.addEventListener('click',e=>{
   if(e.metaKey||e.shiftKey||e.ctrlKey||e.altKey)return;
   e.preventDefault();
   if(anchor.hash==='#main'){
     // Keep the deep link and skip the header without resetting the chosen view.
     const main=byId('main');
     main.focus({preventScroll:true});
     main.scrollIntoView();
     return;
   }
   if(anchor.hash!==location.hash)history.pushState(null,'',anchor.hash);
   displayView();
   if(!anchor.closest('nav'))links.find(l=>l.hash===anchor.hash)?.focus({preventScroll:true});
 });
}
window.addEventListener('hashchange',displayView);
window.addEventListener('pageshow',displayView);
displayView();
byId('theme').addEventListener('click',()=>{
 const root=document.documentElement;
 const dark=root.dataset.theme==='dark';
 root.dataset.theme=dark?'light':'dark';
 byId('theme').setAttribute('aria-label',dark?'Switch to dark theme':'Switch to light theme');
});
