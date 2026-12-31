"""Offline release checks. Standard Python library only. Run without -O."""
from pathlib import Path
from decimal import Decimal as D
from datetime import date,datetime,timedelta,timezone
import argparse, re, hashlib, csv, json, xml.etree.ElementTree as ET, tempfile
from dataset import Study,ROOT,ASSETS,total,readjson
from render import render
from publication import ASSET_HASHES,baseline,views,PAGES
from appendix_checks import check as check_funding
from html import unescape

# Public Stellar infrastructure keys allowed in reproducible scripts and notes.
ALLOW=set('''CAFJZQWSED6YAWZU3GWRTOCNPPCGBN32L7QV43XX5LZLFTK6JLN34DLN
CAS3J7GYLGXMF6TDJBBYYSE3HQ6BBSMLNUQ34T6TZMYMW2EVH34XOWMA
CBAKAZUEJBAFA2DCGBRS2WKJT3FNIMJBHTFL76AY7XMAVEINQNNIQWAO
CCS4AZ5ORM6VLLPJTJUFRNXWBMHOO3L5WHHRPL2ZMILE35ZDMQFHOQMJ
CCVTVW2CVA7JLH4ROQGP3CU4T3EXVCK66AZGSM4MUQPXAI4QHCZPOATS
CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75
CDTKPWPLOURQA2SGTKTUQOWRCBZEORB4BWBOMJ3D3ZTQQSGE5F6JBQLV
GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN'''.split())
# Only the public application contracts used to classify a prior operation.
APPLICATIONS=set('''CAJJZSGMMM3PD7N33TAPHGBUGTB43OC73HVIK2L2G6BNGGGYOSSYBXBD
CCCCIQSDILITHMM7PBSLVDT5MISSY7R26MNZXCX4H7J5JQ5FPIYOGYFS
CACSQWCMKG45TUHCQ3LXHOB7YEEJH4W376ZHQPXH2IZ3TE4NJHFZMCY7
CBZL2IH7F6BIDAA3WBNXYKIXSATJGMSW7K5P5MJ6STX5RXN47TZJDF5T
CCLWL5NYSV2WJQ3VBU44AMDHEVKEPA45N2QP2LL62O3JVKPGWWAQUVAG
CAVDUEGLKNHTKDOBNOKRH3C4T75OBYGOBJO2GGG3MSLTOS4SO7SQ5ETT
CBQDHNBFBZYE4MKPWBSJOPIYLW4SFSXAXUTSXJN76GNKYVYPCKWC6QUK
CAAMRQZ5W24TKAJIIP6DZZE3OWRVKVW4MTD6ZMGERMDJRZALFUETZVGE'''.split())
address=re.compile(r'(?<![A-Z2-7])(?:[GCSB][A-Z2-7]{55}|M[A-Z2-7]{68})(?![A-Z2-7])',re.I)
rawhash=re.compile(r'\b[0-9a-f]{64}\b',re.I)
def files(root):
    for p in sorted(root.rglob('*')):
        r=p.relative_to(root)
        if any(s in ('node_modules','target','__pycache__','.git','.DS_Store','.venv') for s in r.parts):continue
        assert not p.is_symlink(),r
        if p.is_file():yield p
def digest(file):return hashlib.sha256(file.read_bytes()).hexdigest()
def pct(v,match,den):
    if not den:assert v==''
    else:assert abs(D(v)-100*D(match)/D(den))<=D('0.000051'),(v,match,den)
