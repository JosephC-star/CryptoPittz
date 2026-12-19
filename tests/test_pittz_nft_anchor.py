import copy
import importlib.util
import unittest
from pathlib import Path
s = importlib.util.spec_from_file_location('anchor', Path(__file__).parents[1] / 'scripts/review-pittz-nft-anchor.py')
m = importlib.util.module_from_spec(s)
s.loader.exec_module(m)

class AnchorTests(unittest.TestCase):
    def setUp(self):
        self.block = {'code':'successful','data':{'block':{'chainID':'1','shard':1,'nonce':10,'hash':'a'*64,'stateRootHash':'b'*64}}}
        self.nft = {'code':'successful','data':{'blockInfo':{'nonce':10,'hash':'a'*64,'rootHash':'b'*64},'tokenData':{'tokenIdentifier':'PITTZVICE-c3ec94','nonce':755,'balance':'1'}}}
        self.control = {'code':'internal_issue','error':'missing hash for header nonce'}
    def check(self):
        return m.review(self.block,self.nft,self.control,'PITTZVICE-c3ec94',755)
    def test_positive_sample_is_not_eligibility(self):
        r=self.check()
        self.assertEqual(r['status'],'sample-confirmed')
        self.assertFalse(r['publicationReady'])
        self.assertFalse(r['eligibilityVerified'])
    def test_wrong_block_hash_nonce_or_root(self):
        for key in ('nonce','hash','rootHash'):
            with self.subTest(key=key):
                original=copy.deepcopy(self.nft)
                self.nft['data']['blockInfo'][key]='wrong'
                self.assertEqual(self.check()['status'],'blocked')
                self.nft=original
    def test_wrong_identity_or_balance(self):
        for key,value in (('tokenIdentifier','OTHER-abcdef'),('nonce',756),('balance','0'),('balance',1)):
            original=copy.deepcopy(self.nft)
            self.nft['data']['tokenData'][key]=value
            self.assertEqual(self.check()['status'],'blocked')
            self.nft=original
    def test_ignored_or_ambiguous_control(self):
        for c in ({'code':'successful'}, {'code':'error','error':'timeout'}):
            self.control=c
            self.assertEqual(self.check()['status'],'blocked')
    def test_failed_response_never_means_absent(self):
        self.nft={'code':'internal_issue','data':None}
        self.assertEqual(self.check()['status'],'blocked')
    def test_wrong_network(self):
        self.block['data']['block']['chainID']='D'
        self.assertEqual(self.check()['status'],'blocked')

if __name__ == '__main__':unittest.main()
