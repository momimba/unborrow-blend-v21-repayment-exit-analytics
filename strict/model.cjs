'use strict';
// Integer amounts in 10^-7 of XLM or USDC. Independent replay for each debt.
const {fs,A,fmt,sum,src}=require('./support.cjs');
const {ceil,R,SCALE:S}=src('config'),{constraint}=src('market'),{supply,debt}=src('rates');
const params=JSON.parse(fs.readFileSync('checks/reserves.json')),[X,U]=params.reserve_configs,min=BigInt(params.min_collateral);
// Net Testnet settlement median for 15 V2.1 trials. It is not a Mainnet price.
const F=10000n, guard=502973n;
const min2=(x,y)=>x<y?x:y;
const bp=(a,b)=>Number((a*1000000000n+(a<0n?-b:b)/2n)/b)/100000;
const init=(row,dt=300)=>({bids:row.order.filter(o=>o.dt<=dt).map(z=>({...z})),pool:{...row.lp}});
// Direct Classic Strict Receive. For the entire leg use the lower input of bids and the native LP.
// Exact full bid removal rounds toward the taker, a partial bid rounds toward the maker.
// Live bid is selling USDC, buying XLM. Its price.n/price.d > 1 in these states.
function take(m,y,fill=false){
 A(y>0n);
 let rest=y,raw=0n,hits=0;
 const plan=[];
 for(const o of m.bids){
   if(!rest)break;if(!o.amount)continue;
   A(o.n>o.d&&o.d>0n);
   const v=min2(o.amount,rest),x=v===o.amount?v*o.n/o.d:ceil(v*o.n,o.d);
   raw+=x;rest-=v;plan.push([o,v]);hits++;
 }
 const {x,u,f}=m.pool;
 const lp=y<u?ceil(F*x*y,(F-BigInt(f))*(u-y)):null;
 if(!rest&&(lp===null||raw<=lp)){
   if(fill)for(const [o,w]of plan)o.amount-=w;
   return {x:raw,lp:false,hits,fee:0n};
 }
 if(lp===null)return null;
 if(fill){m.pool.x+=lp;m.pool.u-=y;}
 return {x:lp,lp:true,hits:0,fee:ceil(lp*BigInt(f),F)};
}
function stage(row,dt=300,buffer=0n,lateBps=0n){
 const m=init(row,dt),xx={...row.xx},uu={...row.uu};
 let b=row.b,d=row.d,cash=row.cash,steps=0,grossX=0n,grossY=0n,pools=0,exchangeFee=0n;
 while(d>0n&&steps<12){
   const v=constraint({collateral:{0:b},liabilities:{1:d},supply:{}},xx,uu,row.px,row.pu,X,U,min,cash);
   A(v.healthy&&v.headroom>0n&&buffer>=0n&&buffer<F);
   const usable=v.headroom*(F-buffer)/F;
   // Conditional change in USDC/XLM after the first sale. Retain the same USDC
   // capacity. Only the book is used in this sensitivity, never refresh depth.
   A(lateBps>-F);
   const quoted=q=>steps===0?q.x:ceil(q.x*F,F+lateBps);
   let lo=0n,hi=d;
   while(lo<hi){
     const u=(lo+hi+1n)/2n,g=take(m,debt(uu,u));
     if(g&&quoted(g)<=usable)lo=u;else hi=u-1n;
   }
   A(lo>0n,'staging blocked');
   const pay=debt(uu,lo),q=take(m,pay,true);
   if(lateBps)A(!q.lp);
   q.x=quoted(q);
   const burn=ceil(q.x*R,xx.b_rate);
   A(pay*R/uu.d_rate===lo);
   A(q.x<=usable&&q.x<=cash&&burn<=b);
   b-=burn;xx.b_supply-=burn;cash-=q.x;
   d-=lo;uu.d_supply-=lo;
   steps++;grossX+=q.x;grossY+=pay;pools+=Number(q.lp);exchangeFee+=q.fee;
 }
 A(d===0n);
 const residual=supply(xx,b);
 A(residual<=cash&&supply(xx,xx.b_supply-b)>debt(xx));
 const dust=row.coll-grossX-residual;
 A(dust>=0n&&dust<=BigInt(steps*2));
 return {steps,grossX,grossY,dust,residual,pools,exchangeFee};
}
function xyk(a,y){
 const q=a.qs.find(v=>v.shape==='xyk'&&v.data.FeeFraction===10&&v.data.TokenA===0&&v.data.TokenB===1);
 A(q&&!q.data.IsKilledSwap);
 const u=BigInt(q.data.ReserveB),x=BigInt(q.data.ReserveA),f=BigInt(q.data.FeeFraction);
 A(u>y&&x>0n);
 const net=ceil(y*x,u-y),sold=ceil(net*F,F-f);
 const forward=g=>{const z=g-ceil(g*f,F);return z*u/(x+z)};
 A(forward(sold)>=y&&forward(sold-1n)<y);
 const repayment=debt(a.xx,ceil(sold*R,a.xx.d_rate));
 A(repayment<=a.coll&&a.cash>=a.coll&&a.cash>=sold);
 const supplyLeft=supply(a.xx,a.xx.b_supply-a.b);
 A((debt(a.xx)+repayment)<supply(a.xx)&&debt(a.xx)*S<supplyLeft*BigInt(X.max_util));
 return {sold,repayment,exchangeFee:sold-net,q0:ceil(x*y,u),delta:net-ceil(x*y,u),atom:repayment-sold};
}
function run(a,dt=300,guardNet=guard,buffer=0n,classicOnly=false,lateBps=0n){
 const mk=init(a,dt),q=take(mk,a.due);
 A(!q.lp,'direct bid comparator changed');A(a.order.length&&a.classicFee>0n);
 const w=ceil(a.feeWd,BigInt(a.nWd)),s=a.classicFee;
 const base=a.base,top=ceil(a.due*mk.bids[0].n,mk.bids[0].d);
 const ref=ceil(a.due*a.pu,a.px);A(base===ref);
 const st=stage(a,dt,buffer,lateBps),k=BigInt(st.steps);
 const fself=a.accountFee+s;
 const fstage=k*(w+a.paid+s)+w;
 const fguard=guardNet+w;
 const self=a.coll-q.x-fself,stageNet=st.residual-fstage;
 const remain=p=>supply(a.xx,a.b-ceil(p*R,a.xx.b_rate))-fguard;
 function cap(r){
   let lo=0n,hi=a.coll;
   while(lo<hi){const p=(lo+hi+1n)/2n;if(remain(p)>=r)lo=p;else hi=p-1n}
   A(remain(lo)>=r&&remain(lo+1n)<r);
   return lo;
 }
 const ps=cap(stageNet),pa=cap(self);
 const extra=(b=0n)=>ceil(a.due*b,F);
 function quote(b,shock=0n){
   const target=a.due+extra(b),hedge=take(init(a,dt),target);
   A(hedge&&hedge.x>0n);
   // shock is a hypothetical multiplicative shift in received USDC per XLM, holding depth in USDC constant.
   const payout=ceil(hedge.x*F,F+shock)+s;
   const net=remain(payout);
   A(net>0n);
   return {target,hedge:hedge.x,hedgeFee:s,lp:hedge.lp,extra:extra(b),payout,net,spread:payout-base,
      vsStaged:net-stageNet,vsSelf:net-self,canStage:net>=stageNet,canSelf:net>=self,
      canBoth:net>=stageNet&&net>=self};
 }
 const aq=classicOnly?null:xyk(a,a.due);
 return {a,base,top,q,st,w,s,fself,fstage,fguard,self,stageNet,ps,pa,quote,aq};
}
function summary(data,dt=300,g=guard){
 const rows=data.map(a=>run(a,dt,g));
 A(rows.length===2);const z=f=>sum(rows,f);
 const M=fn=>fmt(z(fn)),c=fn=>rows.filter(fn).length;
 const base=z(r=>r.base),top=z(r=>r.top),q=z(r=>r.q.x);
 const b=c=>bp(z(c)-base,base);
 A(rows.every(x=>x.a.coll>x.quote(0n).payout));
 A(rows.every(x=>x.st.steps>1&&x.st.grossY>=x.a.due));
 const metrics={
   observed_incoming:M(r=>r.a.input),observed_excess:M(r=>r.a.excess),
   sender_fee:M(r=>r.a.fundFee),repay_fee:M(r=>r.a.paid),withdraw_fee:M(r=>r.a.feeWd),
   total_fee:M(r=>r.a.accountFee),actual_withdrawn:M(r=>r.a.netwd),observed_net:M(r=>r.a.netwd-r.a.accountFee),
   flashRounded:M(r=>r.aq.repayment),ammTested:rows.reduce((s,v)=>s+v.a.modeChecks[10].count,0),
   feeControls:rows.reduce((s,v)=>s+v.a.nClassic,0),bids:rows.reduce((s,v)=>s+v.a.order.filter(o=>o.dt<=dt).length,0),
   available:M(r=>r.a.head),guardProxy:fmt(g),dealerBpsVsTop:bp(q+z(r=>r.s)-top,top),
   extraVsStage:M(r=>-r.quote(0n).vsStaged),extraVsSelf:M(r=>-r.quote(0n).vsSelf),
   payment:M(r=>r.a.due),coll:M(r=>r.a.coll),base:fmt(base),top:fmt(top),bidInput:fmt(q),depth:fmt(q-top),
   bookBps:bp(q-top,top),oracleBps:bp(q-base,base),orders:rows.reduce((s,v)=>s+v.q.hits,0),poolOnly:M(r=>ceil(F*r.a.lp.x*r.a.due,(F-30n)*(r.a.lp.u-r.a.due))),
   fself:M(r=>r.fself),self:M(r=>r.self),s:M(r=>r.s),w:M(r=>r.w),stagedX:M(r=>r.st.grossX),stageCost:M(r=>r.fstage),
   steps:rows.reduce((s,v)=>s+v.st.steps,0),three:c(r=>r.st.steps===3),staged:M(r=>r.stageNet),poolLegs:rows.reduce((s,v)=>s+v.st.pools,0),
   stageFee:M(r=>r.st.exchangeFee),shareDust:M(r=>r.st.dust),dDust:M(r=>r.st.grossY-r.a.due),
   stageVsTop:bp(z(r=>r.st.grossX)-top,top),
   guard:M(r=>r.fguard),pmaxStage:M(r=>r.ps),pmaxSelf:M(r=>r.pa),pmaxBoth:M(r=>min2(r.ps,r.pa)),
   stageGap:M(r=>r.quote(0n).payout-r.ps),stageGapBp:bp(z(r=>r.quote(0n).payout-r.ps),base),
   bothGap:M(r=>r.quote(0n).payout-min2(r.ps,r.pa)),bothGapBp:bp(z(r=>r.quote(0n).payout-min2(r.ps,r.pa)),base),
   aqua:M(r=>r.aq.sold),aquaMid:M(r=>r.aq.q0),aquaImpact:M(r=>r.aq.delta),
   aquaFee:M(r=>r.aq.exchangeFee),aquaSlip:bp(z(r=>r.aq.delta),z(r=>r.aq.q0)),aqFlashDust:M(r=>r.aq.atom),
   flashRem:M(r=>r.a.coll-r.aq.repayment),flashVsStage:M(r=>r.a.coll-r.aq.repayment-r.stageNet),
   flashWorse:c(r=>r.a.coll-r.aq.repayment<r.stageNet),
   selfVsStage:M(r=>r.self-r.stageNet),stageBetter:c(r=>r.stageNet>r.self)};
 const sensitivities=[];
 for(const [k,h] of [[0,0],[1,0],[5,0],[10,0],[25,0],[50,0],[0,-25],[0,25],[10,10],[10,11]]){
   const q=r=>r.quote(BigInt(k),BigInt(h));
   sensitivities.push({k,h,addUSDC:M(r=>q(r).extra),payout:M(r=>q(r).payout),spread:b(r=>q(r).payout),
      net:M(r=>q(r).net),deltaStage:M(r=>q(r).vsStaged),deltaSelf:M(r=>q(r).vsSelf),
      stage:c(r=>q(r).canStage),both:c(r=>q(r).canBoth),hedgeBps:bp(z(r=>q(r).payout-r.q.x),z(r=>r.q.x))});
 }
 return {metrics,sensitivities};
}
module.exports={run,summary,stage,take,init,xyk};
