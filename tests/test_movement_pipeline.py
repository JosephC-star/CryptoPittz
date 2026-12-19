"""Synthetic RPC/index integration through the complete 6705-NFT review, no network."""
import base64,copy,hashlib,importlib.util,json,subprocess,tempfile,unittest
from pathlib import Path
from urllib.parse import urlparse,parse_qs
import test_pittz_ownership as ownership_tests
from test_pittz_movements import hits
s=importlib.util.spec_from_file_location('coverage_pipeline',Path(__file__).parents[1]/'scripts/review-pittz-source-coverage.py');p=importlib.util.module_from_spec(s);s.loader.exec_module(p)
a=p.m.helper('pittz-movement-adapter.py');mc=p.m.helper('collect-pittz-movement-events.py');mw=p.m.helper('pittz-movement-window.py')
START=1796207093400;END=START+172800000
A='erd1knju80ynx2vst4uasev5t4wths8nppqj8vhzlmvcan9h5hvtvr6qpjljpt';B='erd1ffn92ph5qs7r22tss8pv3m56z8tlcg2rqa7sdc66rhnsq5c6j8gs6fr8an';OOX='erd1qqqqqqqqqqqqqpgqwp73w2a9eyzs64eltupuz3y3hv798vlv899qrjnflg'
D=lambda value:json.dumps(value).encode()
H=lambda path:hashlib.sha256(Path(path).read_bytes()).hexdigest()

