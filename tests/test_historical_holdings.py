import copy
import importlib.util
import unittest
from pathlib import Path
s=importlib.util.spec_from_file_location('holdings',Path(__file__).parents[1]/'scripts/check-pittz-historical-holdings.py')
m=importlib.util.module_from_spec(s);s.loader.exec_module(m)
class HistoricalHoldingsTests(unittest.TestCase):
 def setUp(self):
  self.row={'identifier':'PITTZ-1a4c2d-01','collection':'PITTZ-1a4c2d','nonce':1,'rank':10,'observedOwner':'erd1xnw82n5cdpzt3lu9yvu9urhvwfrhkcna9hhl5fc4pap4elc5hkcs85uavh'}
  self.block={'nonce':10,'hash':'a'*64,'executionRootHash':'b'*64}
  self.response={'code':'successful','data':{'blockInfo':{'nonce':10,'hash':'a'*64,'rootHash':'b'*64},'esdts':{self.row['identifier']:{'tokenIdentifier':self.row['identifier'],'nonce':1,'balance':'1','attributes':'dGFnczpSYW5rLTEw'}}}}
 def test_matching_holding_is_observation_only(self):
  self.assertEqual(m.check_response(self.response,self.block,[self.row]),[{'identifier':self.row['identifier'],'status':'same-owner-observed'}])
 def test_absence_requires_confirmed_block(self):
  self.response['data']['esdts']={}
  self.assertEqual(m.check_response(self.response,self.block,[self.row])[0]['status'],'absent-from-candidate-wallet')
  self.response['data']['blockInfo']['rootHash']='c'*64
  with self.assertRaises(ValueError):m.check_response(self.response,self.block,[self.row])
 def test_malformed_map_not_treated_as_absence(self):
  self.response['data']['esdts']=None
  with self.assertRaises(ValueError):m.check_response(self.response,self.block,[self.row])
 def test_bad_rank_or_balance_is_unresolved(self):
  for k,v in [('attributes','bad'),('balance','0'),('nonce',2)]:
   r=copy.deepcopy(self.response);r['data']['esdts'][self.row['identifier']][k]=v
   with self.assertRaises(ValueError):m.check_response(r,self.block,[self.row])
 def test_point_schema_checked(self):
  t=self.response['data'].pop('esdts')[self.row['identifier']];t['tokenIdentifier']=self.row['collection'];self.response['data']['tokenData']=t
  self.assertEqual(m.check_response(self.response,self.block,[self.row],True)[0]['status'],'same-owner-observed')
  t['nonce']=2
  with self.assertRaises(ValueError):m.check_response(self.response,self.block,[self.row],True)

