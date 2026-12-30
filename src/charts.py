"""Seven aggregate figures. The compact SVGs preserve the same figures for mobile."""
from dataset import Study, esc, day, fmt, pc, frac, BANDS
from math import ceil
from statistics import median
from identity import MARK

# Adapted from the research palette and mark in Unborrow docs/assets/market-fit.svg.
STYLE="""svg.research{--bg:#111b2b;--ink:#eef5ff;--muted:#b3c5dc;--grid:#465d7a;--faint:#19263a;--full:#63deb2;--part:#91bcff}
@media (prefers-color-scheme:light){svg.research:root{--bg:#f5f8fe;--ink:#10233e;--muted:#445b79;--grid:#b8c9e2;--faint:#fff;--full:#047454;--part:#2155ca}}
:root[data-theme=light] svg.research{--bg:#f5f8fe;--ink:#10233e;--muted:#445b79;--grid:#b8c9e2;--faint:#fff;--full:#047454;--part:#2155ca}
svg.research text{font-family:"Overused Grotesk",-apple-system,BlinkMacSystemFont,"Segoe UI",Arial,sans-serif;font-variant-numeric:tabular-nums lining-nums}
svg.research text.mono{font-family:"LT Superior Mono",ui-monospace,Menlo,Consolas,monospace}
svg.research path{stroke-linecap:round;stroke-linejoin:round}"""
def clr(c):return 'var(--'+c+')'

class Figure:
    def __init__(self,D,index,title,description,height,mobile):
        self.data=D;self.h=height;self.mobile=mobile
        self.w=400 if mobile else 920
        self.l=18 if mobile else 34
        self.r=self.w-self.l
        self.buf=[f'<svg xmlns="http://www.w3.org/2000/svg" class="research" width="{self.w}" height="{height}" viewBox="0 0 {self.w} {height}" role="img" aria-labelledby="name detail" lang="en">',
            f'<title id="name">{esc(title)}</title><desc id="detail">{esc(description)}. {esc(D.period)}</desc><style>{STYLE}</style>']
        self.rect(0,0,self.w,height,'bg',16)
        sz=22 if mobile else 30
        mark=MARK.split('>',1)[1].split('</svg>')[0]
        self.buf.append(f'<g transform="translate({self.l-3} {18 if mobile else 22}) scale({sz/24:.3f})" fill="{clr("part")}">{mark}</g>')
        self.text(self.l+sz+6,35 if mobile else 46,title,20 if mobile else 29,'ink','start',650)
        self.text(self.r,34 if mobile else 45,f'{index:02d}' if mobile else 'BLEND FIXED V2.1',14 if mobile else 16,'part','end',580,True)
        self.line(self.l,51 if mobile else 68,self.r,51 if mobile else 68)
    def text(self,x,y,t,s=18,c='ink',a='start',w=420,mono=False):
        tag=' class="mono" letter-spacing=".55"' if mono else ''
        self.buf.append(f'<text x="{x:.2f}" y="{y:.2f}" fill="{clr(c)}" font-size="{s}" font-weight="{w}" text-anchor="{a}"{tag}>{esc(t)}</text>')
    def line(self,x,y,u,v):
        self.buf.append(f'<path d="M{x:.2f} {y:.2f} L{u:.2f} {v:.2f}" stroke="{clr("grid")}" stroke-width="1.8" stroke-dasharray=".1 6" fill="none"/>')
    def rect(self,x,y,w,h,c='full',r=0):
        if w>0 and h>0:self.buf.append(f'<rect x="{x:.2f}" y="{y:.2f}" width="{w:.2f}" height="{h:.2f}" rx="{r}" fill="{clr(c)}"/>')
    def legend(self,x,y,l,c):
        self.rect(x,y-12,13,13,c,3);self.text(x+20,y,l,15 if self.mobile else 18)
    def end(self,name,foot,source):
        y=self.h-(89 if self.mobile else 77)
        self.line(self.l,y,self.r,y)
        if self.mobile:
            for i,t in enumerate(foot):self.text(self.l,y+24+i*20,t,15,'muted')
            self.text(self.l,self.h-16,source,13,'part')
        else:
            self.text(self.l,y+29,' '.join(foot),18,'muted')
            self.text(self.l,self.h-17,source,15,'part')
            self.text(self.r,self.h-17,self.data.short,15,'muted','end')
        self.data.save(('charts/mobile/' if self.mobile else 'charts/')+name+'.svg','\n'.join(self.buf+['</svg>']))

