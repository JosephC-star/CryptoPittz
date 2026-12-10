import test from 'node:test';
import assert from 'node:assert/strict';
import {estimateDeploymentGas} from '../src/features/pittz-publisher/deployment-gas.js';
const original={data:'dGVzdA==',nonce:56,gasLimit:60000000,signature:'not-forwarded'},tx={options:0,gasLimit:60000000n,toSendable:()=>({...original})};
test('deployment cost uses official API forwarding and SDK zero-gas estimate without changing signing payload',async()=>{
 const units=await estimateDeploymentGas(tx,async(url,options)=>{
  assert.equal(url,'https://devnet-api.multiversx.com/transaction/cost');const p=JSON.parse(options.body);assert.equal(p.gasLimit,0);assert.equal(p.signature,'0'.repeat(128));assert.equal(p.nonce,56);assert.equal(p.data,original.data);return {ok:true,json:async()=>({txGasUnits:44000000})};
 });assert.equal(units,44000000);assert.equal(tx.toSendable().gasLimit,60000000);assert.equal(tx.toSendable().signature,'not-forwarded');
});
test('unavailable, malformed, failed and over-cap estimates block approval with a useful message',async()=>{
 for(const response of [{ok:false,status:400},{ok:true,json:async()=>{throw Error('html')}},{ok:true,json:async()=>({txGasUnits:60000001})},{ok:true,json:async()=>({txGasUnits:0})},{ok:true,json:async()=>({txGasUnits:1,returnMessage:'failed'})},{ok:true,json:async()=>({error:'bad',txGasUnits:1})}])await assert.rejects(()=>estimateDeploymentGas(tx,async()=>response),/blocked|cap/);
 await assert.rejects(()=>estimateDeploymentGas(tx,async()=>{throw TypeError('Failed to fetch')}),/gas estimation could not be reached/);
});
test('guardian estimation uses placeholders and accepts the gateway response wrapper',async()=>{
 await estimateDeploymentGas({...tx,options:2},async(_,o)=>{assert.equal(JSON.parse(o.body).guardianSignature,'0'.repeat(128));return {ok:true,json:async()=>({code:'successful',data:{txGasUnits:1000000}})};});
});
