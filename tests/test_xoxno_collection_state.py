import base64,copy,importlib.util,unittest
from pathlib import Path
s=importlib.util.spec_from_file_location('xoxno',Path(__file__).parents[1]/'scripts/review-xoxno-collection-state.py');m=importlib.util.module_from_spec(s);s.loader.exec_module(m)
def enc(collection,kind=2):
    n=lambda v:v.to_bytes(8,'big');blob=lambda b:len(b).to_bytes(4,'big')+b;big=lambda v:blob(v.to_bytes((v.bit_length()+7)//8,'big'))
    return blob(collection.encode())+n(1)+big(1)+bytes([kind])+blob(b'EGLD')+n(0)+big(1)+b'\x01'+big(1)+n(0)+n(0)+bytes([1])*32+big(0)+bytes(32)+big(100)+big(1000)
def b64(b):return base64.b64encode(b).decode()
class XOXNOTests(unittest.TestCase):
    def setUp(self):
        self.block={'nonce':10,'hash':'a'*64,'stateRootHash':'c'*64,'chainID':'1','shard':2}
        self.follow={'nonce':11,'prevBlockHash':'a'*64,'chainID':'1','shard':2,'executionResults':[{'headerNonce':10,'headerHash':'a'*64,'rootHash':'b'*64}]}
        self.info={'nonce':10,'hash':'a'*64,'rootHash':'b'*64}
        def response(values):return {'code':'successful','data':{'blockInfo':copy.deepcopy(self.info),'data':{'returnCode':'ok','returnData':values}}}
        self.data={c:{'getTokenItemsForSale':response([b64(b'\x01')]),'getTokenItemsForSaleCount':response([b64(b'\x01')]),'getAuctionsForTicker':response([b64((i+1).to_bytes(8,'big'))]),'getFullAuctionsForTicker':response([b64(enc(c))])} for i,c in enumerate(m.ownership.base.SPECS)}
        self.inventory=[{'collection':c,'nonce':n,'observedOwner':m.XOXNO if n==1 else 'other'} for c,count in m.ownership.base.SPECS.items() for n in range(1,count+1)]
        self.control={'code':'bad_request','error':'missing header nonce'};self.account={'code':'successful','data':{'blockInfo':copy.deepcopy(self.info),'account':{'address':m.XOXNO,'codeHash':b64(bytes(32))}}}
    def check(self):return m.review(self.data,self.block,self.follow,self.inventory,self.control,self.account)
    def test_exact_match_remains_scoped(self):
        r=self.check();self.assertEqual(r['matchedXOXNOHeldNFTs'],2);self.assertFalse(r['globalListingCoverageComplete']);self.assertFalse(r['eligibilityVerified'])
        self.assertNotIn('auctionId',r['auctions'][0])
    def test_wrong_count_blocks(self):
        self.data['PITTZ-1a4c2d']['getTokenItemsForSaleCount']['data']['data']['returnData']=[b64(b'\x02')]
        with self.assertRaises(ValueError):self.check()
    def test_duplicate_nonce_blocks(self):
        self.data['PITTZ-1a4c2d']['getTokenItemsForSale']['data']['data']['returnData']*=2
        with self.assertRaises(ValueError):self.check()
    def test_truncated_or_duplicate_id_vector_blocks(self):
        for value in (b'\x01',bytes(7)+b'\x02'):
            self.data['PITTZ-1a4c2d']['getAuctionsForTicker']['data']['data']['returnData']=[b64(value)]
            with self.assertRaises(ValueError):self.check()
    def test_wrong_root_blocks(self):
        self.data['PITTZ-1a4c2d']['getTokenItemsForSale']['data']['blockInfo']['rootHash']='c'*64
        with self.assertRaises(ValueError):self.check()
    def test_malformed_auction_vector_blocks(self):
        c='PITTZ-1a4c2d'
        for raw in (enc(c)[:-1],enc(c)+b'\x00',enc(c,kind=3)):
            self.data[c]['getFullAuctionsForTicker']['data']['data']['returnData']=[b64(raw)]
            with self.assertRaises(ValueError):self.check()
    def test_custody_mismatch_and_missing_inventory_block(self):
        self.inventory[0]['observedOwner']='other'
        with self.assertRaises(ValueError):self.check()
        self.inventory.pop()
        with self.assertRaises(ValueError):self.check()
    def test_ignored_selector_blocks(self):
        self.control={'code':'successful'}
        with self.assertRaises(ValueError):self.check()
if __name__=='__main__':unittest.main()