def tables(d):
    t=d.tables;a=d.audit;sql=d.checks['sql'];c=d.cut
    for name,rows in t.items():
        assert rows and len(set(rows[0]))==len(rows[0]),name
        for row in rows:
            assert None not in row and None not in row.values(),name
            assert not any(v in ('NaN','undefined','Infinity','-Infinity') for v in row.values())
            assert not any(v.startswith(('=','@','+')) for v in row.values()),name
            if 'position_actions' in row:
                assert int(row['unique_positions'])<=int(row['position_actions']),name
    assert a['pool_activation_ledger']==64792948 and a['activation_utc']=='2026-10-06T01:35:22Z'
    assert a['all_pool_ledgers'] and a['ledgers_checked']==a['discovery']['ledgers']
    assert a['xdr_repay_count']==a['allocated_events']
    for k in ('unknown','continuity','diffs','metaDiff','direct_balance_mismatches','transfer_mismatches',
            'missing_required','rpc_disagreements','disagreements_prior','market_inputs_missing','market_gaps_remaining',
            'depositEventDiff','depositContinuity','depositReserveDiff','position_balance_mismatches'):
        assert a[k]==0,(k,a[k])
    assert a['usd_priced']==a['prior_debt_reductions']==int(d.S['position_actions'])
    assert a['positions_reducing']==int(d.S['unique_positions'])
    assert a['full_after_repayment']==int(d.C['position_actions'])
    assert a['opened_episodes']==a['open_at_cut']+a['full_after_repayment']+a['full_without_repay']
    assert a['funding_check']['unmatched']==a['funding_check']['capped']==0
    assert a['funding_check']['accounts']['unmatched']==a['funding_check']['accounts']['capped']==0
    assert a['funding_check']['rows']==d.num('summary','position_actions',scope='pair_G',outcome='all')
    assert a['depositChecks']>0 and a['reserveChecks']>=a['projectionChecks']>0
    assert sql['position_actions']==a['position_actions']==int(d.raw['position_actions'])
    assert not sql['focus'] and not sql['missing']
    assert all(v==0 for k,v in sql.items() if k.endswith('mismatches'))
    assert sql['source_json_check']['mismatches']==0
    assert sql['synthetic_only']['mismatches']==0 and sql['synthetic_only']['full_with_pool_marker']==2
    assert set(sql['queries'])=={p.name for p in (d.out/'sql').glob('*_dune_*.sql')}
    assert all(x['rows']>0 for x in sql['queries'].values())
    assert d.checks['oracle']['verified_rounds']==d.checks['oracle']['rounds_requested']
    assert d.checks['oracle']['missing_before_action_order_check']==0
    if d.complete:
        assert c['next_ledger']==c['last_ledger']+1 and c['adjacent_hash_link']
        assert c['exclusive']==sql['cutoff_exclusive']
        assert c['last_utc']<c['exclusive']=='2026-12-30T00:00:00Z'<=c['next_utc']
        assert c['last_utc'].startswith('2026-12-29T23:59')
    meta=readjson(d.out/'checks/activation.json')
    assert meta['status_change']==[3,1]
    assert [r['ledger'] for r in meta['records']]==[64698893,64792948,64792975,64793964]
    assert 'borrow' in meta['records'][2]['pool_topics'] and 'distribute' in meta['records'][3]['backstop_topics']
    days=[str(date(2026,10,6)+timedelta(days=i)) for i in range(85)]
    assert [r['day'] for r in t['coverage_daily']]==days
    catalog={r['event']:int(r['index_count']) for r in t['event_catalog']}
    for r in t['event_catalog']:
        assert r['index_count']==r['xdr_count'] and int(r['required_for_replay'])==1
    assert catalog['repay']==a['xdr_repay_count']
    assert sum(catalog.values())==total(t['coverage_daily'],'index_events')
    assert total(t['coverage_daily'],'checked_ledgers')+8==a['ledgers_checked']
    for r in t['coverage_daily']:
        assert r['checked_ledgers']==r['active_ledgers'] and r['repay_index']==r['repay_xdr'] and r['index_events']==r['xdr_checked_events']
    assert total(t['event_profile'],'source_rows')==a['discovery']['events']
    assert len(t['state_links'])==4
    for r in t['state_links']:
        assert int(r['indexed_writes'])==int(r['created'])+int(r['prestate_comparisons'])
        assert int(r['prestate_comparisons'])==int(r['direct_links'])+int(r['extra_links'])
        assert int(r['additional_unchanged_writes'])>=int(r['extra_links']) and int(r['state_mismatches'])==0
    assert total(d.many('state_links',entry_type='ResData'),'scope_writes')==a['reserveChecks']
    assert d.num('state_links','scope_writes',entry_type='Positions')==a['depositChecks']
    assert total(t['event_profile'],'source_rows')-total(t['event_profile'],'distinct_xdr_in_tx')==sql['retained_identical_events']
    for k,v in catalog.items():
        assert total(d.many('event_profile',event_name=k,period='scope'),'source_rows')==v
    for k in ['repay_event_bridge','repay_action_bridge']:
        rows=[r for r in t[k] if r['category']!='all']
        assert total(rows,'raw_repay_events')==catalog['repay']
        if k=='repay_action_bridge':assert total(rows,'position_actions')==a['position_actions']
        assert d.num(k,'raw_repay_events',category='unclassified')==a['unknown']
    assert total(t['flash_issuance'],'flash_events')==catalog['flash_loan']==total(t['status'],'flash_loan_events')
    assert total(t['status'],'repay_events')==catalog['repay']
    assert total(t['status'],'net_payments')==a['prior_debt_reductions']
    assert total(t['status'],'pair_G_full')==int(d.G['position_actions'])
    assert total(t['status'],'pair_G_payments')==a['screened']
    assert total(t['auction_types'],'fills')==catalog['fill_auction']
    assert total(t['result_by_flash'],'actual_reductions')==a['prior_debt_reductions']
    for row in t['result_by_flash']:
        assert sum(int(row[k]) for k in ['no_marker','pool_same_position','pool_other_position','external_marker_only'])==int(row['position_actions'])
    assert total(t['asset_funding'],'repay_events')==catalog['repay']
    for r in t['debt_share_supply']+t['debt_share_changes']:
        pre=int(r.get('sum_pre',0))
        assert pre+sum(int(r[k]) for k in ['ordinary_mint','flash_mint','incoming_auction'])==int(r['outgoing_auction'])+int(r['burned'])+int(r.get('sum_post',r.get('final_supply')))
        assert not int(r['mismatch_count'])
    for i,asset in enumerate(ASSETS):
        r=d.select('end_state',asset=asset)
        assert r['debt_shares']==r['last_replayed_reserve_shares']==a['shares'][i]==d.select('debt_share_supply',asset=asset)['final_supply']
        assert r['deposit_shares']==r['last_replayed_deposit_shares']
        if r['independent_shares']:
            assert r['debt_shares']==r['independent_shares'] and r['deposit_shares']==r['independent_deposit_shares']
        if d.complete:
            snapshot=c['pool_entry_check']
            assert snapshot['through_ledger']==c['last_ledger']
            rs=snapshot['reserves'][i]
            assert rs['asset']==asset and rs['modified_ledger']<=c['last_ledger']<rs['first_write_after']
            assert rs['shares_raw']==r['independent_shares'] and rs['deposit_shares_raw']==r['independent_deposit_shares']
            assert rs['updates_back']>=1 and rs['stored_time']<=c['last_utc']
            assert re.fullmatch(r'[a-f0-9]{64}',rs['stored_state_hash'])
            if snapshot['observed_ledger'] is not None:assert rs['first_write_after']<=snapshot['observed_ledger']
        v=d.amount(asset)['prior_payment_tokens']
        assert v==d.S['paid_'+asset.lower()]==d.size(asset,'payment')['total']
        assert D(v)==total(d.many('payment_balances',asset=asset),'prior_payment_tokens')==total(d.many('payment_routes',asset=asset),'prior_payment_tokens')
        assert total(d.many('asset_funding',asset=asset),'event_tokens')==D(d.amount(asset,'raw')['event_tokens'])
    assert sum(D(d.amount(x)['prior_payment_usd']) for x in ASSETS)==D(d.S['paid_usd'])
    assert total(t['payment_balances'],'balance_transfer_disagreements')==0
    for k in ('paid_usd','paid_xlm','paid_usdc','paid_eurc','position_actions','with_any_flash'):
        assert D(d.S[k])==D(d.C[k])+D(d.P[k])
    for g in ('month','week'):
        q=d.many('series',grain=g)
        assert total(q,'full')==int(d.C['position_actions']) and total(q,'partial')==int(d.P['position_actions'])
        assert total(q,'raw_repay_events')==catalog['repay']
        assert total(q,'payments_usd')==D(d.S['paid_usd'])
        assert total(q,'closures_usd')==D(d.C['paid_usd'])
    for r in t['loan_size_summary']:
        parts=d.many('loan_size_bins',measure=r['measure'],asset=r['asset'])
        assert len(parts)==9 and total(parts,'count')==int(r['n']) and total(parts,'volume')==D(r['total'])
        q=[D(r[k]) for k in ('p10','p25','p50','p75','p90')];assert q==sorted(q)
    assert total(d.many('loan_size_summary',measure='borrow_draw'),'n')==catalog['borrow']
    for r in t['closure_windows']:
        den=int(r['denominator'])
        pct(r['position_pct'],int(r['unique_matched']),int(r['unique_positions']))
        assert D(r['matched_usd'])<=D(r['eligible_usd'])
        pct(r['volume_pct'],D(r['matched_usd']),D(r['eligible_usd']))
        assert den+int(r['censored'])==int(r['all_closures'])
        assert int(r['matched'])<=den and int(r['unique_matched'])<=int(r['unique_positions'])<=den
        pct(r['pct'],int(r['matched']),den)
    assert D(d.win('same_tx')['eligible_usd'])==D(d.C['paid_usd'])
    assert total(d.many('closure_age',cohort='pool'),'position_actions')==int(d.C['position_actions'])
    assert total(t['payments_by_origin'],'usd')==D(d.S['paid_usd'])
    assert total(t['mixed_flash'],'position_actions')==int(d.S['with_any_flash'])
    assert all(row['original']==row['rerun'] and int(row['delta'])==0 for row in t['market_fit_reconciliation'])
    for x in t['snapshot_comparison']:
        assert x['reference_usdc_shares']==x['replay_usdc_shares'] and x['reference_constrained']==x['model_constrained']
    rpc=t.get('rpc_coverage',[])
    for i,r in enumerate(rpc):
        assert r['rpc_ledgers']==r['indexed_ledgers'] and int(r['only_rpc'])==int(r['mismatched_or_only_index'])==0
        assert int(r['first_inclusive'])<int(r['end_exclusive'])
        if i:assert r['first_inclusive']==rpc[i-1]['end_exclusive']
    ranges=a['discovery'].get('segments',[])
    if ranges and ranges[0].get('provider')=='stellar_index':
        assert sum(x['events'] for x in ranges)==a['discovery']['events']
        assert sum(x['ledgers'] for x in ranges)==a['ledgers_checked']
        assert ranges[0]['ledgers']==ranges[0]['activeLedgers']
        assert ranges[0]['stale']==ranges[0]['nonContract']==ranges[0]['duplicates']==0
        for i,x in enumerate(ranges[1:],1):
            assert x['provider']=='stellar_rpc' and x['first_inclusive']==ranges[i-1]['end_exclusive']
            r=d.select('rpc_coverage',first_inclusive=x['first_inclusive'])
            assert r['discovery_source']=='stellar_rpc' and int(r['end_exclusive'])==x['end_exclusive']
            assert int(r['rpc_events'])==x['events'] and int(r['rpc_ledgers'])==x['ledgers']
        if d.complete:assert ranges[-1]['end_exclusive']==c['next_ledger']
    oracle_segments=d.checks['oracle'].get('rpc_segments',[])
    for a0,b0 in zip(oracle_segments,oracle_segments[1:]):assert a0['end_exclusive']==b0['first_inclusive']
    if d.complete and oracle_segments:assert oracle_segments[-1]['end_exclusive']==c['next_ledger']
    assert len(t['open_midnights'])==84
    # Each screen counts a position-transaction exactly once, even if a position
    # appears in both outcome groups. Anchors on the same payment are not additive.
    steps=['constrained_and_empty','account_known','threshold_and_fee',
           'below_oracle_with_wallet','stable_both_horizons','stable_both_status_1']
    for anchor in (5,60):
        for step in steps:
            whole=d.screen(step,anchor,'all')
            parts=[d.screen(step,anchor,side) for side in ('full','partial')]
            for field in ('position_actions','payment_usdc','marked_debt_usdc',
                          'unchanged_since_anchor','admin_active','observed_flash',
                          'prior_liquidation','increase_via_classic_payment',
                          'funded_before_tx','collateral_same_or_next_5m'):
                assert total(parts,field)==D(whole[field]),(anchor,step,field)
            assert max(int(x['unique_positions']) for x in parts)<=int(whole['unique_positions'])<=total(parts,'unique_positions')
        for side in ('all','full','partial'):
            levels=[int(d.screen(step,anchor,side)['position_actions']) for step in steps]
            assert levels==sorted(levels,reverse=True)
            assert levels[0]==int(d.pref(anchor,side)['constrained_zero'])
            for step in steps[-2:]:
                for field in ('position_actions','transactions','unique_positions','payment_usdc','prior_liquidation','funded_before_tx'):
                    assert d.screen(step,5,side)[field]==d.screen(step,60,side)[field]
    prices=t['price_sensitivity']
    assert prices[0]['improvement_bps']=='0'
    assert prices[0]['short_both']==d.screen('stable_both_horizons')['position_actions']
    assert len(t['staging_model'])==12
    for r in t['staging_model']:
        if r['scope']=='short_both':assert r['position_actions']==prices[0]['short_both']
        assert int(r['zero_in_model'])==sum(int(r[k]) for k in ('two_sales','three_sales','four_to_twelve_sales'))
        assert int(r['position_actions'])==sum(int(r[k]) for k in ('zero_in_model','no_progress','invalid_state','limit_reached'))
    for k in ('short_5m','short_60m','short_both','short_both_no_prior_liquidation'):
        values=[int(r[k]) for r in prices]
        assert sorted(values,reverse=True)==values
    for row in t['first_observed_pair']:
        assert int(row['eligible'])+int(row['censored'])==int(row['unique_positions'])
        assert sum(int(row[k]) for k in ['full','partial_only','nonpayment_end','no_payment_open'])==int(row['eligible'])
        if row['entry']=='all':assert int(row['unique_positions'])==total(t['open_midnights'],'new_positions')
    assert len(t['lendwise_daily'])==3*85
    for asset in ASSETS:
        assert [x['day'] for x in d.many('lendwise_daily',asset=asset)]==days
    assert len(t['lendwise_launch_check'])==210
    for k in ('supply_diff','debt_diff','util_diff_bp','borrow_diff_bp','supply_diff_bp'):
        assert all(D(r[k])==0 for r in t['lendwise_launch_check']),k
    assert len(t['market_daily_check'])==3*(85 if d.complete else 84)
    for r in t['market_daily_check']:
        assert (r['comparison']=='paired')==(r['paired_full_day']=='1')
        if r['paired_full_day']=='1':
            assert r['lw_supply_hours']==r['lw_borrow_hours']=='24' and int(r['local_points'])==144
            assert r['lw_supply_tokens']!='' and r['lw_debt_tokens']!=''
    assert all(int(x['samples'])==144 for x in t['rate_spikes'])

