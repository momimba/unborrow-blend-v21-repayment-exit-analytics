"""Private in-memory replay of DuneSQL over an ETL-shaped, anonymized XDR projection.
No Dune API, BigQuery, table export or personal identifiers. stdin from sql_test.cjs.
"""
import json,sys,runpy
from decimal import Decimal
from pathlib import Path
import duckdb,sqlglot
root=Path(__file__).resolve().parent.parent
doc=json.load(sys.stdin)
con=duckdb.connect(':memory:',config={'threads':2})
con.execute("SET TimeZone='UTC'")
con.execute("SET preserve_insertion_order = false")
con.execute("CREATE SCHEMA stellar")
con.execute("""CREATE TABLE stellar.history_contract_events
   (closed_at_date DATE,closed_at TIMESTAMPTZ,ledger_sequence BIGINT,transaction_id BIGINT,
    transaction_hash BLOB,contract_event_xdr VARCHAR,topics_decoded VARCHAR,data_decoded VARCHAR,
    contract_id VARCHAR,successful BOOLEAN,in_successful_contract_call BOOLEAN,type BIGINT)""")
con.execute("""CREATE TABLE truth(tid BIGINT,pos VARCHAR,
    bx BIGINT,bu BIGINT,be BIGINT,ax BIGINT,au BIGINT,ae BIGINT,
    debt_result VARCHAR,payment VARCHAR,ev_count INTEGER,same_tx INTEGER,
    cx0 BIGINT,cu0 BIGINT,ce0 BIGINT,sx0 BIGINT,su0 BIGINT,se0 BIGINT,
    cx1 BIGINT,cu1 BIGINT,ce1 BIGINT,sx1 BIGINT,su1 BIGINT,se1 BIGINT)""")
def add(tbl,values):
    if not values:return
    types=con.execute('DESCRIBE '+tbl).fetchall()
    cols=','.join(f"cast(v->>'$[{i}]' as {r[1]})" for i,r in enumerate(types))
    for j in range(0,len(values),2000):
        s=json.dumps(values[j:j+2000],separators=(',',':'))
        con.execute(f"INSERT INTO {tbl} SELECT {cols} FROM UNNEST(CAST(? AS JSON[])) AS a(v)",[s])
add('stellar.history_contract_events',doc.pop('events'))
add('truth',doc.pop('positions'))
def transpile(q):
    return sqlglot.transpile(q,read='trino',write='duckdb')[0]
