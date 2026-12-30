'use strict';
// Anonymous reads only. No account queries, API key, signer, or submission API.
const assert=require('node:assert/strict');
const {setTimeout:pause}=require('node:timers/promises');
const {createHash}=require('node:crypto');
const POOL='CBAKAZUEJBAFA2DCGBRS2WKJT3FNIMJBHTFL76AY7XMAVEINQNNIQWAO';
const START=64792948;
const END=Date.parse('2026-12-30T00:00:00Z')/1000;
const SI='https://api.stellarindex.io/v1/contracts/'+POOL;
const AWS='https://aws-public-blockchain.s3.amazonaws.com/v1.1/stellar/ledgers/pubnet/';
const RPC='https://rpc.mainnet.stellar.gateway.fm';
const hash=x=>createHash('sha256').update(x).digest('hex');
const iso=s=>new Date(s*1000).toISOString().replace('.000Z','Z');
async function read(url, data, retries=6) {
  for (let a=0;;a++) {
    let delay=0;
    try {
      const opt={signal:AbortSignal.timeout(45000),redirect:'error'};
      if (data) {
        assert.equal(url,RPC);
        assert(['getHealth','getEvents','getLatestLedger','getLedgerEntries'].includes(data.method));
        Object.assign(opt,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
      }
      const res=await fetch(url,opt);
      if (res.ok) return Buffer.from(await res.arrayBuffer());
      delay=Number(res.headers.get('Retry-After')||0)*1000||0;
      await res.body?.cancel();
      if([400,401,402,403,405].includes(res.status)) throw new Error('stop '+res.status);
      throw new Error('HTTP '+res.status);
    } catch(e) {
      if(e.message.startsWith('stop')||a>=retries) throw e;
      await pause(Math.max(delay,1000*2**a)+Math.random()*800);
    }
  }
}
function pathFor(n) {
  assert(Number.isSafeInteger(n)&&n>=1);
  const b=Math.floor(n/64000)*64000;
  const inv=i=>(0xffffffff-i).toString(16).toUpperCase().padStart(8,'0');
  return AWS+inv(b)+'--'+b+'-'+(b+63999)+'/'+inv(n)+'--'+n+'.xdr.zst';
}
async function rpc(method,params={}) {
  const x=JSON.parse(await read(RPC,{jsonrpc:'2.0',id:1,method,params}));
  if (x.error) throw Error(method+' '+x.error.code+' '+x.error.message);
  return x.result;
}
const count=(rows,fn)=>{const a={};for(const r of rows){const k=fn(r);a[k]=(a[k]||0)+1}return Object.fromEntries(Object.entries(a).sort())};
module.exports={POOL,START,END,SI,AWS,RPC,iso,hash,read,pathFor,rpc,count};
