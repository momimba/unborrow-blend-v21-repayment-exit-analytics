'use strict';
const fs=require('node:fs'),path=require('node:path'),A=require('node:assert/strict');
const src=f=>require('../src/'+f+'.cjs');
const {zstdDecompressSync:unzip}=require('node:zlib');
const {xdr,StrKey,scValToNative:nat}=require('@stellar/stellar-sdk');
const {download,getName}=src('archive');
const {packet,success}=src('extract'),{decodeTx}=src('decode'),{pair,allZero,USD_ISSUER,FEED,contracts,fmt,sum,distinct}=src('config');
const {hash}=src('source');
const dir=process.env.CMPDIR; A(dir&&path.isAbsolute(dir)&&!dir.startsWith(process.cwd()));
const xdir=dir+'/xdr';
const ensure=async(ns,workers=4)=>{
 const missing=[...new Set(ns)].filter(n=>!fs.existsSync(getName(xdir,n)));
 if(!missing.length)return;
 const old=console.log; try {console.log=()=>{};await download(xdir,missing,workers);}finally{console.log=old;}
};
const file=n=>fs.readFileSync(getName(xdir,n));
const block=n=>{
 const o=xdr.LedgerCloseMetaBatch.fromXDR(unzip(file(n)));A(o.startSequence===n&&o.endSequence===n&&o.ledgerCloseMetas.length===1);
 const l=o.ledgerCloseMetas[0].value,header=l.ledgerHeader.header;
 const hh=hash(header.toXDR());A(header.ledgerSeq===n&&hh===l.ledgerHeader.hash.toString());
 A(hash(new xdr.TransactionResultSet({results:l.txProcessing.map(x=>x.result)}).toXDR())===header.txSetResultHash.toString());
 return {n,hh,prev:header.previousLedgerHash.toString(),version:header.ledgerVersion,baseFee:header.baseFee,ts:Number(header.scpValue.closeTime),base:header.baseReserve,txs:l.txProcessing};
};
const decoded=n=>{const p=packet(file(n),n);return p.txs.map(([ord,s])=>decodeTx(p,ord,s))};
const fee=(tx,who)=>{
 let debit=0n,refund=0n,byUser,matched=false;
 for(const {event,stage}of tx.txApplyProcessing.value.events){
    const v=event.body.value;if(!v.topics.length||nat(v.topics[0])!=='fee')continue;
    A(StrKey.encodeContract(event.contractId.value)===contracts[0]);
    const qty=nat(v.data);const by=nat(v.topics[1])===who;
    if(matched)A.equal(byUser,by);
    matched=true;byUser=by;
    if(stage.name==='transactionEventStageBeforeAllTxs'&&qty>0n)debit+=qty;
    else if(qty<0n)refund-=qty;
    else A.fail('unrecognized network fee');
 }
 const net=tx.result.result.feeCharged;A.equal(net,debit-refund);A(debit>0n);
 return {debit,refund,net,user:byUser?net:0n,other:byUser?0n:net};
};
const csv=f=>fs.readFileSync('data/'+f+'.csv','utf8').trim().split(/\r?\n/).map(x=>x.split(','));
const atoms=s=>BigInt(s.replace('.',''));
const target=()=>csv('historical_screen').find(a=>a[0]==='full'&&a[1]==='5'&&a[2]==='stable_both_horizons');
function closes(nums){
 const rows=[];
 for(const n of nums) for(const t of decoded(n)){
  for(const [who,p] of t.positions){
   if(!who.startsWith('G')||!p.pre||!p.post||!pair(p.pre)||!allZero(p.post))continue;
   const events=t.events.filter(e=>e.k==='repay'&&e.who===who&&e.i===1);
   if(events.length===0)continue;
   A.equal(sum(events,e=>e.shares),p.pre.liabilities[1]);
   rows.push({n,t,p,who,events,ts:t.ts,due:sum(events,e=>e.amount),payFee:fee(block(n).txs[t.ord],who)});
  }
 }
 const pairs=rows.flatMap((x,i)=>rows.slice(i+1).filter(y=>y.due+x.due===atoms(target()[6])).map(y=>[x,y]));
 A.equal(pairs.length,1,'expected one matching pair of prior debts');
 A.equal(distinct(pairs[0],x=>x.who),2);
 const intervals=csv('status').slice(1);
 for(const a of pairs[0]){
   A(intervals.findLast(x=>Number(x[0])<=a.n)[3]==='0');
   A(a.t.usdc.get(a.who).pre.free>=a.due);
   A(!a.t.events.some(e=>['flash_loan','fill_auction'].includes(e.k)));
 }
 return pairs[0];
}
function selected(){return JSON.parse(fs.readFileSync(dir+'/scope.json'));}
module.exports={fs,A,src,xdr,StrKey,nat,dir,xdir,block,decoded,fee,csv,atoms,closes,selected,target,ensure,success,fmt,sum};

