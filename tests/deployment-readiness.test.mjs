import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {buildWeeklyOperatorReview} from '../scripts/build-weekly-operator-review.mjs';
import {operatorInputs} from './helpers/operator-review-fixture.mjs';
import {buildLargeRehearsal,REHEARSAL} from '../scripts/build-large-rehearsal.mjs';
import {createDeploymentReadiness} from '../scripts/deployment-readiness.mjs';
import {createDeploymentBridge} from '../scripts/deployment-bridge-server.mjs';
import {validateGasEstimate} from '../src/features/pittz-publisher/deployment-gas.js';
const wasm=Buffer.from((await readFile(new URL('./helpers/rehearsal-wasm.base64',import.meta.url),'utf8')).trim(),'base64'),pkg=buildWeeklyOperatorReview(operatorInputs(false)),plan=buildLargeRehearsal(pkg,wasm);
function reader(options={}){
 const requests=[];
 const read=async(url,body)=>{
  requests.push({url,body});
  if(url.endsWith('/network/config'))return {data:{config:{erd_chain_id:options.mainnet?'1':'D'}}};
  if(url.endsWith('/nonce'))return {code:'successful',data:{nonce:options.changedNonce?57:56}};
  if(url.includes('/accounts/'))return {address:REHEARSAL.owner,nonce:56,balance:options.insufficient?'0':'1000000000000000000',isGuarded:!!options.guarded,...(options.guarded?{activeGuardianAddress:REHEARSAL.team}:{})};
  assert.equal(url,'https://devnet-api.multiversx.com/transaction/cost');assert.equal(body.signature,'0'.repeat(128));assert.equal(body.value,'0');assert.equal(body.gasLimit,0);assert.equal(body.chainID,'D');assert.equal(body.nonce,56);assert.equal(body.sender,REHEARSAL.owner);
  if(body.data&&options.failDeploy){const e=Error('upstream unavailable');e.status=400;throw e;}
  return {code:'successful',data:{txGasUnits:body.data?(options.overCap?61000000:41000000):50000}};
 };return {read,requests};
}
test('readiness checks only unsigned costs and cannot sign or broadcast',async()=>{
 const r=reader(),report=await createDeploymentReadiness({plan,pkg,wasm,read:r.read})();assert.equal(report.deploymentReady,true);assert.equal(report.status,'ready-for-wallet-review');assert.equal(report.maximumGasUnits,60000000);assert.equal(report.smallEstimate.gasUnits,50000);assert.equal(r.requests.filter(r=>r.body).length,2);assert.equal(r.requests.some(r=>/send|simulate/.test(r.url)),false);
});
test('small successes and deployment HTTP failures are distinguished without granting readiness',async()=>{
 const r=reader({failDeploy:true}),report=await createDeploymentReadiness({plan,pkg,wasm,read:r.read})();assert.equal(report.deploymentReady,false);assert.equal(report.status,'deployment-estimate-unavailable');assert.equal(report.smallEstimate.ok,true);assert.equal(report.deploymentEstimate.httpStatus,400);
});
test('Mainnet or nonce disagreement prevents cost probes; insufficient fees and over-cap results stay blocked',async()=>{
 for(const o of [{mainnet:true},{changedNonce:true}]){const r=reader(o),report=await createDeploymentReadiness({plan,pkg,wasm,read:r.read})();assert.equal(report.identity.ok,false);assert.equal(r.requests.some(r=>r.body),false);}
 for(const o of [{insufficient:true},{overCap:true}]){const r=reader(o),report=await createDeploymentReadiness({plan,pkg,wasm,read:r.read})();assert.equal(report.deploymentReady,false);}
});
test('guardian protection is retained in unsigned estimation and maximum-fee checks',async()=>{
 const r=reader({guarded:true}),report=await createDeploymentReadiness({plan,pkg,wasm,read:r.read})();assert.equal(report.maximumGasUnits,60050000);for(const {body}of r.requests.filter(r=>r.body)){assert.equal(body.guardian,REHEARSAL.team);assert.equal(body.options,2);assert.equal(body.guardianSignature,'0'.repeat(128));}
});
test('cost responses containing VM errors cannot satisfy wallet simulation',()=>{
 for(const result of [{code:'error',data:{txGasUnits:1}},{code:'successful',data:{txGasUnits:1,logs:{events:[{identifier:'signalError'}]}}},{txGasUnits:1,smartContractResults:{r:{returnCode:'user error'}}},{txGasUnits:1,smartContractResults:{r:{status:'failed'}}},{txGasUnits:1,logs:{events:'malformed'}},{txGasUnits:1,smartContractResults:'malformed'}])assert.throws(()=>validateGasEstimate(result,60000000),/blocked/);
 assert.equal(validateGasEstimate({code:'successful',data:{txGasUnits:41000000,logs:{events:[{identifier:'writeLog'}]}}},60000000),41000000);
 assert.equal(validateGasEstimate({code:'successful',data:{txGasUnits:50000,returnMessage:'',smartContractResults:null,logs:{events:null}},error:''},60000000),50000);
});
test('local readiness endpoint requires authorization and writes no deployment journal',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'pittz-ready-'));t.after(()=>rm(dir,{recursive:true,force:true}));const journalPath=join(dir,'deploy.jsonl'),r=reader({failDeploy:true}),bridge=createDeploymentBridge({plan,pkg,wasm,journalPath,assets:'.',read:r.read}),origin=await bridge.listen();t.after(()=>new Promise(resolve=>bridge.server.close(resolve)));
 const post=token=>fetch(origin+'/api/readiness',{method:'POST',headers:{'Content-Type':'application/json',Origin:origin,Authorization:'Bearer '+token},body:'{}'});assert.equal((await post('wrong')).status,403);const response=await post(bridge.token);assert.equal(response.status,200);assert.equal((await response.json()).deploymentReady,false);await assert.rejects(()=>readFile(journalPath),/ENOENT/);
});
