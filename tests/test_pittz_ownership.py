import copy
import importlib.util
import unittest
from pathlib import Path
s=importlib.util.spec_from_file_location('ownership',Path(__file__).parents[1]/'scripts/collect-pittz-ownership.py')
m=importlib.util.module_from_spec(s);s.loader.exec_module(m)
OWNER='erd1xnw82n5cdpzt3lu9yvu9urhvwfrhkcna9hhl5fc4pap4elc5hkcs85uavh'

class OwnershipTests(unittest.TestCase):
    def setUp(self):
        self.block={'nonce':10,'hash':'a'*64,'stateRootHash':'b'*64,'executionRootHash':'b'*64}
        self.row={'identifier':'PITTZVICE-c3ec94-02f3','collection':'PITTZVICE-c3ec94','nonce':755,'rank':10,'observedOwner':OWNER}
        self.response={'code':'successful','data':{'blockInfo':{'nonce':10,'hash':'a'*64,'rootHash':'b'*64},'esdts':{self.row['identifier']:{'tokenIdentifier':self.row['identifier'],'nonce':755,'balance':'1','attributes':'dGFnczpSYW5rLTEw'}}}}
    def test_positive_bulk_match_remains_unverified(self):
        r=m.verify_wallet(self.response,self.block,[self.row])[0]
        self.assertEqual(r['evidence'],'ownership-observation-only')
        self.assertEqual(r['listingStatus'],'unknown')
        self.assertFalse(r['contractHeld'])
    def test_matching_hash_nonce_and_root_required(self):
        for key in ('nonce','hash','rootHash'):
            r=copy.deepcopy(self.response);r['data']['blockInfo'][key]='wrong'
            with self.assertRaises(ValueError):m.verify_wallet(r,self.block,[self.row])
    def test_no_missing_balance_or_rank_inference(self):
        for key,value in (('balance','0'),('balance',1),('nonce',756),('tokenIdentifier','wrong'),('attributes','dGFnczpSYW5rLTEx')):
            r=copy.deepcopy(self.response);r['data']['esdts'][self.row['identifier']][key]=value
            with self.assertRaises(ValueError):m.verify_wallet(r,self.block,[self.row])
        self.response['data']['esdts']={}
        with self.assertRaises(ValueError):m.verify_wallet(self.response,self.block,[self.row])
    def test_targeted_fallback_requires_same_identity_and_execution_root(self):
        r=copy.deepcopy(self.response)
        token=r['data'].pop('esdts')[self.row['identifier']]
        token['tokenIdentifier']=self.row['collection'];r['data']['tokenData']=token
        self.assertEqual(m.verify_nft(r,self.block,self.row)['nonce'],755)
        r['data']['blockInfo']['rootHash']='wrong'
        with self.assertRaises(ValueError):m.verify_nft(r,self.block,self.row)
    def test_shard_and_checksum(self):
        self.assertEqual(m.shard_for(OWNER),1)
        for address in (OWNER[:-1]+'q',OWNER.upper(),'erd1invalid'):
            with self.assertRaises(ValueError):m.shard_for(address)
    def test_execution_root_requires_hash_nonce_and_chain_link(self):
        block={'nonce':10,'shard':1,'hash':'a'*64}
        following={'chainID':'1','shard':1,'nonce':11,'prevBlockHash':'a'*64,'executionResults':[{'headerHash':'a'*64,'headerNonce':10,'rootHash':'c'*64}]}
        self.assertEqual(m.execution_root(block,following),'c'*64)
        for key,value in (('prevBlockHash','wrong'),('nonce',12),('chainID','D')):
            bad=copy.deepcopy(following);bad[key]=value
            with self.assertRaises(ValueError):m.execution_root(block,bad)
    def test_failed_query_is_unresolved(self):
        with self.assertRaises(ValueError):m.verify_wallet({'code':'internal_issue'},self.block,[self.row])

if __name__=='__main__':unittest.main()

