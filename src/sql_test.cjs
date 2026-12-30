'use strict';
// Pipe an anonymized ETL projection to a local DuckDB. Only the aggregate QA survives.
const {spawnSync}=require('node:child_process'),path=require('node:path');
const {iso,POOL}=require('./source.cjs');
const {shares,by,assets,contracts,fmt,sum}=require('./config.cjs');
const {group,people,txCount}=require('./table.cjs');
function checkSQL(a,python='python3',focus=false){
 const ids=new Map();
 function stub(x){if(!ids.has(x))ids.set(x,(String(x).startsWith('G')?'G':'C')+'_position_'+ids.size);return ids.get(x)}
 const events=[],positions=[],proofs=[];
 // SEP-35 transaction ID. Application order is one-based, low 12 bits zero.
 const evId=t=>((BigInt(t.n)<<32n)+(BigInt(t.ord+1)<<12n)).toString();
 let identical=0;
 for(const t of a.raw.txs){
  const found=new Set();
  for(const event of t.externalFlash){
    const id=evId(t);
    events.push([iso(t.ts).slice(0,10),iso(t.ts),t.n,id,String(id),'external',JSON.stringify([{symbol:event.k}]),'{}','external_contract',true,true,1]);
  }
  for(const e of t.events){
   const topic=[{symbol:e.k}];let data={};
   if(e.i!=null){
    topic.push({address:contracts[e.i]},{address:stub(e.who)});
    if(e.k==='flash_loan')topic.push({address:stub(e.t[3])});
    data={vec:[{i128:e.amount.toString()},{i128:e.shares.toString()}]};
   }else if(e.kind!=null){
    topic.push({u32:e.kind},{address:stub(e.who)});
    if(e.k==='fill_auction'){
      const toMap=x=>Object.entries(x).map(([k,v])=>({key:{address:k},val:{i128:v.toString()}}));
      data={vec:[{address:stub(e.filler)},{i128:e.data[1].toString()},{map:[
        {key:{symbol:'bid'},val:{map:toMap(e.filled.bid)}},
        {key:{symbol:'block'},val:{u32:e.filled.block}},
        {key:{symbol:'lot'},val:{map:toMap(e.filled.lot)}}]}]};
    }
   }else if(e.k==='set_status'){
     data={u32:e.data};
     if(e.t.length===2)topic.push({address:stub(e.t[1])});
   }
   if(e.proof){
     const original=JSON.parse(JSON.stringify(topic));
     if(e.k==='set_status'&&original[1])original[1].address=e.t[1];
     if(original[2])original[2]={address:e.who};
     if(original[3])original[3]={address:e.t[3]};
     const reference=JSON.parse(JSON.stringify(data));
     if(e.k==='fill_auction')reference.vec[0]={address:e.filler};
     proofs.push(JSON.stringify([...e.proof,original,reference]));
   }
   const topics=JSON.stringify(topic),payload=JSON.stringify(data);
   const id=evId(t),k=e.xid;
   if(found.has(k))identical++;
   found.add(k);
   events.push([iso(t.ts).slice(0,10),iso(t.ts),t.n,id,String(id),stub(k),topics,payload,POOL,true,true,1]);
  }
 }
 const targets=a.repayments.filter(x=>x.real&&x.outcome==='full');
 const all=a.repayments,paid=all.filter(x=>x.real),parts=paid.filter(x=>x.outcome==='partial');
 const withPool=g=>g.filter(x=>x.t.events.some(e=>e.k==='flash_loan')).length;
 const headline={raw_repay_events:a.raw.hist.repay,all_actions:all.length,prior_payments:paid.length,
   payment_transactions:txCount(paid),unique_positions:people(paid),full_payments:targets.length,closing_positions:people(targets),
   partial_payments:parts.length,partial_positions:people(parts),full_with_pool_flash:withPool(targets),partial_with_pool_flash:withPool(parts),
   flash_no_reduction:all.filter(x=>x.classification==='flash_no_reduction').length,
   liquidation_settlements:all.filter(x=>x.classification==='liquidation').length,
   unclassified:all.filter(x=>!x.valid).length,closed_with_withdrawal:targets.filter(x=>x.wd.length).length,
   partial_with_withdrawal:parts.filter(x=>x.wd.length).length,
   other_actions:all.filter(x=>!x.real&&!['flash_no_reduction','liquidation','unclassified'].includes(x.classification)).length};
 for(const r of a.repayments){
   positions.push([evId(r.t),stub(r.who),...[r.pre,r.post].flatMap(p=>[0,1,2].map(i=>shares(p,i).toString())),
     r.outcome,r.classification,r.repay.length,Number(r.same),
     ...[r.pre,r.post].flatMap(p=>['collateral','supply'].flatMap(f=>[0,1,2].map(i=>String(p[f][i]||0n))))]);
 }
 const amounts=group(a.legs,x=>x.asset+':'+x.bucket).map(([k,g])=>[...k.split(':'),g.reduce((n,x)=>n+x.events,0),
   sum(g,x=>x.gross).toString(),sum(g.filter(x=>x.exact),x=>x.amount).toString()]);
 const wd=a.withdrawals;
 function countWith(test){return targets.filter(r=>wd.some(w=>w.rec.who===r.who&&test(r,w.rec))).length}
 const controls=require('./controls.cjs').previous(a).replay;
 const windows={full_debt_closes:targets.length,same_tx:targets.filter(x=>x.same).length};
 for(const [w,sec]of [['5m',300],['1h',3600],['24h',86400]]){
    const observed=targets.filter(x=>x.ts+sec<a.cutoff);
    windows['eligible_'+w]=observed.length;
    windows['same_or_after_'+w]=observed.filter(x=>x.same||x.after[sec]).length;
 }
 const strict=a.repayments.filter(x=>x.real&&x.pair);
 const pairResults=group(strict,x=>(x.g?'G':'C')+'|'+x.classification).map(([k,g])=>[k,g.length,new Set(g.map(r=>r.who)).size,
      g.filter(r=>r.sameX&&r.sameNet).length,g.filter(r=>r.t.events.some(e=>e.k==='flash_loan')).length,
      sum(g.flatMap(x=>x.legs.filter(l=>l.i===1&&l.exact)),l=>l.amount).toString()]);
 const supplies=require('./shares.cjs').bridge(a).ledger.map(row=>Object.fromEntries(Object.entries(row).map(([k,v])=>[k,String(v)])));
 const external=group(a.repayments,r=>[r.classification,r.outcome,r.scope].join('|')).map(([k,g])=>[k,g.length,
    new Set(g.map(r=>r.who)).size,g.reduce((s,x)=>s+x.repay.length,0),g.filter(r=>r.otherFlash).length]);
 const strictWindows=[0,300,3600,86400].map(sec=>{
    const full=strict.filter(r=>r.g&&r.cleared),w=full.filter(r=>r.ts+sec<a.cutoff),found=w.filter(r=>r.sameX||sec&&r.after[sec]);
    return [sec,full.length,w.length,found.length,new Set(found.map(r=>r.who)).size];
 });
 const distributions=require('./measures.cjs').sizes(a),trends=require('./segments.cjs').trend(a).filter(r=>r.grain==='week');
 const checks={focus,headline,identical,supplies,external,strictWindows,cutoff:iso(a.cutoff),panel:a.panel,profile:require('./controls.cjs').eventProfile(a),deposits:a.finalDeposits?.map(String),pairResults,
   sizeBands:distributions.bins.filter(r=>r.measure==='borrow_draw'&&r.count>0),
   quantiles:distributions.summary.filter(r=>['borrow_draw','payment'].includes(r.measure)),trends,
   repay_events:a.raw.hist.repay,full:targets.length,partial:a.repayments.filter(r=>r.real&&r.outcome==='partial').length,
   ages:require('./robustness.cjs').robustness(a).ages.filter(r=>r.cohort==='pool').map(r=>r.position_actions),
   same_ledger:targets.filter(x=>x.age===0).length,
   recovery:controls.filter(r=>r.sample!=='activation_delta'),windows,
   origins:require('./robustness.cjs').reconcile(a).byOrigin,
   balances:[...a.checkpoints.map(c=>[c.open,c.usdc,...c.shares.map(String)]),
     [a.active,[...a.positions.values()].filter(p=>shares(p,1)>0n).length,...a.finalShares.map(String)]],
   auction:require('./segments.cjs').liquidation(a).auctions,
   same:targets.filter(x=>x.same).length,draws:a.raw.hist.borrow,
   same_tx:countWith((r,w)=>r.id===w.id),near_5m:countWith((r,w)=>Math.abs(w.ts-r.ts)<=300),
   before_5m:countWith((r,w)=>Math.abs(w.ts-r.ts)<=300&&(w.n<r.n||w.n===r.n&&w.ord<r.ord)),
   after_5m:countWith((r,w)=>Math.abs(w.ts-r.ts)<=300&&(w.n>r.n||w.n===r.n&&w.ord>r.ord))};
 let shape=null;
 if(process.env.BLEND_XDR_CHECK){
   const check=spawnSync(process.env.BLEND_XDR_CHECK,[],{input:proofs.join('\n')+'\n',encoding:'utf8'});
   if(check.status||check.stderr)throw Error('Stellar XDR: '+check.stderr.slice(0,200));
   if(check.error)throw check.error;
   shape=JSON.parse(check.stdout);
 }
 const res=spawnSync(python,[path.join(__dirname,'check_sql.py')],{input:JSON.stringify({events,positions,amounts,...checks}),encoding:'utf8',maxBuffer:8192*1024});
 if(res.error)throw res.error;
 if(res.status)throw Error((res.stderr||res.stdout).slice(0,1100));
 return {...JSON.parse(res.stdout),source_json_check:shape};
}
module.exports={checkSQL};
