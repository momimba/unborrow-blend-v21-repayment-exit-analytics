"""Offline reconciliation against the frozen pool tables. No historical API calls."""
from decimal import Decimal as D
import re
from dataset import total,frac
from appendix import SOURCES

def check(d):
    t=d.appendix
    c=d.funding_checks
    names={'usdc_funding'+x for x in ('','_funnel','_groups','_sources','_windows')}
    assert set(t)==names
    assert {p.name for p in (d.out/'appendix').iterdir() if p.name!='.DS_Store'}=={
        *(n+'.csv' for n in names),'checks.json'}
    for rows in t.values():
        assert rows and all(None not in r and None not in r.values() for r in rows)
        for r in rows:
            for k,v in r.items():
                if k not in ('outcome','stage','source'):assert re.fullmatch(r'\d+(?:\.\d+)?',v),k
    assert c['network']=='Stellar Mainnet' and c['asset']=='USDC' and c['asset_decimals']==7
    assert c['pool']=='CBAKAZUEJBAFA2DCGBRS2WKJT3FNIMJBHTFL76AY7XMAVEINQNNIQWAO'
    assert (c['first_ledger'],c['first_utc'])==(d.audit['pool_activation_ledger'],d.audit['activation_utc'])
    assert (c['last_ledger'],c['last_utc'])==(d.cut['last_ledger'],d.cut['last_utc'])
    assert c['pool_event_ledgers']==d.audit['ledgers_checked'] and c['repayment_ledgers']==11461
    for name in ('locator_sha256','repayment_proof_sha256','predecessor_headers_sha256',
                 'repayment_metadata_sha256','predecessor_xdr_sha256'):
        assert re.fullmatch('[a-f0-9]{64}',c[name]),name

    f={r['stage']:int(r['count']) for r in t['usdc_funding_funnel']}
    assert len(f)==len(t['usdc_funding_funnel'])==14
    assert f['raw_repay_events']==d.audit['xdr_repay_count']
    assert f['position_actions']==int(d.raw['position_actions'])
    for k,category in [('flash_returns_excluded','flash_no_reduction'),('liquidations_excluded','liquidation')]:
        assert f[k]==d.num('repay_action_bridge','position_actions',category=category)
    assert f['position_actions']-f['flash_returns_excluded']-f['liquidations_excluded']==f['prior_debt_reductions']==int(d.S['position_actions'])
    balances=d.many('payment_balances',asset='USDC')
    assert f['usdc_reductions']==int(d.amount('USDC')['position_actions'])==total(balances,'position_actions')
    assert f['contract_legs_excluded']==total(balances,'contract_C')
    assert f['account_legs']==total(balances,'account_G')==c['reconciled_snapshots']==c['predecessor_ledgers']
    assert c['unresolved_snapshots']==0
    assert f['withdrawal_offsets_excluded']==1
    assert D(c['offset_usdc'])==total([r for r in balances if r['mode']=='withdrawal_offset' and int(r['account_G'])],'prior_payment_tokens')
    assert f['account_legs']-f['withdrawal_offsets_excluded']==f['direct_repayments']
    a=d.funding['all']
    assert len(t['usdc_funding'])==3 and set(d.funding)=={'all','full','partial'}
    direct=int(a['direct_repayments'])
    matches=int(a['qualifying_repayments'])
    assert direct==f['direct_repayments']==125 and matches==f['shortfall_covered']==79
    assert [int(d.funding[k]['qualifying_repayments']) for k in ('partial','full')]==[64,15]
    assert direct==matches+f['outside_window']+f['already_sufficient']+f['balance_neutral_release']
    assert [f[k] for k in ('outside_window','already_sufficient','balance_neutral_release')]==[27,18,1]
    for outcome,r in d.funding.items():
        n,m=int(r['direct_repayments']),int(r['qualifying_repayments'])
        assert m<=n and frac(m,n)==r['qualifying_share_pct']+'%'
        assert 0<int(r['qualifying_accounts'])<=int(r['direct_accounts'])<=n
        assert 0<int(r['qualifying_utc_dates'])<=int(r['direct_utc_dates'])<=n
        assert 0<=int(r['zero_available_before'])<=m
        assert 0<D(r['qualifying_payment_usdc'])<=D(r['direct_payment_usdc'])
        if outcome!='all':
            route=d.select('payment_routes',asset='USDC',outcome=outcome,observed_transfer='position_address')
            balance=d.select('payment_balances',asset='USDC',outcome=outcome,mode='enough_no_prior_inflow')
            assert n==int(route['position_actions'])==int(balance['account_G'])==int(balance['verified_balance_change'])
            assert D(r['direct_payment_usdc'])==D(route['prior_payment_tokens'])==D(balance['prior_payment_tokens'])
    for key in ('direct_repayments','qualifying_repayments','direct_payment_usdc','qualifying_payment_usdc','zero_available_before'):
        assert D(a[key])==D(d.funding['partial'][key])+D(d.funding['full'][key])
    assert [int(a[k]) for k in ('direct_accounts','qualifying_accounts','direct_utc_dates','qualifying_utc_dates')]==[32,25,47,40]
    assert [D(a[k]) for k in ('direct_median_usdc','qualifying_median_usdc','qualifying_median_seconds','zero_available_before')]==[D('100.0475493'),500,50,37]
    assert c['qualifying_payment_usdc']==a['qualifying_payment_usdc']=='210033.5099578'
    assert D(c['shortfall_before_usdc'])<=D(a['qualifying_payment_usdc'])<=D(c['gross_transfers_usdc'])
    assert D(c['shortfall_before_usdc'])<=D(c['net_balance_increase_usdc'])
    assert c['increase_below_payment']==24 and c['increase_below_shortfall']==0
    assert c['gross_above_payment']==20 and c['gross_threshold_matches']==matches
    assert c['gross_threshold_membership_changes']==0
    assert c['include_flat_balance']==matches+f['balance_neutral_release']
    assert c['distinct_preceding_transactions']==c['qualifying_transfers_reconciled']==matches
    sources=t['usdc_funding_sources']
    assert len(sources)==len(SOURCES) and {r['source'] for r in sources}==set(SOURCES)
    assert total(sources,'repayments')==matches

    windows=t['usdc_funding_windows']
    assert [int(r['window_seconds']) for r in windows]==[60,180,300,600,3600]
    assert [int(r['qualifying_repayments']) for r in windows]==[50,73,79,82,88]
    assert c['window_seconds']==300
    for r in windows:
        n=int(r['qualifying_repayments'])
        assert n<=int(r['modifications_in_window'])<=int(r['direct_repayments'])==direct
        assert n==int(r['qualifying_partial'])+int(r['qualifying_full'])
        assert D(r['qualifying_share_pct'])==D(frac(n,direct)[:-1])
        if int(r['window_seconds'])==c['window_seconds']:
            assert n==matches and int(r['modifications_in_window'])==direct-f['outside_window']
            for k in ('partial','full'):assert r['qualifying_'+k]==d.funding[k]['qualifying_repayments']
    groups=t['usdc_funding_groups']
    assert [tuple(int(r[k]) for k in ('group_gap_seconds','funding_window_seconds','groups','groups_with_match','groups_starting_with_match'))
            for r in groups]==[(300,300,99,61,60),(900,300,93,59,56),(3600,300,84,56,51)]
