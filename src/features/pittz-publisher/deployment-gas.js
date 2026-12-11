// A cost request is unsigned and never broadcasts. Follow the SDK's gasLimit=0
// estimation convention, while keeping the actual transaction's fee cap intact.
export async function estimateDeploymentGas(tx,request=fetch,operation='Deployment'){
 const label=operation==='Setup'?'Setup':'Deployment';
 const payload={...tx.toSendable(),gasLimit:0,signature:'0'.repeat(128),...(tx.options&2?{guardianSignature:'0'.repeat(128)}:{})};
 let response;
 try{
  // The API forwards this official gateway endpoint and provides CORS headers
  // even when the upstream gateway fails, giving the holder a useful error.
  response=await request('https://devnet-api.multiversx.com/transaction/cost',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload),signal:AbortSignal.timeout(20000)});
 }catch{throw Error('Devnet gas estimation could not be reached. '+label+' approval is blocked; no signing request was opened by this check.');}
 if(!response.ok)throw Error('Devnet gas estimation service returned HTTP '+response.status+'. '+label+' approval is blocked. Review again after the service recovers.');
 let result;try{result=await response.json();}catch{throw Error('Devnet gas estimation returned an unreadable response. '+label+' approval is blocked.');}
 return validateGasEstimate(result,tx.gasLimit,label);
}
export function validateGasEstimate(result,cap,operation='Deployment'){
 const label=operation==='Setup'?'Setup':'Deployment';
 const cost=result?.code==='successful'?result.data:result;
 const malformedLogs=logs=>logs!==undefined&&logs!==null&&(typeof logs!=='object'||logs.events!==undefined&&logs.events!==null&&!Array.isArray(logs.events));
 const signals=logs=>Array.isArray(logs?.events)&&logs.events.some(e=>e.identifier==='signalError');
 const results=cost?.smartContractResults;
 const failedResults=results!==undefined&&results!==null&&(typeof results!=='object'||Object.values(results).some(r=>!r||typeof r!=='object'||r.returnCode&&r.returnCode!=='ok'||['fail','failed','invalid'].includes(r.status)||malformedLogs(r.logs)||signals(r.logs)));
 if(!result||result.code!==undefined&&result.code!=='successful'||result.error||result.returnMessage||cost?.returnMessage||malformedLogs(cost?.logs)||signals(cost?.logs)||failedResults||!Number.isSafeInteger(cost?.txGasUnits)||cost.txGasUnits<=0)throw Error('Devnet gas estimation did not return a successful estimate. '+label+' approval is blocked.');
 if(BigInt(cost.txGasUnits)>BigInt(cap))throw Error(label+' gas estimate exceeds the reviewed fee cap. Do not approve; the cap needs review.');
 return cost.txGasUnits;
}