class PipelineTests(unittest.TestCase):
 def fixture(self,root):
  ownership=root/'ownership';ownership_tests.WholeCaptureTests().run_capture(ownership)
  capture=json.loads((ownership/'capture.json').read_text());endblocks={}
  for shard in range(3):
   for name,ms in [('block',END),('execution-confirmation',END+600)]:
    path=ownership/f'network/shard-{shard}-{name}.json';r=json.loads(path.read_text());r['data']['block'].update(timestampMs=ms,timestamp=ms//1000);path.write_bytes(D(r))
   endblocks[shard]=json.loads((ownership/f'network/shard-{shard}-block.json').read_text())['data']['block']
  for source in capture['sources']:
   body=(ownership/source['path']).read_bytes();source.update(bytes=len(body),sha256=hashlib.sha256(body).hexdigest())
  capture['files']=[{'path':str(path.relative_to(ownership)),'bytes':path.stat().st_size,'sha256':H(path)} for path in sorted(ownership.rglob('*')) if path.is_file() and path.name!='capture.json'];(ownership/'capture.json').write_bytes(D(capture))
  recovery=root/'recovery';recovery.mkdir();(recovery/'recovery.json').write_bytes(D({'mode':'targeted-pittz-ownership-recovery','sourceCaptureManifestSha256':H(ownership/'capture.json'),'publicationReady':False,'eligibilityVerified':False,'sources':[]}))
  cutoff=root/'cutoff';window=cutoff/'window';window.mkdir(parents=True);w={'status':'proposal-time-brackets-retained-review-required','sourceManifestSha256':H(ownership/'capture.json'),'startMs':START,'cutoffMs':END,'publicationReady':False,'eligibilityVerified':False,'continuousOwnershipVerified':False,'sources':[],'boundaries':{}}
  starts={}
  for shard in range(3):
   w['boundaries'][str(shard)]={}
   for name,nonce,ms in [('start',20,START),('cutoff',80,END)]:
    left=copy.deepcopy(endblocks[shard]);left.update(nonce=nonce,timestampMs=ms,timestamp=ms//1000)
    if name=='start':left['hash']=str(shard+4)*64
    right={'chainID':'1','shard':shard,'nonce':nonce+1,'hash':str(shard+7)*64,'prevBlockHash':left['hash'],'timestampMs':ms+600,'timestamp':(ms+600)//1000,'executionResults':[{'headerHash':left['hash'],'headerNonce':nonce,'rootHash':('c' if name=='start' else 'b')*64}]}
    for block in (left,right):
     path=f'shard-{shard}-{name}-{block["nonce"]}.json';body=D({'code':'successful','data':{'block':block}});(window/path).write_bytes(body);w['sources'].append({'path':path,'url':p.m.base.GATEWAY+f'/block/{shard}/by-nonce/{block["nonce"]}','httpStatus':200,'bytes':len(body),'sha256':hashlib.sha256(body).hexdigest()})
    target={**left,'executionRootHash':('c' if name=='start' else 'b')*64};w['boundaries'][str(shard)][name]={'targetMs':ms,'atOrBefore':target,'firstAfter':right,'distanceBeforeMs':0,'distanceAfterMs':600}
    if name=='start':starts[shard]=target
  (window/'window.json').write_bytes(D(w))
  inventory=[x for c in p.m.base.SPECS for x in json.loads((ownership/f'inventory/{c}-observations.json').read_text())]
  tokenmaps={}
  for source in capture['sources']:
   if '/esdt?blockNonce=80' in source['url']:
    owner=source['url'].split('/address/')[1].split('/')[0];tokenmaps[owner]=json.loads((ownership/source['path']).read_text())['data']['esdts']
  startmaps=copy.deepcopy(tokenmaps);identifier=next(x['identifier'] for x in inventory if x['collection']=='PITTZ-1a4c2d' and x['nonce']==1);startmaps[A][identifier]=startmaps[B].pop(identifier)
  def rpc(url):
   parsed=urlparse(url);nonce=int(parse_qs(parsed.query)['blockNonce'][0]);parts=parsed.path.split('/');owner=parts[2]
   if nonce==999999999999:return b'{"code":"internal_issue","error":"missing header nonce"}',500
   shard=p.m.shard_for(owner);block=starts[shard] if nonce==20 else {**endblocks[shard],'executionRootHash':'b'*64};info={'nonce':nonce,'hash':block['hash'],'rootHash':block['executionRootHash']};tokens=startmaps[owner] if nonce==20 else tokenmaps[owner]
   if parts[3]=='esdt':data={'blockInfo':info,'esdts':tokens}
   else:
    collection=parts[4];n=int(parts[6]);row=next(x for x in inventory if x['collection']==collection and x['nonce']==n);token=copy.deepcopy(tokens[row['identifier']]);token['tokenIdentifier']=collection;data={'blockInfo':info,'tokenData':token}
   return D({'code':'successful','data':data}),200
  history=root/'history';history.mkdir();p.h.run(history/'holdings',ownership,recovery,window,request=rpc);p.h.run(cutoff/'cutoff-holdings',ownership,recovery,window,request=rpc,boundary_name='cutoff',reuse_equal_roots=True)
  raw=hits(A,B,START+3000,START+2000,tag='incoming')+hits(A,OOX,START+5000,START+4000,tag='out',tokens=[('PITTZ-1a4c2d',3)])+hits(OOX,A,END-1,END-1000,tag='back',tokens=[('PITTZ-1a4c2d',3)])
  # A positive Vice control is outside the actual window.
  vice=hits(A,B,START-10000,START-11000,tag='vice-control',tokens=[('PITTZVICE-c3ec94',1)])
  def index(q):
   filters=q['query']['bool']['filter'];topic=filters[0]['term']['topics'];rows=[x for x in raw+vice if topic in x['_source']['topics']]
   for f in filters[1:]:
    if 'range' in f:
     bounds=f['range']['timestamp'];rows=[x for x in rows if int(bounds['gte'])<=x['_source']['timestamp']<=int(bounds['lte'])]
    if 'bool' in f:
     parent=f['bool']['should'][0]['term']['txHash'];rows=[x for x in rows if parent in (x['_source']['txHash'],x['_source'].get('originalTxHash'))]
   rows.sort(key=lambda x:(x['_source']['timestampMs'],x['_source']['shardID'],x['_source']['txOrder'],x['_source']['order']));total=len(rows);offset=q.get('from',0);rows=rows[offset:offset+q['size']]
   return D({'timed_out':False,'_shards':{'total':1,'successful':1,'failed':0},'hits':{'total':{'value':total,'relation':'eq'},'hits':rows}}),200
  events=root/'events';mc.capture(events,START,END,index)
  source_events={x['_source']['txHash']:x['_source'] for x in raw if not x['_source'].get('originalTxHash')}
  def api(url):
   parsed=urlparse(url);params=parse_qs(parsed.query)
   if parsed.path.startswith('/transactions/'):
    tx=parsed.path.split('/')[2];r=source_events[tx];log={'identifier':r['identifier'],'address':r['address'],'topics':[base64.b64encode(bytes.fromhex(t)).decode() for t in r['topics']]}
    return D({'txHash':tx,'timestamp':r['timestamp'],'timestampMs':r['timestampMs'],'status':'fail','results':[],'logs':{'events':[log]}}),{},200
   records=[{'txHash':tx,'timestamp':r['timestamp']} for tx,r in source_events.items()] if params['token'][0]=='PITTZ-1a4c2d' else []
   return D(len(records) if parsed.path.endswith('/count') else records[int(params['from'][0]):int(params['from'][0])+100]),{},200
  transfer=p.m.base.Collector(history/'transfer-index',START//1000,END//1000,request=api);cache={}
  for c in p.m.base.SPECS:transfer.report['collections'][c]=transfer.transfers(c,cache)
  transfer.report['files']=[{'path':str(path.relative_to(transfer.root)),'bytes':path.stat().st_size,'sha256':H(path)} for path in sorted(transfer.root.rglob('*')) if path.is_file() and path.name!='capture.json'];transfer.save_manifest()
  oox=root/'oox';xoxno=root/'xoxno'
  for name,path,views,contract in [('OOX',oox,['getAuctionsByCollection'],OOX),('XOXNO',xoxno,['getTokenItemsForSale','getTokenItemsForSaleCount','getAuctionsForTicker','getFullAuctionsForTicker'],'erd1qqqqqqqqqqqqqpgq6wegs2xkypfpync8mn2sa5cmpqjlvrhwz5nqgepyg8')]:
   path.mkdir();manifest={'sourceCaptureManifestSha256':H(ownership/'capture.json'),'publicationReady':False,'eligibilityVerified':False,'sources':[]};info={'nonce':80,'hash':endblocks[2]['hash'],'rootHash':'b'*64}
   jobs=[]
   for c in p.m.base.SPECS:
    for view in views:
     fn=c+'-query.json' if name=='OOX' else c+'.json' if view=='getTokenItemsForSale' else c+'-'+view+'.json';values=[] if view in ('getAuctionsByCollection','getTokenItemsForSale') else [''];jobs.append((fn,80,{'scAddress':contract,'funcName':view,'args':[c.encode().hex()]},{'code':'successful','data':{'blockInfo':info,'data':{'returnCode':'ok','returnData':values}}},200))
   jobs += [('invalid-block.json',999999999999,{'scAddress':contract,'funcName':views[0],'args':['PITTZ-1a4c2d'.encode().hex()]},{'code':'internal_issue','error':'missing header nonce'},400),('contract-account.json',80,None,{'code':'successful','data':{'blockInfo':info,'account':{'address':contract,'codeHash':base64.b64encode(bytes(32)).decode()}}},200)]
   for fn,nonce,request,response,status in jobs:
    body=D(response);(path/fn).write_bytes(body);manifest['sources'].append({'path':fn,'url':p.m.base.GATEWAY+(f'/address/{contract}' if request is None else '/vm-values/query')+f'?blockNonce={nonce}','method':'GET' if request is None else 'POST','readOnly':True,'request':request,'httpStatus':status,'bytes':len(body),'sha256':hashlib.sha256(body).hexdigest()})
   (path/'query-capture.json').write_bytes(D(manifest))
  ctx=mw.context(events,history/'transfer-index',inventory,window);anchors=root/'anchors';mw.capture_anchors(anchors,ctx,inventory,rpc)
  return ownership,recovery,history,cutoff,oox,xoxno,events,anchors
 def test_complete_nonempty_source_pipeline_and_anchor_tamper(self):
  with tempfile.TemporaryDirectory() as d:
   args=self.fixture(Path(d));report=p.review(*args[:6],movement_events=args[6],movement_anchors=args[7]);evidence,inventory=p.v1_evidence(report)
   self.assertEqual(report['movementReview']['touchedNFTs'],2);self.assertEqual(sum(bool(n['events']) for n in evidence['nfts']),2)
   root=Path(d);(root/'evidence.json').write_bytes(D(evidence));(root/'inventory.json').write_bytes(D(inventory));(root/'scenario.json').write_bytes(D({'schemaVersion':1,'mode':'read-only-allocation-scenario','budgetAtomic':'50000000','units':'illustrative-six-decimal-atoms'}))
   r=subprocess.run(['node',str(Path(__file__).parents[1]/'scripts/build-allocation-review.mjs'),str(root/'evidence.json'),str(root/'inventory.json'),str(root/'scenario.json')],capture_output=True,text=True);self.assertEqual(r.returncode,0,r.stderr);allocation=json.loads(r.stdout);self.assertEqual(allocation['counts'],{'Held under 48 hours':2,'Eligible':6703});self.assertEqual(allocation['totals']['walletTotalAtomic'],'50000000');self.assertFalse(allocation['publicationReady'])
   anchor=args[7]/'anchor-0000.json';anchor.write_bytes(anchor.read_bytes()+b' ')
   with self.assertRaises(ValueError):p.review(*args[:6],movement_events=args[6],movement_anchors=args[7])
