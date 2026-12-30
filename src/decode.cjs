'use strict';
// Position and transfer identifiers live in memory only. Output writers are aggregate-only.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {xdr,StrKey,scValToNative:nat,Address,Asset,Networks}=require('@stellar/stellar-sdk');
const {isPool,unpack,pkt,success,eventCheck}=require('./extract.cjs');
const {relevant}=require('./archive.cjs');
const {POOL,START,END,iso,count,hash}=require('./source.cjs');
const {empty,contracts,index,USD_ISSUER,assets,nz}=require('./config.cjs');
const account=id=>StrKey.encodeEd25519PublicKey(id.value.value);
const toCID=c=>Address.fromScAddress(c).toString();
const mapActions=new Set(['supply','withdraw','supply_collateral','withdraw_collateral','borrow','flash_loan','repay']);
function state(dst,key,kind,value) {
  const x=dst.get(key)||{};
  if(kind==='ledgerEntryState'){assert(x.pre===undefined || x.restored);x.pre=value;}
  else if(kind==='ledgerEntryRestored'){x.restored=true;x.pre=value;}
  else if(kind==='ledgerEntryUpdated'){assert(x.post===undefined);x.post=value;}
  else if(kind==='ledgerEntryCreated'){assert(x.post===undefined);x.created=true;x.post=value;}
  else if(kind==='ledgerEntryRemoved'){x.removed=true;}
  else throw Error('Unsupported ledger change type');
  dst.set(key,x);
}
function decodeTx(p,ord,blob) {
 const tx=xdr.TransactionResultMetaV1.fromXDR(blob,'base64');
 assert(success(tx));eventCheck(tx);
 const op=tx.txApplyProcessing.value.operations[0];
 const d={n:p.n,ord,ts:p.ts,id:tx.result.transactionHash.toString(),base:p.base,events:[],externalFlash:[],transfers:[],positions:new Map(),res:new Map(),cfg:new Map(),cash:new Map(),usdc:new Map(),xlm:new Map(),status:new Map(),auction:new Map(),otherOps:[]};
 for (const [seq,e] of op.events.entries()) {
  if(e.type.name!=='contract'||!e.contractId)continue;
  const v=e.body.value,t0=v.topics[0];
  const k=t0?.type==='scvSymbol'?nat(t0):'';
  if(isPool(e)) {
    const t=v.topics.map(a=>nat(a)),data=nat(v.data);
    const ev={k,t,data,seq,xid:hash(e.toXDR())};
    if(process.env.BLEND_XDR_CHECK && (mapActions.has(k)||k==='set_status'||k==='fill_auction'))
      ev.proof=[v.topics.map(u=>u.toXDR('base64')),v.data.toXDR('base64')];
    if(mapActions.has(k)) {
      const i=index[t[1]];
      assert(i!==undefined && typeof data[0]==='bigint' && typeof data[1]==='bigint');
      assert(data[0]>=0n && data[1]>=0n);
      Object.assign(ev,{i,who:t[2],amount:data[0],shares:data[1]});
    } else if(['fill_auction','new_auction','delete_auction'].includes(k)) {
      Object.assign(ev,{kind:t[1],who:t[2]});
      if(k==='fill_auction')Object.assign(ev,{filler:data[0],filled:data[2]});
    }
    d.events.push(ev);
  } else {
    const id=StrKey.encodeContract(e.contractId.value),i=index[id];
    if(k==='flash_loan'||k==='flashloan') {
      const t=v.topics.map(v=>nat(v));d.externalFlash.push({asset:t[1],who:t[2],id,seq,k});
    }
    if(k==='withdraw'){d.externalWithdraw??=new Set();d.externalWithdraw.add(id)}
    if(i!==undefined && k==='transfer'){
      const [,from,to]=v.topics.map(t=>nat(t));const amount=nat(v.data);
      d.transfers.push({i,from,to,seq,amount:typeof amount==='bigint'?amount:amount.amount});
    } else if(k!=='approve' && k) d.otherOps.push(k);
  }
 }
 const payers=new Set(d.events.filter(e=>e.k==='repay').map(e=>e.who));
 if(payers.size)d.payerBooks=[new Map(),new Map(),new Map()];
 for(const ch of op.changes){
   const kind=ch.type;
   const data=kind==='ledgerEntryRemoved'?ch.value:ch.value.data;
   if(data.type==='contractData'){
     const cd=data.value;
     if(cd.contract.type!=='scAddressTypeContract')continue;
     const contract=toCID(cd.contract);
     if(contract!==POOL){
       if(index[contract]!=null && cd.key.type==='scvVec' && cd.val) {
         const [k,w]=nat(cd.key);
         if(k==='Balance'&&w===POOL){
           const q=nat(cd.val);
           state(d.cash,index[contract],kind,{amount:q.amount,authorized:q.authorized,modified:ch.value.lastModifiedLedgerSeq});
         }else if(k==='Balance'&&payers.has(w)){
           const q=nat(cd.val);
           state(d.payerBooks[index[contract]],w,kind,{balance:q.amount,free:q.amount,authorized:q.authorized});
         }
       }
       continue;
     }
     if(cd.key.type==='scvLedgerKeyContractInstance'){
       const inst=cd.val.instance;
       const cfg=nat(xdr.ScVal.scvMap(inst.storage)).Config;
       state(d.status,0,kind,{...cfg,wasm:inst.executable.wasmHash.toString()});
       continue;
     }
     if(cd.key.type!=='scvVec')continue;
     const [type,key]=nat(cd.key);
     const where=type==='Positions'?d.positions:type==='ResData'?d.res:type==='ResConfig'?d.cfg:type==='Auction'&&key.auct_type===0?d.auction:null;
     if(!where)continue;
     const subject=where===d.positions?key:where===d.auction?key.user:index[key];
     assert(subject!==undefined);
     state(where,subject,kind,cd.val?nat(cd.val):null);
     if((where===d.positions||where===d.res) && kind==='ledgerEntryState') where.get(subject).modified=ch.value.lastModifiedLedgerSeq;
   } else if(data.type==='trustline' && kind!=='ledgerEntryRemoved'){
     const q=data.value,a=q.asset;
     if(a.type==='assetTypeCreditAlphanum4') {
      const code=Buffer.from(a.value.assetCode.value).toString(),w=account(q.accountId);
      if(!['USDC','EURC'].includes(code))continue;
      const issuer=account(a.value.issuer),v={modified:ch.value.lastModifiedLedgerSeq,balance:q.balance,free:q.balance-(q.ext.value?.liabilities.selling||0n),authorized:!!(q.flags&1)};
      if(code==='USDC'&&issuer===USD_ISSUER)state(d.usdc,w,kind,v);
      if(payers.has(w)&&code==='EURC'&&new Asset(code,issuer).contractId(Networks.PUBLIC)===contracts[2])state(d.payerBooks[2],w,kind,v);
     }
   } else if(data.type==='account' && kind!=='ledgerEntryRemoved'){
     const q=data.value,ext=q.ext.value,s=ext?.ext.value;
     const reserve=2+q.numSubEntries+(s?.numSponsoring??0)-(s?.numSponsored??0);
     const free=q.balance-BigInt(reserve*p.base)-(ext?.liabilities.selling??0n);
     const [weight,lo,med]=q.thresholds.toBytes();
     state(d.xlm,account(q.accountId),kind,{modified:ch.value.lastModifiedLedgerSeq,free,balance:q.balance,authorized:true,canSign:weight>=Math.max(1,lo,med)});
   }
 }
 for(const w of payers){
   if(d.xlm.has(w))d.payerBooks[0].set(w,d.xlm.get(w));
   if(d.usdc.has(w))d.payerBooks[1].set(w,d.usdc.get(w));
 }
 for(const x of d.positions.values()){
   if(x.created && !x.pre)x.pre=empty();
   if(x.removed)x.post=empty();
   for(const v of [x.pre,x.post].filter(Boolean)){
     for(const m of [v.supply,v.collateral,v.liabilities])for(const [k,val] of Object.entries(m))assert(['0','1','2'].includes(k)&&typeof val==='bigint'&&val>=0n);
   }
 }
 return d;
}
function decode(indexFile,dir,{partial=false}={}) {
 const ix=JSON.parse(fs.readFileSync(indexFile));
 const required=ix.rows.filter(relevant), txs=[], proof=[], tags=[];
 let previous,missing=0;
 for(const r of required){
   if(partial&&!fs.existsSync(pkt(dir,r.n))){missing++;continue}
   const p=unpack(dir,r);
   if(previous && previous.n+1===p.n)assert(previous.hh===p.prev,'broken adjacent header link');
   previous=p;
   const t=p.txs.map(([ord,x])=>decodeTx(p,ord,x));
   const keys=t.flatMap(y=>y.events.map(e=>y.id+':'+e.k));
   assert(hash(keys.sort().join('\n'))===r.digest,'XDR metadata disagrees with index');
   proof.push(p.n+':'+p.hh+':'+p.digest);
   txs.push(...t);
 }
 const unique=new Set(txs.map(x=>x.id));assert.equal(unique.size,txs.length);
 const scoped=txs.filter(x=>x.n>=START&&x.ts<END);
 const hist=count(scoped.flatMap(t=>t.events),e=>e.k);
 const all=ix.rows.filter(r=>r.n>=START && r.ts<END);
 let census={};
 for(const r of all) for(const [k,v] of Object.entries(r.counts))census[k]=(census[k]||0)+v;
 const fullHistory=!missing&&required.length===ix.rows.filter(r=>r.ts<END).length;
 if(!missing)for(const [k,v] of Object.entries(census))if(fullHistory||!['supply','withdraw','claim'].includes(k))assert.equal(hist[k],v,k);
 return {ix,txs,scoped,census,hist,fullHistory,missing,verified:proof.length,commitment:hash(proof.join('\n'))};
}
module.exports={decode,decodeTx};
