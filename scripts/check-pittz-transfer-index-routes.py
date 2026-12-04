import importlib.util,json,hashlib
from pathlib import Path
from urllib.parse import urlencode
s=importlib.util.spec_from_file_location('c',str(Path(__file__).with_name('collect-pittz-evidence.py')));m=importlib.util.module_from_spec(s);s.loader.exec_module(m)
import argparse
parser=argparse.ArgumentParser(description='Cross-check collection and token-filter transfer index counts; not independent chain completeness.')
parser.add_argument('boundary');parser.add_argument('output');args=parser.parse_args()
ws=importlib.util.spec_from_file_location('w',Path(__file__).with_name('resolve-pittz-window.py'));wm=importlib.util.module_from_spec(ws);ws.loader.exec_module(wm)
w=wm.verify(args.boundary);c=m.Collector(args.output,w['startMs']//1000,w['cutoffMs']//1000);out={}
c.report['sourceWindowSha256']=hashlib.sha256((Path(args.boundary)/'window.json').read_bytes()).hexdigest()
try:
 for collection in c.specs:
  values={}
  for scope in ('all-time','window'):
   filters={} if scope=='all-time' else {'after':c.start-1,'before':c.cutoff+1}
   for route in ('token-filter','collection-route'):
    path='/transfers/count' if route=='token-filter' else f'/collections/{collection}/transfers/count'
    params={**filters,**({'token':collection} if route=='token-filter' else {})}
    url=m.API+path+('?' + urlencode(params) if params else '')
    v=c.get(f'{collection}-{scope}-{route}.json',url);m.valid_count(v);values[scope+'-'+route]=v
  out[collection]=values
  if values['all-time-token-filter']<1 or values['all-time-token-filter']!=values['all-time-collection-route'] or values['window-token-filter']!=values['window-collection-route']:raise ValueError('Transfer index route control disagreement')
  c.report['collections']=out;c.save_manifest();print(collection,values,flush=True)
 c.report['status']='route-filters-agree-not-independent-chain-completeness'
finally:
 c.report['files']=[{'path':str(p.relative_to(c.root)),'bytes':p.stat().st_size,'sha256':hashlib.sha256(p.read_bytes()).hexdigest()} for p in sorted(c.root.rglob('*')) if p.is_file() and p.name not in ('capture.json','capture.json.tmp')];c.save_manifest()
