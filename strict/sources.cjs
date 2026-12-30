'use strict';
// Anonymous read-only data fetch. No user/account or transaction endpoint.
// Use only the aggregate anchors already present in the parent study.
// A locator is never evidence by itself. Require agreement in the XDR pass.
const {A,fs,src,dir,ensure,block,target,atoms,csv}=require('./support.cjs');
const {setTimeout:pause}=require('node:timers/promises');
const {SI,POOL,read}=src('source');
const {contracts,USD_ISSUER}=src('config');
const {Asset,LiquidityPoolAsset,LiquidityPoolFeeV18}=require('@stellar/stellar-sdk');

async function locate(){
 const ref=csv('loan_size_summary').find(a=>a[0]==='USDC'&&a[1]==='full_pair_G');
 const amounts=[ref[8],ref[9]].map(atoms);
 A.equal(amounts[0]+amounts[1],atoms(target()[6]));
 const intervals=csv('status').slice(1).filter(x=>x[3]==='0').map(x=>[Date.parse(x[1])/1000,Date.parse(x[4])/1000]);
 const weeks=csv('series').filter(x=>x[0]==='week'&&Number(x[16])>0&&atoms(x[15])>=amounts[0])
   .map(x=>Date.parse(x[1])/1000).filter(s=>intervals.some(([a,b])=>s+604800>a&&s<b));
 const hits=new Map();
 let cursor='',prior=Infinity,low=Math.min(...weeks);
 // Server-supplied opaque cursors. A bounded stop prevents an unintentional full backfill.
 for(let page=0;page<145&&prior>=low&&hits.size<2;page++){
   const j=JSON.parse(await read(SI+'?limit=500'+(cursor?'&cursor='+encodeURIComponent(cursor):'')));
   A(!j.flags.stale&&j.data.contract_id===POOL,'index stale');
   for(const e of j.data.events){
      const t=Date.parse(e.close_time)/1000;A(t<=prior);prior=t;
      if(e.topic_0!=='repay'||!weeks.some(s=>s<=t&&t<s+604800)||!intervals.some(([a,b])=>a<=t&&t<b))continue;
      if(e.topics[0]!==contracts[1]||e.topics[1]?.[0]!=='G')continue;
      const str=e.data.match(/^\[([0-9]+),/);
      if(!str||!amounts.includes(BigInt(str[1])))continue;
      A(!hits.has(str[1]),'ambiguous repayment locator');hits.set(str[1],e.ledger);
   }
   if(!j.data.next_cursor)break;
   cursor=j.data.next_cursor;await pause(450);
 }
 A.equal(hits.size,2,'locator window exhausted or missing');
 return Array.from(hits.values());
}

// One pair of historical Classic balances may have no updates in the local window.
// The first later pool trade provides a starting point for the modification chain.
// Never project a subsequent reserve balance backwards.
async function anchor(n){
 const id=new LiquidityPoolAsset(Asset.native(),new Asset('USDC',USD_ISSUER),LiquidityPoolFeeV18).toString().split(':')[1];
 const url='https://horizon.stellar.org/liquidity_pools/'+id+'/trades?cursor='+(BigInt(n)<<32n)+'-0&order=asc&limit=1';
 const js=JSON.parse(await read(url));
 const row=js._embedded.records[0];A(row);
 let k=Number(BigInt(row.paging_token.split('-')[0])>>32n);A(k>=n&&k<=n+50000);
 for(let i=0;i<15;i++){
   await ensure([k],1);
   const c=block(k).txs.flatMap(tx=>tx.txApplyProcessing.value.operations).flatMap(op=>op.changes)
    .find(c=>c.type==='ledgerEntryState'&&c.value.data.type==='liquidityPool'&&c.value.data.value.liquidityPoolId.toString()===id);
   A(c,'no pool state found');
   if(c.value.lastModifiedLedgerSeq<n){
     fs.writeFileSync(dir+'/lp-source-'+n+'.json',JSON.stringify({k}),{mode:0o600});return;
   }
   A(c.value.lastModifiedLedgerSeq<k);k=c.value.lastModifiedLedgerSeq;
 }
 A.fail('Classic state could not be established');
}
async function acquire(){
 const ns=await locate();
 fs.writeFileSync(dir+'/scope.json',JSON.stringify(ns),{mode:0o600});
 await ensure(ns.flatMap(n=>Array.from({length:253},(_,i)=>n+i-174)),4);
 for(const n of ns)await anchor(n);
}
module.exports={acquire,anchor,locate};

