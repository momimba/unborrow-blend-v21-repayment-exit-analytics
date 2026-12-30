'use strict';
// Accounting unit for a close = (transaction, pool, position). A leg is reserve-specific.
// The funding flags never decide the debt result. No label attempts to infer intent.
const assert=require('node:assert/strict');
const {POOL,START,iso}=require('./source.cjs');
const {assets,contracts,empty,index,nz,pair,shares,allZero,sum,by}=require('./config.cjs');
const {debt,accrue}=require('./rates.cjs');
const plus=(n)=>n>0n?n:0n;
const arr=()=>[0n,0n,0n];
const supplied=(p,i)=>(p.supply[i]||0n)+(p.collateral[i]||0n);
// For a fully indexed run, reconcile ordinary deposits and collateral separately,
// including bTokens moved by liquidation. Never infer a balance from a transfer.
function checkAssets(r) {
 const {who,t,pre,post}=r;
 let errors=0;
 for(const [field,add,sub] of [['collateral','supply_collateral','withdraw_collateral'],['supply','supply','withdraw']]){
   for(let i=0;i<3;i++){
     let expected=pre[field][i]||0n;
     for(const e of t.events){
       if(e.who===who&&e.i===i){
         if(e.k===add)expected+=e.shares;
         if(e.k===sub)expected-=e.shares;
       }
       if(field==='collateral'&&e.k==='fill_auction'&&e.kind===0){
         const moved=e.filled.lot[contracts[i]]||0n;
         if(e.who===who)expected-=moved;
         if(e.filler===who)expected+=moved;
       }
     }
     if(expected!==(post[field][i]||0n))errors++;
   }
 }
 return errors;
}
const shareTotal=(a,i)=>sum(a,e=>e.i===i?e.shares:0n);
function transfers(t,who,i) {
 const incoming=t.transfers.filter(f=>f.i===i && f.to===POOL && f.amount>0n);
 const sources=new Set(incoming.map(x=>x.from));
 const other=t.transfers.some(f=>f.i===i && f.to===who && f.from!==POOL && f.amount>0n);
 if(!sources.size){
    const netted=t.events.some(e=>e.i===i&&e.who===who&&e.k==='withdraw_collateral'&&e.amount>0n);
    return netted?'same_asset_withdrawal_no_inbound':'no_separate_transfer';
 }
 if(sources.size>1)return 'multiple_sources';
 if(!sources.has(who))return 'different_address';
 return other?'position_with_inflow':'position_address';
}
function movement(t,who){
 const e=t.events.filter(e=>e.who===who);
 const repay=e.filter(e=>e.k==='repay'),borrow=e.filter(e=>e.k==='borrow'),flash=e.filter(e=>e.k==='flash_loan');
 const wd=e.filter(e=>e.k==='withdraw_collateral' && e.amount>0n);
 const fills=t.events.filter(e=>e.k==='fill_auction'&&e.kind===0);
 const taken=arr(),given=arr();
 for(const f of fills)for(let i=0;i<3;i++){
   const qty=f.filled.bid[contracts[i]]||0n;
   if(f.who===who)given[i]+=qty;
   if(f.filler===who)taken[i]+=qty;
 }
 const anyPool=t.events.some(x=>x.k==='flash_loan');
 const scope=flash.length?'pool_same_position':anyPool?'pool_other_position':t.externalFlash.length?'other_contract_in_tx':'no_observed_flash';
 const liquidation=given.some(x=>x>0n)?'liquidated':taken.some(x=>x>0n)?'filler':fills.length?'other_in_tx':'none';
 return {repay,borrow,flash,wd,fills,taken,given,scope,liquidation};
}
function classify(t,who){
 const p=t.positions.get(who)||{},pre=p.pre,post=p.post;
 const m=movement(t,who);
 const rec={t,who,pre,post,...m,legs:[],valid:!!(pre&&post),created:!!p.created,restored:!!p.restored,
            otherFlash:t.externalFlash.length>0,anyFlash:m.scope!=='no_observed_flash',
            tf:t.usdc.get(who)?.pre,account:t.xlm.get(who)?.pre,g:who.startsWith('G'),
            id:t.id+'|'+who,n:t.n,ord:t.ord,ts:t.ts,day:iso(t.ts).slice(0,10),status:t.statusBefore};
 if(!rec.valid){ rec.outcome='unclassified';return rec; }
 rec.pair=pair(pre);rec.had=!allZero(pre);rec.has=!allZero(post);
 const inc=[],dec=[],net=arr(),basis=arr();
 for(let i=0;i<3;i++){
   const a=shares(pre,i),b=shares(post,i);
   net[i]=a-b;
   const burn=shareTotal(m.repay,i),mint=shareTotal(m.borrow,i)+shareTotal(m.flash,i);
   if(a+mint+m.taken[i]-burn-m.given[i]!==b)rec.valid=false;
   // Outgoing auction debt is a transfer, not a payment by the liquidated account.
   basis[i]=plus(net[i]-m.given[i]);
   if(basis[i]>burn)rec.valid=false;
   if(b>a)inc.push(i);if(b<a)dec.push(i);
 }
 Object.assign(rec,{inc,dec,net,basis});
 rec.cleared=rec.had&&!rec.has;
 rec.reduced=dec.length>0;
 rec.originPayment=basis.some(x=>x>0n);
 rec.outcome=!rec.valid?'unclassified':rec.cleared?'full':dec.length&&inc.length?'rotation':dec.length?'partial':
  !rec.had&&!rec.has?'zero_zero':!rec.had?'opened':inc.length?'increased':'unchanged';
 // This second label counts only the part linked to an observed net repayment.
 rec.classification=!rec.valid?'unclassified':
   rec.originPayment?(rec.given.some(x=>x>0n)?'mixed_transfer':rec.outcome):
   rec.given.some(x=>x>0n)||rec.taken.some(x=>x>0n)?'liquidation':
   rec.flash.length?'flash_no_reduction':rec.outcome==='zero_zero'?'other_zero_zero':'other_no_reduction';
 rec.real=rec.valid && rec.originPayment && ['partial','full'].includes(rec.classification);
 for(const [i,events] of by(m.repay,e=>e.i)){
   const a=shares(pre,i),b=shares(post,i),q=t.res.get(i)?.post;
   const gross=sum(events,x=>x.amount),burn=sum(events,x=>x.shares);
   assert(q&&q.last_time===BigInt(t.ts),'Missing current reserve rate');
   const payoff=debt(q,a);
   const netRetired=rec.valid?payoff-debt(q,a-basis[i]):null;
   const reduction=rec.real && basis[i]>0n;
   const mechanism=m.flash.some(f=>f.i===i)?'same_position_asset':m.flash.length?'same_position_other_asset':rec.scope;
   const exact=rec.valid&&basis[i]===burn&&burn>0n;
   const bucket=!rec.valid?'unclassified':reduction?rec.classification:
      basis[i]>0n?rec.classification:
      (m.taken[i]||m.given[i])?'liquidation':
      m.flash.some(f=>f.i===i)?'flash_no_reduction':
      !a&&!b?'other_zero_zero':'other_no_reduction';
   rec.legs.push({rec,i,asset:assets[i],gross,burn,payoff,pre:a,post:b,netRetired,exact,reduction,bucket,mechanism,
     route:transfers(t,who,i),events:events.length,amount:reduction?(exact?gross:netRetired):0n,
     matchedShares:rec.valid?basis[i]:null,assetCleared:a>0n&&b===0n});
 }
 return rec;
}
function timeline(raw,{partial=false}={}){
 const positions=new Map(),reserves=[[],[],[]],configs=[],auctions=new Set();
 const changes=[],repayments=[],withdrawals=[],loans=[],liquidations=[],episodeMap=new Map(),flash=[],status=[];
 let lastCfg,prevStatus,unknown=0,continuity=0,diffs=0,reserveChecks=0,projectionChecks=0,metaDiff=0;
 const checkpoints=[];
 const totals=arr(),supplies=arr();
 let depositContinuity=0,depositReserveDiff=0,depositEventDiff=0,depositChecks=0;
 const deposits=!!raw.fullHistory&&!partial;
 const stops=[66172327,66197951,66198175];
 function snapshot(n){
   const open=[...positions.entries()].filter(([w,p])=>!allZero(p));
   const usdc=open.filter(([,p])=>shares(p,1)>0n);
   const strict=usdc.filter(([w,p])=>w.startsWith('G')&&pair(p));
   checkpoints.push({n,open:open.length,usdc:usdc.length,single:strict.length,
      shares:assets.map((_,i)=>sum(open,([,p])=>shares(p,i))),above:strict.filter(([w])=>!auctions.has(w)).length});
 }
 for(const t of raw.txs) {
   while(stops.length&&t.n>stops[0])snapshot(stops.shift());
   t.statusBefore=prevStatus;
   for(const [i,c] of t.cfg) {
     assert(!configs[i]&&c.post.index===i&&c.post.decimals===7);
     configs[i]=c.post;
   }
   for(const e of t.events){
     if(e.k==='set_status'){
       const z=t.status.get(0);
       assert.equal(e.data,z.post.status);
       if(!partial&&prevStatus!=null)assert.equal(z.pre.status,prevStatus);
       lastCfg=z.post;
       status.push({n:t.n,ord:t.ord,ts:t.ts,before:z.pre.status,after:z.post.status});
       prevStatus=z.post.status;
     }
     if(e.k==='set_reserve')assert.equal(index[e.data[0]],e.data[1]);
   }
   for(const [i,r] of t.res){
     if(r.pre&&r.post&&lastCfg&&r.post.last_time===BigInt(t.ts)){
       const q=accrue(r.pre,configs[i],lastCfg.bstop_rate,t.ts);
       if(q.d_rate!==r.post.d_rate||q.b_rate!==r.post.b_rate||q.ir_mod!==r.post.ir_mod)diffs++;
       projectionChecks++;
     }
     reserves[i].push({n:t.n,ord:t.ord,ts:t.ts,...r});
     if(!partial&&r.pre&&r.pre.d_supply!==totals[i])metaDiff++;
     if(deposits&&r.pre&&r.pre.b_supply!==supplies[i])depositReserveDiff++;
   }
   if(t.n<START){
     assert(t.events.every(e=>!['borrow','repay','flash_loan','fill_auction'].includes(e.k)),'debt events before activation');
     continue;
   }
   const whoSet=new Set([...t.positions.keys(),...t.events.filter(x=>['borrow','repay','flash_loan','withdraw_collateral'].includes(x.k)).map(e=>e.who)]);
   const actions=new Map();
   for(const who of whoSet){
     const x=classify(t,who);actions.set(who,x);x.inAuction=auctions.has(who);
     if(!x.valid){unknown++;if(!x.pre||!x.post){if(x.repay.length)repayments.push(x);continue}}
     const last=positions.get(who)||empty();
     depositEventDiff+=checkAssets(x);depositChecks++;
     for(let i=0;i<3;i++){
       if(shares(last,i)!==shares(x.pre,i))continuity++;
       if(deposits){
         for(const k of ['collateral','supply'])if((last[k][i]||0n)!==(x.pre[k][i]||0n))depositContinuity++;
         supplies[i]+=supplied(x.post,i)-supplied(x.pre,i);
       }
       totals[i]+=shares(x.post,i)-shares(x.pre,i);
     }
     positions.set(who,x.post);
     if(!x.had&&x.has){
       const origin=x.taken.some(q=>q>0n)?(x.borrow.length?'mixed':'liquidation'):
        x.flash.length?(x.borrow.length?'mixed':'flash_remainder'):x.borrow.length?'borrow':'unclassified';
       const ep={who,origin,start:x,end:null,payments:[],hadAuction:false,hadFiller:false,draws:[],assetOpen:arr(),auctionIn:arr(),auctionOut:arr()};
       episodeMap.set(who,ep);loans.push(ep);
       for(let i=0;i<3;i++)if(shares(x.post,i))ep.assetOpen[i]=debt(t.res.get(i).post,shares(x.post,i));
     }
     x.loan=episodeMap.get(who);
     if(x.loan){
       const ep=x.loan;
       ep.hadAuction ||= x.given.some(q=>q>0n);ep.hadFiller ||= x.taken.some(q=>q>0n);
       x.priorLiquidation=ep.hadAuction;x.priorFiller=ep.hadFiller;
       ep.draws.push(...x.borrow);if(x.real)ep.payments.push(x);
       for(let i=0;i<3;i++){ep.auctionIn[i]+=x.taken[i];ep.auctionOut[i]+=x.given[i]}
       if(x.cleared){ep.end=x;episodeMap.delete(who)}
     }
     changes.push(x);if(x.repay.length)repayments.push(x);
     for(const e of x.wd)withdrawals.push({rec:x,i:e.i,amount:e.amount,seq:e.seq});
     for(const e of x.flash)flash.push({rec:x,i:e.i,amount:e.amount,shares:e.shares});
   }
   for(const f of t.events.filter(e=>e.k==='fill_auction'&&e.kind===0)){
     const a=actions.get(f.who),b=actions.get(f.filler);
     const legs=Object.entries(f.filled.bid).map(([k,shares])=>{let i=index[k];return {i,shares,amount:debt(t.res.get(i).post,shares)}});
     liquidations.push({t,a,b,legs,lot:f.filled.lot});
   }
   for(const [who,a] of t.auction){if(a.post&&!a.removed)auctions.add(who);else if(a.removed)auctions.delete(who)}
   for(const [i,r] of t.res)if(r.post){
     reserveChecks++;if(!partial&&r.post.d_supply!==totals[i])metaDiff++;
     if(deposits&&r.post.b_supply!==supplies[i])depositReserveDiff++;
   }
 }
 while(stops.length)snapshot(stops.shift());
 const active=[...positions.values()].filter(p=>!allZero(p));
 const finalShares=assets.map((_,i)=>sum(active,p=>shares(p,i)));
 if(!partial){assert.deepEqual(finalShares,totals);assert.equal(active.length,episodeMap.size)}
 const finalDeposits=deposits?assets.map((_,i)=>sum([...positions.values()],p=>supplied(p,i))):null;
 if(deposits)assert.deepEqual(finalDeposits,supplies);
 return {raw,positions,reserves,configs,cfg:lastCfg,status,changes,repayments,withdrawals,loans,liquidations,flash,checkpoints,
    legs:repayments.flatMap(x=>x.legs),finalShares,finalDeposits,active:active.length,checks:{unknown,continuity,metaDiff,reserveChecks,projectionChecks,diffs,
    all_pool_ledgers:deposits,depositChecks,depositEventDiff,depositContinuity,depositReserveDiff}};
}
module.exports={classify,timeline,movement,checkAssets};
