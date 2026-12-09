// Bind only after a verified fresh deployment is fully configured and funded.
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {buildLargeRehearsal,REHEARSAL} from './build-large-rehearsal.mjs';
import {buildWeeklyOperatorReview} from './build-weekly-operator-review.mjs';
import {checkLargeRehearsal,requireFreshContract,setupChoice} from './check-large-rehearsal.mjs';
export async function bindLargeRehearsal(plan,pkg,wasm,{contract,opens,deadline},{check=()=>checkLargeRehearsal(plan,contract)}={}){
 if(JSON.stringify(buildLargeRehearsal(pkg,wasm))!==JSON.stringify(plan))throw Error('Setup plan does not match the retained review and WASM.');
 requireFreshContract(contract);const report=await check();
 if(report.contract!==contract||report.setupSha256!==plan.setupSha256||report.status!=='ready-for-cycle-configuration'||setupChoice(plan,contract,report.state).status!=='ready-for-cycle-configuration')throw Error('Verified fresh, fully funded setup required before cycle binding.');
 const now=Number(report.state.now);
 if(!Number.isSafeInteger(now)||now<=0||!Number.isSafeInteger(opens)||opens-now<plan.timing.minimumPublicationLeadSeconds||!Number.isSafeInteger(deadline))throw Error('Explicit future window with at least three hours for publication required.');
 return buildWeeklyOperatorReview({...pkg.inputs,config:{schemaVersion:1,mode:'devnet-weekly-operator-config',chainID:'D',contract,token:REHEARSAL.token,tokenDecimals:6,owner:REHEARSAL.owner,team:REHEARSAL.team,cycle:'1',scheduleWeek:'1',opens,deadline,distributionNow:now,expectedCodeHash:REHEARSAL.codeHash}});
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const [folder,contract,opens,deadline,output]=process.argv.slice(2);if(!output||process.argv.length!==7)throw Error('Usage: node scripts/bind-large-rehearsal.mjs SETUP_FOLDER NEW_CONTRACT OPENS_SECONDS DEADLINE_SECONDS NEW_OUTPUT');
 const json=async name=>JSON.parse(await readFile(join(folder,name),'utf8'));
 const pkg=await bindLargeRehearsal(await json('setup-plan.json'),await json('operator-review.json'),await readFile(join(folder,'pittz-claims-weekly-devnet.wasm')),{contract,opens:Number(opens),deadline:Number(deadline)});
 await mkdir(output,{recursive:false});for(const[name,value]of Object.entries({'operator-review.json':pkg,'devnet-manifest.json':pkg.manifest}))await writeFile(join(output,name),JSON.stringify(value,null,2)+'\n',{flag:'wx'});
 console.log(JSON.stringify({status:pkg.status,reviewSha256:pkg.reviewSha256,planSummary:pkg.planSummary},null,2));
}
