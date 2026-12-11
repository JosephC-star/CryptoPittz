// One pinned Devnet deployment reference. This proof is historical evidence, not
// a fresh estimate and not authorization to sign or send any transaction.
import {DEPLOYMENT,validateDeploymentCall} from './deployment-policy.js';
export const HISTORICAL=Object.freeze({txHash:'f108d0eb025f89a86107bbe1597fe5e928e04304e21640d596345828a2fb611a',contract:'erd1qqqqqqqqqqqqqpgqpltywqqq02hk6xlhwvxf9vxe4szg2hzk30aq87k5v0',nonce:40,gasUsed:40541140,gasLimit:45000000,maxGasLimit:60000000,gasPrice:1000000000,codeHash:'o577Ah49DBb/zVB6D3H/IGVwB6loRTg9egNJrjBuiI8='});
const evidence=()=>({mode:'historical-devnet',baselineTxHash:HISTORICAL.txHash,baselineGasUsed:HISTORICAL.gasUsed,baselineGasLimit:HISTORICAL.gasLimit,maxGasLimit:HISTORICAL.maxGasLimit,gasPrice:HISTORICAL.gasPrice});
export function validateHistoricalProof(proof){
 const expected=evidence();if(!proof||Object.keys(proof).sort().join()!==Object.keys(expected).sort().join()||!Object.entries(expected).every(([k,v])=>proof[k]===v))throw Error('Exact pinned historical Devnet evidence required.');return true;
}
const decoded=s=>{if(typeof s!=='string')throw Error('Missing historical transaction data.');const text=atob(s);if(btoa(text)!==s)throw Error('Malformed historical transaction data.');return text;};
const hasError=tx=>{
 const events=tx.logs?.events;if(events!==undefined&&events!==null&&!Array.isArray(events))return true;
 const raw=tx.results??tx.smartContractResults??[];if(typeof raw!=='object')return true;
 return events?.some(e=>e.identifier==='signalError')||Object.values(raw).some(r=>!r||typeof r!=='object'||['fail','failed','invalid'].includes(r.status)||r.returnCode&&r.returnCode!=='ok'||r.logs?.events?.some(e=>e.identifier==='signalError'));
};
export async function verifyHistoricalDeployment(call,read){
 await validateDeploymentCall(call);
 const api='https://devnet-api.multiversx.com',gateway='https://devnet-gateway.multiversx.com';
 const results=await Promise.allSettled([read(gateway+'/network/config'),read(api+'/accounts/'+HISTORICAL.contract),read(api+'/transactions/'+HISTORICAL.txHash+'?withResults=true'),read(gateway+'/transaction/'+HISTORICAL.txHash+'?withResults=true')]);
 const failed=results.find(r=>r.status==='rejected');if(failed)throw failed.reason;
 const [net,account,tx,receipt]=results.map(r=>r.value),r=receipt.data?.transaction;
 if(net.data?.config?.erd_chain_id!=='D'||receipt.code!=='successful'||!r||r.hash!==HISTORICAL.txHash||r.chainID!=='D')throw Error('Historical receipt Devnet identity mismatch.');
 for(const t of [tx,r])if(t.status!=='success'||t.sender!==call.sender||t.receiver!==call.receiver||t.value!=='0'||t.nonce!==HISTORICAL.nonce||decoded(t.data)!==call.data||hasError(t))throw Error('Historical deployment receipt differs from the pinned call.');
 if(tx.txHash!==HISTORICAL.txHash||tx.pendingResults===true||tx.gasUsed!==HISTORICAL.gasUsed||tx.gasLimit!==HISTORICAL.gasLimit||tx.gasPrice!==HISTORICAL.gasPrice)throw Error('Historical deployment gas evidence mismatch.');
 const identity=a=>a.address===HISTORICAL.contract&&a.deployTxHash===HISTORICAL.txHash&&a.ownerAddress===DEPLOYMENT.owner&&a.codeHash===HISTORICAL.codeHash&&a.code===call.data.split('@')[0]&&a.isUpgradeable===false&&a.isReadable===true&&a.isPayable===false&&a.isPayableBySmartContract===false;
 if(!identity(account)||!identity(await read(api+'/accounts/'+HISTORICAL.contract)))throw Error('Historical immutable contract or bytecode identity mismatch.');
 return Object.freeze(evidence());
}
