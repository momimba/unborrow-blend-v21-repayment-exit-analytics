'use strict';
// Bound the lookback to 1h. Follow lastModifiedLedgerSeq locally, never send a
// position identifier to an API. No account or per-transaction data is exported.
const fs=require('node:fs');
const {zstdDecompressSync:unzip}=require('node:zlib');
const assert=require('node:assert/strict');
const {StrKey,xdr}=require('@stellar/stellar-sdk');
const {USD_ISSUER,by}=require('./config.cjs');
const {hash,count}=require('./source.cjs');
const {download,getName}=require('./archive.cjs');
const {success}=require('./extract.cjs');
const account=id=>StrKey.encodeEd25519PublicKey(id.value.value);
function line(entry,who){
 if(entry.data?.type!=='trustline')return;
 const q=entry.data.value;
 if(q.asset.type!=='assetTypeCreditAlphanum4'||account(q.accountId)!==who)return;
 const a=q.asset.value;
 if(Buffer.from(a.assetCode.value).toString()!=='USDC'||account(a.issuer)!==USD_ISSUER)return;
 return {modified:entry.lastModifiedLedgerSeq,balance:q.balance,free:q.balance-(q.ext.value?.liabilities.selling||0n),authorized:!!(q.flags&1)};
}
function readBlock(dir,n){
 const bin=fs.readFileSync(getName(dir,n));
 const l=xdr.LedgerCloseMetaBatch.fromXDR(unzip(bin)).ledgerCloseMetas[0].value;
 const head=l.ledgerHeader.header;
 assert(hash(head.toXDR())===l.ledgerHeader.hash.toString()&&head.ledgerSeq===n);
 assert(hash(new xdr.TransactionResultSet({results:l.txProcessing.map(x=>x.result)}).toXDR())===head.txSetResultHash.toString());
 return {n,base:head.baseReserve,ts:Number(head.scpValue.closeTime),txs:l.txProcessing};
}
function prior(b,who,lim) {
 for(let j=Math.min(lim,b.txs.length)-1;j>=0;j--){
   const tx=b.txs[j];if(!success(tx))continue;
   const ops=tx.txApplyProcessing.value.operations;
   for(let h=ops.length-1;h>=0;h--){
     const o=ops[h];let pre,post,created=false;
     for(const c of o.changes){
       if(c.type==='ledgerEntryRemoved')continue;
       const s=line(c.value,who);if(!s)continue;
       if(c.type==='ledgerEntryState')pre=s;
       if(c.type==='ledgerEntryUpdated'||c.type==='ledgerEntryCreated'){post=s;created=c.type==='ledgerEntryCreated'}
     }
     if(post){
        const rs=tx.result.result.result,code=(rs.type==='txSuccess'?rs.results:rs.value.result.result.results)[h].value.value.type;
        return {pre,post,created,ord:j,op:h,ops,code};
     }
   }
 }
}
function phase(x,payoff){
 if(!x)return 'unknown';
 if(x.absent)return 'no_line';
 return !x.authorized?'not_authorized':x.balance===0n&&x.free===0n?'zero':x.free>=payoff?'covers':'partial';
}
async function funding(A,dir,remote=false) {
 const selected=A.repayments.filter(x=>x.real&&x.g&&x.pair);
 const rows=selected.map(a=>({a,x:a.tf,ord:a.ord,n:a.n,levels:{},since:null,steps:0}));
 const ledgers=new Set();let unmatched=0;
 for(let pass=0;pass<40;pass++){
   const pending=rows.filter(v=>v.x&&!(3600 in v.levels));
   if(!pending.length)break;
   const groups=by(pending,v=>v.x.modified),need=new Set(groups.keys());
   const absent=[...need].filter(n=>!fs.existsSync(getName(dir,n)));
   if(absent.length&&remote)await download(dir,absent,3);
   if(absent.length&&!remote)throw Error('Missing funding lookback cache, ledgers '+absent.length);
   for(const n of need){
    const b=readBlock(dir,n);ledgers.add(n);
    for(const v of groups.get(n)){
      const age=v.a.ts-b.ts;
      assert(age>=0);v.steps++;
      for(const dt of [300,3600])if(age>=dt&&!(dt in v.levels))v.levels[dt]=v.x;
      if(age>=3600)continue;
      let p=prior(b,v.a.who,n===v.n?v.ord:Infinity);
      if(!p||p.post.balance!==v.x.balance||p.post.free!==v.x.free){unmatched++;v.x=null;continue}
      if(p.pre && p.post.balance>p.pre.balance){
        const a=v.a;
        const op=p.ops[p.op],events=op.events||[];
        const exchange=events.some(e=>e.type.name==='contract'&&e.body.value.topics[0]?.type==='scvSymbol'&&
           /swap|exchange|trade/i.test(require('@stellar/stellar-sdk').scValToNative(e.body.value.topics[0])));
        a.lineIncreases??=[];
        a.lineIncreases.push({age,code:p.code,exchange,amount:p.post.balance-p.pre.balance});
      }
      // Walk earlier classic operations in this same transaction if needed.
      if(p.pre?.modified===n)for(let k=p.op-1;k>=0;k--){
        const ch=p.ops[k].changes,st=ch.find(c=>c.type==='ledgerEntryState'&&line(c.value,v.a.who));
        if(st)p.pre=line(st.value,v.a.who);
        if(ch.some(c=>c.type==='ledgerEntryCreated'&&line(c.value,v.a.who))){p.created=true;p.pre=null;break}
      }
      if(p.created){
        for(const dt of [300,3600])if(!(dt in v.levels))v.levels[dt]={absent:true};
        v.x=null;continue;
      }
      if(!p.pre){unmatched++;v.x=null;continue}
      v.x=p.pre;v.n=n;v.ord=p.ord;
    }
   }
 }
 for(const v of rows){
   const payoff=v.a.legs.find(x=>x.i===1).payoff;
   v.a.balances={immediate:phase(v.a.tf,payoff),m5:phase(v.levels[300],payoff),h1:phase(v.levels[3600],payoff)};
 }
 return {rows:rows.length,ledgers:ledgers.size,unmatched,capped:rows.filter(v=>v.x&&!(3600 in v.levels)).length};
}
if(require.main===module) {
 const path=require('node:path');
 const [work,file='index.json',mode='local']=process.argv.slice(2);
 const {decode}=require('./decode.cjs'),{timeline}=require('./classify.cjs');
 const partial=mode.includes('partial');
 const a=timeline(decode(path.join(work,file),path.join(work,'meta'),{partial}),{partial});
 funding(a,path.join(work,'xdr'),mode.includes('remote')).then(res=>{
  console.log(res,count(a.repayments.filter(r=>r.balances),r=>[r.outcome,...Object.values(r.balances)].join('/')));
 }).catch(e=>{console.error(e.message,e.stack?.split('\n')[1]);process.exitCode=1});
}
module.exports={funding,phase,readBlock};
