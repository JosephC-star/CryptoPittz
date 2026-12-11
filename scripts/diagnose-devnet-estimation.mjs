// Reproducible public-data report. Only fixed Devnet GET and /cost routes exist
// here; all POST signatures are zero placeholders and no send API is imported.
import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {Address,Transaction,prepareTransactionForBroadcasting} from '@multiversx/sdk-core';
import {REHEARSAL,verifyRehearsalWasm} from './build-large-rehearsal.mjs';
import {DEPLOYMENT} from '../src/features/pittz-publisher/deployment-policy.js';
import {guardianForAccount,GUARDIAN_GAS} from '../src/features/bonez-swap/guarded.js';
import {validateGasEstimate} from '../src/features/pittz-publisher/deployment-gas.js';
const targets=[['api','https://devnet-api.multiversx.com/transaction/cost'],['gateway','https://devnet-gateway.multiversx.com/transaction/cost'],['gateway-v1','https://devnet-gateway.multiversx.com/v1.0/transaction/cost']];
export async function diagnoseDevnetEstimation(wasm,{request=fetch}={}){
 verifyRehearsalWasm(wasm);
 const get=async url=>{const r=await request(url,{method:'GET',signal:AbortSignal.timeout(20000)});if(!r.ok)throw Error('Identity read failed: '+r.status);return r.json();};
 const reads=await Promise.allSettled([get('https://devnet-gateway.multiversx.com/network/config'),get('https://devnet-api.multiversx.com/accounts/'+REHEARSAL.owner+'?withGuardianInfo=true'),get('https://devnet-gateway.multiversx.com/address/'+REHEARSAL.owner+'/nonce')]);
 const failed=reads.find(r=>r.status==='rejected');if(failed)throw failed.reason;
 const [network,account,nonce]=reads.map(r=>r.value);
 if(network.data?.config?.erd_chain_id!=='D'||account.address!==REHEARSAL.owner||!Number.isSafeInteger(account.nonce)||account.nonce<0||nonce.code!=='successful'||nonce.data?.nonce!==account.nonce)throw Error('Devnet identity and nonce agreement required.');
 const guardian=guardianForAccount(account,a=>Address.newFromBech32(a)),cap=60000000+(guardian?GUARDIAN_GAS:0);
 const deploymentData=[wasm.toString('hex'),'0500','0400',DEPLOYMENT.tokenHex,DEPLOYMENT.teamHex].join('@');
 const definitions=[['small-control',REHEARSAL.owner,''],['same-size-memo',REHEARSAL.owner,'x'.repeat(deploymentData.length)],['pinned-deployment',DEPLOYMENT.receiver,deploymentData]];
 const report={schemaVersion:1,mode:'unsigned-devnet-estimation-diagnostic',checkedAt:new Date().toISOString(),chainID:'D',sender:REHEARSAL.owner,nonce:account.nonce,wasmSha256:REHEARSAL.wasmSha256,deploymentDataBytes:Buffer.byteLength(deploymentData),metadata:'0400',probes:[],notice:'All transaction payloads use value zero, gasLimit zero and placeholder signatures. Only cost endpoints were called. No signing, broadcasting, fees or eligibility data.'};
 for(const [name,url]of targets){
  const results=await Promise.all(definitions.map(async([kind,receiver,data])=>{
   const tx=new Transaction({sender:Address.newFromBech32(REHEARSAL.owner),receiver:Address.newFromBech32(receiver),nonce:BigInt(account.nonce),value:0n,gasPrice:1000000000n,gasLimit:0n,chainID:'D',version:1,data:Buffer.from(data),signature:new Uint8Array(64),...(guardian?{guardian:Address.newFromBech32(guardian),options:2,guardianSignature:new Uint8Array(64)}:{})});
   const body=JSON.stringify(prepareTransactionForBroadcasting(tx)),base={target:name,url,kind,dataBytes:Buffer.byteLength(data),requestBytes:Buffer.byteLength(body)};
   try{
    const response=await request(url,{method:'POST',headers:{'Content-Type':'application/json'},body,signal:AbortSignal.timeout(20000)}),text=await response.text();let estimate=null,error=null;
    if(response.ok){try{estimate=validateGasEstimate(JSON.parse(text),cap);}catch(e){error=e.message;}}
    else error='HTTP '+response.status;
    return {...base,httpStatus:response.status,contentType:response.headers.get('content-type'),estimateGasUnits:estimate,error,responseSha256:createHash('sha256').update(text).digest('hex'),responseExcerpt:text.slice(0,1600)};
   }catch(e){return {...base,httpStatus:null,estimateGasUnits:null,error:e.message};}
  }));report.probes.push(...results);
 }
 return report;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const [wasmPath,reportPath]=process.argv.slice(2);
 if(!wasmPath||process.argv.length>4)throw Error('Usage: node scripts/diagnose-devnet-estimation.mjs PINNED_WASM [NEW_REPORT_JSON]');
 const result=await diagnoseDevnetEstimation(await readFile(wasmPath)),text=JSON.stringify(result,null,2)+'\n';
 if(reportPath)await writeFile(reportPath,text,{flag:'wx',mode:0o600});
 console.log(reportPath?JSON.stringify({reportPath,probes:result.probes.map(({target,kind,httpStatus,estimateGasUnits,error})=>({target,kind,httpStatus,estimateGasUnits,error}))}):text);
}
