'use strict';
// Observe the price that could have been known before a pool action.
// The feed publishes a multi-asset vector; extract only three public prices.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {setTimeout:pause}=require('node:timers/promises');
const {rpc,read,hash,SI,POOL,START,END,iso}=require('./source.cjs');
const {AGG,FEED,contracts}=require('./config.cjs');
const {xdr,StrKey,Contract,scValToNative:nat}=require('@stellar/stellar-sdk');
const {getName,download}=require('./archive.cjs');
const {eventCheck,success}=require('./extract.cjs');
const {zstdDecompressSync:unzip}=require('node:zlib');
const source=SI.replace(POOL,FEED);
async function getSettings() {
 const resp=await rpc('getLedgerEntries',{keys:[new Contract(AGG).getFootprint().toXDR('base64')]});
 const e=resp.entries[0];
 const inst=xdr.LedgerEntryData.fromXDR(e.xdr,'base64').value.val.instance;
 const {Decimals,MaxAge,Assets,Oracles}=nat(xdr.ScVal.scvMap(inst.storage));
 const settings={ledger:resp.latestLedger,lastModified:e.lastModifiedLedgerSeq,wasm:inst.executable.wasmHash.toString(),decimals:Decimals,maxAge:Number(MaxAge),oracle:Oracles[0],assets:contracts.map(k=>Assets['Stellar,'+k])};
 assert(settings.lastModified<START && settings.oracle.address===FEED);
 assert(settings.maxAge===900 && settings.decimals===7 && settings.oracle.decimals===14);
 return JSON.parse(JSON.stringify(settings,(k,v)=>typeof v==='bigint'?Number(v):v));
}
async function feedIndex(file) {
 const settings=await getSettings();
 console.log('Feed settings',settings);
 // Resume from the last observed round. Seeing that same digest on the new
 // retrieval anchors the join, even at a keyset page boundary.
 const existing=fs.existsSync(file)?JSON.parse(fs.readFileSync(file)):null;
 let cursor='',pages=0,stale=0,items=[],other=0,joined=false;
 const anchor=existing?.items.at(-1),first=anchor?.n||START-900;
 for(;;) {
  const block=JSON.parse(await read(source+'?limit=500'+(cursor?'&cursor='+encodeURIComponent(cursor):'')));
  assert.equal(block.data.contract_id,FEED);
  pages++;if(block.flags.stale)stale++;
  const rows=block.data.events;
  for(const r of rows){
   if(r.topic_0!=='REFLECTOR'||r.topics[0]!=='update'){other++;continue}
   const pub=Date.parse(r.close_time)/1000,stamp=Number(r.topics[1])/1000;
   assert(Number.isInteger(stamp)&&stamp<=pub);
   if(anchor && r.ledger===anchor.n){
     assert(r.ledger===first && pub===anchor.pub && stamp===anchor.stamp && hash(r.tx_hash)===anchor.check);
     joined=true;
   }
   if(pub<END && r.ledger>=first && (!anchor||r.ledger>first))items.push({n:r.ledger,pub,stamp,check:hash(r.tx_hash)});
  }
  if(!block.data.next_cursor||rows.at(-1).ledger<first||joined)break;
  cursor=block.data.next_cursor;assert(pages<1000);await pause(480);
 }
 items=items.reverse();
 if(existing){
   assert(joined,'Reflector anchor not found');
   assert.deepEqual(existing.settings.assets,JSON.parse(JSON.stringify(settings.assets,(k,v)=>typeof v==='bigint'?Number(v):v)));
   items=existing.items.concat(items);pages+=existing.pages;stale+=existing.stale;other+=existing.other;
 }
 items=items.filter(x=>x.n>=START-900);
 assert(items.every((r,i)=>!i||r.n>items[i-1].n&&r.stamp>items[i-1].stamp));
 const gaps=items.filter((r,i)=>i>0&&r.stamp-items[i-1].stamp!==300);
 console.log({pages,stale,other,rounds:items.length,first:iso(items[0].stamp),last:iso(items.at(-1).stamp),gaps:gaps.length});
 assert(!stale,'Stale feed page. Do not silently use partial oracle coverage.');
 if(settings.ledger>=START&&Date.now()/1000>END)assert(END-items.at(-1).pub<=settings.maxAge,'Feed ends too early');
 fs.writeFileSync(file+'.part',JSON.stringify({settings,items,pages,stale,other},(k,v)=>typeof v==='bigint'?Number(v):v));
 fs.renameSync(file+'.part',file);
}
function priceAt(row,xdir) {
 const l=xdr.LedgerCloseMetaBatch.fromXDR(unzip(fs.readFileSync(getName(xdir,row.n)))).ledgerCloseMetas[0].value;
 const head=l.ledgerHeader.header;
 assert(hash(head.toXDR())===l.ledgerHeader.hash.toString()&&head.ledgerSeq===row.n&&Number(head.scpValue.closeTime)===row.pub);
 assert(hash(new xdr.TransactionResultSet({results:l.txProcessing.map(x=>x.result)}).toXDR())===head.txSetResultHash.toString());
 const idx=l.txProcessing.findIndex(t=>hash(t.result.transactionHash.toString())===row.check);
 const tx=l.txProcessing[idx];assert(success(tx));eventCheck(tx);
 for(const e of tx.txApplyProcessing.value.operations[0].events) {
  if(e.type.name!=='contract'||!e.contractId||StrKey.encodeContract(e.contractId.value)!==FEED)continue;
  const v=e.body.value,t=v.topics.map(x=>nat(x));
  if(t[0]!=='REFLECTOR'||t[1]!=='update'||Number(t[2])/1000!==row.stamp)continue;
  const q=nat(v.data).update_data;
  return {n:row.n,ord:idx,stamp:row.stamp,pub:row.pub,prices:['XLM','USDC','EURC','EUR'].map(code=>q.find(a=>a[0]===code)?.[1]?.toString()||null)};
 }
 throw Error('Price event missing');
}
if(require.main===module){
 const [mode,file,xdir]=process.argv.slice(2);
 if(mode==='index') feedIndex(file).catch(e=>{console.error(e.message);process.exitCode=1;});
 if(mode==='test') (async()=>{
  const {items}=JSON.parse(fs.readFileSync(file));
  const tests=[items[5],items.find(x=>x.stamp===1798152900),items.at(-1)];
  await download(xdir,tests.map(x=>x.n));
  for(const r of tests)console.log(priceAt(r,xdir));
 })().catch(e=>{console.error(e.message,e.stack?.split('\n')[1]);process.exitCode=1});
}
module.exports={feedIndex,priceAt,getSettings};
