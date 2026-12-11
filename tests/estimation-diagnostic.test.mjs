import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {diagnoseDevnetEstimation} from '../scripts/diagnose-devnet-estimation.mjs';
import {REHEARSAL} from '../scripts/build-large-rehearsal.mjs';
const wasm=Buffer.from((await readFile(new URL('./helpers/rehearsal-wasm.base64',import.meta.url),'utf8')).trim(),'base64');
const owner=REHEARSAL.owner;
function transport(mainnet=false){
 const calls=[];
 const request=async(url,options)=>{
  calls.push({url,options});
  if(options.method==='GET')return {ok:true,json:async()=>url.endsWith('/network/config')?{data:{config:{erd_chain_id:mainnet?'1':'D'}}}:url.endsWith('/nonce')?{code:'successful',data:{nonce:56}}:{address:owner,nonce:56,isGuarded:false}};
  assert.match(url,/^https:\/\/devnet-(api|gateway)\.multiversx\.com\/(?:v1\.0\/)?transaction\/cost$/);const p=JSON.parse(options.body);assert.equal(p.chainID,'D');assert.equal(p.nonce,56);assert.equal(p.value,'0');assert.equal(p.gasLimit,0);assert.equal(p.signature,'0'.repeat(128));assert.equal(p.sender,owner);
  const small=!p.data;return {ok:small,status:small?200:500,headers:{get:()=>small?'application/json':'text/html'},text:async()=>small?JSON.stringify({data:{txGasUnits:50000,returnMessage:'',smartContractResults:null},code:'successful',error:''}):'<html>500 Internal Server Error</html>'};
 };return {calls,request};
}
test('diagnostic covers only documented cost routes with unsigned controls and equal-size deployment data',async()=>{
 const t=transport(),r=await diagnoseDevnetEstimation(wasm,{request:t.request});assert.equal(r.probes.length,9);assert.equal(t.calls.length,12);assert.equal(r.deploymentDataBytes,23958);assert.equal(r.probes.filter(p=>p.estimateGasUnits===50000).length,3);
 for(const target of ['api','gateway','gateway-v1']){const probes=r.probes.filter(p=>p.target===target);assert.deepEqual(probes.map(p=>p.kind),['small-control','same-size-memo','pinned-deployment']);assert.equal(probes[1].requestBytes,probes[2].requestBytes);assert.equal(probes[1].dataBytes,probes[2].dataBytes);assert.equal(probes[2].httpStatus,500);assert.match(probes[2].responseSha256,/^[a-f0-9]{64}$/);}
 assert.equal(JSON.stringify(r).includes('0'.repeat(128)),false);assert.equal('balance'in r,false);
});
test('Mainnet identity stops all cost requests',async()=>{
 const t=transport(true);await assert.rejects(()=>diagnoseDevnetEstimation(wasm,{request:t.request}),/Devnet identity/);assert.equal(t.calls.length,3);assert.equal(t.calls.some(c=>c.options.method==='POST'),false);
});
test('unpinned artifact is rejected before any network request',async()=>{
 const t=transport();await assert.rejects(()=>diagnoseDevnetEstimation(Buffer.from('0061736d01000000','hex'),{request:t.request}),/Exact previously/);assert.equal(t.calls.length,0);
});
