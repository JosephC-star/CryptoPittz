import importlib.util,unittest
from pathlib import Path
s=importlib.util.spec_from_file_location('coverage',Path(__file__).parents[1]/'scripts/review-pittz-source-coverage.py');m=importlib.util.module_from_spec(s);s.loader.exec_module(m)
WALLET='erd1xnw82n5cdpzt3lu9yvu9urhvwfrhkcna9hhl5fc4pap4elc5hkcs85uavh'
OOX='erd1qqqqqqqqqqqqqpgqwp73w2a9eyzs64eltupuz3y3hv798vlv899qrjnflg'
OTHER='erd1qqqqqqqqqqqqqpgqd9rvv2n378e27jcts8vfwynpx0gfl5ufz6hqhfy0u0'
def nft(n,owner):return {'identifier':f'PITTZ-1a4c2d-{n:02x}','collection':'PITTZ-1a4c2d','nonce':n,'rank':10,'observedOwner':owner}
class CoverageTests(unittest.TestCase):
 def test_unknown_contract_is_excluded_without_venue_decoder(self):
  r=m.classify([nft(1,OTHER)],{})[0]
  self.assertEqual(r['decision'],'excluded-contract-custody');self.assertIsNone(r['canonicalVenue']);self.assertFalse(r['eligible'])
 def test_wallet_absence_from_canonical_views_is_not_global_unlisted_proof(self):
  r=m.classify([nft(1,WALLET)],{})[0]
  self.assertEqual(r['decision'],'blocked-source-coverage');self.assertEqual(r['globalListingStatus'],'unknown');self.assertFalse(r['eligible'])
 def test_canonical_auction_requires_matching_custody(self):
  venue={'OOX':{'contract':OOX,'auctions':[{'collection':'PITTZ-1a4c2d','nonce':1}]}}
  self.assertEqual(m.classify([nft(1,OOX)],venue)[0]['canonicalVenue'],'OOX')
  with self.assertRaises(ValueError):m.classify([nft(1,WALLET)],venue)
 def test_unknown_or_overlapping_auction_identities_rejected(self):
  v={'contract':OOX,'auctions':[{'collection':'PITTZ-1a4c2d','nonce':1}]}
  with self.assertRaises(ValueError):m.classify([nft(2,OOX)],{'OOX':v})
  with self.assertRaises(ValueError):m.classify([nft(1,OOX)],{'A':v,'B':v})
 def test_bad_owner_checksum_and_duplicate_inventory_block_review(self):
  with self.assertRaises(ValueError):m.classify([nft(1,WALLET[:-1]+'q')],{})
  with self.assertRaises(ValueError):m.classify([nft(1,WALLET),nft(1,WALLET)],{})
