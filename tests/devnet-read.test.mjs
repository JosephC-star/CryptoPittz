import test from 'node:test';
import assert from 'node:assert/strict';
import {createDevnetReader} from '../scripts/devnet-read.mjs';
const account='https://devnet-api.multiversx.com/accounts/public-owner';
test('read failures identify the endpoint and nested transport codes without exposing query payloads',async()=>{
 let calls=0;const read=createDevnetReader({fetchImpl:async()=>{calls++;throw new TypeError('fetch failed',{cause:new AggregateError([Object.assign(new Error('hidden detail'),{code:'ENETUNREACH'}),Object.assign(new Error('hidden detail'),{code:'ETIMEDOUT'})])});}});
 await assert.rejects(()=>read(account),e=>/devnet-api.multiversx.com\/accounts\/public-owner/.test(e.message)&&/ENETUNREACH, ETIMEDOUT/.test(e.message)&&!e.message.includes('hidden detail'));
 assert.equal(calls,1);
 await assert.rejects(()=>read('https://devnet-gateway.multiversx.com/vm-values/query',{funcName:'getAllocation',args:['secret-argument']}),e=>e.message.includes('[getAllocation]')&&!e.message.includes('secret-argument'));
});
test('timeout, HTTP and response-decoding failures are distinguishable',async()=>{
 await assert.rejects(()=>createDevnetReader({timeoutMs:10000,fetchImpl:async()=>{throw new DOMException('aborted','TimeoutError');}})(account),/timed out after 10s/);
 await assert.rejects(()=>createDevnetReader({fetchImpl:async()=>({ok:false,status:503})})(account),/HTTP 503/);
 await assert.rejects(()=>createDevnetReader({fetchImpl:async()=>({ok:true,json:async()=>{throw Error('bad JSON');}})})(account),/invalid or incomplete JSON/);
});
test('only explicit public Devnet GET reads and VM queries are permitted; there is no retry',async()=>{
 const seen=[],read=createDevnetReader({fetchImpl:async(url,options)=>{seen.push({url,options});return {ok:true,json:async()=>({ok:true})};}});
 assert.deepEqual(await read(account),{ok:true});assert.equal(seen[0].options.method,undefined);
 await read('https://devnet-gateway.multiversx.com/vm-values/query',{funcName:'getReserve',args:[]});assert.equal(seen[1].options.method,'POST');
 for(const url of ['https://gateway.multiversx.com/network/config','http://devnet-api.multiversx.com/network/config','https://user:pass@devnet-api.multiversx.com/network/config'])await assert.rejects(()=>read(url),/Public Devnet/);
 for(const path of ['/transaction/send','/transaction/cost'])await assert.rejects(()=>read('https://devnet-gateway.multiversx.com'+path,{}),/read-only/);
 assert.equal(seen.length,2);
});