class WholeCaptureTests(unittest.TestCase):
    def run_capture(self, directory, defect=None, limit=None):
        import json
        from urllib.parse import urlparse
        owners=['erd1knju80ynx2vst4uasev5t4wths8nppqj8vhzlmvcan9h5hvtvr6qpjljpt','erd1ffn92ph5qs7r22tss8pv3m56z8tlcg2rqa7sdc66rhnsq5c6j8gs6fr8an','erd1dej9vun846hsprqky9q3j6g5vky7vckdqkgsha3vxhka7xulhslqhjlfwa']
        for shard,owner in enumerate(owners):self.assertEqual(m.shard_for(owner),shard)
        blocks={i:{'nonce':80,'shard':i,'chainID':'1','hash':str(i+1)*64,'stateRootHash':'b'*64,'executionRootHash':'b'*64} for i in range(3)}
        def request(url):
            path=urlparse(url).path
            if path.endswith('/config'):v={'data':{'config':{'erd_chain_id':'1','erd_num_shards_without_meta':3}}}
            elif '/status/' in path:v={'data':{'status':{'erd_nonce':100,'erd_highest_final_nonce':100}}}
            else:
                shard=int(path.split('/')[2]);n=int(path.rsplit('/',1)[1])
                block=blocks[shard] if n==80 else {'nonce':81,'shard':shard,'chainID':'1','prevBlockHash':blocks[shard]['hash'],'executionResults':[{'headerHash':blocks[shard]['hash'],'headerNonce':80,'rootHash':'b'*64}]}
                v={'data':{'block':block}}
            return json.dumps(v).encode(),{},200
        by_owner={o:[] for o in owners}
        capture=m.OwnershipCollector(directory,request=request)
        def inventory(collection,expected):
            rows=[]
            for n in range(1,expected+1):
                row={'identifier':f'{collection}-{n:04x}','collection':collection,'nonce':n,'rank':10,'observedOwner':(owners[0] if n==1 and collection==next(iter(m.base.SPECS)) else owners[1+n%2]) if defect=='missing' else owners[n%3]}
                rows.append(row);by_owner[row['observedOwner']].append(row)
            p=capture.root/'inventory';p.mkdir(exist_ok=True)
            (p/f'{collection}-observations.json').write_text(json.dumps(rows))
            return {'observed':expected}
        capture.inventory=inventory
        def wallet_request(url):
            if url.endswith('999999999999'):
                return json.dumps({'code':'successful'} if defect=='control' else {'code':'internal_issue','error':'missing header nonce'}).encode(),500
            owner=urlparse(url).path.split('/')[2];shard=m.shard_for(owner);b=blocks[shard]
            rows=by_owner[owner][1:] if defect=='missing' and shard==0 else by_owner[owner]
            tokens={r['identifier']:{'tokenIdentifier':r['identifier'],'nonce':r['nonce'],'balance':'1','attributes':'dGFnczpSYW5rLTEw'} for r in rows}
            v={'code':'successful','data':{'blockInfo':{'nonce':80,'hash':b['hash'],'rootHash':b['stateRootHash']},'esdts':tokens}}
            return json.dumps(v).encode(),200
        capture.wallet_request=wallet_request
        self.last_capture=capture
        return capture.collect_ownership(workers=2, wallet_limit=limit)
    def test_full_inventory_never_certifies_listing_or_48h(self):
        import tempfile
        with tempfile.TemporaryDirectory() as d:
            r=self.run_capture(Path(d)/'capture')
            self.assertEqual(m.base.verify_capture(Path(d)/'capture', expected_mode='pittz-block-pinned-ownership-capture')['captureStatus'], 'ownership-captured-with-coverage-gaps')
            self.assertEqual(r['matchedNFTs'],6705)
            self.assertEqual(r['status'],'ownership-captured-with-coverage-gaps')
            self.assertFalse(r['eligibilityVerified']);self.assertFalse(r['publicationReady'])
    def test_retained_capture_can_be_reviewed_without_refetching(self):
        import tempfile
        with tempfile.TemporaryDirectory() as d:
            root=Path(d)/'capture';self.run_capture(root)
            reviewer=m.helper('review-pittz-ownership-capture.py')
            result=reviewer.review(root)
            self.assertEqual(result['matchedNFTs'],6705)
            self.assertEqual(result['status'],'ownership-reconciled-with-coverage-gaps')
            self.assertFalse(result['continuous48HourOwnershipVerified'])
            self.assertEqual(result['listingStatus'],'unknown')
    def test_targeted_recovery_reconciles_without_erasing_bulk_error(self):
        import tempfile,json
        with tempfile.TemporaryDirectory() as d:
            root=Path(d)/'capture';self.run_capture(root,'missing')
            recovery=m.helper('recover-pittz-ownership-reads.py')
            def request(url):
                value={'code':'successful','data':{'blockInfo':{'nonce':80,'hash':'1'*64,'rootHash':'b'*64},'tokenData':{'tokenIdentifier':'PITTZ-1a4c2d','nonce':1,'balance':'1','attributes':'dGFnczpSYW5rLTEw'}}}
                return json.dumps(value).encode(),200
            target=Path(d)/'recovery';result=recovery.recover(root,target,request)
            self.assertEqual(result['matchedNFTs'],1)
            review=recovery.reviewer.review(root,target)
            self.assertEqual(review['matchedNFTs'],6705)
            self.assertEqual(len(review['originalBulkUnresolvedWallets']),1)
            self.assertFalse(review['eligibilityVerified'])
            (target/'nft-0000.json').write_text('{}')
            with self.assertRaises(ValueError):recovery.reviewer.review(root,target)
    def test_paused_batches_resume_without_repeating_completed_wallets(self):
        import tempfile
        with tempfile.TemporaryDirectory() as d:
            root=Path(d)/'capture'
            first=self.run_capture(root,limit=1)
            self.assertEqual(first['status'],'capture-paused')
            transport=self.last_capture.wallet_request
            def no_network(url):raise AssertionError('Preparation must not be fetched again')
            second=m.OwnershipCollector(root,request=no_network,wallet_request=transport,resume=True).collect_ownership(wallet_limit=1)
            self.assertEqual(second['status'],'capture-paused')
            third=m.OwnershipCollector(root,request=no_network,wallet_request=transport,resume=True).collect_ownership(wallet_limit=1)
            self.assertEqual(third['status'],'ownership-captured-with-coverage-gaps')
            self.assertEqual(third['matchedNFTs'],6705)
            self.assertEqual(len(third['walletResults']),3)
            self.assertFalse(third['publicationReady'])
    def test_preparation_only_is_saved_and_tampering_blocks_resume(self):
        import tempfile
        with tempfile.TemporaryDirectory() as d:
            root=Path(d)/'capture';r=self.run_capture(root,limit=0)
            self.assertEqual(r['status'],'capture-paused')
            self.assertEqual(r['walletResults'],[])
            recovery=m.helper('recover-pittz-ownership-reads.py')
            with self.assertRaises(ValueError):recovery.recover(root,Path(d)/'recovery')
            self.assertFalse((Path(d)/'recovery').exists())
            (root/'network/shard-0-block.json').write_text('{}')
            with self.assertRaises(ValueError):m.OwnershipCollector(root,resume=True)
    def test_completed_failed_capture_is_frozen_for_recovery_binding(self):
        import tempfile
        with tempfile.TemporaryDirectory() as d:
            root=Path(d)/'capture';r=self.run_capture(root,'missing')
            self.assertEqual(r['status'],'capture-incomplete')
            before=(root/'capture.json').read_bytes()
            with self.assertRaises(ValueError):m.OwnershipCollector(root,resume=True)
            self.assertEqual((root/'capture.json').read_bytes(),before)
    def test_missing_nft_blocks_whole_capture(self):
        import tempfile
        with tempfile.TemporaryDirectory() as d:
            r=self.run_capture(Path(d)/'capture','missing')
            self.assertEqual(r['status'],'capture-incomplete')
            self.assertLess(r['matchedNFTs'],6705)
            self.assertTrue(any(w.get('error') for w in r['walletResults']))
    def test_ignored_block_control_blocks_before_wallet_reads(self):
        import tempfile
        with tempfile.TemporaryDirectory() as d:
            r=self.run_capture(Path(d)/'capture','control')
            self.assertEqual(r['status'],'capture-incomplete')
            self.assertEqual(r['walletResults'],[])
            self.assertTrue(r['errors'])
