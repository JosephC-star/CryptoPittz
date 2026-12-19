// Offline fresh-deployment handoff. No wallet, nonce, signing or broadcasting.
import {createHash} from 'node:crypto';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {validateWeeklyOperatorReview} from './build-weekly-operator-review.mjs';
import {decodeAddress} from './prepare-devnet-claim.mjs';
export const REHEARSAL={chainID:'D',token:'PITTZTEST-db8f43',tokenDecimals:6,
 owner:'erd1j5afnnskrvrme5j44u2drddw7tq9masxm0p3spt7dj4d8xac30aqsqh66n',
 team:'erd1pdw067lnt8vgp2fugc05p4yx9f2k2q9ef65p4qup8y3m6k7ndcmst8l0m6',
 originalContract:'erd1qqqqqqqqqqqqqpgqpltywqqq02hk6xlhwvxf9vxe4szg2hzk30aq87k5v0',
 codeHash:'o577Ah49DBb/zVB6D3H/IGVwB6loRTg9egNJrjBuiI8=',
 wasmSha256:Buffer.from('HFCyutIAoyR0Vxpg1SIchqh8UDmL3ZpFPTeWGUj8Si4=','base64').toString('hex')};
export const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const hex=value=>{const h=BigInt(value).toString(16);return h.padStart(h.length+h.length%2,'0');};
export function verifyRehearsalWasm(wasm){
 if(!Buffer.isBuffer(wasm)||createHash('sha256').update(wasm).digest('hex')!==REHEARSAL.wasmSha256||!WebAssembly.validate(wasm))throw Error('Exact previously tested WASM bytes required.');
 const names=new Set(WebAssembly.Module.exports(new WebAssembly.Module(wasm)).map(r=>r.name));
 for(const name of ['init','appendSchedule','fundReserve','createCycle','addAllocations','sealCycle','claim','expireCycle'])if(!names.has(name))throw Error('Required contract endpoint missing.');
 return {sha256:REHEARSAL.wasmSha256,bytes:wasm.length,expectedCodeHash:REHEARSAL.codeHash};
}
export const deploymentABI={name:'PittzClaims',docs:['Deployment/setup interface only for the pinned Devnet WASM; not the complete compiler-generated ABI.'],
 constructor:{inputs:[{name:'token',type:'TokenIdentifier'},{name:'team',type:'Address'}],outputs:[]},
 endpoints:[{name:'appendSchedule',mutability:'mutable',onlyOwner:true,inputs:[{name:'budgets',type:'variadic<BigUint>',multi_arg:true}],outputs:[]},
 {name:'fundReserve',mutability:'mutable',onlyOwner:true,payableInTokens:['*'],inputs:[],outputs:[]}],types:{}};
