import {DEPLOYMENT} from './deployment-policy.js';
const ORIGINAL='erd1qqqqqqqqqqqqqpgqpltywqqq02hk6xlhwvxf9vxe4szg2hzk30aq87k5v0';
const uint=n=>typeof n==='string'&&/^[1-9][0-9]*$/.test(n);
const hex=n=>{const h=BigInt(n).toString(16);return h.padStart(h.length+h.length%2,'0');};
export function setupCalls({contract,scheduleAtomic,reserveAtomic}){
 if(typeof contract!=='string'||!/^erd1qqqqqqqqqqqqq/.test(contract)||contract===ORIGINAL||!Array.isArray(scheduleAtomic)||scheduleAtomic.length!==2||!scheduleAtomic.every(uint)||scheduleAtomic[0]!==scheduleAtomic[1]||!uint(reserveAtomic)||BigInt(reserveAtomic)>33000000000000n||BigInt(reserveAtomic)!==scheduleAtomic.reduce((sum,n)=>sum+BigInt(n),0n))throw Error('Reviewed two-cycle Devnet setup required.');
 const call=data=>({sender:DEPLOYMENT.owner,receiver:contract,chainID:'D',value:'0',data});
 return [call('appendSchedule@'+scheduleAtomic.map(hex).join('@')),call(['ESDTTransfer',DEPLOYMENT.tokenHex,hex(reserveAtomic),'66756e6452657365727665'].join('@'))];
}
export function validateSetupCall(call,config){
 const calls=setupCalls(config);
 if(!call||Object.keys(call).sort().join()!==['sender','receiver','chainID','value','data'].sort().join()||!calls.some(expected=>Object.entries(expected).every(([k,v])=>call[k]===v)))throw Error('Setup call differs from the reviewed schedule or test-token reserve.');
 return true;
}
