'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {previous,rewind}=require('../src/terminal.cjs');
const unit=n=>({d_supply:BigInt(n),b_supply:200n});
const update=(l,a,b)=>({modified:l,pre:unit(a),post:unit(b)});
test('after-midnight changes never contribute to the last in-period reserve state',async()=>{
 const entries=[{i:0,n:130,value:null,steps:0},{i:1,n:128,value:unit(500),steps:0},{i:2,n:98,value:unit(13),steps:0}];
 const seen=[];
 const get=async(n,i)=>{
   seen.push([n,i]);
   if(n===130)return [update(118,219,220),update(130,220,221)];
   if(n===118)return [update(99,28,219)];
   if(n===128)return [update(100,33,500)];
   throw Error('unexpected');
 };
 await rewind(entries,100,get);
 assert.deepEqual(entries.map(e=>[e.n,e.value.d_supply,e.witness]),[[99,28n,118],[100,33n,128],[98,13n,null]]);
 assert.equal(seen.length,3);
});
test('a later write is usable only with ordered matching pre-state links',()=>{
 assert.throws(()=>previous(150,unit(1),[update(101,2,7)]));
 assert.throws(()=>previous(150,null,[update(151,2,7)]));
 assert.throws(()=>previous(150,null,[update(15,2,7),update(150,8,6)]));
 assert.throws(()=>previous(150,null,[]));
 assert.deepEqual(previous(150,null,[update(99,3,7),update(150,7,9)]),{n:99,value:unit(3)});
});