def review(root,replayed=False):
    for p in files(root):
        path=p.relative_to(root)
        assert path.as_posix()=='.nojekyll' or not any(part.startswith('.') for part in path.parts),path
        if p.suffix=='.woff2':
            assert path.as_posix() in ASSET_HASHES and digest(p)==ASSET_HASHES[path.as_posix()]
            continue
        assert p.suffix in ('.md','.py','.cjs','.sql','.json','.html','.js','.csv','.txt','.rs','.toml','.lock','.svg','.graphql','.css') or path.as_posix() in ('SHA256SUMS','LICENSE','NOTICE','.nojekyll'),path
        s=p.read_text(encoding='utf-8')
        assert not re.search(r'[\u0400-\u04ff]',s),path
        if path.as_posix()=='index.html':
            # Verify actual font and icon bytes separately, outside text heuristics.
            s=re.sub(r'data:(?:font/woff2|image/svg\+xml);base64,[A-Za-z0-9+/=]+','data:embedded',s)
        assert not any(v in s for v in ('/U'+'sers/','/pri'+'vate/tmp/','BEGIN'+' PRIVATE KEY')),path
        for match in address.findall(s):
            if path.as_posix() in ('src/usdc_history.cjs','src/verify.py') and match in APPLICATIONS:continue
            assert match.upper() in ALLOW and p.suffix!='.csv','Unexpected Stellar identifier: '+str(path)
        if p.suffix in ('.svg','.html','.csv'):
            assert not rawhash.search(s),path
            assert 'NaN' not in s and 'undefined%' not in s,path
        if p.suffix=='.svg' and path.as_posix()!='assets/icon.svg':
            dom=ET.fromstring(s)
            assert dom.find('{http://www.w3.org/2000/svg}title') is not None
            assert '<script' not in s.lower() and 'href=' not in s
        if p.suffix=='.sql':
            stripped=re.sub(r'--.*','',s).strip().lower()
            if p.parent==root/'sql':
                assert stripped.startswith(('with','select')) and stripped.count(';')==1,path
            else:
                assert stripped.startswith(('with',',')) and ';' not in stripped,path
            assert not re.search(r'\b(create|drop|truncate|alter|insert|delete|update|execute|grant|merge)\b',stripped),path
        if p.suffix=='.html':
            if p==root/'index.html':
                assert '__STUDY_JSON__' not in s and '__DASHBOARD_JS__' not in s
            elif path.as_posix() not in PAGES.values():
                assert path.as_posix()=='src/dashboard.html'
                assert s.count('__STUDY_JSON__')==s.count('__DASHBOARD_JS__')==1
            assert 'default-src' in s and not re.search(r'\bfetch\s*\(|<script[^>]+src=',s)
        if p.suffix in ('.md','.html'):
            links=(re.findall(r'\]\(([^)]+)\)',s) if p.suffix=='.md' else re.findall(r'href="([^"]+)"',s))
            for link in links:
                if link.startswith(('https://','#','data:embedded')):continue
                if path.as_posix()=='src/dashboard.html' and link=='__ICON__':continue
                link=unescape(link)
                if replayed and link=='data/rpc_coverage.csv':continue
                base=root if path.as_posix()=='src/dashboard.html' else p.parent
                target=(base/link.split('#')[0]).resolve()
                assert root in target.parents and target.exists(),(path,link)
    for name in ('README.md','REPORT.md','APPENDIX.md','DATA.md','SOURCES.md','DASHBOARD.md','METHODOLOGY.md','index.html'):
        assert (root/name).exists(),name
    glossary=(root/'DATA.md').read_text(encoding='utf-8')
    for f in (root/'data').glob('*.csv'):assert 'data/'+f.name in glossary,f.name
    for f in (root/'appendix').glob('*.csv'):assert 'appendix/'+f.name in glossary,f.name
    assert len(list((root/'charts').glob('*.svg')))==7