export function buildLargeRehearsal(pkg,wasm){
 const source=validateWeeklyOperatorReview(pkg);if(source.manifest||source.inputs.config!==null)throw Error('Use the saved unconfigured source review, not an existing cycle manifest.');
 const artifact=verifyRehearsalWasm(wasm),budget=source.review.totals.budgetAtomic;
 if(BigInt(budget)*2n>33000000000000n)throw Error('Two-cycle test reserve exceeds the contract limit.');
 const body={schemaVersion:1,mode:'devnet-large-rehearsal-setup',publicationReady:false,status:'awaiting-fresh-deployment',
  deployment:{...REHEARSAL,artifact,constructor:{token:REHEARSAL.token,team:REHEARSAL.team,tokenHex:Buffer.from(REHEARSAL.token).toString('hex'),teamHex:decodeAddress(REHEARSAL.team).toString('hex')},metadata:{upgradeable:false,readable:true,payable:false,payableBySmartContract:false}},
  source:{reviewSha256:source.reviewSha256,cutoff:source.review.cutoff,positiveWalletCount:source.review.totals.positiveAmountWalletCount,publicationTransactions:source.review.estimatedPublicationTransactions},
  scheduleAtomic:[budget,budget],reserveAtomic:String(BigInt(budget)*2n),firstCycle:'1',firstScheduleWeek:'1',
  timing:{opens:null,deadline:null,minimumPublicationLeadSeconds:10800},
  approvalCounts:{deployment:1,setup:2,firstPublication:source.review.estimatedPublicationTransactions,firstSettlement:1},
  notice:'Retrospective source data and illustrative Devnet test amounts only. No production eligibility, dates or BONEZ amounts are approved.'};
 return {...body,setupSha256:digest(body)};
}
export function validateLargeRehearsal(plan){
 if(!plan||plan.mode!=='devnet-large-rehearsal-setup'||plan.publicationReady!==false)throw Error('Devnet rehearsal setup required.');
 const {setupSha256,...body}=plan;
 if(setupSha256!==digest(body)||Object.keys(body).sort().join()!==['schemaVersion','mode','publicationReady','status','deployment','source','scheduleAtomic','reserveAtomic','firstCycle','firstScheduleWeek','timing','approvalCounts','notice'].sort().join()||body.schemaVersion!==1||body.status!=='awaiting-fresh-deployment')throw Error('Setup package changed.');
 const exact=(object,keys)=>object&&typeof object==='object'&&!Array.isArray(object)&&Object.keys(object).sort().join()===keys.sort().join();
 if(!exact(plan.deployment,[...Object.keys(REHEARSAL),'artifact','constructor','metadata'])||JSON.stringify(plan.deployment.artifact)!==JSON.stringify({sha256:REHEARSAL.wasmSha256,bytes:11925,expectedCodeHash:REHEARSAL.codeHash})||!exact(plan.source,['reviewSha256','cutoff','positiveWalletCount','publicationTransactions'])||! /^[a-f0-9]{64}$/.test(plan.source.reviewSha256)||typeof plan.source.cutoff!=='string'||!Number.isFinite(Date.parse(plan.source.cutoff))||!Number.isInteger(plan.source.positiveWalletCount)||plan.source.positiveWalletCount<1||plan.source.positiveWalletCount>6705||plan.source.publicationTransactions!==Math.ceil(plan.source.positiveWalletCount/50)+2||JSON.stringify(plan.approvalCounts)!==JSON.stringify({deployment:1,setup:2,firstPublication:plan.source.publicationTransactions,firstSettlement:1})||!exact(plan.timing,['opens','deadline','minimumPublicationLeadSeconds']))throw Error('Unexpected artifact, source summary or approval counts.');
 for(const [key,value]of Object.entries(REHEARSAL))if(plan.deployment[key]!==value)throw Error('Pinned Devnet deployment changed.');
 if(JSON.stringify(plan.deployment.metadata)!==JSON.stringify({upgradeable:false,readable:true,payable:false,payableBySmartContract:false})||JSON.stringify(plan.deployment.constructor)!==JSON.stringify({token:REHEARSAL.token,team:REHEARSAL.team,tokenHex:Buffer.from(REHEARSAL.token).toString('hex'),teamHex:decodeAddress(REHEARSAL.team).toString('hex')}))throw Error('Deployment arguments changed.');
 if(!Array.isArray(plan.scheduleAtomic)||plan.scheduleAtomic.length!==2||plan.scheduleAtomic.some(n=>typeof n!=='string'||!/^[1-9]\d{0,13}$/.test(n))||plan.scheduleAtomic[0]!==plan.scheduleAtomic[1]||BigInt(plan.reserveAtomic)!==BigInt(plan.scheduleAtomic[0])*2n||BigInt(plan.reserveAtomic)>33000000000000n||plan.firstCycle!=='1'||plan.firstScheduleWeek!=='1'||plan.timing.opens!==null||plan.timing.deadline!==null||plan.timing.minimumPublicationLeadSeconds!==10800)throw Error('Invalid rehearsal schedule or timing.');
 return plan;
}
export async function writeLargeRehearsal(output,pkg,wasm){
 const plan=buildLargeRehearsal(pkg,wasm);await mkdir(output,{recursive:false});
 const files={'setup-plan.json':JSON.stringify(plan,null,2)+'\n','operator-review.json':JSON.stringify(pkg,null,2)+'\n','deployment-only.abi.json':JSON.stringify(deploymentABI,null,2)+'\n','pittz-claims-weekly-devnet.wasm':wasm};
 for(const [name,bytes] of Object.entries(files))await writeFile(join(output,name),bytes,{flag:'wx'});
 const manifest=Object.entries(files).map(([path,bytes])=>({path,bytes:Buffer.byteLength(bytes),sha256:createHash('sha256').update(bytes).digest('hex')}));
 await writeFile(join(output,'file-manifest.json'),JSON.stringify(manifest,null,2)+'\n',{flag:'wx'});return plan;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const [review,wasm,output]=process.argv.slice(2);if(!review||!wasm||!output||process.argv.length!==5)throw Error('Usage: node scripts/build-large-rehearsal.mjs OPERATOR_REVIEW WASM NEW_OUTPUT');
 console.log(JSON.stringify(await writeLargeRehearsal(output,JSON.parse(await readFile(review,'utf8')),await readFile(wasm)),null,2));
}
