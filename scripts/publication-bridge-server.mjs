// Local-only Devnet journal bridge. No private keys or wallet signatures are accepted.
import {readCycleSummary,buildCycleDashboard} from './cycle-dashboard.mjs';
import {createSettlementController} from './settlement-controller.mjs';
import {createServer} from 'node:http';
import {randomBytes,timingSafeEqual} from 'node:crypto';
import {readFile,realpath} from 'node:fs/promises';
import {resolve,join,extname,sep} from 'node:path';
import {pathToFileURL} from 'node:url';
import {OPERATOR_SOURCE,bindOperatorPackage} from './build-weekly-operator-review.mjs';
import {buildReservePublicationPlan} from './build-reserve-publication-plan.mjs';
import {checkPublication,reconcilePublication} from './check-reserve-publication.mjs';
import {appendJournal,readJournal,replayJournal} from './publication-receipt-journal.mjs';
import {checkSameNonceRetry} from './check-publication-retry.mjs';
import {reconcileSubmittedStep} from './submit-reserve-publication.mjs';
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const validHash=h=>typeof h==='string'&&/^[a-f0-9]{64}$/.test(h);
export function createPublicationBridge({manifest,journalPath,expectedCodeHash,assets,
  token=randomBytes(32).toString('hex'),operatorPackage,dashboardCheck=()=>readCycleSummary(manifest,{expectedCodeHash}),readNonce,settlementCheck,settlementRead,check,readReceipt,clock=Date.now}) {
  buildReservePublicationPlan(manifest,{distributionNow:0});
  if(!/^[a-f0-9]{64}$/.test(token))throw Error('A 32-byte session token is required.');
  if(manifest.source?.kind===OPERATOR_SOURCE&&!operatorPackage)throw Error('This manifest requires its exact operator-review package.');
  const operator=manifest.source?.kind===OPERATOR_SOURCE||operatorPackage?bindOperatorPackage(manifest,JSON.parse(JSON.stringify(operatorPackage)),expectedCodeHash):null;
  const initialManifest=JSON.stringify(manifest);
  let origin,locked=false,review=null,allocationAcceptance=null;
  let activity={running:false,stage:'idle',elapsedMs:0};
  check ||= ()=>checkPublication(manifest,{expectedCodeHash,onProgress:update=>{activity={...activity,...update};}});
  const begin=operation=>{activity={operation,running:true,stage:'checking',started:clock(),elapsedMs:0};};
  const finish=error=>{activity={...activity,running:false,elapsedMs:clock()-activity.started,...(error?{error}:{}),stage:error?'stopped':'complete'};};
  const operatorStatus=()=>operator?{reviewSha256:operator.reviewSha256,accepted:allocationAcceptance?.reviewSha256===operator.reviewSha256,counts:operator.review.counts,totals:operator.review.totals,publicationTransactions:operator.review.estimatedPublicationTransactions,notice:operator.review.notice}:undefined;
  const history=async()=>replayJournal(manifest,await readJournal(journalPath));
  const settlement=createSettlementController({manifest,journalPath:journalPath+'.settlement.jsonl',expectedCodeHash,publicationHistory:history,...(settlementCheck?{check:settlementCheck}:{}),...(settlementRead?{read:settlementRead}:{})});
  const stateChoice=async()=>reconcilePublication(manifest,(await check()).state);
  const api=async(path,body)=>{
    if(path==='/api/progress')return {...activity,...(activity.running?{elapsedMs:clock()-activity.started}:{})};
    if(path==='/api/dashboard'){
      const publicationHistory=await history(),settlementHistory=(await settlement('/status',{})).history;let report,error;
      try{report=await dashboardCheck();}catch(e){error=e.message;}
      return buildCycleDashboard(manifest,{report,error,publicationHistory,settlementHistory,allocationAccepted:!operator||operatorStatus().accepted});
    }
    if(path.startsWith('/api/settlement/'))return settlement(path.slice('/api/settlement'.length),body);
    if(path==='/api/status')return {owner:manifest.owner,contract:manifest.contract,cycle:manifest.cycle,budgetAtomic:manifest.budgetAtomic,history:await history(),settlement:await settlement('/status',{}),operatorReview:operatorStatus()};
    if(path==='/api/operator-review'){
      if(!operator)throw Error('No bound operator package for this legacy rehearsal.');
      return {...operator.review,reviewSha256:operator.reviewSha256,accepted:operatorStatus().accepted};
    }
    if(path==='/api/acknowledge-allocations'){
      if(!operator||body.reviewSha256!==operator.reviewSha256||body.acknowledgeTestOnly!==true)throw Error('Exact allocation digest and explicit Devnet-only acknowledgement required.');
      if(JSON.stringify(manifest)!==initialManifest)throw Error('Manifest changed; restart with a newly reviewed package.');
      allocationAcceptance={reviewSha256:operator.reviewSha256,acknowledgeTestOnly:true};review=null;return {accepted:true,reviewSha256:operator.reviewSha256};
    }
    if(operator&&['/api/review','/api/retry-review','/api/prepare','/api/before-send'].includes(path)){
      if(JSON.stringify(manifest)!==initialManifest||!operatorStatus().accepted)throw Error('Review and acknowledge this exact Devnet allocation package first.');
    }
    if(path==='/api/retry-review'){
      const retry=await checkSameNonceRetry({manifest,journalPath,expectedCodeHash,check,...(readNonce?{read:readNonce}:{})});
      review={ticket:randomBytes(32).toString('hex'),call:retry.call,nonce:retry.nonce,retry:true,created:clock(),prepared:false,sendGranted:false};
      return {ticket:review.ticket,call:review.call,expectedNonce:retry.nonce,retry:true,expiresAt:review.created+180000};
    }
    if(path==='/api/review'){
      if((await history()).active)throw Error('An unresolved attempt blocks another review.');
      const choice=await stateChoice();if(!choice.nextCall)throw Error('No publishing step available: '+choice.status);
      review={ticket:randomBytes(32).toString('hex'),call:choice.nextCall,created:clock(),prepared:false,sendGranted:false};
      return {ticket:review.ticket,call:review.call,expiresAt:review.created+180000};
    }
    if(path==='/api/attach'){
      const h=await history();if(!h.active||!validHash(body.txHash))throw Error('No recoverable attempt or invalid hash.');
      if(h.active.txHash){if(h.active.txHash!==body.txHash)throw Error('A different hash is already recorded.');return h;}
      return appendJournal(journalPath,manifest,{kind:'attach',txHash:body.txHash});
    }
    if(path==='/api/reconcile' && !(await history()).active)return {...await history(),notice:'Nothing pending; completed steps remain recorded.'};
    if(path==='/api/reconcile')return reconcileSubmittedStep({manifest,journalPath,expectedCodeHash,check,...(readReceipt?{readReceipt}:{})});
    if(!review||body.ticket!==review.ticket||clock()-review.created>180000)throw Error('Review is missing or expired.');
    if(path==='/api/prepare'){
      if(review.prepared||(!review.retry&&(await history()).active))throw Error('An attempt is already recorded.');
      if(!Number.isSafeInteger(body.nonce)||body.nonce<0)throw Error('Invalid reviewed nonce.');
      if(review.retry){
        if(body.nonce!==review.nonce)throw Error('Retry must retain the exact prepared nonce.');
        const retry=await checkSameNonceRetry({manifest,journalPath,expectedCodeHash,check,...(readNonce?{read:readNonce}:{})});
        const saved=await appendJournal(journalPath,manifest,{kind:'retry-same-nonce',preparedNonce:body.nonce,observedOwnerNonce:retry.nonce,state:retry.state});
        review.prepared=true;review.created=clock();return {recorded:true,history:saved,renewWalletReview:true};
      }
      const report=await check(),choice=reconcilePublication(manifest,report.state);
      if(!same(choice.nextCall,review.call))throw Error('Publishing state changed during review.');
      const saved=await appendJournal(journalPath,manifest,{kind:'prepare',state:report.state,nonce:body.nonce});
      review.prepared=true;review.nonce=body.nonce;review.created=clock();return {recorded:true,history:saved,renewWalletReview:true};
    }
    if(path==='/api/before-send'){
      const h=await history();
      if(!review.prepared||review.sendGranted||!h.active||h.active.txHash||h.active.nonce!==review.nonce)throw Error('This attempt cannot be sent again.');
      const choice=review.retry?reconcilePublication(manifest,(await checkSameNonceRetry({manifest,journalPath,expectedCodeHash,check,...(readNonce?{read:readNonce}:{})})).state):await stateChoice();
      if(!same(choice.nextCall,review.call))throw Error('Publishing state changed while signing.');
      review.sendGranted=true;return {sendOnce:true};
    }
    throw Error('Unknown operation.');
  };
  const server=createServer(async(req,res)=>{
    res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self' https: wss:; img-src 'self' data: https:; frame-src https:; base-uri 'none'; frame-ancestors 'none'; form-action 'none'");
    const respond=(status,data)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(data));};
    try{
      if(!origin||req.headers.host!==new URL(origin).host) return respond(403,{error:'Invalid local host.'});
      const path=new URL(req.url,origin).pathname;
      if(path.startsWith('/api/')){
        const auth=Buffer.from(req.headers.authorization||''),expected=Buffer.from('Bearer '+token);
        if(req.method!=='POST'||req.headers.origin!==origin||auth.length!==expected.length||!timingSafeEqual(auth,expected)||req.headers['content-type']!=='application/json')return respond(403,{error:'Local session authorization required.'});
        const exclusive=!['/api/dashboard','/api/status','/api/progress','/api/operator-review','/api/settlement/status'].includes(path);
        if(exclusive&&locked)return respond(409,{error:'Another operation is in progress.'});
        if(exclusive){locked=true;begin(path);}
        try{
          let bytes='';for await(const chunk of req){bytes+=chunk;if(Buffer.byteLength(bytes)>4096)throw Error('Request too large.');}
          const body=JSON.parse(bytes);if(!body||Array.isArray(body)||typeof body!=='object'||Object.keys(body).some(k=>!['ticket','nonce','txHash','reviewSha256','acknowledgeTestOnly'].includes(k)))throw Error('Unexpected request fields.');
          const result=await api(path,body);if(exclusive)finish();return respond(200,result);
        }catch(e){if(exclusive)finish(e.message);throw e;}finally{if(exclusive)locked=false;}
      }
      if(req.method!=='GET'||!assets)return respond(404,{error:'Not found.'});
      const root=await realpath(assets),relative=path==='/'?'publisher-devnet.html':decodeURIComponent(path).slice(1);
      if(!['publisher-devnet.html','claims-devnet.html'].includes(relative)&&!relative.startsWith('assets/'))return respond(404,{error:'Not found.'});
      const file=await realpath(resolve(root,relative));
      if(!file.startsWith(root+sep))return respond(403,{error:'Invalid asset path.'});
      const content=await readFile(file),type={'.html':'text/html','.js':'text/javascript','.css':'text/css','.woff2':'font/woff2','.png':'image/png','.svg':'image/svg+xml'}[extname(file)]||'application/octet-stream';
      res.writeHead(200,{'Content-Type':type});res.end(content);
    }catch(e){if(!res.headersSent)respond(400,{error:e.message});else res.end();}
  });
  return {server,token,async listen(port=0){
    await new Promise((ok,no)=>{server.once('error',no);server.listen(port,'127.0.0.1',ok);});
    origin='http://127.0.0.1:'+server.address().port;return origin;
  }};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const [manifestPath,journalPath,expectedCodeHash,assets='dist-publisher',port='4317',operatorPath]=process.argv.slice(2);
  if(!manifestPath||!journalPath||!expectedCodeHash||!/^\d+$/.test(port))throw Error('Usage: node scripts/publication-bridge-server.mjs MANIFEST JOURNAL VERIFIED_CODE_HASH [ASSETS_DIR] [PORT] [OPERATOR_PACKAGE]');
  const manifest=JSON.parse(await readFile(manifestPath,'utf8'));
  if(resolve(journalPath).startsWith(resolve(assets)+sep))throw Error('Journal must be outside served assets.');
  const operatorPackage=operatorPath?JSON.parse(await readFile(operatorPath,'utf8')):undefined;
  const bridge=createPublicationBridge({manifest,journalPath:resolve(journalPath),expectedCodeHash,assets:resolve(assets),operatorPackage});
  const origin=await bridge.listen(Number(port));
  console.log('Open locally (keep this session URL private): '+origin+'/#session='+bridge.token);
}
