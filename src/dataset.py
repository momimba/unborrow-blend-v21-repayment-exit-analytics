"""Only released aggregate tables are used by the report, charts and dashboard."""
from pathlib import Path
from decimal import Decimal
import csv, json, statistics, html, datetime

ROOT=Path(__file__).resolve().parents[1]
ASSETS=['XLM','USDC','EURC']
MONTH=['','Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec']
BANDS=['< 10','10 – < 100','100 – < 500','500 – < 1K','1K – < 5K','5K – < 10K','10K – < 100K','100K – < 1M','≥ 1M']
def readcsv(f):
    with open(f,encoding='utf-8',newline='') as stream:return list(csv.DictReader(stream))
def readjson(f):return json.loads(Path(f).read_text(encoding='utf-8'))
def esc(x):return html.escape(str(x),quote=True)
def fmt(x,d=0):
    if x=='' or x is None:return '—'
    return f"{Decimal(str(x)):,.{d}f}"
def pc(n,d=1):return fmt(n,d)+'%' if n not in (None,'') else '—'
def frac(n,b,d=1):return pc(Decimal(str(n))*100/Decimal(str(b)),d) if Decimal(str(b)) else '—'
def day(d):
    dt=datetime.date.fromisoformat(d[:10]);return f"{dt.day} {MONTH[dt.month]}"
def cleanjson(o):return json.dumps(o,ensure_ascii=False,separators=(',',':')).replace('<','\\u003c')
def total(rows,k):return sum(Decimal(r[k]) for r in rows if r[k]!='')
class Study:
    def __init__(self,out=ROOT):
        self.out=Path(out)
        self.tables={p.stem:readcsv(p) for p in (self.out/'data').glob('*.csv')}
        self.appendix={p.stem:readcsv(p) for p in (self.out/'appendix').glob('*.csv')}
        self.funding={r['outcome']:r for r in self.appendix['usdc_funding']}
        self.funding_checks=readjson(self.out/'appendix/checks.json')
        self.checks={k:readjson(self.out/'checks'/(k+'.json')) for k in ['coverage','sql','oracle','reserves']}
        self.audit=self.checks['coverage']
        self.cut=self.audit['cut']
        self.complete=self.cut['complete']
        self.last=self.cut.get('last_utc') if self.complete else self.cut['latest_indexed_event']
        self.period=('6 Oct – 29 Dec 2026 UTC' if self.complete else
           '6 Oct – 29 Dec 2026 through '+self.last[11:19]+' UTC (partial day)')
        self.short=('6 Oct – 29 Dec 2026 UTC' if self.complete else 'Through 29 Dec 2026 at '+self.last[11:16]+' UTC')
        self.title='Complete' if self.complete else 'Provisional'
        self.S=self.select('summary',scope='prior_debt',outcome='all')
        self.C=self.select('summary',scope='prior_debt',outcome='full')
        self.P=self.select('summary',scope='prior_debt',outcome='partial')
        self.G=self.select('summary',scope='pair_G',outcome='full')
        self.raw=self.select('summary',scope='all_repay',outcome='all')
    def many(self,table,**where):
        return [r for r in self.tables[table] if all(r[k]==str(v) for k,v in where.items())]
    def select(self,table,**where):
        r=self.many(table,**where)
        if len(r)!=1:raise ValueError((table,where,len(r)))
        return r[0]
    def num(self,table,field,**where):return int(self.select(table,**where)[field])
    def amount(self,asset,category='real'):return self.select('amounts',asset=asset,category=category)
    def size(self,asset,measure):return self.select('loan_size_summary',asset=asset,measure=measure)
    def screen(self,step,m=5,o='full'):return self.select('historical_screen',step=step,minutes_before=m,outcome=o)
    def pref(self,m=5,o='full'):return self.select('prefunding',minutes_before=m,outcome=o)
    def sensitivity(self,f,cohort='pool'):return self.select('closure_sensitivity',cohort=cohort,filter=f)
    def win(self,k='same_tx',cohort='pool'):return self.select('closure_windows',cohort=cohort,window=k)
    def save(self,name,txt):
        dest=self.out/name
        dest.parent.mkdir(parents=True,exist_ok=True)
        dest.write_text(txt.rstrip()+'\n',encoding='utf-8')
    def hour(self):
        return [r for r in self.tables['lendwise_hourly_check'] if r['lendwise_hour']=='1' and r['samples']=='6']
    def levels(self,asset):
        days=self.many('market_daily_check',asset=asset,paired_full_day=1)
        local='mean_supply_less_debt_tokens'
        minimum=min(days,key=lambda r:Decimal(r[local]))
        def middle(k):return str(statistics.median(Decimal(r[k]) for r in days))
        return dict(n=len(days),local=middle(local),external=middle('lw_supply_less_debt_tokens'),
                    minimum=minimum[local],day=minimum['day'],util=middle('mean_util'))
