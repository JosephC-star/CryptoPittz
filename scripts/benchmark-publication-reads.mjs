// Synthetic latency benchmark only. No network, signing, or journal access.
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {Address} from '@multiversx/sdk-core';
import {checkPublication} from './check-reserve-publication.mjs';
import {decodeAddress} from './prepare-devnet-claim.mjs';
const source=JSON.parse(await readFile(new URL('../examples/claim-publication/manifest.json',import.meta.url)));
const manifest={...source,budgetAtomic:'833',allocations:Array.from({length:833},(_,i)=>({wallet:new Address(createHash('sha256').update('synthetic-publisher-wallet-'+i).digest()).toBech32(),amountAtomic:'1'}))};
const encode=v=>{if(v===false||v==='0')return '';if(v===true)return 'AQ==';const h=BigInt(v).toString(16);return Buffer.from(h.padStart(h.length+h.length%2,'0'),'hex').toString('base64');};
const read=async(url,body)=>{
 await new Promise(r=>setTimeout(r,4));
 if(url.endsWith('/config'))return {data:{config:{erd_chain_id:'D'}}};
 if(url.includes('/accounts/'))return {ownerAddress:manifest.owner,codeHash:'synthetic'};
 if(url.includes('/tokens/'))return {identifier:manifest.token,decimals:6};
 const value=body.funcName==='getRewardToken'?Buffer.from(manifest.token).toString('base64'):body.funcName==='getTeamWallet'?decodeAddress(manifest.team).toString('base64'):encode(({getDistributionTime:'1796920161',isPaused:false,isReserveFunded:true,getNextWeek:manifest.scheduleWeek,getScheduledBudget:'833',getReserve:'833',getNextPittzOpens:'0',getBudget:'0',getAllocated:'0',isSealed:false,isClosed:false,isCanceled:false,getAllocation:'0'})[body.funcName]);
 return {code:'successful',data:{data:{returnCode:'ok',returnData:[value]}}};
};
for(const concurrency of [4,8]){
 const result=await checkPublication(manifest,{expectedCodeHash:'synthetic',read,concurrency});
 console.log(JSON.stringify({kind:'synthetic-833-wallet-check',latencyPerReadMs:4,...result.timing}));
}
