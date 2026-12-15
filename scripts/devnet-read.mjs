// Public Devnet reads only. No signing, transaction submission or automatic retry.
const HOSTS=new Set(['devnet-api.multiversx.com','devnet-gateway.multiversx.com']);
function codes(error,seen=new Set()){
 if(!error||typeof error!=='object'||seen.has(error))return [];
 seen.add(error);
 return [...(typeof error.code==='string'&&/^[A-Z][A-Z0-9_]{0,63}$/.test(error.code)?[error.code]:[]),...codes(error.cause,seen),...(Array.isArray(error.errors)?error.errors.flatMap(e=>codes(e,seen)):[])];
}
export function createDevnetReader({fetchImpl=fetch,timeoutMs=15000}={}){
 if(!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>30000)throw Error('Invalid Devnet read timeout.');
 return async(url,body)=>{
  const target=new URL(url);
  if(target.protocol!=='https:'||!HOSTS.has(target.hostname)||target.port||target.username||target.password||target.hash)throw Error('Public Devnet read endpoint required.');
  if(body!==undefined&&target.pathname!=='/vm-values/query')throw Error('Only read-only VM queries may use POST.');
  const view=body?.funcName;
  const label=target.hostname+target.pathname+(typeof view==='string'&&/^[A-Za-z][A-Za-z0-9]{0,63}$/.test(view)?' ['+view+']':'');
  let response;
  try{
   response=await fetchImpl(url,{signal:AbortSignal.timeout(timeoutMs),...(body!==undefined?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})});
  }catch(error){
   const causes=[...new Set(codes(error))];
   const reason=error?.name==='TimeoutError'||error?.name==='AbortError'?`timed out after ${timeoutMs/1000}s`:causes.length?'connection failed ('+causes.join(', ')+')':'connection failed before an HTTP response';
   throw Error('Devnet read failed at '+label+': '+reason,{cause:error});
  }
  if(!response.ok)throw Error('Devnet read failed at '+label+': HTTP '+response.status);
  try{return await response.json();}catch(error){throw Error('Devnet read failed at '+label+': invalid or incomplete JSON response',{cause:error});}
 };
}
export const devnetRead=createDevnetReader();
