"""Release-specific checks of assets, aggregate-only views and offline references."""
from pathlib import Path
from decimal import Decimal
from html.parser import HTMLParser
from urllib.parse import urlsplit,unquote
from base64 import b64decode
import re,math
from dataset import readjson
from reader import PAGES

ORIGINAL='342f08476c7afa4c48983e6fac53fac70c3cdbc52680a4d530d6e35a16210d73'
ASSET_HASHES={
 'assets/fonts/LTSuperiorMono-Regular.woff2':'df259048b7e31b765db53ed5b6f86444ce21b012349a39bc5262659722fc18bc',
 'assets/fonts/OverusedGrotesk-Light.woff2':'78a255d326e3ab48871aeb6f075a0cf8f6b422ffd967e42182fbb003949246cc',
 'assets/fonts/OverusedGrotesk-Medium.woff2':'07d1534160b3400d9a00b6a8e0fdc4af53417fa3729291d2e4e9e7187aa1d178',
 'assets/fonts/OverusedGrotesk-Regular.woff2':'e956dbdb7a1c97ab8fb8e3195ec206331cf1c3015d60eb42c0431bb980005851',
 'assets/fonts/OFL.txt':'030ee5ba6a4bced7cd02daa0c2df4977e476ebbfd8af8c534432bb2e2107db6c',
 'assets/icon.svg':'6c4dcaeda6d3c1155c1f9307dc8ee319a747a976bc32ff399f5fa065cac2ab28',
 'LICENSE':'cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30'
}

def baseline(root,digest,replayed):
    source=root/'src/baseline.json'
    assert digest(source)==ORIGINAL
    refs=readjson(source)
    assert len(refs)==143
    for name,expected in refs.items():
        if replayed and (name.startswith('checks/') or Path(name).stem in {
            'rpc_coverage','lendwise_daily','lendwise_availability','lendwise_hourly_check',
            'rate_spikes','market_daily_check'}):continue
        assert digest(root/name)==expected,('Reference mismatch',name)
    for folder in ('data','checks','sql'):
        got={p.relative_to(root).as_posix() for p in (root/folder).iterdir() if p.name!='.DS_Store'}
        expected={name for name in refs if name.startswith(folder+'/')}
        if replayed and 'data/rpc_coverage.csv' not in got:expected.discard('data/rpc_coverage.csv')
        assert got==expected,(folder,got^expected)
    for name,expected in ASSET_HASHES.items():
        assert digest(root/name)==expected,name
    assert (root/'.nojekyll').read_bytes()==b''
    assert 'assets/fonts/OFL.txt' in (root/'NOTICE').read_text(encoding='utf-8')
    assert all((root/f).is_file() for f in ['verify.py','NOTICE','LICENSE','index.html',*PAGES.values()])

class Screen(HTMLParser):
    def __init__(self):
        super().__init__()
        self.ids=set()
        self.urls=[]
        self.title=False
    def handle_starttag(self,tag,attrs):
        at=dict(attrs)
        if 'id' in at:
            assert at['id'] not in self.ids,at['id']
            self.ids.add(at['id'])
        if tag=='html':assert at.get('lang')=='en'
        if tag=='title':self.title=True
        assert tag not in ('iframe','object','form','embed','base','video','audio')
        for k in ('href','src','srcset','action'):
            if k not in at:continue
            u=at[k]
            if u.startswith('data:'):
                assert tag=='link' and at['rel']=='icon' and u.startswith('data:image/svg+xml;base64,')
                continue
            if tag!='a':assert not urlsplit(u).scheme,u
            self.urls.append(u)

