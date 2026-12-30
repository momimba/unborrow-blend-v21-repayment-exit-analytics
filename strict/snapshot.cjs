'use strict';
const {fs,A,dir,block,fee,atoms,closes,selected,target,success,sum,src,nat,xdr,StrKey}=require('./support.cjs');
const {USD_ISSUER,FEED,contracts,allZero,SCALE:S,ceil}=src('config');
const {isPool,eventCheck}=src('extract'),{decodeTx}=src('decode'),{supply,accrue,debt}=src('rates');
const params=JSON.parse(fs.readFileSync('checks/reserves.json'));
const [cX,cU]=params.reserve_configs;
const acc=id=>StrKey.encodeEd25519PublicKey(id.value.value);
const isUSD=a=>a.type==='assetTypeCreditAlphanum4'&&Buffer.from(a.value.assetCode.value).toString()==='USDC'&&acc(a.value.issuer)===USD_ISSUER;
const x=a=>a.type==='assetTypeNative';
const txFeeSum=(arr,field='net')=>sum(arr,v=>v.fee[field]);
// The first later write contains the old ledger entry. Only accept that preimage
// when its modification pointer precedes the cut. Inactive, untouched offers
// need not appear. No future order price or post-cut balance is carried back.
function go(a,left=174,right=78){
 let prev=null,lpBefore,lpAfter,prevX,nextX,cash,totalChange=0n,otherChange=0n;
 const who=a.who,bids=new Map(),prices=[],liq=new Map(),wd=[],fund=[],fstats=[];
 const modeChecks=new Map(),earlyOrders=new Map();let lastEligible,X5,U5,cash5,lp5,prevLP5;
 function testSwaps(op,tx){
  for(const e of op.events) {
   if(!e.contractId||e.body.value.topics[0]?.type!=='scvSymbol'||nat(e.body.value.topics[0])!=='trade')continue;
   const topics=e.body.value.topics.map(u=>nat(u));
   if(!topics.includes(contracts[0])||!topics.includes(contracts[1]))continue;
   const id=e.contractId.toString();
   const matches=op.events.filter(ee=>ee.contractId?.toString()===id&&ee.body.value.topics[0]?.type==='scvSymbol'&&nat(ee.body.value.topics[0])==='trade');
   if(matches.length!==1)continue;
   const ent=op.changes.find(ch=>ch.type==='ledgerEntryState'&&ch.value.data.type==='contractData'&&ch.value.data.value.key.type==='scvLedgerKeyContractInstance'&&ch.value.data.value.contract.value.toString()===id);
   if(!ent)continue;
   const obj=nat(xdr.ScVal.scvMap(ent.value.data.value.val.instance.storage));
   if(!('ReserveA' in obj)||obj.TokenA!==contracts[0]||obj.TokenB!==contracts[1])continue;
   const k=+obj.FeeFraction,ff=BigInt(k),den=10000n;
   const [input,output]=nat(e.body.value.data),xFirst=topics[1]===contracts[0];
   const sx=xFirst?obj.ReserveA:obj.ReserveB,su=xFirst?obj.ReserveB:obj.ReserveA;
   const net=input-ceil(input*ff,den),out1=net*su/(sx+net);
   const raw=ceil(output*sx,su-output);
   eventCheck(tx);
   const v=modeChecks.get(k)||{count:0,sell:0,inMatches:0,outMatches:0,correct:0};
   v.count++;if(xFirst)v.sell++;
   const inOk=out1===output;
   const outOk=ceil(raw*den,den-ff)===input;
   if(inOk)v.inMatches++;if(outOk)v.outMatches++;if(inOk||outOk)v.correct++;
   modeChecks.set(k,v);
  }
 }
 let withdrawn=a.p.pre.collateral[0],sawClose=false;
 for(let i=-left;i<=right;i++){
    const n=a.n+i;
    const b=block(n);if(prev)A(b.prev===prev);prev=b.hh;
    const ago=b.ts-a.ts;
    if(i===-left)A(ago<=-600);
    if(i===right)A(ago>=300);
    if(ago<=-300)lastEligible=n;
    for(const [ord,tx]of b.txs.entries()){
     if(!success(tx))continue;
     const m=tx.txApplyProcessing.value;
     const past=i<0||i===0&&ord<a.t.ord;
     const r=tx.result.result.result,ret=(r.type==='txSuccess'?r.results:r.value.result.result.results);
     if(i<0&&m.operations.length===1&&ret[0].value.value.type==='pathPaymentStrictReceiveSuccess')fstats.push(tx.result.result.feeCharged);
     for(const [oi,op] of m.operations.entries()){
       testSwaps(op,tx);
       if(op.events.some(isPool)){
        const t=decodeTx(b,ord,tx.toXDR('base64'));
        if(ago>-300){
          if(t.res.get(0)?.pre&&!X5)X5=t.res.get(0).pre;
          if(t.res.get(1)?.pre&&!U5)U5=t.res.get(1).pre;
          if(t.cash.get(0)?.pre&&!cash5)cash5=t.cash.get(0).pre;
        }
        if(t.res.get(0)?.pre&&!past&&!nextX)nextX=t.res.get(0).pre;
        if(t.res.get(0)?.post&&past)prevX=t.res.get(0).post;
        if(t.cash.get(0)?.pre&&!past&&cash==null)cash=t.cash.get(0).pre.amount;
        if(t.events.some(e=>e.k==='withdraw_collateral'&&e.who===who&&e.i===0)&&!past&&ago<=300){
           const u=t.positions.get(who);
           A(u.pre.collateral[0]===withdrawn&&allZero(u.pre)&&allZero(u.post),'withdraw state');
           const amount=sum(t.events.filter(e=>e.k==='withdraw_collateral'&&e.i===0&&e.who===who),e=>e.amount);
           const credit=t.xlm.get(who).post.balance-t.xlm.get(who).pre.balance;
           A.equal(amount,credit,'actual XLM made liquid');
           wd.push({fee:fee(tx,who),amount});withdrawn=u.post.collateral[0]||0n;
        }
        if(!past&&i===0&&ord===a.t.ord)sawClose=true;
       }
       for(const e of op.events){
         if(!e.contractId||e.body.value.topics[0]?.type!=='scvSymbol')continue;
         const k=nat(e.body.value.topics[0]);
         if(k==='REFLECTOR'&&StrKey.encodeContract(e.contractId.value)===FEED&&i<0&&nat(e.body.value.topics[1])==='update'){
           eventCheck(tx);
           const vec=nat(e.body.value.data).update_data;
           const pricesNow=['XLM','USDC'].map(c=>BigInt(vec.find(x=>x[0]===c)[1])/S);
           prices.push({at:ago,px:pricesNow[0],pu:pricesNow[1],age:a.ts-Number(nat(e.body.value.topics[2]))/1000});
         }
       }
       const entries=op.changes.filter(c=>c.type!=='ledgerEntryRemoved');
       let old,newbal;
       for(const c of entries){
        const o=c.value.data.value,kind=c.value.data.type,state=c.type==='ledgerEntryState',write=c.type==='ledgerEntryUpdated'||c.type==='ledgerEntryCreated';
        const modified=c.value.lastModifiedLedgerSeq;
        if(kind==='trustline'&&ago>=-300&&ago<=300&&isUSD(o.asset)&&acc(o.accountId)===who){
           if(state)old=o.balance;if(write)newbal=o.balance;
        }
        if(kind==='offer'&&state&&x(o.buying)&&isUSD(o.selling)&&ago>-300&&modified<=lastEligible&&ago<=0&&acc(o.sellerId)!==who){
          const key=o.offerId.toString();A(!earlyOrders.has(key),'duplicate older offer');
          earlyOrders.set(key,{amount:o.amount,n:BigInt(o.price.n),d:BigInt(o.price.d),order:o.offerId,dt:ago+300});
        }
        if(kind==='offer'&&state&&x(o.buying)&&isUSD(o.selling)&&i>=0&&modified<a.n){
             A(acc(o.sellerId)!==who,'own offer in observed book');
             const key=o.offerId.toString();A(!bids.has(key),'duplicate old offer');
             bids.set(key,{amount:o.amount,n:BigInt(o.price.n),d:BigInt(o.price.d),order:o.offerId,dt:ago});
        }
        if(kind==='liquidityPool'){
          const y=o.body.value;
          if(x(y.params.assetA)&&isUSD(y.params.assetB)){
           const data={x:y.reserveA,u:y.reserveB,f:y.params.fee};A(data.f===30);
           if(ago<=-300&&write)prevLP5=data;
           if(ago>-300&&state&&modified<=lastEligible)lp5=data;
           if(i<0&&write)lpBefore=data;
           if(i>=0&&state&&modified<a.n){A(!lpAfter);lpAfter=data;}
          }
        }
        if(kind==='contractData'&&o.key.type==='scvLedgerKeyContractInstance'&&o.contract.type==='scAddressTypeContract'&&((i>=0&&state&&modified<a.n)||(i<0&&write))){
          if(!(o.val.instance.storage||[]).length)continue;
          const vs=o.val.instance.storage;
          const k=vs.map(q=>q.key.type==='scvVec'?String(nat(q.key)[0]):q.key.type==='scvSymbol'?nat(q.key):'');
          if(!k.includes('ReserveA'))continue;
          const val=nat(xdr.ScVal.scvMap(vs)),aa=JSON.stringify(val,(_,v)=>typeof v==='bigint'?String(v):v);
          if(!(aa.includes(contracts[0])&&aa.includes(contracts[1])))continue;
          const ident=StrKey.encodeContract(o.contract.value.value);
          let l=liq.get(ident)||{both:0};
          if(i>=0){l.next=val;l.both|=1;}else{l.last=val;l.both|=2;}
          liq.set(ident,l);
        }
       }
       if(old!=null&&newbal!=null&&newbal!==old){
          const net=newbal-old;totalChange+=net;
          if(past&&net>0n){
            A(ret[oi].value.value.type==='paymentSuccess','prefunding mechanism');
            const prior=fund.find(f=>f.n===i&&f.ord===ord);
            if(prior)prior.amount+=net;
            else fund.push({n:i,ord,amount:net,fee:fee(tx,who),ops:m.operations.length});
          }else if(!past&&i===0&&ord===a.t.ord){A.equal(net,-a.due,'principal transfer');}
          else otherChange+=net;
       }
     }
    }
 }
 A(sawClose);A.equal(withdrawn,0n);
 A.equal(a.p.pre.collateral[0],a.p.post.collateral[0]);
 const u=a.t.res.get(1).post;
 A.equal(debt(u,a.p.pre.liabilities[1]),a.due);
 if(prevX&&nextX)A.deepEqual(prevX,nextX);
 const data=prevX||nextX;A(data&&data.last_time<=a.ts);
 const xx=accrue(data,cX,params.backstop_rate,a.ts);
 const uu=accrue(a.t.res.get(1).pre,cU,params.backstop_rate,a.ts);
 A.equal(uu.d_rate,u.d_rate);A.equal(uu.d_supply-a.p.pre.liabilities[1],u.d_supply);
 const coll=supply(xx,a.p.pre.collateral[0]);
 A(cash>=coll);
 const feed=prices.at(-1);A(feed&&feed.age<=900&&feed.age>=0);
 const m=src('market').constraint(a.p.pre,xx,uu,feed.px,feed.pu,cX,cU,BigInt(params.min_collateral),cash);
 A(m.healthy&&m.blocked);
 A.equal(m.payoff,a.due);
 const p=a.t.usdc.get(who);
 A(p.pre.balance>=a.due&&p.pre.balance-p.post.balance===a.due);
 A(sum(fund,x=>x.amount)>=a.due);
 const ctrl=dir+'/lp-source-'+a.n+'.json';
 if(fs.existsSync(ctrl)){
   const k=JSON.parse(fs.readFileSync(ctrl)).k;A(k>=a.n);
   const next=block(k).txs.flatMap(tx=>tx.txApplyProcessing.value.operations).flatMap(op=>op.changes)
    .find(c=>c.type==='ledgerEntryState'&&c.value.data.type==='liquidityPool'&&x(c.value.data.value.body.value.params.assetA)&&isUSD(c.value.data.value.body.value.params.assetB));
   A(next.value.lastModifiedLedgerSeq<a.n,'pool valid before opening frame');
   const y=next.value.data.value.body.value;
   lpAfter={x:y.reserveA,u:y.reserveB,f:y.params.fee};A.equal(lpAfter.f,30);
   if(next.value.lastModifiedLedgerSeq<=lastEligible)lp5=lpAfter;
 }
 if(lpBefore&&lpAfter)A.deepEqual(lpBefore,lpAfter);
 A(lpBefore||lpAfter);
 A(prices.length>=2&&prices.at(-2).age-feed.age===300);
 for(const q of prices.slice(-2))A(q.px>0n&&q.pu>0n&&q.px*100n>=feed.px*90n&&q.px*100n<=feed.px*110n);
 A(feed.at<0);
 
 const order=rows=>[...rows.values()].sort((a,b)=>a.n*b.d===b.n*a.d?Number(a.order-b.order):Number(a.n*b.d-b.n*a.d)).map(({order,...o})=>o);
 const ordered=order(bids);
 const pre5=prices.filter(q=>q.at<=-300);
 A(pre5.length>=2&&pre5.at(-2).age-pre5.at(-1).age===300);
 const q5=pre5.at(-1);
 A(X5&&U5&&cash5&&X5.last_time<=a.ts-300&&U5.last_time<=a.ts-300&&cash5.modified<=lastEligible,'prior reserves');
 A(a.p.modified<=lastEligible&&q5.age-300<=900);
 const x5=accrue(X5,cX,params.backstop_rate,a.ts-300),u5=accrue(U5,cU,params.backstop_rate,a.ts-300);
 const m5=src('market').constraint(a.p.pre,x5,u5,q5.px,q5.pu,cX,cU,BigInt(params.min_collateral),cash5.amount);
 A(m5.healthy&&m5.blocked);
 if(prevLP5&&lp5)A.deepEqual(prevLP5,lp5);
 A(lp5||prevLP5);
 const early={xx:x5,uu:u5,due:m5.payoff,px:q5.px,pu:q5.pu,coll:m5.coll,base:m5.cost,head:m5.headroom,cash:cash5.amount,order:order(earlyOrders),lp:lp5||prevLP5};
 const netwd=sum(wd,x=>x.amount);
 const qs=[];
 for(const q of liq.values()){
   const v=q.next||q.last;
   if(q.next&&q.last)A.deepEqual(q.last,q.next);
   if(v.TokenA!==contracts[0]||v.TokenB!==contracts[1]||v.FeeFraction!==10)continue;
   A(!v.IsKilledSwap&&!v.SwapKilled);
   qs.push({shape:'xyk',data:{FeeFraction:v.FeeFraction,TokenA:0,TokenB:1,ReserveA:v.ReserveA,ReserveB:v.ReserveB}});
 }
 A.equal(qs.length,1);
 const accountFee=a.payFee.user+txFeeSum(wd,'user')+txFeeSum(fund,'user');
 fstats.sort((a,b)=>Number(a-b));
 A(fstats.length&&fstats[Math.floor((fstats.length-1)/2)]===fstats[Math.floor(fstats.length/2)]);
 return {b:a.p.pre.collateral[0],d:a.p.pre.liabilities[1],xx,uu,
  prices,px:feed.px,pu:feed.pu,coll,cash,due:a.due,base:m.cost,head:m.headroom,
  input:sum(fund,x=>x.amount),excess:p.post.balance,post5:totalChange,otherChange,
  unbatched:fund.every(f=>f.ops===1),fundFee:txFeeSum(fund),fundFeeUser:txFeeSum(fund,'user'),nFund:fund.length,
  paid:a.payFee.net,payFeeUser:a.payFee.user,feeWd:txFeeSum(wd),wdUser:txFeeSum(wd,'user'),nWd:wd.length,
  accountFee,netwd,classicFee:fstats[Math.floor(fstats.length/2)]??null,nClassic:fstats.length,
  order:ordered,lp:lpBefore||lpAfter,qs,early,modeChecks:Object.fromEntries(modeChecks)};
}
// Return in-memory inputs only. No raw offer or position table is written.
function extract(){
 const data=closes(selected()).map(a=>go(a));
 A.equal(sum(data,x=>x.early.due),atoms(target()[7]));
 A(data.every(d=>d.modeChecks[10].correct===d.modeChecks[10].count));
 A(data.every(d=>d.nFund>0&&d.unbatched&&!d.fundFeeUser&&d.payFeeUser===d.paid&&d.feeWd===d.wdUser));
 A(data.every(d=>d.input===d.due+d.excess&&d.otherChange===0n&&d.post5===d.excess));
 return data;
}
module.exports={extract};
