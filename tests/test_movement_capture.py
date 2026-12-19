import hashlib,importlib.util,json,tempfile,unittest
from pathlib import Path
from unittest.mock import patch
s=importlib.util.spec_from_file_location('c',Path(__file__).parents[1]/'scripts/collect-pittz-movement-events.py');c=importlib.util.module_from_spec(s);s.loader.exec_module(c)
START=1796207093400;END=START+172800000
class CaptureTests(unittest.TestCase):
 def request(self,q,wrong_count=False,duplicate=False):
  filters=q['query']['bool']['filter'];topic=filters[0]['term']['topics'];known=topic in [x.encode().hex() for x in c.e.wmod.ownership.base.SPECS];size=q['size'];rows=[]
  if known:
   for i in range(3):
    tx=hashlib.sha256(str(i).encode()).hexdigest();rows.append({'_id':f'{tx}-1-0','_source':{'topics':[topic],'timestamp':(START+1000)//1000,'timestampMs':START+1000,'txHash':tx,'originalTxHash':'a'*64,'shardID':1,'txOrder':i,'order':0}})
  total=len(rows);offset=q.get('from',0)
  if duplicate and offset==2 and rows:batch=[rows[0]]
  else:batch=rows[offset:offset+size]
  if wrong_count and size==0:total+=1
  return json.dumps({'timed_out':False,'_shards':{'total':1,'successful':1,'failed':0},'hits':{'total':{'value':total,'relation':'eq'},'hits':batch}}).encode(),200
 def test_multiple_pages_empty_tail_and_offline_replay(self):
  with tempfile.TemporaryDirectory() as d,patch.object(c,'PAGE',2):
   path=Path(d)/'capture';r=c.capture(path,START,END,self.request);self.assertEqual(r['status'],'event-pages-and-parent-phases-retained');self.assertEqual(len(r['collections']['PITTZ-1a4c2d']['windowRows']),3)
   c.review(path)
 def test_changed_counts_or_duplicate_pages_never_become_complete(self):
  for mode in ('wrong_count','duplicate'):
   with tempfile.TemporaryDirectory() as d,patch.object(c,'PAGE',2):
    path=Path(d)/'capture'
    with self.assertRaises(ValueError):c.capture(path,START,END,lambda q:self.request(q,**{mode:True}))
    self.assertEqual(json.loads((path/'movements.json').read_text())['status'],'incomplete')
 def test_retained_raw_tampering_blocks_offline_review(self):
  with tempfile.TemporaryDirectory() as d:
   path=Path(d)/'capture';c.capture(path,START,END,self.request);p=path/'negative-topic.json';p.write_bytes(p.read_bytes()+b' ')
   with self.assertRaises(ValueError):c.review(path)