def matrix(D,m):
    f=Figure(D,1,'Debt and flash loans','Repay actions across all reserves, by debt outcome and flash marker',472 if m else 512,m)
    xs=[18,195,251,318,382] if m else [34,484,615,750,886]
    for i,label in enumerate(['Debt','Same','Other','None','Total'] if m else ['Debt outcome','Same position','Other','No marker','Total']):
        f.text(xs[i],84 if m else 109,label,14 if m else 19,'part','start' if not i else 'end',610)
    r=D.tables['result_by_flash']
    keys=[('full','Full repayment'),('partial','Partial payment'),('zero_zero','Zero to zero'),('opened','Debt opened'),('*','Other / unknown'),('total','All actions')]
    for j,(k,label) in enumerate(keys):
        g=[x for x in r if k=='total' or x['debt_result']==k or k=='*' and x['debt_result'] not in ['full','partial','zero_zero','opened']]
        y=(97 if m else 124)+j*(46 if m else 49)
        f.line(f.l,y,f.r,y)
        values=[sum(int(z[k]) for z in g for k in ks) for ks in [['pool_same_position'],['pool_other_position','external_marker_only'],['no_marker'],['position_actions']]]
        for i,v in enumerate([label]+[fmt(v) for v in values]):
            f.text(xs[i],y+30,v,15 if m else 21,'full' if j==5 or (j==1 and i==1) else 'ink','end' if i else 'start',620 if j==5 or not i else 460)
    f.end('01-funding',('Same means a flash loan on this position.','Other covers a different position or pool.'),'Stellar XDR / result_by_flash.csv')

