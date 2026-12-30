'use strict';
// Reconstruct pre-transaction intervals from public ledger-state links. Only
// qualifying positions' past states are held in memory, never requested by address.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {StrKey}=require('@stellar/stellar-sdk');
const {by,sum,fmt}=require('./config.cjs');
const {totals,people,group}=require('./table.cjs');
const {download,getName}=require('./archive.cjs');
const {readBlock,funding}=require('./funding.cjs');
const FEE=552216n; // Testnet fee proxy used in docs/market-fit/model.mjs
const account=id=>StrKey.encodeEd25519PublicKey(id.value.value);
function previousAccount(b,who) {
  // A state originating BEFORE this ledger represents the previous close.
  // This includes the first fee-processing state, also for fee-bumped transactions.
  const before=[];
  for(const tx of b.txs) {
    const m=tx.txApplyProcessing.value;
    for(const changes of [tx.feeProcessing,m.txChangesBefore,...m.operations.map(o=>o.changes),m.txChangesAfter,tx.postTxApplyFeeProcessing]){
      for(const c of changes||[]){
        if(c.type!=='ledgerEntryState'||c.value.data.type!=='account'||c.value.lastModifiedLedgerSeq>=b.n)continue;
        const q=c.value.data.value;
        if(account(q.accountId)!==who)continue;
        const ext=q.ext.value,s=ext?.ext.value;
        const reserve=2+q.numSubEntries+(s?.numSponsoring??0)-(s?.numSponsored??0);
        const [weight,lo,med]=q.thresholds.toBytes();
        const free=q.balance-BigInt(reserve*b.base)-(ext?.liabilities.selling??0n);
        before.push({modified:c.value.lastModifiedLedgerSeq,free:free>0n?free:0n,canSign:weight>=Math.max(1,lo,med)});
      }
    }
  }
  for(const a of before.slice(1))assert.deepEqual(a,before[0]);
  return before[0]||null;
}
const anchors=[['m5',300],['h1',3600]];
const zero=(a,k)=>a.history[k].blocked&&a.balances[k]==='zero';
async function accounts(m,dir,remote=false) {
 const chosen=m.tested.filter(a=>anchors.some(([k])=>zero(a,k)));
 const rows=chosen.map(a=>({a,n:a.n,value:null,steps:0,pending:anchors.filter(([k])=>zero(a,k))}));
 for(const v of rows)v.a.owner={};
 const ledgers=new Set();let unmatched=0;
 for(let pass=0;pass<40;pass++){
    const todo=rows.filter(v=>v.n&&v.pending.length);
    if(!todo.length)break;
    const groups=by(todo,v=>v.n);
    const missing=[...groups.keys()].filter(n=>!fs.existsSync(getName(dir,n)));
    if(missing.length&&remote)await download(dir,missing,3);
    if(missing.length&&!remote)throw Error('Missing account-state lookback cache, ledgers '+missing.length);
    for(const [n,g]of groups){
       ledgers.add(n);
       const b=readBlock(dir,n);
       for(const v of g){
         v.steps++;
         assert(v.a.t.base===b.base);
         if(v.value){
           assert(v.value.modified===b.n);
           for(const [k,s] of v.pending){
             if(b.ts<=v.a.ts-s)v.a.owner[k]=v.value;
           }
           v.pending=v.pending.filter(([k])=>!v.a.owner[k]);
           if(!v.pending.length)continue;
         }
         const prev=previousAccount(b,v.a.who);
         if(!prev){
            // A sponsored invocation may never touch the classic account.
            // If available, take a later linked change already present in the archive.
            const later=!v.value&&m.A.withdrawals.find(w=>w.rec.who===v.a.who&&w.i===0&&w.rec.n>n&&w.rec.ts<=v.a.ts+300);
            if(later&&pass===0){v.n=later.rec.n;continue}
            unmatched++;v.n=0;continue;
         }
         v.value=prev;v.n=prev.modified;
       }
    }
 }
 for(const v of rows)for(const [k] of anchors){
   if(!v.a.owner[k])continue;
   const o=v.a.owner[k],q=v.a.history[k];
   o.fee=o.free>=FEE;
   v.a.history[k].screen=o.canSign&&o.fee;
   v.a.history[k].short=o.canSign&&o.fee&&o.free+q.headroom<q.cost;
 }
 return {actions:rows.length,ledgers:ledgers.size,unmatched,capped:rows.filter(v=>v.n&&v.pending.length).length,
     levels:rows.reduce((n,r)=>n+Object.keys(r.a.owner).length,0)};
}
function mode(a,window) {
 const records=(a.lineIncreases||[]).filter(f=>f.age<window);
 if(!records.length)return 'no_observed_increase';
 const m=new Set(records.map(x=>x.code==='paymentSuccess'?'classic_payment':
   /^pathPayment|^manage(Buy|Sell)Offer|^createPassiveSell/.test(x.code)?'classic_market_operation':
   x.code==='invokeHostFunctionSuccess'?(x.exchange?'contract_with_swap_marker':'contract_operation'):'other'));
 return m.size>1?'multiple_types':[...m][0];
}
// Hypothetical relative execution improvement only. Keep the collateral-rule
// oracle prices, rates, fee budget and all ledger states fixed.
function shortage(a,k,bps){
 const o=a.owner?.[k],q=a.history[k];
 if(!o||!q.screen||!zero(a,k)||!q.unchanged)return false;
 return (o.free+q.headroom)*q.px*(10000n+BigInt(bps))<q.payoff*q.pu*10000n;
}
function sensitivity(m){
 const full=m.tested.filter(a=>a.outcome==='full');
 const out=[];
 for(const bps of [0,25,100,500,1000,2000]){
   const joint=full.filter(a=>anchors.every(([k])=>shortage(a,k,bps)));
   if(bps===0)assert.equal(joint.length,full.filter(a=>anchors.every(([k])=>a.history[k].short&&a.history[k].unchanged)).length);
   out.push({improvement_bps:bps,full_pair_G:full.length,
      short_5m:full.filter(a=>shortage(a,'m5',bps)).length,short_60m:full.filter(a=>shortage(a,'h1',bps)).length,
      short_both:joint.length,unique_positions:people(joint),short_both_no_prior_liquidation:joint.filter(a=>!a.priorLiquidation).length,
      short_both_xlm_out_5m:joint.filter(a=>a.sameX||a.observed[300]&&a.after[300]).length,
      short_both_active:joint.filter(a=>anchors.every(([k])=>a.history[k].status===1)).length});
 }
 return out;
}
function extract(m) {
 const out=[],flows=[];
 const paid=s=>fmt(sum(s,r=>sum(r.legs.filter(l=>l.i===1),l=>l.amount)));
 for(const [k,seconds] of anchors){
   for(const side of ['all','full','partial']){
     const all=m.tested.filter(x=>side==='all'||x.outcome===side);
     const s=all.filter(a=>zero(a,k));
     const known=s.filter(a=>a.owner?.[k]);
     const ok=known.filter(a=>a.history[k].screen);
     const short=ok.filter(a=>a.history[k].short);
     const robust=short.filter(a=>anchors.every(([kk])=>a.history[kk].short&&a.history[kk].unchanged));
     for(const [step,g]of Object.entries({constrained_and_empty:s,account_known:known,threshold_and_fee:ok,
                 below_oracle_with_wallet:short,stable_both_horizons:robust,
                 stable_both_status_1:robust.filter(a=>anchors.every(([kk])=>a.history[kk].status===1))})){
         out.push({outcome:side,minutes_before:seconds/60,step,...totals(g),payment_usdc:paid(g),
             marked_debt_usdc:fmt(sum(g,r=>r.history[k].payoff)),unchanged_since_anchor:g.filter(r=>r.history[k].unchanged).length,
             admin_active:g.filter(a=>a.history[k].status===0).length,
             observed_flash:g.filter(a=>a.anyFlash).length,prior_liquidation:g.filter(a=>a.priorLiquidation).length,
             increase_via_classic_payment:g.filter(a=>mode(a,seconds)==='classic_payment').length,
             funded_before_tx:g.filter(a=>a.balances.immediate==='covers').length,
             collateral_same_or_next_5m:g.filter(a=>a.sameX||a.after[300]).length});
     }
     if(side!=='all')for(const [source,g]of group(all,a=>mode(a,seconds))){
        flows.push({outcome:side,minutes_before:seconds/60,observed_increase_type:source,...totals(g),
            line_zero_at_start:g.filter(r=>r.balances[k]==='zero').length,
            constrained_zero:g.filter(r=>zero(r,k)).length,payment_usdc:paid(g)});
     }
   }
 }
 return {out,flows};
}
if(require.main===module){
 const [work,file='index.json',mode='local']=process.argv.slice(2);
 const {decode}=require('./decode.cjs'),{timeline}=require('./classify.cjs'),{addMarket}=require('./market.cjs');
 const {buildPrice}=require('./prices.cjs');
 const A=timeline(decode(path.join(work,file),path.join(work,'meta')));
 const data=f=>JSON.parse(fs.readFileSync(path.join(work,f)));
 const dir=path.join(work,'xdr'),remote=mode==='remote';
 (async()=>{
    if(A.raw.fullHistory){
      const end=fs.existsSync(path.join(work,'terminal.json'))?data('terminal.json'):null;
      console.log('State links',await require('./state_links.cjs').prove(A.raw,dir,remote,end));
    }
    console.log('line check',await funding(A,dir,remote));
    const price=buildPrice(data('feed.json'),data('prices.json'));
    const closed=fs.existsSync(path.join(work,'cut.json'))&&data('cut.json').complete;
    require('./measures.cjs').attach(A,price,closed?undefined:A.raw.ix.rows.at(-1).ts+1);
    const M=addMarket(A,price);
    console.log('account check',await accounts(M,dir,remote));
    const {out}=extract(M);
    console.log('observed counts per horizon',out.filter(r=>r.outcome!=='partial').map(x=>[x.outcome,x.minutes_before,x.step,x.position_actions]));
 })().catch(e=>{console.error(e.message.slice(0,200),e.stack?.split('\n')[1]);process.exitCode=1;});
}
module.exports={accounts,extract,previousAccount,mode,zero,sensitivity,shortage};
