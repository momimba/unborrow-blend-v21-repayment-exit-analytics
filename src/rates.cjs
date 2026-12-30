'use strict';
// V2 reserve accrual and the SDK APY convention. All monetary arithmetic integer.
const assert=require('node:assert/strict');
const {SCALE:S,R,ceil}=require('./config.cjs');
const debt=(q,shares=q.d_supply)=>ceil(shares*q.d_rate,R);
const supply=(q,shares=q.b_supply)=>shares*q.b_rate/R;
function utilization(q) {
 const d=debt(q),b=supply(q);
 return d===0n?0n:d>=b?S:ceil(d*S,b);
}
function apr(q,c){
 const u=utilization(q),t=BigInt(c.util),k=9500000n,m=q.ir_mod;
 const [base,a,b,d]=[c.r_base,c.r_one,c.r_two,c.r_three].map(BigInt);
 const slope=(step,range,r)=>ceil(ceil(step*S,range)*r,S);
 if(u<=t)return ceil((base+slope(u,t,a))*m,S);
 if(u<=k)return ceil((base+a+slope(u-t,k-t,b))*m,S);
 return slope(u-k,S-k,d)+ceil((base+a+b)*m,S);
}
function apy(q,c,take) {
 const u=utilization(q),b=apr(q,c),a=b*((S-BigInt(take))*u/S)/S;
 return {util:Number(u)/1e7,borrowApy:(1+Number(b)/1e7/365)**365-1,
  supplyApy:(1+Number(a)/1e7/52)**52-1,supplyDaily:(1+Number(a)/1e7/365)**365-1};
}
function accrue(q,c,take,ts) {
 const dt=BigInt(ts)-q.last_time;assert(dt>=0n);
 const out={...q,last_time:BigInt(ts)},u=utilization(q);
 if(dt===0n||!q.b_supply||!u)return out;
 // JS BigInt division truncates toward zero (ceil of the negative branch).
 const mod=q.ir_mod+dt*(u-BigInt(c.util))*BigInt(c.reactivity)/S;
 out.ir_mod=mod<S/10n?S/10n:mod>10n*S?10n*S:mod;
 const factor=R+ceil(dt*R/31536000n*apr(q,c),S);
 out.d_rate=ceil(q.d_rate*factor,R);
 const interest=debt(out)-debt(q);
 if(interest>0n){
   const fee=interest*BigInt(take)/S;
   out.backstop_credit+=fee;
   out.b_rate=(supply(q)+interest-fee)*R/q.b_supply;
 }
 return out;
}
module.exports={debt,supply,utilization,apr,apy,accrue};
