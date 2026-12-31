'use strict';
// Appendix A needs the actual preceding operation, including Classic multi-op
// transactions. The original pair-only snapshots answer a different question.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {zstdDecompressSync}=require('node:zlib');
const {xdr,StrKey,Address,Networks,scValToNative:native}=require('@stellar/stellar-sdk');
const {POOL,hash}=require('./source.cjs');
const {USD_ISSUER,contracts,by}=require('./config.cjs');
const {eventCheck,success}=require('./extract.cjs');
const {getName,download}=require('./archive.cjs');
const {observation,qualifies}=require('./usdc_funding.cjs');

// Public Mainnet applications. Never identify an application by prefix or by
// the function name alone. An unknown source still counts in the balance test.
const apps={
 fixedV2:'CAJJZSGMMM3PD7N33TAPHGBUGTB43OC73HVIK2L2G6BNGGGYOSSYBXBD',
 yieldBlox:'CCCCIQSDILITHMM7PBSLVDT5MISSY7R26MNZXCX4H7J5JQ5FPIYOGYFS',
 blntFixed:'CACSQWCMKG45TUHCQ3LXHOB7YEEJH4W376ZHQPXH2IZ3TE4NJHFZMCY7',
 cctp:'CBZL2IH7F6BIDAA3WBNXYKIXSATJGMSW7K5P5MJ6STX5RXN47TZJDF5T',
 hot:'CCLWL5NYSV2WJQ3VBU44AMDHEVKEPA45N2QP2LL62O3JVKPGWWAQUVAG',
 split:'CAVDUEGLKNHTKDOBNOKRH3C4T75OBYGOBJO2GGG3MSLTOS4SO7SQ5ETT',
 chained:'CBQDHNBFBZYE4MKPWBSJOPIYLW4SFSXAXUTSXJN76GNKYVYPCKWC6QUK',
 claim:'CAAMRQZ5W24TKAJIIP6DZZE3OWRVKVW4MTD6ZMGERMDJRZALFUETZVGE'
};
const account=id=>StrKey.encodeEd25519PublicKey(id.value.value);
function line(entry,who){
 if(entry?.data?.type!=='trustline')return;
 const t=entry.data.value;
 if(t.asset.type!=='assetTypeCreditAlphanum4'||account(t.accountId)!==who)return;
 const a=t.asset.value;
 if(Buffer.from(a.assetCode.value).toString()!=='USDC'||account(a.issuer)!==USD_ISSUER)return;
 return {modified:entry.lastModifiedLedgerSeq,balance:t.balance,
   free:t.balance-(t.ext.value?.liabilities.selling||0n),authorized:!!(t.flags&1)};
}
function readLedger(dir,n){
 const file=getName(dir,n);
 assert(fs.existsSync(file),'Missing predecessor XDR. Populate the cache with --network.');
 const raw=zstdDecompressSync(fs.readFileSync(file));
 const batch=xdr.LedgerCloseMetaBatch.fromXDR(raw);
 assert(batch.startSequence===n&&batch.endSequence===n&&batch.ledgerCloseMetas.length===1,'Incorrect ledger batch');
 const l=batch.ledgerCloseMetas[0].value,h=l.ledgerHeader.header;
 const hh=hash(h.toXDR());
 assert(h.ledgerSeq===n&&hh===l.ledgerHeader.hash.toString(),'Invalid ledger header');
 const results=new xdr.TransactionResultSet({results:l.txProcessing.map(t=>t.result)});
 assert(hash(results.toXDR())===h.txSetResultHash.toString(),'Invalid transaction result set');
 return {l,hh,xdrHash:hash(raw),ts:Number(h.scpValue.closeTime)};
}
function previous(txs,who){
 // Application order is authoritative. Read-only entries are not writes.
 for(let j=txs.length-1;j>=0;j--){
   const tx=txs[j];
   if(!success(tx))continue;
   const ops=tx.txApplyProcessing.value.operations;
   for(let h=ops.length-1;h>=0;h--){
     const op=ops[h];let pre,post;
     for(const c of op.changes){
       const state=line(c.value,who);
       if(!state)continue;
       if(c.type==='ledgerEntryState'){assert(!pre,'Ambiguous prior state');pre=state}
       if(c.type==='ledgerEntryUpdated'||c.type==='ledgerEntryCreated'){
         assert(!post,'Ambiguous prior write');post=state;
       }
     }
     if(!post)continue;
     const r=tx.result.result.result;
     const results=r.type==='txSuccess'?r.results:r.value.result.result.results;
     return {pre,post,tx:tx.result.transactionHash.toString(),meta:tx,op,code:results[h].value.value.type};
   }
 }
 throw Error('Previous USDC trustline write not found');
}
function invocation(l,tx){
 // A fee-bumped result identifies the outer envelope. Read the inner host call.
 const {TransactionSignaturePayload:Payload,TransactionSignaturePayloadTaggedTransaction:Tag}=xdr;
 const networkId=Buffer.from(hash(Networks.PUBLIC),'hex');
 for(const env of l.txSet.value.phases[1].value.executionStages.flat(2)){
   const fee=env.type==='envelopeTypeTxFeeBump';
   const taggedTransaction=fee?Tag.envelopeTypeTxFeeBump(env.value.tx):Tag.envelopeTypeTx(env.value.tx);
   if(hash(new Payload({networkId,taggedTransaction}).toXDR())!==tx)continue;
   const inner=fee?env.value.tx.innerTx.value:env.value;
   const hf=inner.tx.operations[0].body.value.hostFunction;
   assert(hf.type==='hostFunctionTypeInvokeContract','Expected contract invocation');
   return {app:Address.fromScAddress(hf.value.contractAddress).toString(),fn:hf.value.functionName.toString()};
 }
 throw Error('No matching Mainnet envelope for host invocation');
}
function decodeEvents(op){
 return op.events.filter(e=>e.contractId&&e.type.name==='contract').map(e=>{
   const contract=StrKey.encodeContract(e.contractId.value),body=e.body.value;
   const topics=body.topics.slice(0,3).map(v=>native(v));
   const data=contract===contracts[1]&&topics[0]==='transfer'?native(body.data):null;
   const amount=typeof data==='bigint'?data:data?.amount;
   return {contract,topics,amount};
 });
}
function netTransfers(events,who){
 let net=0n;
 for(const {contract,topics:[type,from,to],amount} of events){
   if(contract!==contracts[1]||type!=='transfer')continue;
   assert(typeof amount==='bigint'&&amount>=0n,'Invalid USDC transfer');
   if(to===who)net+=amount;
   if(from===who)net-=amount;
 }
 return net;
}
function source(code,{app,fn},events,who){
 if(code==='paymentSuccess')return 'classic_payment';
 if(['pathPaymentStrictSendSuccess','pathPaymentStrictReceiveSuccess','manageSellOfferSuccess',
     'manageBuyOfferSuccess','createPassiveSellOfferSuccess'].includes(code))return 'classic_path_payment_or_offer';
 if(code!=='invokeHostFunctionSuccess')return 'unclassified';
 const emitted=events.filter(e=>e.contract===app);
 const has=k=>emitted.some(e=>e.topics[0]===k);
 if(fn==='submit'&&[POOL,apps.fixedV2,apps.yieldBlox,apps.blntFixed].includes(app)){
   const event=emitted.findLast(e=>e.topics[1]===contracts[1]&&e.topics[2]===who);
   const kind=event?.topics[0],pool=app===POOL?'same_pool_':'other_pool_';
   if(kind==='withdraw_collateral')return pool+'collateral_withdrawal';
   if(kind==='borrow')return pool+'borrow';
 }
 if(app===apps.cctp&&fn==='mint_and_forward'&&has('mint_and_forward'))return 'cctp_mint_and_forward';
 if(app===apps.hot&&fn==='withdraw')return 'hot_withdrawal';
 if(app===apps.claim&&fn==='claim'&&has('claimed'))return 'claim';
 if(has('swap')&&((app===apps.split&&fn==='swap_split')||
   (app===apps.chained&&fn==='swap_chained_strict_receive')))return 'soroban_swap';
 return 'unclassified';
}
async function histories(accounts,dir,remote){
 for(const r of accounts)assert(Number.isSafeInteger(r.tf.modified)&&r.tf.modified>0&&r.tf.modified<r.n,
   'Expected a strictly earlier trustline ledger');
 const groups=by(accounts,r=>r.tf.modified),ledgers=[...groups.keys()].sort((a,b)=>a-b);
 if(remote)await download(dir,ledgers);
 const rows=[],proof=[],metadata=[];
 let reconciled=0;
 for(const n of ledgers){
   const {l,hh,ts,xdrHash}=readLedger(dir,n);
   proof.push(n+':'+hh);
   metadata.push(n+':'+xdrHash);
   for(const a of groups.get(n)){
     const change=previous(l.txProcessing,a.who);
     const row=observation(a,{...change,ts});
     if(qualifies(row)){
       const host=change.code==='invokeHostFunctionSuccess';
       if(host)eventCheck(change.meta);
       const events=decodeEvents(change.op);
       assert(netTransfers(events,a.who)===row.increase,'USDC events disagree with trustline change');
       reconciled++;
       row.source=source(change.code,host?invocation(l,change.tx):{},events,a.who);
     }
     rows.push(row);
   }
 }
 return {rows,proof:{predecessor_ledgers:ledgers.length,predecessor_headers_sha256:hash(proof.join('\n')),
   predecessor_xdr_sha256:hash(metadata.join('\n')),
   qualifying_transfers_reconciled:reconciled}};
}
module.exports={line,previous,decodeEvents,netTransfers,source,histories};
