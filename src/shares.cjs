'use strict';
const assert=require('node:assert/strict');
const {sum,fmt,assets,shares,contracts}=require('./config.cjs');
const {group,totals}=require('./table.cjs');
// Raw integer dTokens. Within a reserve: ordinary debt + flash debt + in − out − burned = final.
function movement(r,i){
 const minted=sum(r.borrow.filter(x=>x.i===i),e=>e.shares);
 const flash=sum(r.flash.filter(x=>x.i===i),e=>e.shares);
 const burned=sum(r.repay.filter(x=>x.i===i),e=>e.shares);
 const before=shares(r.pre,i),after=shares(r.post,i);
 const received=r.taken[i],given=r.given[i];
 return {r,before,minted,flash,received,given,burned,after,
         residual:before+minted+flash+received-given-burned-after};
}
function bridge(A){
 const ledger=[],groups=[];
 for(const [i,asset] of assets.entries()){
   const records=A.changes.filter(x=>x.valid).map(x=>movement(x,i));
   const control={asset,ordinary_mint:sum(records,x=>x.minted),flash_mint:sum(records,x=>x.flash),
       incoming_auction:sum(records,x=>x.received),outgoing_auction:sum(records,x=>x.given),
       burned:sum(records,x=>x.burned),final_supply:A.finalShares[i],mismatch_count:records.filter(x=>x.residual!==0n).length};
   assert.equal(control.incoming_auction,control.outgoing_auction);
   assert.equal(control.ordinary_mint+control.flash_mint-control.burned,control.final_supply);
   ledger.push(control);
   for(const [k,g]of group(records.filter(x=>x.r.repay.length&&(x.before||x.minted||x.flash||x.received||x.given||x.burned||x.after)),
     x=>[x.r.classification,x.r.scope].join('|'))){
      const [payment_result,flash_evidence]=k.split('|');
      groups.push({asset,payment_result,flash_evidence,...totals(g.map(x=>x.r)),
        nonzero_before:g.filter(x=>x.before>0n).length,nonzero_after:g.filter(x=>x.after>0n).length,
        this_reserve_reduced:g.filter(x=>x.before>x.after).length,this_reserve_cleared:g.filter(x=>x.before>0n&&!x.after).length,
        other_debt_still_open:g.filter(x=>x.before>0n&&!x.after&&x.r.has).length,
        sum_pre:sum(g,x=>x.before),ordinary_mint:sum(g,x=>x.minted),flash_mint:sum(g,x=>x.flash),
        incoming_auction:sum(g,x=>x.received),outgoing_auction:sum(g,x=>x.given),burned:sum(g,x=>x.burned),
        sum_post:sum(g,x=>x.after),mismatch_count:g.filter(x=>x.residual!==0n).length});
   }
 }
 return {ledger,groups};
}
module.exports={movement,bridge};