class ResumeTests(unittest.TestCase):
 def setup_sources(self, root):
  import json,types
  owners=['erd1knju80ynx2vst4uasev5t4wths8nppqj8vhzlmvcan9h5hvtvr6qpjljpt','erd1ffn92ph5qs7r22tss8pv3m56z8tlcg2rqa7sdc66rhnsq5c6j8gs6fr8an','erd1dej9vun846hsprqky9q3j6g5vky7vckdqkgsha3vxhka7xulhslqhjlfwa']
  source=root/'source';(source/'inventory').mkdir(parents=True)
  recovery=root/'recovery';recovery.mkdir();boundary=root/'window';boundary.mkdir()
  (source/'capture.json').write_text('{}');(recovery/'recovery.json').write_text('{}');(boundary/'window.json').write_text('{}')
  for j,c in enumerate(m.m.base.SPECS):
   rows=[{'identifier':f'{c}-{i+1:02x}','collection':c,'nonce':i+1,'rank':10,'observedOwner':owner} for i,owner in enumerate(owners if j==0 else [])]
   (source/f'inventory/{c}-observations.json').write_text(json.dumps(rows))
  w={'startMs':1000,'cutoffMs':172801000,'sourceManifestSha256':m.digest(source/'capture.json'),'boundaries':{str(s):{'start':{'atOrBefore':{'nonce':10,'hash':'a'*64,'executionRootHash':'b'*64}}} for s in range(3)}}
  return source,recovery,boundary,w,types.SimpleNamespace(review=lambda *a:{'matchedNFTs':6705,'unresolvedWallets':[]})
 def test_resume_reuses_controls_and_rejects_unbacked_success(self):
  import json,tempfile
  from unittest.mock import patch
  with tempfile.TemporaryDirectory() as d:
   root=Path(d);source,recovery,boundary,w,reviewer=self.setup_sources(root);out=root/'output';calls=[]
   def request(url):calls.append(url);return b'{"code":"internal_issue","error":"missing header nonce"}',500
   with patch.object(m.m,'helper',return_value=reviewer),patch.object(m.window,'verify',return_value=w):
    m.run(out,source,recovery,boundary,limit=0,request=request)
    self.assertEqual(len(calls),3)
    r=json.loads((out/'holdings.json').read_text());r['results']['wallet-0000']={'status':'reviewed','rows':[{'identifier':'fake','status':'same-owner-observed'}]};r['results']['control-0']={'rows':[{'identifier':'fake-control','status':'same-owner-observed'}]};(out/'holdings.json').write_text(json.dumps(r))
    result=m.run(out,source,recovery,boundary,resume=True,limit=0,request=lambda u:self.fail('Retained controls were fetched again'))
    self.assertEqual(result['summary']['sameOwnerObserved'],0)
    r=json.loads((out/'holdings.json').read_text());r['continuousOwnershipVerified']=True;(out/'holdings.json').write_text(json.dumps(r))
    with self.assertRaises(ValueError):m.run(out,source,recovery,boundary,resume=True,limit=0,request=request)
 def test_changed_retained_bytes_block_resume(self):
  import json,tempfile
  from unittest.mock import patch
  with tempfile.TemporaryDirectory() as d:
   root=Path(d);source,recovery,boundary,w,reviewer=self.setup_sources(root);out=root/'output'
   with patch.object(m.m,'helper',return_value=reviewer),patch.object(m.window,'verify',return_value=w):
    m.run(out,source,recovery,boundary,limit=0,request=lambda u:(b'{"error":"missing header nonce"}',500))
    (out/'control-0.json').write_text('{"error":"different nonce error"}')
    with self.assertRaises(ValueError):m.run(out,source,recovery,boundary,resume=True,limit=0,request=lambda u:self.fail('Changed evidence refetched'))

class RootReuseTests(unittest.TestCase):
 def test_unchanged_root_allows_different_header_without_forging_response(self):
  a={'shard':1,'nonce':10,'hash':'a'*64,'executionRootHash':'c'*64}
  b={'shard':1,'nonce':27,'hash':'b'*64,'executionRootHash':'c'*64}
  r=m.equivalent_root_rows(a,b,[{'identifier':'PITTZ-1a4c2d-01'}])
  self.assertEqual(r['sourceBlock']['nonce'],10)
  self.assertEqual(r['targetBlock']['nonce'],27)
  self.assertEqual(r['rows'][0]['status'],'same-owner-observed')
 def test_reuse_rejects_different_shard_root_and_missing_roots(self):
  a={'shard':1,'nonce':10,'hash':'a'*64,'executionRootHash':'c'*64}
  for change in ({'shard':2},{'executionRootHash':'d'*64},{'executionRootHash':''},{'executionRootHash':None}):
   self.assertIsNone(m.equivalent_root_rows(a,{**a,**change},[]))
  del a['executionRootHash']
  self.assertIsNone(m.equivalent_root_rows(a,a,[]))
 def test_ending_state_cannot_be_reused_as_starting_holdings(self):
  with self.assertRaises(ValueError):m.run('unused','unused','unused','unused',reuse_equal_roots=True)