def units(value):return int(Decimal(value)*10_000_000)
def test():
    out={}
    scenarios=runpy.run_path(str(root/'tests'/'sql_edges.py'))['run'](root)
    fallback={}
    for name,dialect in [('hubble_audit.sql','bigquery'),('allium_fallback.sql','snowflake')]:
        statement=sqlglot.parse_one((root/'sql'/name).read_text(),read=dialect)
        assert isinstance(statement,sqlglot.exp.Select)
        fallback[name]=dialect+' parsed locally only'
    for f in sorted((root/'sql').glob('*_dune_*.sql')):
        if f.name.startswith('9'): continue
        if f.name.startswith(('12','13','18')) and not doc.get('deposits'):continue
        if f.name.startswith(('14','15')) and not doc.get('panel'):continue
        if doc['focus'] and not f.name.startswith(('00','12','13','14','15','16','17','18','19')):continue
        query=f.read_text()
        if doc['cutoff']!='2026-12-30T00:00:00Z' and f.name.startswith(('10','14','15','18')):
            query=query.replace('sequence(0,83)','sequence(0,'+str(len(doc['panel']['panels'])-1)+')')
            query=query.replace('2026-12-30 00:00:00 UTC',doc['cutoff'].replace('T',' ').replace('Z',' UTC'))
        sql=transpile(query)
        cur=con.execute(sql)
        cols=[x[0] for x in cur.description]
        data=[dict(zip(cols,r)) for r in cur.fetchall()]
        assert data,f.name
        out[f.name]={'rows':len(data)}
        if f.name.startswith('00'):
            assert not sum(r['invalid_rows'] for r in data)
            def packed(rows):
                return sorted(tuple('' if row[k] is None else str(row[k]) for k in doc['profile'][0]) for row in rows)
            assert packed(data)==packed(doc['profile']),'event_profile'
            assert sum(r['source_rows']-r['distinct_xdr_in_tx'] for r in data)==doc['identical']
            assert sum(r['source_rows'] for r in data if r['event_name']=='repay')==doc['repay_events']
            assert any(r['event_name']=='set_status' and r['new_status']==1 and r['first_ledger']==64792948 for r in data)
        if f.name.startswith(('01','02')):
            for k in ['repay_events']:
                assert sum(r[k] for r in data)==doc[k],f.name+' total '+k
            if f.name.startswith('01'):
                amounts={(x[0],x[1]):[int(y) for y in x[2:]] for x in doc['amounts']}
                observed={}
                for row in data:
                    k=(row['symbol'],row['leg_result'])
                    v=observed.setdefault(k,[0,0,0])
                    for j,col in enumerate(('repay_events','gross_base_units','unmixed_payment_base_units')):
                        v[j]+=int(row[col] or 0)
                assert observed==amounts,('amounts',observed,amounts)
            elif f.name.startswith('02'):
                for typ in ['full','partial']:
                    assert sum(row['position_actions'] for row in data if row['payment']==typ)==doc[typ]
        if f.name.startswith('03'):
            for k,j in [('closures','full'),('partials','partial'),('raw_repay_events','repay_events'),('close_with_withdrawal','same')]:
                assert sum(row[k] for row in data)==doc[j],k
            assert len(data)==len(doc['trends'])
            for row,ref in zip(data,doc['trends']):
                assert str(row['week_utc'])[:10]==ref['period']
                for k,v in [('closures','full'),('partials','partial'),('raw_repay_events','raw_repay_events'),
                            ('close_with_withdrawal','full_same_tx_wd'),('flash_loan_events','flash_loan_events'),
                            ('unclassified','unclassified'),('unique_positions','unique_positions')]:
                    assert row[k]==ref[v],(ref['period'],k)
                assert row['usdc_base_units']==units(ref['usdc_paid'])
        if f.name.startswith('04'):
            assert sum(r['draws'] for r in data)==doc['draws']
            expect={(r['asset'],r['band_order']):(r['count'],r['unique_positions'],units(r['volume'])) for r in doc['sizeBands']}
            actual={(r['symbol'],r['band_order']):(r['draws'],r['unique_positions'],int(r['draw_base_units'])) for r in data}
            assert actual==expect,'borrow distribution'
        if f.name.startswith('05'):
            for c in ['same_tx','near_5m','before_5m','after_5m']:
                assert data[0][c]==doc[c],(c,data[0][c],doc[c])
        if f.name.startswith('06'):
            assert all(row['band_order']!=0 and row['closes']==doc['ages'][row['band_order']-1] for row in data)
            assert sum(x['closes'] for x in data)==doc['full']
            assert sum(x['same_ledger_separate_tx'] for x in data)==doc['same_ledger']
        if f.name.startswith('07'):
            assert sum(x['fills'] for x in data)==sum(x['fills'] for x in doc['auction'])
            for row in data:
                v=doc['auction'][row['kind']]
                for k in ('created','deleted','fills','fill_transactions','fill_tx_with_repay'):
                    assert row[k]==v[k],k
                assert row['targets']==v['unique_targets'] and row['fillers']==v['unique_fillers']
        if f.name.startswith('08'):
            assert len(data)==len(doc['recovery'])
            for row in data:
                v=next(x for x in doc['recovery'] if x['sample']==row['sample'])
                names={'same_usdc_flash':'flash_same','full_all_debts':'full','transactions':'repay_transactions',
                       'near_5m':'matched_repay','near_positions':'matched_positions'}
                for k in row:
                    assert row[k]==v[names.get(k,k)],(row['sample'],k)
        if f.name.startswith('09'):
            assert len(data)==len(doc['balances'])
            data.sort(key=lambda x: (x['label'].split('T')[0].replace('-recheck',''), 'recheck' in x['label']))
            for row,ref in zip(data,doc['balances']):
                assert not row['negative_balances']
                assert [int(row[k]) for k in ['indebted_positions','usdc_positions','xlm_shares_raw','usdc_shares_raw','eurc_shares_raw']]==[int(x) for x in ref],row['label']
        if f.name.startswith('10'):
            for k,v in doc['windows'].items():
                assert data[0][k]==v,(k,data[0][k],v)
        if f.name.startswith('11'):
            assert len(data)==len(doc['origins'])
            for row in data:
                v=next(x for x in doc['origins'] if x['episode_origin']==row['episode_origin'])
                for k,r in zip(['position_actions','unique_positions','full_payments','partial_payments','with_pool_flash'],
                               ['position_actions','unique_positions','full','partial','flash_same_transaction']):
                    assert row[k]==v[r],(k,row[k],v[r])
        if f.name.startswith('12'):
            ref={x[0]:list(map(int,x[1:])) for x in doc['pairResults']}
            observed={r['address_type']+'|'+r['payment']:[int(r[k]) for k in
             ('position_actions','unique_positions','xlm_out_in_tx','pool_flash_in_tx','unmixed_usdc_base_units')] for r in data}
            assert observed==ref,('single pair',observed,ref)
        if f.name.startswith('13'):
            assert not data[0]['negative_balances']
            assert [int(data[0][a+'_b_supply']) for a in ('xlm','usdc','eurc')]==list(map(int,doc['deposits']))
        if f.name.startswith('14'):
            ref=doc['panel']['panels']
            assert len(ref)==len(data)
            for row,src in zip(data,ref):
                assert str(row['anchor'])[:10]==src['day']
                for k in ('open_positions','usdc_positions','strict_pair_G','new_positions'):
                    assert row[k.lower()]==src[k],(k,src['day'],row[k.lower()],src[k])
        if f.name.startswith('15'):
            ref=[r for r in doc['panel']['results'] if r['entry']=='all']
            assert len(ref)==len(data)
            for row,src in zip(data,ref):
                for k in row:
                    assert row[k]==src['full' if k=='full_closes' else k],(k,row,src)
        if f.name.startswith('16'):
            assert len(data)==len(doc['supplies'])
            for row in data:
                v=next(x for x in doc['supplies'] if x['asset']==row['symbol'])
                assert all(int(v[k])==int(row[k]) for k in row if k!='symbol')
        if f.name.startswith('17'):
            ref={x[0]:x[1:] for x in doc['external']}
            observed={'|'.join([r['payment'],r['debt_result'],r['flash_evidence']]):[int(r[k]) for k in
             ('position_actions','unique_positions','raw_repay_events','with_external_marker')] for r in data}
            assert observed==ref,('external flash',observed,ref)
        if f.name.startswith('18'):
            assert [[int(x) for x in row.values()] for row in data]==doc['strictWindows'],('pair withdrawals',data,doc['strictWindows'])
        if f.name.startswith('19'):
            assert len(data)==1 and data[0]==doc['headline'],('headline',data,doc['headline'])
        if f.name.startswith('20'):
            assert len(data)==len(doc['quantiles'])
            for r in data:
                v=next(x for x in doc['quantiles'] if x['asset']==r['symbol'] and x['measure']==r['measure'])
                assert r['observed']==v['n'] and r['unique_positions']==v['unique_positions']
                if r['need_reserve_rate']:
                    assert r['measure']=='payment' and r['priced']+r['need_reserve_rate']==v['n']
                    continue
                assert r['sum_base_units']==units(v['total'])
                for col in ('p10','p25','p50','p75','p90'):assert r[col+'_base_units']==units(v[col])
    common=(root/'src'/'dune_base.sql').read_text()
    deposits=None
    if doc.get('deposits'):
        comparisons=' OR '.join(f'r.{k}{j} IS DISTINCT FROM p.{k}{j}' for j in (0,1) for k in ('cx','cu','ce','sx','su','se'))
        query=common+(root/'src'/'dune_assets.sql').read_text()+f"""
         SELECT count_if(p.tid IS NULL OR {comparisons}),count(*) FROM truth r
            LEFT JOIN portfolio p ON p.tid=r.tid AND p.pos=r.pos"""
        deposits,n=con.execute(transpile(query)).fetchone()
        assert n==con.execute('SELECT count(*) FROM truth').fetchone()[0]
    q=common+"""
    SELECT count(*) AS tested, count_if(l.tid IS NULL OR r.tid IS NULL) AS missing,
        count_if(r.bx<>l.x_before OR r.bu<>l.u_before OR r.be<>l.e_before
              OR r.ax<>l.x_after OR r.au<>l.u_after OR r.ae<>l.e_after) AS mismatches,
        count_if(r.debt_result<>l.debt_result OR r.payment<>l.payment OR r.ev_count<>l.repay_events) AS labels,
        count_if((l.withdrawals>0)<>(r.same_tx>0) AND r.payment='full') AS withdrawals
    FROM (SELECT * FROM labeled WHERE repay_events>0) l FULL OUTER JOIN truth r ON l.pos=r.pos AND l.tid=r.tid
    """
    checks=con.execute(transpile(q)).fetchall()[0]
    assert checks[0]>0
    return {'engine':'DuckDB '+duckdb.__version__,'transpiler':'SQLGlot '+sqlglot.__version__,'synthetic_only':scenarios,
    'retained_identical_events':doc['identical'],'deposit_state_mismatches':deposits,'focus':doc['focus'],
    'execution':'local only, reconstructed ETL JSON','cutoff_exclusive':doc['cutoff'],'queries':out,'fallback':fallback,'position_actions':checks[0],
    'missing':checks[1],'state_mismatches':checks[2],'classification_mismatches':checks[3],'same_tx_mismatches':checks[4]}
try:
    result=test()
    print(json.dumps(result,indent=2))
    if any(v not in (0,None) for k,v in result.items() if k.endswith('mismatches') or k=='missing'):sys.exit(1)
except Exception as e:
    print('SQL check failed:',type(e).__name__,str(e)[:800],file=sys.stderr)
    sys.exit(1)
