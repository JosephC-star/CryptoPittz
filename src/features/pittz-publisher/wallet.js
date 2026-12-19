// xPortal/SDK adapter for an explicitly initiated Devnet publishing step.
// Local journal coordination runs in Node; a trusted transport must connect them.
import {getAccount} from '@multiversx/sdk-dapp/out/methods/account/getAccount';
import {getNetworkConfig} from '@multiversx/sdk-dapp/out/methods/network/getNetworkConfig';
import {getAccountProvider} from '@multiversx/sdk-dapp/out/providers/helpers/accountProvider';
import {TransactionManager} from '@multiversx/sdk-dapp/out/managers/TransactionManager/TransactionManager';
import {addressHex,buildTransaction,checkTransaction,getJson} from '../bonez-swap/transactions.js';
import {guardianForAccount,withGuardian,GUARDIAN_GAS} from '../bonez-swap/guarded.js';
import {verifyHistoricalDeployment,validateHistoricalProof} from './historical-deployment.js';
import {validateSetupCall} from './setup-policy.js';
import {estimateDeploymentGas} from './deployment-gas.js';
import {validateDeploymentCall} from './deployment-policy.js';
const API='https://devnet-api.multiversx.com', GATEWAY='https://devnet-gateway.multiversx.com';
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
export function createPublicationWallet({owner,contract,gasLimit=60000000,operation='publication',deploymentData,setupConfig,deploymentFallback}) {
  if(!Number.isSafeInteger(gasLimit)||gasLimit<=0||gasLimit>60000000) throw Error('Invalid publication gas cap.');
  if(!['publication','settlement','claim','deployment','setup'].includes(operation))throw Error('Unsupported operator mode.');
  addressHex(owner);addressHex(contract);
  if(deploymentFallback){if(operation!=='deployment'||gasLimit!==60000000)throw Error('Historical fallback is limited to the pinned Devnet deployment and fee cap.');validateHistoricalProof(deploymentFallback);}
  if(operation==='deployment'&&typeof deploymentData!=='string')throw Error('Pinned deployment data required.');
  function context(call) {
    if(getAccount().address!==owner || getNetworkConfig().network.chainId!=='D') throw Error(operation==='claim'?'Connect the reviewed claimant wallet on Devnet.':'Connect the reviewed owner on Devnet.');
    const endpoint=operation==='claim'?'claim':'expireCycle';
    const supported=operation==='setup'?validateSetupCall(call,setupConfig):operation==='deployment'?call.data===deploymentData:operation==='publication'?/^(createCycle|addAllocations|sealCycle)@[0-9a-f@]+$/.test(call.data):
      new RegExp('^'+endpoint+'@(?:[0-9a-f]{2}){1,8}$').test(call.data)&&BigInt('0x'+call.data.split('@')[1])>0n;
    if(call.sender!==owner||call.receiver!==contract||call.chainID!=='D'||call.value!=='0'||!supported) throw Error('Unsupported operator call.');
  }
  async function inspect(call) {
    context(call);
    if(operation==='deployment')await validateDeploymentCall(call);
    let account;
    try{account=await getJson(API+'/accounts/'+owner+'?withGuardianInfo=true');}
    catch(e){if(['deployment','setup'].includes(operation))throw Error('Devnet wallet account lookup failed. Review stopped before signing: '+e.message);throw e;}
    if(!Number.isSafeInteger(account.nonce)||account.nonce<0) throw Error('Invalid owner nonce.');
    const guardian=guardianForAccount(account,addressHex);
    const spec=withGuardian({...call,gasLimit:gasLimit-(deploymentFallback&&guardian?GUARDIAN_GAS:0),gasPrice:1000000000,version:1},guardian);
    if(BigInt(account.balance)<BigInt(spec.gasLimit)*BigInt(spec.gasPrice)) throw Error('Not enough test EGLD for the maximum fee.');
    return {account,spec};
  }
  async function simulate(tx) {
    if(['deployment','setup'].includes(operation))return estimateDeploymentGas(tx,fetch,operation==='setup'?'Setup':'Deployment');
    const payload={...tx.toSendable(),signature:'0'.repeat(128),...(tx.options&2?{guardianSignature:'0'.repeat(128)}:{})};
    const response=await fetch(GATEWAY+'/transaction/cost',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload),signal:AbortSignal.timeout(15000)});
    const result=await response.json();
    if(!response.ok||result.code!=='successful'||result.error||result.data?.returnMessage||!Number.isSafeInteger(result.data?.txGasUnits)||result.data.txGasUnits>Number(tx.gasLimit)) throw Error(operation==='claim'?'Claim simulation failed.':'Publication simulation failed.');
  }
  const reviews=new WeakSet();
  function known(review) {if(!reviews.has(review)||Date.now()-review.created>180000) throw Error('Publication review is invalid or expired.');}
  return {
    async review(call) {
      const {account,spec}=await inspect(call),tx=buildTransaction(spec,account.nonce);
      checkTransaction(tx,spec);if(deploymentFallback)await verifyHistoricalDeployment(call,getJson);else await simulate(tx);context(call);
      const review=Object.freeze({nonce:account.nonce,spec:Object.freeze(spec),call:Object.freeze({...call}),created:Date.now()});reviews.add(review);return review;
    },
    async renew(review,call) {
      // Only a journaled publication prepare response may request this renewal.
      // It grants no send permission and cannot change the exact nonce or payload.
      if(operation!=='publication'||!reviews.has(review)||!same(review.call,call))throw Error('Unknown prepared publication review.');
      const {account,spec}=await inspect(call);
      if(account.nonce!==review.nonce||!same(spec,review.spec))throw Error('Prepared wallet nonce or protection changed.');
      const tx=buildTransaction(spec,account.nonce);checkTransaction(tx,spec);await simulate(tx);context(call);
      const renewed=Object.freeze({...review,created:Date.now()});reviews.add(renewed);return renewed;
    },
    async recheck(review,call) {
      known(review);if(!same(review.call,call)) throw Error('Reviewed call changed.');
      const {account,spec}=await inspect(call);
      if(account.nonce!==review.nonce||!same(spec,review.spec)) throw Error('Wallet nonce or protection changed.');
      const tx=buildTransaction(spec,account.nonce);checkTransaction(tx,spec);if(deploymentFallback)validateHistoricalProof(deploymentFallback);else await simulate(tx);context(call);
    },
    async sign(review) {
      known(review);context(review.call);
      const tx=buildTransaction(review.spec,review.nonce);checkTransaction(tx,review.spec);
      const signed=await getAccountProvider().signTransactions([tx]);
      if(signed?.length!==1) throw Error('Signing did not complete.');return signed[0];
    },
    async validateSigned(tx,review,call) {
      known(review);context(call);if(!same(review.call,call)) throw Error('Call changed.');
      checkTransaction(tx,review.spec,true);
      if(tx.nonce!==BigInt(review.nonce)) throw Error('Signed nonce changed.');
    },
    async send(tx) {
      const sent=await TransactionManager.getInstance().send([tx]);
      const hash=sent?.[0]?.hash;if(!/^[a-f0-9]{64}$/.test(hash||'')) throw Error('Submission outcome is uncertain.');return hash;
    },
  };
}
