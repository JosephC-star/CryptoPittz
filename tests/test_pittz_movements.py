import copy,hashlib,importlib.util,unittest,json,tempfile
from pathlib import Path
s=importlib.util.spec_from_file_location('a',Path(__file__).parents[1]/'scripts/pittz-movement-adapter.py');a=importlib.util.module_from_spec(s);s.loader.exec_module(a)
A='erd1xnw82n5cdpzt3lu9yvu9urhvwfrhkcna9hhl5fc4pap4elc5hkcs85uavh';B='erd1pdw067lnt8vgp2fugc05p4yx9f2k2q9ef65p4qup8y3m6k7ndcmst8l0m6';OOX='erd1qqqqqqqqqqqqqpgqwp73w2a9eyzs64eltupuz3y3hv798vlv899qrjnflg'
START=1796207093400;END=START+172800000;KEY=('PITTZ-1a4c2d',1)
INV=[{'collection':KEY[0],'nonce':1,'rank':10,'identifier':'PITTZ-1a4c2d-01','observedOwner':A}]
def hits(sender,receiver,arrival,departure=None,tag='one',tokens=None):
 root=hashlib.sha256(tag.encode()).hexdigest();tokens=tokens or [KEY];topics=[]
 for c,n in tokens:topics += [c.encode().hex(),n.to_bytes(max(1,(n.bit_length()+7)//8),'big').hex(),'01']
 topics += [a.m.address_bytes(receiver).hex()];kind='MultiESDTNFTTransfer' if len(tokens)>1 else 'ESDTNFTTransfer';ss,ds=a.m.shard_for(sender),a.m.shard_for(receiver)
 def event(tx,shard,ms,parent=None):
  row={'identifier':kind,'address':sender,'topics':topics,'timestampMs':ms,'timestamp':ms//1000,'shardID':shard,'txOrder':0,'order':0,'txHash':tx}
  if parent:row['originalTxHash']=parent
  return {'_id':f'{tx}-{shard}-0','_source':row}
 if ss==ds:return [event(root,ss,arrival)]
 return [event(root,ss,arrival if departure is None else departure),event(hashlib.sha256((tag+'credit').encode()).hexdigest(),ds,arrival,root)]
def movements(raw,inventory=INV):return a.pair(a.decode(raw,inventory)[0])
class MovementTests(unittest.TestCase):
 def test_receiver_checksum_roundtrip(self):
  for w in (A,B,OOX):self.assertEqual(a.address(a.m.address_bytes(w)),w)
 def test_cross_shard_phases_are_one_transfer(self):
  r=movements(hits(A,OOX,START+2000,START+1000));self.assertEqual(len(r),1);self.assertEqual((r[0]['departureMs'],r[0]['arrivalMs']),(START+1000,START+2000))
 def test_only_identical_event_ids_deduplicate(self):
  raw=hits(A,OOX,START+2000);self.assertEqual(len(movements(raw+copy.deepcopy(raw))),1);bad=copy.deepcopy(raw[0]);bad['_source']['address']=B
  with self.assertRaises(ValueError):movements(raw+[bad])
 def test_missing_credit_blocks(self):
  with self.assertRaises(ValueError):movements(hits(A,OOX,START+2000)[:1])
 def test_ambiguous_repeated_parent_phase_blocks(self):
  raw=hits(A,OOX,START+2000);extra=copy.deepcopy(raw[1]);tx=hashlib.sha256(b'extra').hexdigest();extra['_source']['txHash']=tx;extra['_id']=f"{tx}-{extra['_source']['shardID']}-0"
  with self.assertRaises(ValueError):movements(raw+[extra])
 def test_multi_transfer_two_collections(self):
  inv=INV+[{'collection':'PITTZVICE-c3ec94','nonce':2,'rank':10,'identifier':'PITTZVICE-c3ec94-02','observedOwner':A}]
  self.assertEqual(len(movements(hits(A,OOX,START+2000,tokens=[KEY,('PITTZVICE-c3ec94',2)]),inv)),2)
 def test_non_unit_unknown_or_duplicate_nfts_block(self):
  for topics in [[KEY[0].encode().hex(),'01','02'],[KEY[0].encode().hex(),'02','01'],[KEY[0].encode().hex(),'01','01']*2]:
   raw=hits(A,OOX,START+2000);raw[0]['_source']['topics']=topics+[a.m.address_bytes(OOX).hex()]
   with self.assertRaises(ValueError):movements(raw)
 def test_no_inferred_time_order_or_sender(self):
  for field in ('timestampMs','txOrder','order','address'):
   raw=hits(A,OOX,START+2000);del raw[0]['_source'][field]
   with self.assertRaises((ValueError,TypeError)):movements(raw)
 def test_away_and_back_remains_two_changes(self):
  r=a.reconcile(movements(hits(A,OOX,START+2000,tag='out')+hits(OOX,A,END-1,tag='back')),INV,{KEY:A},{KEY:A},START,END)
  self.assertEqual(len(r[0]['events']),2);self.assertEqual(r[0]['events'][-1]['timestamp'],END-1)
 def test_start_anchor_includes_start_and_cutoff_transfer_is_included(self):
  raw=hits(A,OOX,START,tag='start')+hits(OOX,A,END,tag='end');r=a.reconcile(movements(raw),INV,{KEY:OOX},{KEY:A},START,END)
  self.assertEqual(len(r[0]['events']),1);self.assertEqual(r[0]['anchor']['wallet'],OOX)
 def test_after_cutoff_preserves_owner(self):
  self.assertEqual(a.reconcile(movements(hits(A,OOX,END+1)),INV,{KEY:A},{KEY:A},START,END)[0]['events'],[])
 def test_in_flight_boundaries_block(self):
  for t in (START,END):
   with self.assertRaisesRegex(ValueError,'in flight'):a.reconcile(movements(hits(A,OOX,t+1,t-1)),INV,{KEY:A},{KEY:OOX},START,END)
 def test_endpoint_owner_mismatch_blocks(self):
  move=movements(hits(A,OOX,START+2000))
  for old,new in ((OOX,OOX),(A,A)):
   with self.assertRaises(ValueError):a.reconcile(move,INV,{KEY:old},{KEY:new},START,END)
 def test_unrelated_shard_blocks(self):
  raw=hits(A,OOX,START+2000);r=raw[0]['_source'];r['shardID']=({0,1,2}-{a.m.shard_for(A),a.m.shard_for(OOX)}).pop();raw[0]['_id']=f"{r['txHash']}-{r['shardID']}-0"
  with self.assertRaises(ValueError):movements(raw)
 def test_reverse_start_is_only_a_candidate(self):
  move=movements(hits(A,OOX,START+2000));self.assertEqual(a.reverse_start(move,{KEY:OOX},START,END)[KEY],A)
  with self.assertRaises(ValueError):a.reverse_start(move,{KEY:A},START,END)
 def test_unknown_lifecycle_event_blocks(self):
  raw=hits(A,OOX,START+2000);raw[0]['_source']['identifier']='ESDTNFTBurn'
  with self.assertRaisesRegex(ValueError,'Unsupported'):movements(raw)

class AnchorTests(unittest.TestCase):
 def fixture(self):
  s=importlib.util.spec_from_file_location('w',Path(__file__).parents[1]/'scripts/pittz-movement-window.py');w=importlib.util.module_from_spec(s);s.loader.exec_module(w)
  ctx={'bindings':{'events':'a'*64,'transfers':'b'*64,'window':'c'*64},'touched':{KEY},'startOwners':{KEY:A},'window':{'boundaries':{str(a.m.shard_for(A)):{'start':{'atOrBefore':{'nonce':10,'hash':'a'*64,'executionRootHash':'b'*64}}}}}}
  response={'code':'successful','data':{'blockInfo':{'nonce':10,'hash':'a'*64,'rootHash':'b'*64},'tokenData':{'tokenIdentifier':KEY[0],'nonce':1,'balance':'1','attributes':'dGFnczpSYW5rLTEw'}}}
  return w,ctx,response
 def test_pinned_start_anchor_and_source_binding(self):
  w,ctx,response=self.fixture()
  with tempfile.TemporaryDirectory() as d:
   path=Path(d)/'anchors';w.capture_anchors(path,ctx,INV,lambda url:(json.dumps(response).encode(),200));w.verify_anchors(path,ctx,INV)
   bad=copy.deepcopy(ctx);bad['bindings']['events']='0'*64
   with self.assertRaises(ValueError):w.verify_anchors(path,bad,INV)
 def test_wrong_root_never_completes_anchor_capture(self):
  w,ctx,response=self.fixture();response['data']['blockInfo']['rootHash']='0'*64
  with tempfile.TemporaryDirectory() as d:
   path=Path(d)/'anchors';r=w.capture_anchors(path,ctx,INV,lambda url:(json.dumps(response).encode(),200));self.assertEqual(r['status'],'incomplete')
   with self.assertRaises(ValueError):w.verify_anchors(path,ctx,INV)
 def test_self_transfer_preserves_owner_and_normalized_state(self):
  rows=a.reconcile(movements(hits(A,A,START+2000)),INV,{KEY:A},{KEY:A},START,END)
  self.assertEqual(rows[0]['events'][0]['before'],rows[0]['events'][0]['after'])
