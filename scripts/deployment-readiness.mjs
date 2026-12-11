// Unsigned, zero-value readiness probes only. This module has no send/sign API.
import {Address,Transaction,prepareTransactionForBroadcasting} from '@multiversx/sdk-core';
import {buildDeploymentCall,deploymentRequest} from './deployment-controller.mjs';
import {validateGasEstimate} from '../src/features/pittz-publisher/deployment-gas.js';
import {guardianForAccount,GUARDIAN_GAS} from '../src/features/bonez-swap/guarded.js';
export function createDeploymentReadiness({plan,pkg,wasm,read=deploymentRequest}){
 const call=buildDeploymentCall(plan,pkg,wasm);
 return async()=>{
  const checkedAt=new Date().toISOString(),base={checkedAt,mode:'unsigned-devnet-readiness',deploymentReady:false,identity:{ok:false},smallEstimate:null,deploymentEstimate:null,notice:'Readiness is not signing authorization. Wallet review still repeats nonce, protection, fee and gas checks. No transaction was signed or submitted.'};
  let account,guardian,cap;
  try{
   const reads=await Promise.allSettled([read('https://devnet-gateway.multiversx.com/network/config'),read('https://devnet-api.multiversx.com/accounts/'+call.sender+'?withGuardianInfo=true'),read('https://devnet-gateway.multiversx.com/address/'+call.sender+'/nonce')]);
   const error=reads.find(r=>r.status==='rejected');if(error)throw error.reason;
   const [network,a,nonce]=reads.map(r=>r.value);account=a;
   if(network.data?.config?.erd_chain_id!=='D'||account.address!==call.sender||!Number.isSafeInteger(account.nonce)||account.nonce<0||nonce.code!=='successful'||nonce.data?.nonce!==account.nonce||typeof account.balance!=='string'||!/^(0|[1-9][0-9]*)$/.test(account.balance))throw Error('Devnet identity or owner nonce could not be verified.');
   guardian=guardianForAccount(account,a=>Address.newFromBech32(a));cap=60000000+(guardian?GUARDIAN_GAS:0);
  }catch(e){return {...base,status:'identity-unavailable',identity:{ok:false,message:e.message}};}
  const estimate=async(receiver,data)=>{
   const tx=new Transaction({sender:Address.newFromBech32(call.sender),receiver:Address.newFromBech32(receiver),nonce:BigInt(account.nonce),value:0n,gasLimit:0n,gasPrice:1000000000n,chainID:'D',version:1,data:Buffer.from(data),signature:new Uint8Array(64),...(guardian?{guardian:Address.newFromBech32(guardian),options:2,guardianSignature:new Uint8Array(64)}:{})});
   try{const result=await read('https://devnet-api.multiversx.com/transaction/cost',prepareTransactionForBroadcasting(tx));return {ok:true,gasUnits:validateGasEstimate(result,cap)};}
   catch(e){return {ok:false,message:Number.isInteger(e.status)?'Estimation service returned HTTP '+e.status+'.':e.message,httpStatus:Number.isInteger(e.status)?e.status:null};}
  };
  const [smallEstimate,deploymentEstimate]=await Promise.all([estimate(call.sender,''),estimate(call.receiver,call.data)]);
  const sufficientFeeBalance=BigInt(account.balance)>=BigInt(cap)*1000000000n;
  return {...base,identity:{ok:true},smallEstimate,deploymentEstimate,maximumGasUnits:cap,sufficientFeeBalance,deploymentReady:smallEstimate.ok&&deploymentEstimate.ok&&sufficientFeeBalance,status:!sufficientFeeBalance?'test-fee-funding-needed':deploymentEstimate.ok?(smallEstimate.ok?'ready-for-wallet-review':'control-estimate-unavailable'):smallEstimate.ok?'deployment-estimate-unavailable':'estimation-unavailable'};
 };
}