def views(root,d,replayed):
    pages={}
    for path in ['index.html',*PAGES.values()]:
        text=(root/path).read_text(encoding='utf-8')
        screen=Screen();screen.feed(text);screen.close()
        assert screen.title
        assert "connect-src 'none'" in text
        assert 'Dune guide' not in text and 'DASHBOARD.md' not in text
        assert not re.search(r'(?:\bfetch\s*\(|XMLHttpRequest|navigator[.]sendBeacon|localStorage|sessionStorage|[.]cookie\b|<script\s+src=)',text)
        assert not re.search(r'[\u0400-\u04ff\u00b7]',text)
        pages[(root/path).resolve()]=screen
    for file,screen in pages.items():
        for u in screen.urls:
            parts=urlsplit(u)
            if parts.scheme=='https':
                assert parts.netloc and not parts.username,u
                continue
            assert not parts.netloc and not parts.scheme and not parts.path.startswith('/'),u
            target=(file.parent/unquote(parts.path)).resolve() if parts.path else file
            if replayed and target==root/'data/rpc_coverage.csv':continue
            assert root in target.parents and target.is_file(),(file,u)
            if parts.fragment:assert target in pages and parts.fragment in pages[target].ids,(file,u)
    html=(root/'index.html').read_text(encoding='utf-8')
    data=[b64decode(s,validate=True) for s in re.findall(r'data:font/woff2;base64,([A-Za-z0-9+/=]+)',html)]
    assert len(data)==4 and set(data)=={p.read_bytes() for p in (root/'assets/fonts').glob('*.woff2')}
    icon=re.findall(r'data:image/svg\+xml;base64,([A-Za-z0-9+/=]+)',html)
    assert len(icon)==1 and b64decode(icon[0],validate=True)==(root/'assets/icon.svg').read_bytes()
    for snippet in ['Previously unclassified','Event-bearing ledgers checked','Local SQL mismatches',
                    'Exit feasibility','Historical exit analysis','status 0','status 1','Supply less debt',
                    'id="market-fit"><summary>Previous market-fit study']:
        assert snippet in html,snippet
    assert 'Of which unresolved' not in html and 'Strict addendum' not in html
    assert len(list((root/'charts/mobile').glob('*.svg')))==7
    assert {p.name for p in (root/'charts').glob('*.svg')}=={p.name for p in (root/'charts/mobile').glob('*.svg')}
    if not d.complete:return
    top=d.select('concentration',cohort='pool',metric='full')
    assert Decimal(top['marked_usd'])==Decimal(d.C['paid_usd'])
    pct=100*(1-Decimal(top['marked_usd_ex_top1'])/Decimal(top['marked_usd']))
    assert abs(pct-Decimal(top['top1_usd_pct']))<Decimal('0.00005') and round(pct,1)==Decimal('58.5')
    assert d.audit['ledgers_checked']==43827 and d.checks['sql']['classification_mismatches']==0
    assert d.screen('stable_both_horizons')['admin_active']=='2'
    assert d.screen('stable_both_status_1')['position_actions']=='0'
    assert d.win('same_or_after_5m')['matched']=='87' and d.win('same_tx')['matched']=='55'
    # Rates in the exports are fractions. Reconcile them against the signed
    # differences before the UI formats percentages and absolute gaps.
    rates={(r['day'],r['asset']):r for r in d.tables['lendwise_daily']}
    assert len(rates)==3*85
    for spike in d.tables['rate_spikes']:
        ref=rates[spike['day'],spike['asset']]
        assert Decimal(spike['lw_borrow_apy'])==Decimal(ref['borrow_base'])
    for row in d.many('market_daily_check',paired_full_day=1):
        ref=rates[row['day'],row['asset']]
        assert ref['observed']=='1'
        for key,source,target in (
            ('util_diff_bp','mean_util',Decimal(ref['utilization'])),
            ('borrow_diff_bp','mean_borrow_apy',Decimal(ref['borrow_base'])),
            ('supply_diff_bp','mean_supply_apy',Decimal(ref['supply_base'])-Decimal(ref['supply_fees']))):
            # Daily means use ten decimal places and gaps use five bp decimals.
            gap=(Decimal(row[source])-target)*10000
            assert abs(gap-Decimal(row[key]))<=Decimal('0.00000551'),(row['day'],row['asset'],key)
        a,b=Decimal(row['mean_supply_less_debt_tokens']),Decimal(row['lw_supply_less_debt_tokens'])
        # Means and differences were exported independently at seven places.
        # Large XLM amounts also have a binary64 ULP of more than one stroop.
        for prefix,v in (('mean',a),('lw',b)):
            supply,debt=(Decimal(row[prefix+suffix]) for suffix in ('_supply_tokens','_debt_tokens'))
            magnitude=max(abs(supply),abs(debt),abs(v))
            tolerance=Decimal('1.5e-7')+Decimal.from_float(math.ulp(float(magnitude)))
            assert abs(supply-debt-v)<=tolerance,(row['day'],row['asset'],prefix)
        if b:
            assert abs(100*(a-b)/b-Decimal(row['diff_liquidity_pct']))<=Decimal('5.1e-8')+Decimal('1.1e-5')/abs(b)
    for row in d.tables['lendwise_hourly_check']:
        for key,xdr,external in (('util_diff_bp','local_util','lw_util'),
                                 ('borrow_diff_bp','local_borrow_apy','lw_base_borrow'),
                                 ('supply_diff_bp','local_supply_apy','lw_post_fee_supply')):
            if not row[external]:
                assert row[key]==''
                continue
            # Hourly utilization uses eight decimal places, yields use ten,
            # and the associated basis point gaps use four.
            tolerance=Decimal('0.00010001' if key=='util_diff_bp' else '0.00005101')
            gap=(Decimal(row[xdr])-Decimal(row[external]))*10000
            assert abs(gap-Decimal(row[key]))<=tolerance,(row['hour_utc'],row['asset'],key)
        for k in ('local','lw'):
            if row[k+'_liquidity_proxy_usd']:
                diff=Decimal(row[k+'_supply_usd'])-Decimal(row[k+'_debt_usd'])
                assert abs(diff-Decimal(row[k+'_liquidity_proxy_usd']))<=Decimal('0.000101')
