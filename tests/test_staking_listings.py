"""Known listing-event decoding regression tests (offline only)."""
import base64
import copy
import importlib.util
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location('reader', Path(__file__).parents[1] / 'scripts/replay-staking-listings.py')
reader = importlib.util.module_from_spec(spec)
spec.loader.exec_module(reader)
OOX, XOXNO = reader.VENUES


def log(venue=OOX, method='withdraw', marker=b'withdraw_event', nonce=6731):
    return {'address': venue, 'identifier': method, 'topics': [base64.b64encode(v).decode()
        for v in (marker, b'PITTZ-1a4c2d', nonce.to_bytes(2, 'big'), (13006).to_bytes(2, 'big'))]}


def tx(event=None, timestamp=100):
    return {'txHash': 'parent', 'status': 'success', 'timestamp': timestamp, 'logs': {'events': [event or log()]}}


class ListingTests(unittest.TestCase):
    def read(self, transactions, cutoff=100):
        return reader.listing_events(transactions, 'PITTZ-1a4c2d-1a4b', cutoff)

    def test_oox_withdraw_closes_correct_auction(self):
        row = self.read([tx()])[0]
        self.assertEqual((row['venue'], row['auction'], row['kind']), ('OOX', 13006, 'closed'))

    def test_open_close_order(self):
        opened = tx(log(method='auctionToken', marker=b'auction_token_event'), 99)
        opened['txHash'] = 'open'
        self.assertEqual([r['kind'] for r in self.read([tx(), opened])], ['opened', 'closed'])

    def test_duplicate_parent_result(self):
        parent = tx()
        parent['results'] = [{'timestamp': 100, 'logs': copy.deepcopy(parent['logs'])}]
        self.assertEqual(len(self.read([parent, parent])), 1)

    def test_other_nonce_and_collection(self):
        parent = tx(log(nonce=6732))
        self.assertEqual(self.read([parent]), [])
        parent['logs']['events'][0]['topics'][1] = base64.b64encode(b'PITTZVICE-c3ec94').decode()
        self.assertEqual(self.read([parent]), [])

    def test_wrong_marker_and_contract(self):
        self.assertEqual(self.read([tx(log(marker=b'wrong'))]), [])
        self.assertEqual(self.read([tx(log(venue='unknown'))]), [])

    def test_cutoff_boundary(self):
        self.assertEqual(len(self.read([tx()], 100)), 1)
        self.assertEqual(self.read([tx()], 99), [])

    def test_xoxno_withdraw(self):
        self.assertEqual(self.read([tx(log(venue=XOXNO))])[0]['venue'], 'XOXNO')

    def test_failed_parent_not_verified_listing(self):
        parent = tx()
        parent['status'] = 'fail'
        self.assertEqual(self.read([parent]), [])


if __name__ == '__main__':
    unittest.main()
