// A cost request is unsigned and never broadcasts. Follow the SDK's gasLimit=0
// estimation convention, while keeping the actual transaction's fee cap intact.
export async function estimateDeploymentGas(tx,request=fetch){
 const payload={...tx.toSendable(),gasLimit:0,signature:'0'.repeat(128),...(tx.options&2?{guardianSignature:'0'.repeat(128)}:{})};
 let response;
 try{
  // The API forwards this official gateway endpoint and provides CORS headers
  // even when the upstream gateway fails, giving the holder a useful error.
  response=await request('https://devnet-api.multiversx.com/transaction/cost',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload),signal:AbortSignal.timeout(20000)});
 }catch{throw Error('Devnet gas estimation could not be reached. Deployment approval is blocked; no signing request was opened by this check.');}
 if(!response.ok)throw Error('Devnet gas estimation service returned HTTP '+response.status+'. Deployment approval is blocked. Try Review deployment again after the service recovers.');
 let result;try{result=await response.json();}catch{throw Error('Devnet gas estimation returned an unreadable response. Deployment approval is blocked.');}
 // API forwards the gateway body without its transport wrapper.
 const cost=result.code==='successful'?result.data:result;
 if(result.error||result.returnMessage||cost?.returnMessage||!Number.isSafeInteger(cost?.txGasUnits)||cost.txGasUnits<=0)throw Error('Devnet gas estimation did not return a successful estimate. Deployment approval is blocked.');
 if(BigInt(cost.txGasUnits)>BigInt(tx.gasLimit))throw Error('Deployment gas estimate exceeds the reviewed fee cap. Do not approve; the cap needs review.');
 return cost.txGasUnits;
}
