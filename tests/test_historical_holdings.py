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