def weekly(D,m):
    r=D.many('series',grain='week')
    f=Figure(D,2,'Weekly repayments','Weekly prior-debt reductions, full and partial, by Monday UTC',471 if m else 513,m)
    f.legend(f.l,82 if m else 106,'Full','full');f.legend(f.l+82,82 if m else 106,'Partial','part')
    f.text(f.r,82 if m else 106,'Actions' if m else 'Position actions',15 if m else 18,'muted','end')
    base=318 if m else 374;ht=198 if m else 220
    left=f.l+28 if m else f.l+43
    mx=ceil(max(int(z['reductions']) for z in r)/20)*20
    for v in range(0,mx+1,mx//4):
        y=base-v*ht/mx;f.line(left,y,f.r,y);f.text(left-9,y+6,v,13 if m else 16,'muted','end')
    step=(f.r-left)/len(r)
    for i,z in enumerate(r):
        x=left+step*(i+.5);y=base
        for key,c in [('full','full'),('partial','part')]:
            h=int(z[key])*ht/mx;y-=h;f.rect(x-step*.32,y,step*.64,h,c)
        size=13 if m else 17
        f.rect(x-size*.74,y-size-8,size*1.48,size+5,'bg',2)
        f.text(x,y-7,z['reductions'],size,'ink','middle',620)
        if not m:f.text(x,406,day(z['period']),16,'muted','middle')
        elif not i%3:
            d,mon=day(z['period']).split()
            f.text(x,342,d,14,'muted','middle');f.text(x,360,mon,14,'muted','middle')
    f.end('02-weekly',('Totals by Monday UTC. The first and last','weeks cover only part of the week.'),'Stellar XDR / series.csv')

def size(D,m):
    f=Figure(D,3,'USDC draws and payments','Counts of borrow tranches and prior-debt payments by token size',687 if m else 703,m)
    y0=83 if m else 108
    p=D.size('USDC','payment');d=D.size('USDC','borrow_draw')
    f.legend(f.l,y0,'Draws','part');f.legend(f.l+114,y0,'Payments','full')
    f.text(f.l if m else f.r,112 if m else y0,f"Medians   {fmt(d['p50'],2)} / {fmt(p['p50'],2)} USDC",15 if m else 18,'muted','start' if m else 'end')
    rows=[D.many('loan_size_bins',measure=k,asset='USDC') for k in ['borrow_draw','payment']]
    mx=max(int(z['count']) for v in rows for z in v)
    left=130 if m else 227
    for i,title in enumerate(BANDS):
        y=139+i*(50 if m else 53)
        f.text(f.l,y+23,title,14 if m else 18)
        if i!=8:f.line(f.l,y+42,f.r,y+42)
        for j,c in enumerate(['part','full']):
            n=int(rows[j][i]['count']);w=(f.r-left-42)*n/mx;t=y+j*18
            f.rect(left,t,w,12,c,2)
            f.text(left+8+w,t+12,n,14 if m else 16,c,'start',610)
    f.end('03-usdc-sizes',('A position may draw or repay repeatedly.','Each size band excludes its upper bound.'),'Stellar XDR / loan_size_bins.csv')

def windows(D,m):
    f=Figure(D,4,'Collateral withdrawals','Share of full closes followed by the withdrawal of existing collateral',576 if m else 548,m)
    f.legend(f.l,84 if m else 109,'Pool','full');f.legend(f.l+99,84 if m else 109,'XLM / USDC accounts','part')
    if not m:f.text(f.r,109,'Matched / eligible',17,'muted','end')
    for i,(k,label) in enumerate([('same_tx','Same transaction'),('same_or_after_5m','Through 5 minutes'),('same_or_after_1h','Through 1 hour'),('same_or_after_24h','Through 24 hours')]):
        y=137+i*(94 if m else 81);f.text(f.l,y-13 if m else y+34,label,16 if m else 19,'ink','start',550)
        left=18 if m else 229
        for j,(co,c) in enumerate([('pool','full'),('pair_G','part')]):
            row=D.win(k,co);a=int(row['matched']);b=int(row['denominator'])
            width=216 if m else 449;w=width*a/b if b else 0;t=y+26*j
            f.rect(left,t,width,14,'grid',3);f.rect(left,t,w,14,c,3)
            f.text(f.r-(83 if m else 127),t+13,frac(a,b),15 if m else 18,c,'end',650)
            f.text(f.r,t+13,f'{a} / {b}',15 if m else 18,'ink','end')
    f.end('04-withdrawals',('Windows include the closing transaction.','They overlap and exclude incomplete follow-up.'),'Stellar XDR / closure_windows.csv')

def screen(D,m):
    f=Figure(D,5,'Exit feasibility','Full closes on G accounts with only XLM collateral and USDC debt',576 if m else 530,m)
    f.text(f.l,84 if m else 105,'XLM / USDC' if m else 'XLM collateral, USDC debt',16 if m else 19,'muted')
    V=[('Full closes',[int(D.G['position_actions'])]*2),
       ('Same debt open',[int(D.pref(k)['market_observed']) for k in [5,60]]),
       ('Withdrawal constrained',[int(D.pref(k)['constrained']) for k in [5,60]]),
       ('Also zero USDC',[int(D.pref(k)['constrained_zero']) for k in [5,60]]),
       ('Signing and fee checks',[int(D.screen('threshold_and_fee',k)['position_actions']) for k in [5,60]]),
       ('Short with free XLM',[int(D.screen('below_oracle_with_wallet',k)['position_actions']) for k in [5,60]])]
    xs=[271,382] if m else [613,886]
    for x,label,c in zip(xs,['5 min','60 min'],['full','part']):f.text(x,84 if m else 105,label,16 if m else 19,c,'end',600)
    for i,(title,vals) in enumerate(V):
        y=(127 if m else 152)+i*(57 if m else 54);f.text(f.l,y,title,15 if m else 19)
        for x,c,v in zip(xs,['full','part'],vals):
            pitch=7.4 if m else 16
            for z in range(V[0][1][0]):
                ox=x-(24 if m else 51)-(V[0][1][0]-z-.5)*pitch
                f.buf.append(f'<circle cx="{ox:.1f}" cy="{y-5}" r="{pitch*.345:.2f}" fill="{clr(c if z<v else "grid")}"/>')
            f.text(x,y+1,v,16 if m else 22,c,'end',640)
    both=fmt(D.screen('stable_both_horizons')['position_actions'])
    f.end('05-unborrow',(f'{both} unchanged positions passed both snapshots.','Oracle prices only. Demand is unknown.'),'Stellar XDR / prefunding.csv, historical_screen.csv')

def rates(D,m):
    R=D.many('lendwise_daily',asset='USDC')
    f=Figure(D,6,'USDC rates and utilization','Lendwise daily means on separate linear scales',704 if m else 630,m)
    x0=78 if m else 111
    x1=f.r-11
    for title,key,c,top in [('Reserve utilization','utilization','full',137 if m else 134),('Base borrow APY','borrow_base','part',398 if m else 340)]:
        V=[float(r[key])*100 if r[key]!='' else None for r in R]
        hi=100 if key=='utilization' else 500*ceil(max(v for v in V if v!=None)/500)
        f.text(f.l,top-(51 if m else 25),title,18 if m else 20,c,'start',630)
        vals=sorted(v for v in V if v is not None)
        p25,p75=(vals[ceil(len(vals)*p)-1] for p in (0.25,0.75))
        f.text(f.l if m else f.r,top-25,f'P25  {pc(p25,2)}     Median  {pc(median(vals),2)}     P75  {pc(p75,2)}',14 if m else 17,'ink','start' if m else 'end',520)
        for mark in [0,.5,1]:
            y=top+143*(1-mark);f.line(x0,y,x1,y);f.text(x0-8,y+5,pc(hi*mark,0),13 if m else 15,'muted','end')
        points=[];continuing=False
        for i,v in enumerate(V):
            if v is None:continuing=False;continue
            x=x0+(x1-x0)*i/(len(R)-1);y=top+143*(1-v/hi)
            points.append(('L' if continuing else 'M')+f'{x:.2f} {y:.2f}');continuing=True
            if key=='borrow_base' and v>1000:
                f.text(x+(4 if m else 10),y-6,day(R[i]['day']),13 if m else 15,'ink','start',600)
        f.buf.append(f'<path d="{" ".join(points)}" fill="none" stroke="{clr(c)}" stroke-width="2.8" stroke-linejoin="round"/>')
    for i in ([0,28,56,84] if m else [0,14,28,42,56,70,84]):
        f.text(x0+(x1-x0)*i/84,577 if m else 521,day(R[i]['day']),14 if m else 16,'muted','end' if i==84 else 'middle')
    f.end('06-rates',('Daily means. APY is an annualized rate.','High utilization can raise it sharply.'),'Lendwise / lendwise_daily.csv, rate_spikes.csv')

def open_positions(D,m):
    observations=D.tables['open_midnights']
    first=lambda d:D.select('first_observed_pair',entry='all',horizon_days=d)
    count=first(7)['unique_positions']
    f=Figure(D,7,'Open XLM / USDC positions','Single-pair G accounts open at midnight UTC and outcomes after first entry',711 if m else 672,m)
    f.legend(f.l,84 if m else 109,'All positions','full')
    f.legend(161 if m else 221,84 if m else 109,'Constrained subset','part')
    if not m:f.text(f.r,109,'Midnight UTC',17,'muted','end')
    mx=max(4,4*ceil(max(int(r['strict_pair_G']) for r in observations)/4))
    x0=49 if m else 76
    xpos=lambda i:x0+(f.r-14-x0)*i/(len(observations)-1)
    ypos=lambda v:(275 if m else 304)-157*v/mx
    for v in range(0,mx+1,mx//4):
        y=ypos(v);f.line(x0,y,f.r-14,y);f.text(x0-10,y+6,v,14 if m else 16,'muted','end')
    for i in ([0,28,56,len(observations)-1] if m else [0,14,28,42,56,70,len(observations)-1]):
        f.text(xpos(i),ypos(0)+28,day(observations[i]['day']),13 if m else 16,'muted','end' if i==len(observations)-1 else 'middle')
    for key,c,stroke in [('strict_pair_G','full',''),('blocked','part',' stroke-dasharray="9 4"')]:
        path=' '.join(('M' if i==0 else 'L')+f"{xpos(i):.2f} {ypos(int(row[key])):.2f}" for i,row in enumerate(observations))
        f.buf.append(f'<path d="{path}" fill="none" stroke="{clr(c)}" stroke-width="3" stroke-linejoin="round"{stroke}/>')
    f.text(f.l,348 if m else 380,'After first entry',19 if m else 23,'ink','start',650)
    f.text(f.r,348 if m else 380,f'{count} positions',17 if m else 20,'full','end',650)
    if m:
        xs=[18,239,306,382]
        for j,title in enumerate(['Follow-up','1 day','7 days','30 days']):f.text(xs[j],384,title,15,'part','start' if not j else 'end',550)
        for j,(k,title) in enumerate([('eligible','Full window'),('full','Closed by payment'),('partial_only','Partial only'),('no_payment_open','Open, unpaid'),('nonpayment_end','Other exit')]):
            y=398+j*42;f.line(f.l,y,f.r,y)
            for i,label in enumerate([title]+[first(d)[k] for d in (1,7,30)]):f.text(xs[i],y+27,label,16,'full' if j==1 else 'ink','end' if i else 'start',550)
    else:
        xs=[34,292,420,566,753,886]
        for i,label in enumerate(['Follow-up','Full window','Closed','Partial only','Open, unpaid','Other exit']):
            f.text(xs[i],421,label,17,'part','start' if not i else 'end',520)
        for j,(d,title) in enumerate([(1,'1 day'),(7,'7 days'),(30,'30 days')]):
            v=first(d);y=438+j*48
            f.line(f.l,y,f.r,y)
            for i,label in enumerate([title,v['eligible'],v['full'],v['partial_only'],v['no_payment_open'],v['nonpayment_end']]):
                f.text(xs[i],y+32,label,20,'full' if i==2 else 'ink','start' if i==0 else 'end',660 if i==2 else 460)
    f.end('07-open-positions',('Midnight UTC. Each position enters once.','Only complete follow-up windows are counted.'),'Stellar XDR / open_midnights.csv, first_observed_pair.csv')

def render(D):
    for fn in (matrix,weekly,size,windows,screen,rates,open_positions):
        for narrow in (False,True):fn(D,narrow)
if __name__=='__main__':render(Study())
