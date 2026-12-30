"""Offline accounting checks for the two historical closes, using only aggregates."""
from decimal import Decimal as N
import json,csv
from pathlib import Path

def load(base):
    def records(f):
        with (base/f).open(encoding='utf-8',newline='') as v:
            return list(csv.DictReader(v))
    m=json.loads((base/'metrics.json').read_text(encoding='utf-8'),parse_float=N)
    s={r['scenario']:r for r in records('scenarios.csv')}
    d={(int(r['cost_bp']),int(r['relative_hedge_price_bp'])):r for r in records('dealer.csv')}
    return m,s,d

def check(root):
    root=Path(root)
    m,s,d=load(root/'strict')
    p=s['payment']
    with (root/'data/historical_screen.csv').open(encoding='utf-8',newline='') as f:
        rows=[q for q in csv.DictReader(f) if q['outcome']=='full' and q['step']=='stable_both_horizons']
    assert len(rows)==2
    for q in rows:
        assert q['position_actions']==q['unique_positions']==q['admin_active']==q['funded_before_tx']=='2'
        assert q['increase_via_classic_payment']==q['collateral_same_or_next_5m']=='2'
        assert q['prior_liquidation']=='1' and q['observed_flash']=='0'
        assert q['payment_usdc']==m['payment']
        if q['minutes_before']=='5':
            assert q['marked_debt_usdc']==s['five_minutes_before']['owed_usdc']
    def amount(k):return N(m[k])
    assert amount('observed_incoming')==amount('payment')+amount('observed_excess')
    assert amount('total_fee')==amount('repay_fee')+amount('withdraw_fee')
    assert amount('actual_withdrawn')==amount('observed_net')+amount('total_fee')
    assert amount('coll')==amount('self')+amount('fself')+amount('bidInput')
    assert amount('coll')==amount('staged')+amount('stageCost')+amount('stagedX')+amount('shareDust')
    assert amount('bidInput')==amount('top')+amount('depth')
    assert amount('guard')==2*amount('guardProxy')+amount('w')
    assert amount('fself')==amount('total_fee')+amount('s')
    assert amount('stageCost')==3*(amount('w')+amount('repay_fee')+amount('s'))+amount('w')
    assert amount('flashRounded')==amount('aqua')+amount('aqFlashDust')
    assert amount('aqua')==amount('aquaMid')+amount('aquaImpact')+amount('aquaFee')
    assert amount('coll')==amount('flashRem')+amount('flashRounded')
    assert m['three']==2 and m['steps']==6 and m['poolLegs']==0
    assert m['self']==p['self_net_xlm'] and m['staged']==p['stage_net_xlm']
    assert m['guardProxy']==p['guard_net_per_position_xlm']
    assert m['payment']==p['owed_usdc']
    assert p['guard_net_xlm']==d[0,0]['borrower_net_xlm']
    assert N(d[0,0]['min_payout_xlm'])==amount('bidInput')+amount('s')
    assert amount('pmaxBoth')<=min(amount('pmaxStage'),amount('pmaxSelf'))
    assert len(d)==10 and len(s)==9
    for k,row in d.items():
        dust=amount('coll')-amount('guard')-N(row['min_payout_xlm'])-N(row['borrower_net_xlm'])
        assert 0<=dust<=N('0.0000004')
        assert N(row['borrower_net_xlm'])-amount('staged')==N(row['over_stage_xlm'])
        assert N(row['borrower_net_xlm'])-amount('self')==N(row['over_self_xlm'])
        assert 0<=int(row['matches_both'])<=int(row['matches_stage'])<=2
        assert abs(N(row['over_book_cost_bp'])-10000*(N(row['min_payout_xlm'])/amount('bidInput')-1))<N('0.000011')
    for p0,p1 in zip([0,1,5,10,25],[1,5,10,25,50]):
        assert N(d[p1,0]['min_payout_xlm'])>N(d[p0,0]['min_payout_xlm'])
    for row in s.values():
        assert N(row['guard_net_xlm'])-N(row['stage_net_xlm'])==N(row['guard_less_stage_xlm'])
    assert N(s['later_sales_minus25']['stage_net_xlm'])<amount('staged')<N(s['later_sales_plus25']['stage_net_xlm'])
    return m,s,d
if __name__=='__main__':
    if not __debug__:raise SystemExit('Run without -O')
    check(Path(__file__).resolve().parents[1])
    print('OK · matched cohort, equal endpoints, fees, rounding, 9 sensitivities and 10 dealer scenarios')

