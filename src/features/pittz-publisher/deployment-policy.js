// Browser-side pins independent of the local server's response.
export const DEPLOYMENT={owner:'erd1j5afnnskrvrme5j44u2drddw7tq9masxm0p3spt7dj4d8xac30aqsqh66n',
 team:'erd1pdw067lnt8vgp2fugc05p4yx9f2k2q9ef65p4qup8y3m6k7ndcmst8l0m6',token:'PITTZTEST-db8f43',
 receiver:'erd1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq6gq4hu',
 wasmSha256:'1c50b2bad200a32474571a60d5221c86a87c50398bdd9a453d37961948fc4a2e',
 tokenHex:'504954545a544553542d646238663433',teamHex:'0b5cfd7bf359d880a93c461f40d4862a556500b94ea81a83813923bd5bd36e37'};
export async function validateDeploymentCall(call){
 if(!call||Object.keys(call).sort().join()!==['sender','receiver','value','chainID','data'].sort().join()||call.sender!==DEPLOYMENT.owner||call.receiver!==DEPLOYMENT.receiver||call.chainID!=='D'||call.value!=='0'||typeof call.data!=='string')throw Error('Only the pinned zero-value Devnet deployment is allowed.');
 const p=call.data.split('@');
 if(p.length!==5||p[0].length!==11925*2||! /^[a-f0-9]+$/.test(p[0])||p[1]!=='0500'||p[2]!=='0400'||p[3]!==DEPLOYMENT.tokenHex||p[4]!==DEPLOYMENT.teamHex)throw Error('Deployment bytecode, metadata or constructor arguments changed.');
 const bytes=Uint8Array.from(p[0].match(/../g),h=>Number.parseInt(h,16));
 const actual=[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(b=>b.toString(16).padStart(2,'0')).join('');
 if(actual!==DEPLOYMENT.wasmSha256)throw Error('Deployment WASM hash differs from the tested artifact.');
 return true;
}
