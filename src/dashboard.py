from dataset import Study,cleanjson,BANDS,ROOT,ASSETS,readjson,readcsv
from identity import brand

def render(D):
    keys='series amounts summary loan_size_summary loan_size_bins closure_windows closure_sensitivity historical_screen prefunding payment_routes market_fit_windows auction_types result_by_flash repay_action_bridge lendwise_hourly_check funding_indicators first_observed_pair price_sensitivity'.split()
    db={k:D.tables[k] for k in keys}
    db['lendwise_daily']=[{k:r[k] for k in ('day','asset','utilization','borrow_base','observed')} for r in D.tables['lendwise_daily']]
    strict=D.out/'strict' if (D.out/'strict').is_dir() else ROOT/'strict'
    m=readjson(strict/'metrics.json')
    base=next(q for q in readcsv(strict/'scenarios.csv') if q['scenario']=='payment')
    db['strict']={'m':{k:m[k] for k in ('self','staged','flashRem')},
                  'base':{'guard_net_xlm':base['guard_net_xlm']}}
    db['top_close_usd_pct']=D.select('concentration',cohort='pool',metric='full')['top1_usd_pct']
    db['start_checks']=len(D.tables['lendwise_launch_check'])
    db['ladder']=D.select('staging_model',scope='short_both',minutes_before=5,price_haircut_bps=0)
    db['daily_checks']={}
    for asset in ASSETS:
        days=D.many('market_daily_check',asset=asset,paired_full_day=1)
        m={'count':len(days),'levels':D.levels(asset)}
        for key in ('util_diff_bp','borrow_diff_bp','supply_diff_bp','diff_liquidity_pct'):
            r=max((z for z in days if z[key]!=''),key=lambda z:abs(float(z[key])))
            m[key]={'day':r['day'],'gap':abs(float(r[key]))}
        db['daily_checks'][asset]=m
    db.update(period=D.period,stage=D.title,complete=D.complete,bands=BANDS,verified=D.audit['ledgers_checked'],mismatches=D.checks['sql']['classification_mismatches'])
    t=(ROOT/'src/dashboard.html').read_text(encoding='utf-8')
    a=D.funding['all']
    t=t.replace('__FUNDING__',f"{a['qualifying_repayments']} of {a['direct_repayments']} direct USDC repayments ({a['qualifying_share_pct']}%)")
    js=(ROOT/'src/dashboard.js').read_text(encoding='utf-8')
    css=(ROOT/'src/dashboard.css').read_text(encoding='utf-8')
    D.save('index.html',brand(t).replace('__DASHBOARD_CSS__',css).replace('__STUDY_JSON__',cleanjson(db)).replace('__DASHBOARD_JS__',js))
if __name__=='__main__':render(Study())
