import {getAccount} from '@multiversx/sdk-dapp/out/methods/account/getAccount';
import {addressHex} from '../bonez-swap/transactions.js';
import {createPublicationWallet} from '../pittz-publisher/wallet.js';
import {GATEWAY,CONTRACT,TOKEN,jsonRequest,readCycle,checkClaimDeployment} from './model.js';
import {createClaimFlow,claimReceiptStatus,readClaimConfirmation,base64Text,validateClaimRecord} from './claim-flow.js';
const LEGACY='pittz-claims-devnet:pending';
const readState=async(cycle,address)=>{await checkClaimDeployment();return readCycle(cycle,addressHex(address));};
let controller;
function flow(){
  if(!controller)controller=createClaimFlow({storage:localStorage,getAddress:()=>getAccount().address,
    legacyPending:()=>sessionStorage.getItem(LEGACY),clearLegacy:()=>sessionStorage.removeItem(LEGACY),
    readState,walletFor:owner=>createPublicationWallet({owner,contract:CONTRACT,gasLimit:6000000,operation:'claim'}),
    readReceipt:(hash,record)=>readClaimConfirmation(hash,record,{request:jsonRequest,readState}),
    recoverLegacy:async(hash,address)=>{
      if(!address)throw Error('Connect the wallet used for the older claim first.');addressHex(address);
      const response=await jsonRequest(GATEWAY+'/transaction/'+hash+'?withResults=true'),tx=response?.data?.transaction;
      const match=/^claim@((?:[a-f0-9]{2}){1,8})$/.exec(base64Text(tx?.data));
      if(!match||tx.sender!==address)throw Error('That receipt does not belong to the connected claimant.');
      const cycle=String(BigInt('0x'+match[1])),state=await readState(cycle,address);
      const record=validateClaimRecord({schemaVersion:1,chainID:'D',contract:CONTRACT,token:TOKEN,wallet:address,cycle,amountAtomic:String(state.allocation),nonce:tx.nonce,txHash:hash,result:null});
      claimReceiptStatus(response,record,hash);return record;
    }
  });
  return controller;
}
export const claimProgress=()=>flow().progress();
export const prepareClaim=cycle=>flow().prepare(cycle);
export const submitClaim=review=>flow().submit(review);
export const claimReceipt=()=>flow().reconcile();
export const recoverClaim=hash=>flow().reconcile(hash);
