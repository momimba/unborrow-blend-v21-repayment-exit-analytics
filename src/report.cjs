'use strict';
// In-memory analysis. All writes below are aggregated, tabular, and local.
const fs=require('node:fs'),path=require('node:path');
const assert=require('node:assert/strict');
const {csv,people}=require('./table.cjs');
const {decode}=require('./decode.cjs');
const {timeline}=require('./classify.cjs');
const {funding}=require('./funding.cjs');
const wallet=require('./wallet.cjs');
const {compare,archived}=require('./rpc_check.cjs');
const {addMarket}=require('./market.cjs');
const {buildPrice,needed,select}=require('./prices.cjs');
const {marketCompare,asOf}=require('./compare_market.cjs');
const {fmt,assets,shares}=require('./config.cjs');
const {START,END,iso}=require('./source.cjs');
const {previous,flow,statuses}=require('./controls.cjs');
const {screen,episodes,trend,liquidation,cross}=require('./segments.cjs');
const {checkSQL}=require('./sql_test.cjs');
const Z=require('./measures.cjs');
const robust=require('./robustness.cjs');
const load=f=>JSON.parse(fs.readFileSync(f));
function save(out,name,rows) {csv(path.join(out,'data',name+'.csv'),rows)}
async function makeReport(A,M,F,C,work,out,extra) {
 const d=(name,rows)=>save(out,name,rows);
 const raw=A.raw,scoped=raw.scoped;
 const terminal=path.join(work,'terminal.json');
 if(extra.complete&&fs.existsSync(terminal)){
   const z=load(terminal);
   assert.equal(z.through_ledger,extra.last_ledger);
   assert.deepEqual(z.reserves.map(x=>x.shares_raw),A.finalShares.map(String));
   if(A.finalDeposits)assert.deepEqual(z.reserves.map(x=>x.deposit_shares_raw),A.finalDeposits.map(String));
   extra.pool_entry_check=z;
 }
 d('end_state',assets.map((asset,i)=>({asset,positions:[...A.positions.values()].filter(p=>shares(p,i)>0n).length,
   debt_shares:A.finalShares[i],last_replayed_reserve_shares:A.reserves[i].at(-1).post.d_supply,
   independent_shares:extra.pool_entry_check?.reserves[i].shares_raw??'',
   deposit_shares:A.finalDeposits?.[i]??'',last_replayed_deposit_shares:A.reserves[i].at(-1).post.b_supply,
   independent_deposit_shares:extra.pool_entry_check?.reserves[i].deposit_shares_raw??''})));
 if(raw.fullHistory){
   const stateLinks=await require('./state_links.cjs').prove(raw,path.join(work,'xdr'),false,extra.pool_entry_check);
   d('state_links',stateLinks.rows);
   extra.supplementary_ledger_count=stateLinks.extra_ledgers;
   if(stateLinks.terminal)extra.terminal_links=stateLinks.terminal;
 }
 const pr=previous(A),st=screen(M),liq=liquidation(A),sources=cross(A);
 const size=Z.sizes(A);
 const check=flow(A);
 const archiveRows=archived(raw);
 const rpc=fs.readdirSync(work).filter(x=>/^rpc\d+\.json$/.test(x)).map(f=>compare(archiveRows,load(path.join(work,f)))).sort((a,b)=>a.first_inclusive-b.first_inclusive);
 for(let i=1;i<rpc.length;i++)assert.equal(rpc[i-1].end_exclusive,rpc[i].first_inclusive,'noncontiguous RPC ranges');
 const groups=Z.closeGroups(A);
 const byEvent=Object.entries(raw.census).sort(([a],[b])=>a.localeCompare(b)).map(([event,index_count])=>({
    event,index_count,xdr_count:raw.hist[event]||0,required_for_replay:raw.fullHistory||!['supply','withdraw','claim'].includes(event)?1:0}));
 d('event_catalog',byEvent);
 if(raw.fullHistory)d('event_profile',require('./controls.cjs').eventProfile(A));
 d('coverage_daily',Z.coverage(A));
 d('status',statuses(A));
 d('summary',Z.summary(A));
 const sharesAudit=require('./shares.cjs').bridge(A);
 d('debt_share_supply',sharesAudit.ledger);d('debt_share_changes',sharesAudit.groups);
 const split=robust.reconcile(A),sensitivity=robust.robustness(A);
 d('activation',robust.onset(A));
 d('repay_event_bridge',split.raw);d('repay_action_bridge',split.actions);
 d('result_by_flash',split.matrix);d('payments_by_origin',split.byOrigin);d('mixed_flash',split.flashMix);
 d('closure_sensitivity',sensitivity.rows);d('closure_age',sensitivity.ages);d('concentration',sensitivity.exposure);
 d('amounts',Z.amountRows(A));
 d('outcome_funding',Z.mechanismRows(A));
 d('asset_funding',sources.rows);d('payment_routes',sources.routes);d('flash_issuance',sources.flash);
 const evidence=require('./payment_evidence.cjs').evidence(A);
 d('payment_balances',evidence.per);d('funding_indicators',evidence.rows);
 d('series',trend(A));d('loan_episodes',episodes(A));
 d('loan_size_bins',size.bins);d('loan_size_summary',size.summary);
 d('closure_windows',Z.closeRows(A));d('closure_patterns',st.paths);
 d('auction_types',liq.auctions);d('liquidation_amounts',liq.bids);
 d('scenario_screen',st.out);d('prefunding',st.history);d('wallet_states',st.balance);
 if(raw.fullHistory){
   const panel=A.panel=require('./cohort.cjs').cohort(M);
   d('open_midnights',panel.panels);d('first_observed_pair',panel.results);
 }
 const walletEvidence=wallet.extract(M);
 d('historical_screen',walletEvidence.out);d('prefunding_routes',walletEvidence.flows);
 d('price_sensitivity',wallet.sensitivity(M));
 d('staging_model',require('./staging.cjs').staged(M));
 d('market_fit_windows',pr.replay);d('market_fit_reconciliation',pr.compare);
 d('snapshot_comparison',asOf(M));d('reserve_checkpoints',C.references);
 d('lendwise_daily',C.daily);d('lendwise_availability',C.availability);d('lendwise_hourly_check',C.checks);d('rate_spikes',C.spikes);
 if(C.periods.length)d('market_daily_check',C.periods);
 if(C.launch.length)d('lendwise_launch_check',C.launch);
 d('transfer_check',check);if(rpc.length)d('rpc_coverage',rpc);
 const s=A.repayments.filter(x=>x.real);
 const c=A.repayments.filter(x=>x.cleared);
 const totalsRaw=A.legs.reduce((n,x)=>n+x.events,0);
 const audit={description:'Fixed v2.1 / Stellar Mainnet · aggregate-only verification',cut:extra,
    pool_activation_ledger:START,activation_utc:iso(A.status.find(s=>s.n===START).ts),
    discovery:raw.ix.audit,ledgers_checked:raw.verified,scope_ledger_dates:Z.coverage(A).length,
    tx_checked_in_period:scoped.length,ledger_proof_sha256:raw.commitment,missing_required:raw.missing,
    xdr_repay_count:raw.hist.repay,allocated_events:totalsRaw,position_actions:A.repayments.length,
    full_debt_zeros_in_repay_tx:c.length,full_after_repayment:groups.pool.length,
    prior_debt_reductions:s.length,positions_reducing:people(s),usd_priced:s.filter(x=>x.priceOk).length,
    full_without_repay:A.changes.filter(x=>x.cleared&&!x.repay.length).length,opened_episodes:A.loans.length,open_at_cut:A.active,
    status_events:A.status.length,funding_check:F,screened:M.tested.length,market_inputs_missing:M.tested.filter(x=>!x.market).length,
    market_gaps_remaining:M.B.need.size,reserve_lookup:M.B.checks,shares:A.finalShares.map(String),...A.checks,
    direct_balance_mismatches:check.reduce((n,x)=>n+x.ledger_cash_mismatches,0),
    position_balance_mismatches:evidence.per.reduce((n,x)=>n+x.balance_transfer_disagreements,0),
    disagreements_prior:pr.compare.filter(x=>x.delta!==0).length,
    transfer_mismatches:check.reduce((n,x)=>n+x.mismatch,0),rpc_disagreements:rpc.reduce((n,x)=>n+x.mismatched_or_only_index+x.only_rpc,0)};
 fs.writeFileSync(path.join(out,'checks','coverage.json'),JSON.stringify(audit,null,2)+'\n');
 console.log('audit',JSON.stringify(audit));
 if(extra.complete){
   assert.equal(raw.missing,0);assert.equal(audit.scope_ledger_dates,85);
   assert.equal(extra.last_utc.slice(0,10),'2026-12-29');assert(extra.next_utc>='2026-12-30T00:00:00Z');
   assert.equal(totalsRaw,raw.hist.repay);
   assert(audit.all_pool_ledgers,'Complete run requires all pool ledgers');
   for(const k of ['continuity','metaDiff','unknown','diffs','depositEventDiff','depositContinuity','depositReserveDiff',
       'transfer_mismatches','direct_balance_mismatches','position_balance_mismatches','rpc_disagreements','market_gaps_remaining'])assert.equal(audit[k],0,k);
   assert.equal(audit.opened_episodes,audit.open_at_cut+A.changes.filter(x=>x.cleared).length);
 }
 return audit;
}
async function report(work,index,out,python,cutFile) {
 for(const name of ['data','checks'])fs.mkdirSync(path.join(out,name),{recursive:true});
 const raw=decode(path.join(work,index),path.join(work,'meta'));
 const A=timeline(raw);
 const milestones=require('./activation.cjs').verify(A,path.join(work,'xdr'));
 fs.writeFileSync(path.join(out,'checks','activation.json'),JSON.stringify(milestones,null,2)+'\n');
 const extra=cutFile?load(path.join(work,cutFile)):{complete:false,latest_indexed_event:iso(raw.ix.rows.at(-1).ts)};
 const boundary=extra.complete?END:raw.ix.rows.at(-1).ts+1;
 const feed=load(path.join(work,'feed.json')),saved=load(path.join(work,'prices.json'));
 const price=buildPrice(feed,saved);
 Z.attach(A,price,boundary);
 const requests=needed(A),rounds=select(feed.items,requests);
 const gaps=feed.items.filter((r,i,v)=>i&&r.stamp-v[i-1].stamp!==300&&r.n>=START);
 const oracleCheck={settings:feed.settings,rpc_segments:feed.rpc_segments||[],period_updates:feed.items.filter(r=>r.n>=START&&r.pub<boundary).length,
  observations_requested:requests.length,missing_before_action_order_check:requests.filter(t=>!price(t)).length,
  verified_rounds:rounds.filter(r=>saved[r.n]).length,rounds_requested:rounds.length,interval_gaps:gaps.length,
  first_price_utc:iso(rounds[0].stamp),last_price_utc:iso(rounds.at(-1).stamp),
  discounts_or_interpolation:false};
 fs.writeFileSync(path.join(out,'checks','oracle.json'),JSON.stringify(oracleCheck,null,2)+'\n');
 const F=await funding(A,path.join(work,'xdr'),false);
 const M=addMarket(A,price),C=marketCompare(M,path.join(work,'lendwise'));
 F.accounts=await wallet.accounts(M,path.join(work,'xdr'),false);
 await makeReport(A,M,F,C,work,out,extra);
 const controls={asset_order:assets,reserve_configs:A.configs,backstop_rate:A.cfg.bstop_rate,min_collateral:String(A.cfg.min_collateral),
    checked_snapshots:A.checkpoints.map(c=>({ledger:c.n,open:c.open,usdc:c.usdc,single_pair:c.single,shares:c.shares.map(String)}))};
 fs.writeFileSync(path.join(out,'checks','reserves.json'),JSON.stringify(controls,(_,x)=>typeof x==='bigint'?x.toString():x,2)+'\n');
 if(python&&python!=='-'){
  const sql=checkSQL(A,python);fs.writeFileSync(path.join(out,'checks','sql.json'),JSON.stringify(sql,null,2)+'\n');
  console.log('SQL',sql);
 }
}
if(require.main===module)report(...process.argv.slice(2)).catch(e=>{console.error(e.message.slice(0,1200),e.stack?.split('\n').slice(-4));process.exitCode=1;});
module.exports={report};