def verify(root=ROOT,preliminary=False,replayed=False):
    if not __debug__:raise SystemExit('Run Python without -O')
    root=Path(root).resolve()
    release=root/'SHA256SUMS'
    if release.exists():
        have=set()
        for line in release.read_text().splitlines():
            sha,name=line.split('  ',1)
            assert (root/name).resolve().is_relative_to(root) and digest(root/name)==sha,name
            assert name not in have,name
            have.add(name)
        assert have=={str(p.relative_to(root)) for p in files(root) if p.name!='SHA256SUMS'}
    d=Study(root)
    if not preliminary:assert d.complete,'Waiting for the UTC cutoff'
    if d.complete and not replayed:
        assert 'pool_entry_check' in d.cut and 'rpc_coverage' in d.tables
        assert int(d.tables['rpc_coverage'][-1]['end_exclusive'])==d.cut['next_ledger']
    tables(d);check_funding(d);review(root,replayed)
    if d.complete:baseline(root,digest,replayed)
    views(root,d,replayed)
    if d.complete:
        from strict_checks import check
        check(root)
    # Re-render in isolation, checking desktop, mobile and reader views.
    with tempfile.TemporaryDirectory(prefix='fixed-render-test-') as name:
        tmp=Path(name)
        for folder in ('data','checks','appendix'):(tmp/folder).symlink_to(root/folder,target_is_directory=True)
        for doc in PAGES:
            if doc in ('REPORT.md','APPENDIX.md'):continue
            (tmp/doc).parent.mkdir(exist_ok=True)
            (tmp/doc).write_bytes((root/doc).read_bytes())
        for name in ('metrics.json','scenarios.csv','dealer.csv'):
            (tmp/'strict'/name).write_bytes((root/'strict'/name).read_bytes())
        render(tmp)
        for p in [tmp/'REPORT.md',tmp/'APPENDIX.md',tmp/'index.html',*(tmp/name for name in PAGES.values()),*(tmp/'charts').rglob('*.svg')]:
            assert p.read_bytes()==(root/p.relative_to(tmp)).read_bytes(),p.name
    print('OK',d.period,'|',len(d.tables),'CSV +',len(d.appendix),'Appendix A CSV |',len(d.checks['sql']['queries']),'DuneSQL |',
          len(list((root/'charts').rglob('*.svg'))),'SVG | manifest',release.exists())

if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('--preliminary',action='store_true',help='Allow explicitly marked partial UTC day')
    p.add_argument('--replayed',action='store_true',help='Allow absence of previously observed rolling RPC checks')
    a=p.parse_args()
    verify(ROOT,a.preliminary,a.replayed)
