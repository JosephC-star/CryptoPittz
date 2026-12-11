// Authenticated localhost transport; never accepts wallet signatures or private keys.
import {createServer} from 'node:http';
import {randomBytes,timingSafeEqual} from 'node:crypto';
import {readFile,realpath,mkdir} from 'node:fs/promises';
import {resolve,extname,sep,dirname,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createDeploymentReadiness} from './deployment-readiness.mjs';
import {createCycleConfiguration} from './cycle-configuration.mjs';
import {createPublicationBridge} from './publication-bridge-server.mjs';
import {checkLargeRehearsal} from './check-large-rehearsal.mjs';
import {REHEARSAL} from './build-large-rehearsal.mjs';
import {buildBootstrapDashboard} from './cycle-dashboard.mjs';
import {createSetupController} from './setup-controller.mjs';
import {createDeploymentController} from './deployment-controller.mjs';
export function createDeploymentBridge({plan,pkg,wasm,journalPath,assets,token=randomBytes(32).toString('hex'),...options}){
 if(!/^[a-f0-9]{64}$/.test(token))throw Error('Invalid session token.');
 if(resolve(journalPath)===resolve(assets)||resolve(journalPath).startsWith(resolve(assets)+sep))throw Error('Journal must be outside served assets.');
 const deployment=createDeploymentController({plan,pkg,wasm,journalPath,...options});
 const setup=createSetupController({plan,journalPath:journalPath+'.setup.jsonl',getContract:async()=>{const s=await deployment('/api/status',{});return s.history.completed?s.history.deployedAddress:null;},...(options.read?{read:options.read}:{}),...(options.setupCheck?{check:options.setupCheck}:{})});
 const readiness=createDeploymentReadiness({plan,pkg,wasm,...(options.read?{read:options.read}:{})});
 const childBridges=[];
 const configuration=createCycleConfiguration({plan,pkg,wasm,path:journalPath+'.cycle.json',getReady:async()=>{const s=await setup('/status',{});return s.available&&s.history.completed===2?s.contract:null;},check:options.setupCheck||(contract=>checkLargeRehearsal(plan,contract,options.read?{read:options.read}:{})),startPublisher:async configured=>{
  const child=createPublicationBridge({manifest:configured.manifest,operatorPackage:configured,expectedCodeHash:REHEARSAL.codeHash,journalPath:journalPath+'.cycle-publication.jsonl',assets});
  const origin=await child.listen();childBridges.push(child);return {url:origin+'/#session='+child.token};
 }});
 const api=async(path,body)=>{
  if(path==='/api/readiness')return readiness();
  if(path==='/api/dashboard')return buildBootstrapDashboard(plan,await deployment('/api/status',{}),await setup('/status',{}),await configuration('/status',{}));
  if(path.startsWith('/api/cycle/'))return configuration(path.slice('/api/cycle'.length),body);
  return path.startsWith('/api/setup/')?setup(path.slice('/api/setup'.length),body):deployment(path,body);
 };
 let origin,locked=false;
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
        const exclusive=!['/api/dashboard','/api/status','/api/setup/status','/api/cycle/status','/api/cycle/source'].includes(path);
        if(exclusive&&locked)return respond(409,{error:'Another operation is in progress.'});
        if(exclusive)locked=true;
        try{
          let bytes='';for await(const chunk of req){bytes+=chunk;if(Buffer.byteLength(bytes)>4096)throw Error('Request too large.');}
          const body=JSON.parse(bytes);if(!body||Array.isArray(body)||typeof body!=='object'||Object.keys(body).some(k=>!['ticket','nonce','txHash','reviewSha256','acknowledgeTestOnly','opens','deadline','page','search','estimateMode','acknowledgeHistorical'].includes(k)))throw Error('Unexpected request fields.');
          return respond(200,await api(path,body));
        }finally{if(exclusive)locked=false;}
      }
      if(req.method!=='GET'||!assets)return respond(404,{error:'Not found.'});
      const root=await realpath(assets),relative=path==='/'?'deployment-devnet.html':decodeURIComponent(path).slice(1);
      if(!['deployment-devnet.html'].includes(relative)&&!relative.startsWith('assets/'))return respond(404,{error:'Not found.'});
      const file=await realpath(resolve(root,relative));
      if(!file.startsWith(root+sep))return respond(403,{error:'Invalid asset path.'});
      const content=await readFile(file),type={'.html':'text/html','.js':'text/javascript','.css':'text/css','.woff2':'font/woff2','.png':'image/png','.svg':'image/svg+xml'}[extname(file)]||'application/octet-stream';
      res.writeHead(200,{'Content-Type':type});res.end(content);
    }catch(e){if(!res.headersSent)respond(400,{error:e.message});else res.end();}
  });
  server.on('close',()=>{for(const child of childBridges)child.server.close();});
  return {server,token,async listen(port=0){
    await new Promise((ok,no)=>{server.once('error',no);server.listen(port,'127.0.0.1',ok);});
    origin='http://127.0.0.1:'+server.address().port;return origin;
  }};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const [folder,journalPath='publisher-runtime/large-deployment.jsonl',assets='dist-publisher',port='4319']=process.argv.slice(2);
 if(!folder||!/^\d+$/.test(port)||Number(port)>65535)throw Error('Usage: node scripts/deployment-bridge-server.mjs SETUP_FOLDER [JOURNAL] [ASSETS] [PORT]');
 const plan=JSON.parse(await readFile(join(folder,'setup-plan.json'),'utf8'));
 const pkg=JSON.parse(await readFile(join(folder,'operator-review.json'),'utf8'));
 const wasm=await readFile(join(folder,'pittz-claims-weekly-devnet.wasm'));
 await mkdir(dirname(resolve(journalPath)),{recursive:true});
 const bridge=createDeploymentBridge({plan,pkg,wasm,journalPath:resolve(journalPath),assets:resolve(assets)});
 const origin=await bridge.listen(Number(port));
 console.log('Open locally (keep this session URL private): '+origin+'/#session='+bridge.token);
}
