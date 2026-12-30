'use strict';
// Immediate flows, not a beneficial-owner attribution. One payer can have
// multiple assets. Never add amounts transferred in and debt repaid.
const {POOL}=require('./source.cjs');
const {sum,fmt}=require('./config.cjs');
const {group,totals}=require('./table.cjs');
function inspect(l) {
 const {t,who}=l.rec;
 const a=t.transfers.filter(f=>f.i===l.i&&f.amount>0n);
 const out=a.filter(f=>f.to===POOL&&f.from===who);
 const paid=sum(out,f=>f.amount),first=Math.min(...out.map(f=>f.seq));
 const received=a.filter(f=>f.to===who&&f.from!==who&&f.from!==POOL&&f.seq<first&&out.length);
 const txIn=sum(received,f=>f.amount);
 const prior=received.some(f=>t.externalWithdraw?.has(f.from));
 const swap=t.otherOps.some(k=>/swap|exchange|trade/i.test(k));
 const line=t.payerBooks?.[l.i]?.get(who);
 const pre=line?.pre||(line?.created?{free:0n,balance:0n,authorized:true}:null);
 const known=pre?.authorized&&pre.free!=null;
 const gap=known&&paid>pre.free;
 const cashChange=line?.post&&pre?line.post.balance-pre.balance:null;
 const byTransfers=sum(a,f=>(f.to===who?f.amount:0n)-(f.from===who?f.amount:0n));
 const balanced=cashChange==null?null:cashChange===byTransfers;
 const mode=!paid?l.route==='same_asset_withdrawal_no_inbound'?'withdrawal_offset':'no_direct_transfer':
    !known?'balance_unknown':received.length?(gap?'inflow_initially_short':'inflow_initially_enough'):
    gap?'initially_short_no_inflow':'enough_no_prior_inflow';
 return {mode,paid,txIn,prior,swap,balanced,observed:!!known,gap:!!gap,hasIn:!!received.length};
}
function evidence(A){
 const paid=A.legs.filter(l=>l.reduction);
 const records=paid.map(l=>({l,...inspect(l)}));
 const per=[];
 for(const [key,g] of group(records,x=>[x.l.asset,x.l.rec.outcome,x.mode].join('|'))){
   const [asset,outcome,mode]=key.split('|'),a=g.map(x=>x.l.rec);
   per.push({asset,outcome,mode,...totals(a),account_G:a.filter(x=>x.g).length,contract_C:a.filter(x=>!x.g).length,
     prior_payment_tokens:fmt(sum(g,x=>x.l.amount)),transferred_to_pool:fmt(sum(g,x=>x.paid)),
     incoming_before_transfer:fmt(sum(g,x=>x.txIn)),other_withdraw_emitter:g.filter(x=>x.prior).length,
     exchange_marker:g.filter(x=>x.swap).length,flash_marker:a.filter(x=>x.anyFlash).length,
     verified_balance_change:g.filter(x=>x.balanced===true).length,unverified_balance_change:g.filter(x=>x.balanced==null).length,
     balance_transfer_disagreements:g.filter(x=>x.balanced===false).length});
 }
 const byAction=new Map();
 for(const x of records){
    const l=x.l;
    if(!byAction.has(l.rec))byAction.set(l.rec,[]);
    byAction.get(l.rec).push(x);
 }
 const rows=[];
 for(const [scope,test]of [['all',x=>true],['account_G',x=>x.g],['contract_C',x=>!x.g],['pair_G',x=>x.g&&x.pair]]){
  for(const outcome of ['full','partial']){
    const g=[...byAction.keys()].filter(a=>test(a)&&a.outcome===outcome);
    const any=f=>g.filter(r=>byAction.get(r).some(f)).length;
    rows.push({scope,outcome,...totals(g),with_debit:any(v=>v.paid>0n),earlier_inflow:any(v=>v.hasIn),
       earlier_inflow_initially_short:any(v=>v.hasIn&&v.gap),earlier_inflow_initially_enough:any(v=>v.hasIn&&v.observed&&!v.gap),
       withdrawal_sender:any(v=>v.prior),exchange_marker:any(v=>v.swap),withdrawal_offset:any(v=>v.mode==='withdrawal_offset'),
       unknown_initial_balance:any(v=>v.mode==='balance_unknown'),with_flash:g.filter(r=>r.anyFlash).length,
       no_prior_inflow_all_covered:g.filter(r=>byAction.get(r).every(v=>v.mode==='enough_no_prior_inflow')).length});
  }
 }
 return {per,rows};
}
module.exports={inspect,evidence};
