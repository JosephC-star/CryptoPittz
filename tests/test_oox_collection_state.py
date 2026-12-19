import base64,copy,importlib.util,unittest
from pathlib import Path
s=importlib.util.spec_from_file_location('oox',Path(__file__).parents[1]/'scripts/review-oox-collection-state.py');m=importlib.util.module_from_spec(s);s.loader.exec_module(m)

def encode(collection,auction_id=1,quantity=1,kind=1,option=1):
    n=lambda v:v.to_bytes(8,'big')
    blob=lambda b:len(b).to_bytes(4,'big')+b
    integer=lambda v:blob(v.to_bytes((v.bit_length()+7)//8,'big'))
    value=blob(collection.encode())+n(1)+integer(quantity)+bytes([kind])+n(auction_id)+blob(b'EGLD')+n(0)+integer(1)+bytes([option])
    if option==1:value+=integer(2)
    value+=integer(0)+n(0)+n(9999999999)+bytes([1])*32+integer(0)+bytes(32)+integer(100)+integer(1000)
    return base64.b64encode(value).decode()

class OOXTests(unittest.TestCase):
    def setUp(self):
        self.block={'nonce':10,'hash':'a'*64,'stateRootHash':'c'*64,'chainID':'1','shard':2}
        self.following={'nonce':11,'prevBlockHash':'a'*64,'chainID':'1','shard':2,'executionResults':[{'headerNonce':10,'headerHash':'a'*64,'rootHash':'b'*64}]}
        self.info={'nonce':10,'hash':'a'*64,'rootHash':'b'*64}
        self.responses={c:{'code':'successful','data':{'blockInfo':copy.deepcopy(self.info),'data':{'returnCode':'ok','returnData':[encode(c,i+1)]}}} for i,c in enumerate(m.ownership.base.SPECS)}
        self.inventory=[{'collection':c,'nonce':n,'observedOwner':m.OOX if n==1 else 'unrelated'} for c,count in m.ownership.base.SPECS.items() for n in range(1,count+1)]
        self.control={'code':'bad_request','error':'missing hash for header nonce'}
        self.account={'code':'successful','data':{'blockInfo':copy.deepcopy(self.info),'account':{'address':m.OOX,'codeHash':base64.b64encode(bytes(32)).decode()}}}
    def review(self):return m.review(self.responses,self.block,self.following,self.inventory,self.control,self.account)
    def test_reconciles_exact_custody_with_execution_root(self):
        r=self.review();self.assertEqual(r['matchedOOXHeldNFTs'],2);self.assertFalse(r['publicationReady']);self.assertFalse(r['globalListingCoverageComplete'])
    def test_strict_binary_decoder(self):
        value=encode('PITTZ-1a4c2d');raw=base64.b64decode(value)
        for bad in ('not base64',base64.b64encode(raw[:-1]).decode(),base64.b64encode(raw+b'\x00').decode(),encode('PITTZ-1a4c2d',quantity=2),encode('PITTZ-1a4c2d',kind=2),encode('PITTZ-1a4c2d',option=2)):
            with self.subTest(bad=bad[:20]),self.assertRaises(ValueError):m.decode_auction(bad)
    def test_missing_custody_record_blocks(self):
        self.responses['PITTZ-1a4c2d']['data']['data']['returnData']=[]
        with self.assertRaises(ValueError):self.review()
    def test_duplicate_auction_id_blocks(self):
        self.responses['PITTZVICE-c3ec94']['data']['data']['returnData']=[encode('PITTZVICE-c3ec94',1)]
        with self.assertRaises(ValueError):self.review()
    def test_wrong_root_and_failed_query_block(self):
        self.responses['PITTZ-1a4c2d']['data']['blockInfo']['rootHash']='c'*64
        with self.assertRaises(ValueError):self.review()
    def test_invalid_selector_cannot_succeed(self):
        self.control={'code':'successful'}
        with self.assertRaises(ValueError):self.review()
    def test_failed_http_capture_keeps_body_and_stops(self):
        import tempfile,json,io
        from types import SimpleNamespace
        from unittest.mock import patch
        from urllib.error import HTTPError
        with tempfile.TemporaryDirectory() as d:
            p=Path(d)/'ownership';p.mkdir();(p/'network').mkdir();(p/'capture.json').write_text('{}')
            (p/'network/shard-2-block.json').write_text(json.dumps({'data':{'block':self.block}}))
            (p/'network/shard-2-execution-confirmation.json').write_text(json.dumps({'data':{'block':self.following}}))
            verifier=SimpleNamespace(review=lambda *args:{'status':'ownership-reconciled-with-coverage-gaps','matchedNFTs':6705})
            failure=HTTPError('https://gateway.multiversx.com/vm-values/query?blockNonce=10',503,'unavailable',{},io.BytesIO(b'{"code":"internal_issue"}'))
            with patch.object(m.ownership,'helper',return_value=verifier),patch.object(m,'urlopen',side_effect=failure) as request:
                out=Path(d)/'query';r=m.capture_queries(out,p,Path(d)/'recovery')
            self.assertEqual(r['status'],'incomplete');self.assertEqual(request.call_count,1)
            self.assertEqual(r['sources'][0]['httpStatus'],503)
            self.assertEqual((out/'PITTZ-1a4c2d-query.json').read_bytes(),b'{"code":"internal_issue"}')
            self.assertFalse(r['publicationReady'])
    def test_wrong_account_and_missing_inventory_block(self):
        self.account['data']['account']['address']='wrong'
        with self.assertRaises(ValueError):self.review()
        self.account['data']['account']['address']=m.OOX;self.inventory.pop()
        with self.assertRaises(ValueError):self.review()

if __name__=='__main__':unittest.main()
