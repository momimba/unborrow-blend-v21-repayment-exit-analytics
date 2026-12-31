"""Build the written review from the same aggregate data as the charts."""
from dataset import Study,Decimal,ASSETS,fmt,pc,frac,day,total,statistics,ROOT
from strict_checks import check as check_comparison

def mdrow(*items):
    return '| '+' | '.join(str(v) for v in items)+' |'
def n(r,k='position_actions'):
    return fmt(r[k])
def render(D):
    A=D.audit;S,C,P,G,R=D.S,D.C,D.P,D.G,D.raw
    funding=D.funding['all']
    p=D.select('summary',scope='pair_G',outcome='all')
    u=D.select('summary',scope='any_usdc',outcome='all')
    b=D.select('summary',scope='borrow_origin',outcome='all')
    gp=D.select('summary',scope='pair_G',outcome='partial')
    uc=D.select('summary',scope='any_usdc',outcome='full')
    gs=D.select('loan_episodes',scope='all')
    stable=D.screen('stable_both_horizons')
    both_all=D.screen('stable_both_horizons',5,'all')
    both_partial=D.screen('stable_both_horizons',5,'partial')
    active=D.screen('stable_both_status_1')
    partial_wallet=('Before each of these partial payments the account held too little USDC for a full payoff.'
        if int(both_partial['position_actions'])>0 and int(both_partial['funded_before_tx'])==0 and int(D.pref(0,'partial')['wallet_observed'])==int(gp['position_actions']) and int(D.pref(0,'partial')['no_authorized_line'])==0
        else f"Partial payments with sufficient USDC for a full payoff numbered {n(both_partial,'funded_before_tx')}.")
    s5=D.screen('below_oracle_with_wallet',5);s60=D.screen('below_oracle_with_wallet',60)
    p0=D.pref(0);p5=D.pref(5);p60=D.pref(60)
    t=D.win('same_tx');g=D.win('same_or_after_5m','pair_G');g0=D.win('same_tx','pair_G')
    w5=D.win('same_or_after_5m');staged=D.sensitivity('staged_1h','pair_G')
    ac=D.select('repay_action_bridge',category='all')
    liquid=D.select('repay_action_bridge',category='liquidation')
    z=D.select('result_by_flash',debt_result='zero_zero')
    l=D.select('auction_types',kind=0);interest=D.select('auction_types',kind=2)
    raw=D.select('repay_event_bridge',category='all')
    same=D.sensitivity('same_ledger_separate_tx');prior=D.sensitivity('prior_ledger')
    fast=D.sensitivity('age_le_5m')
    tiny=D.sensitivity('under_1_usd')
    clean=D.sensitivity('age_gt_5m_at_least_1usd')
    first=D.sensitivity('under_1_after_partial')
    aged=D.sensitivity('age_gt_24h','pair_G')
    rep=D.select('repay_action_bridge',category='partial')
    closed_n,partial_n,paid_n=[int(q['unique_positions']) for q in (C,P,S)]
    overlap=closed_n+partial_n-paid_n
    assert 0<=overlap<=min(closed_n,partial_n)
    orig=D.select('market_fit_windows',sample='original')
    unknown=D.select('market_fit_windows',sample='previously_unknown')
    control=D.select('market_fit_windows',sample='activation_delta')
    sql=D.checks['sql']
    linked=D.tables['snapshot_comparison']
    if all(int(s['later_paying_positions'])==int(s['later_closing_positions'])==0 for s in linked):
        later_note='Each snapshot contained six positions with limited XLM withdrawals. None made a partial or full repayment on the same open debt before the cutoff.'
    else:
        later_note='Across the two constrained samples, positions with a later payment on the same debt numbered '+ ' and '.join(s['later_paying_positions'] for s in linked)+', with full repayments on '+' and '.join(s['later_closing_positions'] for s in linked)+' positions respectively.'
    marks=D.tables['mixed_flash']
    flash=D.tables['flash_issuance']
    total_flash=int(total(flash,'flash_events'))
    rate=D.hour()
    Usd=D.size('USDC','borrow_draw')
    hist=[]
    for r in D.tables['market_fit_windows']:
        if r['sample']=='activation_delta':continue
        label={'original':'15–20 Dec, full window','previously_unknown':'↳ Previously unclassified','known_suffix':'↳ Previously checked','later_sample':'21–26 Dec, separate'}[r['sample']]
        hist.append(mdrow(label,n(r,'repay_events'),n(r,'flash_zero_zero'),n(r,'prior_reductions'),n(r,'full'),n(r,'partial'),n(r,'pair_closes'),fmt(r['prior_usdc'],2)))
    hist='\n'.join(hist)
    money=[];sizes=[]
    for a in ASSETS:
        v=D.amount(a);c=D.amount(a,'full');q=D.amount(a,'partial')
        money.append(mdrow(a,n(D.amount(a,'raw'),'repay_events'),n(c),n(q),n(v,'unique_positions'),fmt(c['prior_payment_tokens'],2),fmt(q['prior_payment_tokens'],2),fmt(v['prior_payment_tokens'],2),fmt(v['prior_payment_usd'],2)))
        d=D.size(a,'borrow_draw');opening=D.size(a,'opening_debt');pay=D.size(a,'payment')
        sizes.append(mdrow(a,n(d,'n'),fmt(d['p25'],2),fmt(d['p50'],2),fmt(d['p75'],2),fmt(d['p90'],2),fmt(opening['p50'],2),fmt(pay['p50'],2)))
    money='\n'.join(money);sizes='\n'.join(sizes)
    time=[]
    for name,k in [('Same transaction','same_tx'),('All collateral, same transaction','same_tx_all_collateral'),('Through 5 minutes','same_or_after_5m'),('Through 1 hour','same_or_after_1h'),('Through 24 hours','same_or_after_24h')]:
        def cell(co):
            r=D.win(k,co)
            return f"{r['matched']}/{r['denominator']} ({pc(r['pct'])})"
        time.append(mdrow(name,cell('pool'),cell('usdc_among_debts'),cell('pair_G'),D.win(k)['censored']))
    time='\n'.join(time)
    source=[]
    for name,k in [('Ordinary draw','borrow'),('Residual flash debt','flash_remainder'),('Debt taken in liquidation','liquidation'),('Mixed opening','mixed')]:
        r=D.select('payments_by_origin',episode_origin=k)
        source.append(mdrow(name,n(r),n(r,'full'),n(r,'partial'),n(r,'unique_positions'),n(r,'flash_same_transaction'),fmt(r['usd'],2)))
    source='\n'.join(source)
    rawrows=[]
    for name,k in [('Full repayment','full'),('Partial repayment','partial'),('Flash return without prior-debt reduction','flash_no_reduction'),('Liquidation settlement by filler','liquidation'),('Reserve change','rotation'),('Other zero to zero','other_zero_zero'),('Other, no reduction','other_no_reduction'),('Transfer plus payment','mixed_transfer'),('Unclassified','unclassified'),('**Total**','all')]:
        a=D.select('repay_action_bridge',category=k)
        if k not in ['all','full','partial','flash_no_reduction','liquidation','unclassified'] and not int(a['position_actions']):continue
        rawrows.append(mdrow(name,n(a,'raw_repay_events'),n(a),n(a,'unique_positions'),n(a,'flash_same_position'),n(a,'flash_elsewhere')))
    rawrows='\n'.join(rawrows)
    periods=[]
    for z1 in D.many('series',grain='month'):
        periods.append(mdrow({'10':'6–31 Oct','11':'Nov','12':'1–29 Dec'}[z1['period'][-2:]],n(z1,'raw_repay_events'),n(z1,'full'),n(z1,'partial'),n(z1,'unique_positions'),n(z1,'pair_G_closed'),fmt(z1['payments_usd'],2)))
    periods='\n'.join(periods)
    at=D.select('lendwise_hourly_check',hour_utc='2026-12-24T22:00:00Z',asset='USDC')
    dayCounts={a:sum(int(r['observed']) for r in D.many('lendwise_daily',asset=a)) for a in ASSETS}
    lwhours=sum(r['samples']=='6' for r in D.tables['lendwise_hourly_check'])
    maxutil=max(abs(float(r['util_diff_bp'])) for r in rate)
    maxbr=max(abs(float(r['borrow_diff_bp'])) for r in rate)
    maxsr=max(abs(float(r['supply_diff_bp'])) for r in rate)
    maxliq=max(abs(float(r['local_liquidity_proxy_usd'])-float(r['lw_liquidity_proxy_usd'])) for r in rate)
    spi='\n'.join(mdrow(day(r['day']),r['above_95pct']+'/'+r['samples'],pc(float(r['local_mean_borrow_apy'])*100),pc(float(r['lw_borrow_apy'])*100)) for r in D.tables['rate_spikes'])
    label='**Cutoff verified.** [Ledger {last_ledger}](https://horizon.stellar.org/ledgers/{last_ledger}) closed at {last_utc}. Its hash links to the [next header](https://horizon.stellar.org/ledgers/{next_ledger}) on 30 December.'.format(**D.cut) if D.complete else '**Provisional through '+D.last+'.** The last UTC day is incomplete.'
    rate_csv=D.many('lendwise_daily',asset='USDC',observed=1)
    rate_median=statistics.median(float(x['borrow_base'])*100 for x in rate_csv)
    fp=D.select('funding_indicators',scope='all',outcome='full')
    sp=D.select('funding_indicators',scope='all',outcome='partial')
    money_before=[]
    for label2,r in [('Full',fp),('Partial',sp)]:
        money_before.append(mdrow(label2,n(r),n(r,'no_prior_inflow_all_covered'),n(r,'earlier_inflow_initially_short'),
                             n(r,'earlier_inflow_initially_enough'),n(r,'withdrawal_offset'),n(r,'unknown_initial_balance')))
    money_before='\n'.join(money_before)
    entry=lambda days,group='all':D.select('first_observed_pair',entry=group,horizon_days=days)
    entered=entry(7);blocked7=entry(7,'blocked');blocked30=entry(30,'blocked')
    survival=[]
    for days in (1,7,30):
        x=entry(days);y=entry(days,'blocked')
        survival.append(mdrow(days,x['eligible'],x['censored'],x['full'],x['partial_only'],x['no_payment_open'],
              x['nonpayment_end'],y['full']+'/'+y['eligible']))
    survival='\n'.join(survival)
    daily=D.many('market_daily_check',paired_full_day=1)
    diagnostics=[];liquidity=[]
    for asset in ASSETS:
        controls=[r for r in daily if r['asset']==asset]
        v=D.levels(asset)
        liquidity.append(mdrow(asset,v['n'],pc(Decimal(v['util'])*100,2),fmt(v['local'],2),
                                fmt(v['external'],2),fmt(v['minimum'],2),day(v['day'])))
        def worst(k):return max(abs(Decimal(z[k])) for z in controls if z[k]!='')
        diagnostics.append(mdrow(asset,len(controls),fmt(worst('util_diff_bp'),4),fmt(worst('borrow_diff_bp'),4),
                              fmt(worst('supply_diff_bp'),4),pc(worst('diff_liquidity_pct'),4)))
    diagnostics='\n'.join(diagnostics)
    liquidity='\n'.join(liquidity)
    most=max(daily,key=lambda z:abs(Decimal(z['util_diff_bp'])))
    gaps=D.checks['oracle']['interval_gaps']
    states=D.tables['state_links']
    actual_flash_no_debt=total([r for r in flash if r['debt_result']=='zero_zero'],'flash_events')
    without_repay=total([r for r in flash if r['also_repay']=='no'],'flash_events')
    seven=entry(7,'initial_withdrawal_possible')
    available=total(D.many('prefunding_routes',outcome='full',minutes_before=5),'position_actions')
    no_inc=D.num('prefunding_routes','position_actions',outcome='full',minutes_before=5,observed_increase_type='no_observed_increase')
    sensitive=lambda x:D.select('price_sensitivity',improvement_bps=x)
    test_stage=lambda m,b:D.select('staging_model',scope='short_both',minutes_before=m,price_haircut_bps=b)
    stage5=test_stage(5,0)
    ice=[r for r in D.tables['status'] if r['status_after'] in ('2','3') and int(r['ledger'])>=A['pool_activation_ledger']]
    close_ct=D.select('concentration',cohort='pool',metric='full')
    with_contract=D.sensitivity('contract_C')
    with_gate=D.sensitivity('age_gt_5m_ge_1usd_G_clean')
    new_input=int(available)-no_inc
    rpc_rows=D.tables.get('rpc_coverage',[])
    rpc_note=('A recent cross-check matched the archive to '+fmt(total(rpc_rows,'rpc_events'))+' [public RPC events](data/rpc_coverage.csv).') if rpc_rows else 'This replay omits the expired rolling RPC check.'
    discovery_segments=A['discovery'].get('segments',[])
    extra_ledgers=sum(x['ledgers'] for x in discovery_segments if x.get('provider')=='stellar_rpc')
    discovery_note=('[Stellar Index](https://docs.stellarindex.io/stellar-index.v1.yaml) located events through L'+str(discovery_segments[0]['end_exclusive']-1)+'. After a stale page on refresh, Stellar RPC took over discovery from the following ledger. This added '+fmt(extra_ledgers)+' pool-event ledgers checked directly against the archive.' if extra_ledgers else '[Stellar Index](https://docs.stellarindex.io/stellar-index.v1.yaml) located the pool events.')
    balance_note='An independent comparison checks final dToken and bToken totals against [public reserve entries](data/end_state.csv).' if D.cut.get('pool_entry_check') else 'The [last reserve update](data/end_state.csv) provides the ending totals.'
    # The historical pair is an immutable supplement to the final period.
    strict_block=''
    dealer_note=''
    if D.complete:
        m,stress,dealer=check_comparison(D.out)
        assert stable['payment_usdc']==m['payment']
        strict_block=f"""### Two closes with a shortfall at both snapshots

In the final five minutes the accounts received **{fmt(m['observed_incoming'],4)} USDC**. They repaid {fmt(m['payment'],4)} and retained {fmt(m['observed_excess'],4)} USDC. Both withdrew all collateral after closing. The repayments and withdrawals cost {fmt(m['total_fee'],7)} XLM in network fees. The cost of acquiring that USDC is unknown.

**Modeled comparison.** Every route ends with zero debt, the remaining XLM outside Blend and any spent outside capital replenished. Each close uses its own historical prices and available amounts just before repayment. The table sums the two results. Staging took three modeled sales per position. The Unborrow dealer covers the payment and conversion at zero profit.

| Route | Borrower network fees (XLM) | Free XLM from collateral |
|---|---:|---:|
| Prefund USDC, then sell XLM to restore it | {fmt(m['fself'],5)} | {fmt(m['self'],4)} |
| Release and sell XLM in stages | {fmt(m['stageCost'],5)} | {fmt(m['staged'],4)} |
| Unborrow, then withdraw the balance | {fmt(m['guard'],5)} | {fmt(dealer[0,0]['borrower_net_xlm'],4)} |

With identical exchange access, the modeled Unborrow route left borrowers **{fmt(m['extraVsStage'],4)} XLM less** than staging. A further dealer cost of 10 bp of debt widened the gap to {fmt(-Decimal(dealer[10,0]['over_stage_xlm']),2)} XLM. Both closes occurred under **Admin Active (0)**. One episode had a prior liquidation. The V2.1 Testnet interface reviewed here requires status 1. Dealer profitability and willingness to pay for a locked price remain unknown.

See the [historical exit analysis](strict/METHOD.md) for flash liquidity, break-even spreads and Guard constraints, with [route sensitivities](strict/scenarios.csv) and [dealer scenarios](strict/dealer.csv).

"""
        dealer_note=f"""## Dealer Economics

**History.** {n(C)} of {n(S)} repayments cleared all debt. Both strict closes ({fmt(m['payment'],2)} USDC) used incoming funds. At historical prices, modeled staging left {fmt(m['extraVsStage'],4)} XLM more in total than Unborrow with no dealer overhead or margin.

**Dealer model.** [10 separate snapshots of indicative quotes](SOURCES.md#dealer-economics) covered six debt sizes on 29–30 December 2026. Matching staged cost implied a dealer loss in **all 60 direct Classic comparisons**. Depending on debt size, the median premium over staging was **1.50 to 2.46 basis points (bp) of debt** for dealer break-even or **6.51 to 7.47 bp** for a 5 bp net margin. At a 5 bp opening premium, **0 of 234** synchronized scenarios combined borrower savings and dealer profit.

**Mutual benefit.** Cheaper hedging could let a dealer quote above break-even yet below the borrower’s best feasible exit cost after fees. Willingness to pay extra for a locked price remains unproven.

"""
    D.save('REPORT.md',f"""# Unborrow: Blend V2.1 Repayment & Exit Analytics

**Blend Fixed V2.1 on Stellar Mainnet**

{D.period}

[Dashboard](index.html) / [Appendix A](APPENDIX.md) / [Methods](METHODOLOGY.md) / [Data](DATA.md) / [Dune guide](DASHBOARD.md) / [Sources](SOURCES.md)

## What the history shows

**{n(S)} repayments reduced existing debt across {n(S,'unique_positions')} positions.** They accounted for {frac(S['position_actions'],R['position_actions'],2)} of the {n(R)} position actions containing a `repay` event. Of these, {n(C)} cleared all reserves and {n(P)} left debt outstanding. Using pre-payment oracle prices gives an estimated **{fmt(S['paid_usd'],2)} USD** in repayments, including {fmt(C['paid_usd'],2)} USD in final payments and {fmt(P['paid_usd'],2)} USD in partial payments.

One position accounted for **{pc(close_ct['top1_usd_pct'])} of full repayment volume in USD**. A position is a pool key. One person may control several keys.

For Unborrow, we examined ordinary Stellar accounts (G) with only XLM collateral, only USDC debt and no other deposits. They recorded **{n(G)} closes across {n(G,'unique_positions')} positions**. We found {n(g0,'matched')} withdrawals of prior collateral in the closing transactions. Including the next five minutes raises that count to {g['matched']} closes with a withdrawal.

**{n(stable)} closes totaling {fmt(stable['payment_usdc'],2)} USDC passed the strict screen.** At both 60 and 5 minutes before payment, the accounts held zero USDC. Selling all free and immediately withdrawable XLM in one step at the oracle price would have fallen short. Five minutes before payment, the pool was in Admin Active status (0) in {n(stable,'admin_active')} cases.

By the start of the repayment transaction, USDC balances covered {n(p0,'line_covers')} of {n(G)} closes. In {n(stable,'increase_via_classic_payment')} of {n(stable)} strict matches, Stellar Classic payments brought in USDC during the final five minutes. A fixed-price model also allows {stage5['zero_in_model']} staged exits. **Demand for Unborrow remains unmeasured.** We still need to test whether borrowers will pay to lock in a price and settle in one transaction, how dealers compete and what margin they can earn.

## Observation window

The [Blend announcement](https://github.com/blend-capital/blend-contracts-v2/discussions/64) gives 30 September for contract release and 6 October at 03:00:02 UTC for activation. Lending began earlier that day. The pool first moved from On Ice (3) to Active (1) at **01:35:22 UTC on 6 October**, [ledger 64792948](https://horizon.stellar.org/ledgers/64792948). The first `borrow` appeared at [01:37:37](https://horizon.stellar.org/ledgers/64792975). The [03:00:02 ledger](https://horizon.stellar.org/ledgers/64793964) contains a Backstop `distribute` event with no pool status change. Starting there would miss {n(control,'all_asset_borrows')} draws and {n(control,'all_asset_real')} partial XLM repayment. USDC results are unchanged. See [activation evidence](checks/activation.json) and [status history](data/status.csv).

{label}

## Debt outcomes and financing

The unit is one pool position in one transaction. We compare integer debt shares in `Positions.liabilities` across XLM, USDC and EURC immediately before and after execution. An auction filler can repay newly assumed debt at once. With no debt of its own beforehand, that payment settles a liquidation.

| Action outcome | Repay events | Actions | Positions | Same-position flash | Other flash only |
|---|---:|---:|---:|---:|---:|
{rawrows}

An action has one outcome. A position can make several payments. Of {fmt(paid_n)} paying positions, {fmt(paid_n-partial_n)} made only full payments, {fmt(paid_n-closed_n)} only partial ones and {fmt(overlap)} both.

Partial actions contained {n(rep,'logs_for_old_debt')} events against prior debt and {n(rep,'logs_for_flash_leg')} flash returns. In total, {n(R,'raw_repay_events')} events grouped into {n(raw,'reserve_legs')} reserve legs and {n(R)} position actions. At reserve level, {n(ac,'logs_for_old_debt')} events reduced prior debt, {n(ac,'logs_for_flash_leg')} repaid flash principal without reducing prior debt in that reserve and {n(liquid,'raw_repay_events')} settled liquidations. In {n(rep,'cleared_one_reserve_only')} partial actions, an entire reserve was cleared while debt remained elsewhere. Compare the [event counts](data/repay_event_bridge.csv) and [action counts](data/repay_action_bridge.csv).

![Debt outcomes by flash-loan marker](charts/01-funding.svg)

**Flash financing is a separate dimension.** Of {fmt(total_flash)} Fixed V2.1 `flash_loan` issues, {fmt(actual_flash_no_debt)} had zero position debt on both sides of the transaction. {fmt(without_repay)} had no `repay` for that position. Flash markers coincided with {n(P,'with_any_flash')} partial repayments and {n(C,'with_any_flash')} full closes. In the mixed actions, the old debt was repaid in another asset, worth about [{fmt(total(marks,'marked_usd'),2)} USD](data/mixed_flash.csv). [New flash issues](data/flash_issuance.csv) are reported separately.

**Liquidations.** The pool opened {n(l,'created')} user auctions and recorded {n(l,'fills')} fills on {n(l,'unique_targets')} positions. Of the fill transactions, {n(l,'fill_tx_with_repay')} contained `repay` and {n(l,'fill_tx_with_flash')} carried a flash marker. In {n(l,'debtor_no_debt_after')} of the {n(l,'fills')} fills, the liquidated position ended with zero debt. A further {n(interest,'fills')} fills concerned interest. See [auction types](data/auction_types.csv) and [transferred liabilities](data/liquidation_amounts.csv).

### How the debt originated

| Start of the debt episode | Payments | Full | Partial | Positions | Flash at payment | Est. USD |
|---|---:|---:|---:|---:|---:|---:|
{source}

Debt acquired in a liquidation and paid in a later transaction is prior debt at the next transaction boundary. Restricting the sample to episodes opened by `borrow` without taking liquidation debt leaves {n(b)} payments on {n(b,'unique_positions')} positions, about {fmt(b['paid_usd'],2)} USD. Even here, a [transfer from the position](data/payment_routes.csv) cannot establish who owned the funds.

### Funds at transaction start

| Payment | Actions | Covered, no prior inflow | Inflow, initially short | Inflow, already covered | Withdrawal offset | Unknown balance |
|---|---:|---:|---:|---:|---:|---:|
{money_before}

An inflow must be in the same asset and precede the position's first transfer to the pool. In {n(fp,'withdrawal_sender')} full closes, the sender also emitted `withdraw` outside Fixed V2.1. With an offset, repayment and withdrawal of the same asset enter the net transfer. Signals can overlap across assets and with flash loans. A sufficient opening balance says nothing about earlier funding. See [token flows](data/payment_balances.csv) and [action indicators](data/funding_indicators.csv).

**Before the transaction.** In **{funding['qualifying_repayments']} of {funding['direct_repayments']} direct USDC repayments ({pc(funding['qualifying_share_pct'])})**, a balance increase covered a shortfall in the preceding five minutes. Of these, {D.funding['partial']['qualifying_repayments']} reduced debt without closing the position. [Appendix A](APPENDIX.md) examines the last trustline write across collateral types and tests alternative time windows. These successful payments show a recurring funding step. They cannot establish willingness to pay to remove it.

## Repayment volume and loan sizes

| Asset | Raw events | Full | Partial | Positions | Full tokens | Partial tokens | Total tokens | Est. USD |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
{money}

Each reserve payment inherits the outcome of the whole position. A final payment can be a small fraction of the original draw. Payments include interest. See the [seven-decimal amounts](data/amounts.csv) and [funding breakdown](data/asset_funding.csv).

There were {fmt(gs['opened'])} [nonzero debt episodes](data/loan_episodes.csv) across {fmt(gs['unique_positions'])} positions, including residual flash debt and liabilities taken on in liquidations. At the cutoff, {fmt(gs['still_open'])} episodes were still open. Payments occurred in {n(S,'debt_episodes')} episodes. A close-to-open ratio would ignore the unequal time available to repay.

| Asset | Draws | P25 | Median | P75 | P90 | Median opening debt | Median payment |
|---|---:|---:|---:|---:|---:|---:|---:|
{sizes}

Each draw is one tranche. Opening debt is the balance after the first transaction of a `borrow` episode. USDC draws totaled {fmt(Usd['total'],2)} USDC. One position accounted for {pc(Usd['top_position_pct'],2)}. Removing it leaves {fmt(Usd['excl_top_position'],2)} USDC. A balance on a given date measures a different quantity. See [size bins](data/loan_size_bins.csv) and [quantiles and concentration](data/loan_size_summary.csv).

![USDC draws and payments by size](charts/03-usdc-sizes.svg)

## Timing and repeat activity

| UTC month | Repay events | Full | Partial | Paying positions | G pair closes | Est. USD repaid |
|---|---:|---:|---:|---:|---:|---:|
{periods}

![Weekly full and partial repayments](charts/02-weekly.svg)

In {n(fast)} of {n(C)} cases, the debt was open for at most five minutes. **{n(same)} closes** followed a draw in a separate transaction in the same ledger. Those closes came from {n(same,'unique_positions')} position and accounted for **{frac(same['closing_usd'],C['paid_usd'])} of closing value**. Requiring prior-ledger debt leaves {n(prior)} closes worth {fmt(prior['closing_usd'],2)} USD. The main measure uses transaction boundaries and includes fast cycles.

In {n(tiny)} closes the final payment was below $1, including {n(first)} after earlier partial payments. Requiring more than five minutes and at least $1 leaves {n(clean)} closes on {n(clean,'unique_positions')} positions. These are sensitivity tests. See [debt age](data/closure_age.csv), [thresholds](data/closure_sensitivity.csv) and [concentration](data/concentration.csv).

The top three positions contributed {pc(close_ct['top3_usd_pct'],2)} of final payment value in USD. Contract accounts (C) made {n(with_contract)} closes across {n(with_contract,'unique_positions')} positions. A stricter sample retains {n(with_gate)} closes on {n(with_gate,'unique_positions')} positions. It requires ordinary accounts (G), a `borrow` origin, more than five minutes of debt, a final payment of at least $1 and no liquidation participation on either side during the episode. Account control remains unknown.

## Collateral withdrawals

| Window | Pool | USDC among debts | XLM / USDC only, G | Pool closes excluded |
|---|---:|---:|---:|---:|
{time}

The denominator includes only closes observable through the end of each window. Rows overlap.

Repeated closes matter. Same-transaction withdrawals appeared on **{t['unique_matched']} of {t['unique_positions']} positions** ({pc(t['position_pct'])}) and represented {pc(t['volume_pct'])} of final payment USD. Including the next five minutes raises coverage to {w5['unique_matched']} of {w5['unique_positions']} positions and {pc(w5['volume_pct'])} by value. These amounts measure debt repaid. Collateral values are outside this metric. The broader ±5 minute check also includes earlier withdrawals and possible reborrowing. See [window definitions and denominators](data/closure_windows.csv).

![Withdrawals of existing collateral](charts/04-withdrawals.svg)

## Which Unborrow scenarios can be tested?

**1. Close the debt and release XLM.** Of {n(u)} USDC payments, {n(uc)} cleared every reserve. The single-pair G accounts recorded {n(p)} payments across {n(p,'unique_positions')} positions. There were {n(gp)} partial payments and {n(G)} full closes across {n(G,'unique_positions')} positions. Final payments totaled {fmt(G['paid_usdc'],7)} USDC. The largest position accounted for {pc(D.size('USDC','full_pair_G')['top_position_pct'],2)}. In {n(aged)} cases the episode lasted more than a day. There were {n(g0,'matched')} same-transaction XLM withdrawals. Including the next five minutes yields {g['matched']} of {g['denominator']} closes across {g['unique_matched']} positions.

**2. Replace upfront USDC.** We estimated how much XLM could be withdrawn while the debt was open. We checked the authorized USDC balance, master-key threshold and a fee buffer, then tested whether free XLM plus the permitted withdrawal could pay off the debt at oracle prices. The columns sample different moments before payment and overlap.

| Screen among G pair closes | 60 min before | 5 min before | Transaction start |
|---|---:|---:|---:|
| Single pair at payment | {n(G)} | {n(G)} | {n(G)} |
| Same debt already open, position and market observable | {p60['market_observed']} | {p5['market_observed']} | {p0['market_observed']} |
| Required withdrawal would breach health or minimum collateral | {p60['constrained']} | {p5['constrained']} | {p0['constrained']} |
| Also zero USDC on an authorized trustline | {p60['constrained_zero']} | {p5['constrained_zero']} | {p0['constrained_zero']} |
| Also passes signing threshold and fee buffer | {n(D.screen('threshold_and_fee',60))} | {n(D.screen('threshold_and_fee',5))} | — |
| Still short after adding free XLM | {n(s60)} | {n(s5)} | — |

A dash marks an additional zero-USDC test omitted at transaction start. At five minutes, {n(p5,'episode_not_open')} of the episodes had yet to begin. At one hour, {n(p60,'episode_not_open')} had yet to begin. Requiring all conditions at both horizons and an unchanged position leaves {n(stable)} closes, including {n(stable,'prior_liquidation')} with a prior liquidation fill in the same episode. Adding Active status (1) at both horizons leaves **{n(active)}**. This tests the effect of an eligibility rule. A status match alone cannot make the Testnet configuration usable on Mainnet.

Five minutes before closing, the USDC balance was zero in {n(p5,'line_zero')} of {n(p5,'wallet_observed')} observations. In {fmt(new_input)} closes the balance increased in the last five minutes. Its ultimate source can remain unknown. See [balances](data/prefunding.csv), [observed inflows](data/prefunding_routes.csv) and [intersections](data/historical_screen.csv).

**A similar shortfall precedes partial payments.** Across all {n(p)} pair payments, {n(both_all)} on {n(both_all,'unique_positions')} positions passed both snapshots. These include {n(stable)} closes and {n(both_partial)} partial payments. The partial payments alone totaled {fmt(both_partial['payment_usdc'],2)} USDC. {partial_wallet} A funding gap alone cannot reveal an intention to close. Compare [outcomes under the same screen](data/historical_screen.csv).

**Exchange price sensitivity.** With pool rules fixed, a 1% improvement in USDC per XLM leaves {sensitive(100)['short_both']} short at both horizons. The counts at 5% and 20% are {sensitive(500)['short_both']} and {sensitive(2000)['short_both']}. At the oracle price, excluding episodes with prior liquidation leaves {sensitive(0)['short_both_no_prior_liquidation']}. These [price scenarios](data/price_sensitivity.csv) measure headroom. Executability at those prices was outside this test.

![Account screen before full repayment](charts/05-unborrow.svg)

**3. Avoid several steps.** Earlier partial payments occurred in {n(D.sensitivity('all','pair_G'),'with_earlier_partial')} of the {n(G)} episodes. In {n(staged)} case, a partial payment, an XLM withdrawal and a full close occurred within one hour. Requiring a final payment of at least $1 leaves {n(D.sensitivity('staged_1h_at_least_1usd','pair_G'))}. The [sequence](data/closure_patterns.csv) does not identify how each step was funded or whether a swap was intended.

To compare with the staged route in `docs/market-fit.md`, the [first model](data/staging_model.csv) starts with **zero USDC**. Each round uses only withdrawable XLM and recalculates debt. Using the five-minute states for both-horizon matches, {stage5['two_sales']} could close in two sales, {stage5['three_sales']} in three and {stage5['four_to_twelve_sales']} in four to twelve. With a 5% sale-price haircut the model clears {test_stage(5,500)['zero_in_model']} of {n(stable)}. Prices and indices stay fixed within each run. This exercise omits fees and depth. Its results are excluded from actual repayments.

**4. Close when new borrowing is restricted.** During On Ice periods after activation, {fmt(total(ice,'full'))} of {fmt(total(ice,'net_payments'))} repayments cleared all debt. The pool recorded {fmt(total(ice,'positive_usdc_payments'))} prior-debt payments in USDC, {fmt(total(ice,'pair_G_full'))} G pair closes and {fmt(total(ice,'flash_loan_events'))} pool flash issues. The earlier Testnet example provides no evidence of Mainnet dealer use in these [status intervals](data/status.csv).

{strict_block}### Starting from open positions

To include loans without later payment, we took {len(D.tables['open_midnights'])} midnight UTC snapshots. We counted each G position once, at its first open single-pair observation. This gave **{entered['unique_positions']} positions**. Follow-up remained within the same continuous debt episode. The last column shows closes over fully observed positions among those constrained at entry.

| Days | Full window | Censored | Closed by payment | Partial only | Open, unpaid | Other zero-debt exit | Constrained at entry |
|---|---:|---:|---:|---:|---:|---:|---:|
{survival}

Within seven days, {seven['full']} of {seven['eligible']} positions with an initial withdrawal available closed, versus {blocked7['full']} of {blocked7['eligible']} constrained positions. Wallet balances at entry were outside this test. Intraday episodes can fall between snapshots and longer horizons exclude recent entries. The groups are too small and heterogeneous to estimate the effect of a constraint on the decision to repay. See [midnight positions](data/open_midnights.csv) and [follow-up horizons](data/first_observed_pair.csv).

![Open positions and later repayment](charts/07-open-positions.svg)

{dealer_note}**Before Mainnet**, compare firm quotes with prefunding and staging at the same time and endpoint. Verify Guard eligibility, zero debt across all reserves, funding costs, hedge slippage after settlement, expiries and acceptance.

## Reconciliation with the earlier study

The comparison uses Unborrow's local `docs/market-fit.md`, `docs/market-fit/method.md`, `history.json` and `snapshot.json`. This table covers USDC in Fixed V2.1 only. The indented rows partition the first interval. The last interval is disjoint.

| Window | Repay events | Flash USDC, zero to zero | Prior debt reduced | Full | Partial | Pair closes | USDC repaid |
|---|---:|---:|---:|---:|---:|---:|---:|
{hist}

We reproduced {n(orig,'repay_events')} `repay` events on {n(orig,'unique_positions')} positions and {n(orig,'xlm_withdrawals')} XLM withdrawals. Within ±300 seconds, {n(orig,'matched_repay')} events matched on {n(orig,'matched_positions')} positions, with {n(orig,'same_tx')} same-transaction matches. **The earlier work left {n(unknown,'repay_events')} events unclassified.** These now resolve to {n(unknown,'flash_zero_zero')} flash returns with zero USDC debt at both boundaries, {n(unknown,'partial')} partial repayments and {n(unknown,'full')} closes. Of those closes, {n(unknown,'pair_closes')} meet the single-pair definition. Across {len(D.tables['market_fit_reconciliation'])} previously reported measures, {A['disagreements_prior']} differed. See [exact windows](data/market_fit_windows.csv) and [measure-by-measure checks](data/market_fit_reconciliation.csv).

At [ledger 66172327 on 24 December](https://horizon.stellar.org/ledgers/66172327), V2.1 had {linked[0]['replay_usdc_positions']} USDC debt positions, {linked[0]['last_observed_pair_G']} single-pair G positions and {linked[0]['model_constrained']} with withdrawal constraints. The earlier 66 positions and 7 candidates span two pools. At [ledger 66197951 on 26 December](https://horizon.stellar.org/ledgers/66197951), V2.1 had {linked[1]['replay_usdc_positions']}, {linked[1]['last_observed_pair_G']} and {linked[1]['model_constrained']} respectively. Both snapshots matched USDC debt shares to the integer unit.

The earlier wallet and fee screen reported four V2.1 positions owing 11,075.84 USDC and later three owing 10,513.14 USDC. We used those published controls without private snapshot rows. {later_note} The groups overlap and follow-up is short. Payment intent cannot be inferred from silence. See the [snapshot comparison](data/snapshot_comparison.csv).

## Rates and liquidity

[Lendwise](https://lendwise.fi/docs/api/graphql) provided a separate market check. Borrow and supply data cover {dayCounts['XLM']} of 85 days for XLM, {dayCounts['USDC']} for USDC and {dayCounts['EURC']} for EURC. A registry listing date cannot establish pool activation. GraphQL lacks the hour starting 02:00 UTC on 6 October. Missing observations remain blank.

For the launch period, the [Hubble history released by Lendwise](https://github.com/lendwise-fi/lendwise/tree/65072b13db1792eecf3ae5330cf4dbc8ec1cb4bd/docs/data/stellar-history) yielded {len(D.tables['lendwise_launch_check'])} matching end-of-hour observations across three reserves and 70 full hours, from 02:00 on 6 October until 00:00 on 9 October. Balances, utilization and both rates agreed to export precision. These [hour-end checks](data/lendwise_launch_check.csv) are kept separate from GraphQL arithmetic averages.

Of {lwhours} reserve-hours with six local samples, {len(rate)} were comparable. Maximum absolute differences were {fmt(maxutil,4)} basis points (bp) for utilization, {fmt(maxbr,4)} bp for base borrow APY, {fmt(maxsr,4)} bp for net supply APY and {fmt(maxliq,4)} USD for supply less debt. In the hour starting 22:00 UTC on 24 December, USDC utilization measured {pc(float(at['local_util'])*100,5)} locally and {pc(float(at['lw_util'])*100,5)} externally. Individual ledgers can differ materially from an hourly average.

Median daily USDC borrow APY was {pc(rate_median,2)}. The initial API filter hid three extreme days. We checked each separately. The percentages are annualized. Actual one-day accrual is much smaller.

| Date | Samples over 95% utilization | Mean modeled APY | Lendwise |
|---|---:|---:|---:|
{spi}

![USDC utilization and borrow APY](charts/06-rates.svg)

### Liquidity

For each reserve we measure daily mean supply less debt in native token units. Medians and minima use shared, fully observed days. Even the lowest daily mean can conceal brief intraday shortages.

| Token | Days | Median XDR utilization | Median XDR balance | Median Lendwise balance | Lowest XDR daily mean | Date |
|---|---:|---:|---:|---:|---:|---|
{liquidity}

### Daily reconciliation

A matched day requires 24 available hours on each side and 144 local observations. These are maximum absolute gaps. Both series use daily compounding, exclude incentives and deduct the supply fee. The CSV also records the Blend interface's weekly supply compounding.

| Reserve | Paired days | Utilization (bp) | Borrow APY (bp) | Supply APY (bp) | Supply less debt |
|---|---:|---:|---:|---:|---:|
{diagnostics}

We compare the mean token balance relative to the external value. The largest utilization gap was {fmt(abs(Decimal(most['util_diff_bp'])),4)} bp for {most['asset']} on {day(most['day'])}. Having 24 hours of coverage cannot guarantee identical sampling times or frequencies within each hour. The cause of the gap remains uncertain. The withdrawal test separately used the pool's actual XLM balance. See [daily comparisons](data/market_daily_check.csv), [Lendwise](data/lendwise_daily.csv), [control hours](data/lendwise_hourly_check.csv) and [spikes](data/rate_spikes.csv).

## Evidence and limits

The history cannot identify how many people abandoned an exit for lack of funds. It provides no basis for annualizing demand, sizing a market or projecting revenue.

{discovery_note} Execution evidence throughout comes from [Stellar's public XDR archive](https://stellar.org/blog/developers/rpc-now-with-infinite-scroll). We checked all {fmt(A['ledgers_checked'])} discovered pool-event ledgers, including setup, and matched pre- and post-state on {fmt(sql['position_actions'])} `repay` actions. We retained {fmt(sql['retained_identical_events'])} identical events beyond the first in each transaction group. Mismatches in debt shares, deposits, transfers and the separate local SQL classification numbered {A['continuity']}, {A['depositContinuity']}, {A['transfer_mismatches']} and {sql['classification_mismatches']} respectively. {balance_note}

We compared {fmt(total(states,'prestate_comparisons'))} [consecutive position and reserve states](data/state_links.csv). In {fmt(total(states,'extra_links'))} cases the last-modified ledger pointed to an intermediate write. Follow-up found {fmt(total(states,'additional_unchanged_writes'))} unchanged rewrites without a pool event.

{rpc_note} Outside the RPC window, an event missed entirely by the initial index and leaving no trace in later state cannot be ruled out. The oracle schedule had {gaps} intervals other than five minutes. We priced {A['usd_priced']} of {A['prior_debt_reductions']} payments without interpolation. See [coverage](checks/coverage.json), [debt shares](data/debt_share_changes.csv) and [oracle checks](checks/oracle.json).

We examined the [Dune schema](https://dune.com/docs/data-catalog/stellar/overview) and tested {len(sql['queries'])} DuneSQL queries locally after translating them into DuckDB against fields reconstructed from XDR. There were no remote SQL runs on Dune, [Hubble](https://developers.stellar.org/docs/data/analytics/hubble) or [Allium](https://docs.allium.so/historical-data/supported-blockchains/other-ecosystems/stellar/lending/loans). This release needs no Dune login. No transactions, signatures, paid queries or publication were involved.
""")
if __name__=='__main__':render(Study())
