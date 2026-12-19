import json,importlib.util,hashlib
from pathlib import Path
s=importlib.util.spec_from_file_location('window',str(Path(__file__).with_name('resolve-pittz-window.py')));m=importlib.util.module_from_spec(s);s.loader.exec_module(m)
import argparse
parser=argparse.ArgumentParser(description='Read one historical NFT per shard; samples do not prove collection continuity.')
parser.add_argument('window');parser.add_argument('ownership');parser.add_argument('directory');args=parser.parse_args()
w=m.verify(args.window); rows=[]
m.ownership.base.verify_capture(args.ownership, expected_mode='pittz-block-pinned-ownership-capture')
if hashlib.sha256((Path(args.ownership)/'capture.json').read_bytes()).hexdigest()!=w['sourceManifestSha256']:
 raise ValueError('Ownership source does not match retained window')
for c in m.ownership.base.SPECS:rows+=json.load(open(str(Path(args.ownership)/f'inventory/{c}-observations.json')))
root=Path(args.directory);root.mkdir(parents=True,exist_ok=False)
report={'mode':'historical-start-nft-capability-samples','publicationReady':False,'eligibilityVerified':False,'continuousOwnershipVerified':False,'sourceWindowSha256':hashlib.sha256((Path(args.window)/'window.json').read_bytes()).hexdigest(),'samples':[]}
for shard,bounds in w['boundaries'].items():
 row=next(r for r in rows if m.ownership.shard_for(r['observedOwner'])==int(shard) and m.ownership.address_bytes(r['observedOwner'])[:8]!=bytes(8))
 block=bounds['start']['atOrBefore'];item={'shard':int(shard),'identifier':row['identifier'],'owner':row['observedOwner'],'sources':[]};report['samples'].append(item)
 for label,nonce in [('start',block['nonce']),('invalid',999999999999)]:
  url=m.ownership.base.GATEWAY+f'/address/{row["observedOwner"]}/nft/{row["collection"]}/nonce/{row["nonce"]}?blockNonce={nonce}'
  body,status=m.ownership.probe.fetch(url);name=f'shard-{shard}-{label}.json';(root/name).write_bytes(body);r=json.loads(body)
  item['sources'].append({'path':name,'url':url,'httpStatus':status,'bytes':len(body),'sha256':hashlib.sha256(body).hexdigest()})
  if label=='start':
   info=r.get('data',{}).get('blockInfo',{});item['blockRootMatched']=status==200 and info.get('nonce')==nonce and info.get('hash')==block['hash'] and info.get('rootHash')==block['executionRootHash']
   try:m.ownership.verify_nft(r,block,row);item['sampleOwnerMatched']=True
   except ValueError as e:item['sampleOwnerMatched']=False;item['sampleError']=str(e)
  else:item['invalidSelectorRejected']=status!=200 and 'nonce' in str(r.get('error','')).lower()
 (root/'probe.json').write_text(json.dumps(report,indent=2)+'\n');print(item,flush=True)
