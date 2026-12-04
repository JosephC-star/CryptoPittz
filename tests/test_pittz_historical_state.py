import importlib.util
import json
import tempfile
import unittest
from pathlib import Path
from urllib.parse import urlparse, parse_qs

spec = importlib.util.spec_from_file_location('historical_probe', Path(__file__).parents[1] / 'scripts/probe-pittz-historical-state.py')
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)
H, B = 'a' * 64, 'b' * 64
ADDRESS = 'erd1xnw82n5cdpzt3lu9yvu9urhvwfrhkcna9hhl5fc4pap4elc5hkcs85uavh'

def good(nonce=10, block_hash=B):
    return (200, {'code': 'successful', 'data': {'blockInfo': {'nonce': nonce, 'hash': block_hash}}})

class ProbeTests(unittest.TestCase):
    def test_requires_matching_block(self):
        self.assertEqual(m.evaluate(good(), (400, {'code': 'bad_request', 'error': 'block nonce not found'}), 10, B), 'historical-account-block-confirmed')
        for response in (good(11), good(block_hash=H), (200, {'code': 'successful', 'data': {}})):
            self.assertEqual(m.evaluate(response, (400, {'error': 'block nonce not found'}), 10, B), 'historical-block-not-confirmed')
    def test_ignored_block_selector_rejected(self):
        self.assertEqual(m.evaluate(good(), good(m.INVALID_NONCE), 10, B), 'block-selector-control-failed')
    def test_ambiguous_control_cannot_confirm_support(self):
        self.assertEqual(m.evaluate(good(), (500, {'error': 'timeout'}), 10, B), 'block-selector-control-unconfirmed')
    def test_historical_error_is_not_absence(self):
        self.assertEqual(m.evaluate((500, {'error': 'pruned'}), (500, {}), 10, B), 'historical-query-failed')
    def test_saved_failed_probe_preserves_error_bytes(self):
        def request(url):
            p = urlparse(url)
            if p.path == '/network/config':
                value = {'data': {'config': {'erd_chain_id': '1'}}}
            elif p.path.startswith('/transaction/'):
                value = {'data': {'transaction': {'hash': H, 'sender': ADDRESS, 'sourceShard': 1, 'blockNonce': 10, 'blockHash': B}}}
            elif p.path.startswith('/block/'):
                value = {'data': {'block': {'nonce': 10, 'hash': B, 'shard': 1}}}
            elif parse_qs(p.query).get('blockNonce'):
                return b'{"error":"historical state unavailable","code":"internal_issue"}', 500
            else:
                value = {'code': 'successful', 'data': {'account': {}}}
            return json.dumps(value).encode(), 200
        with tempfile.TemporaryDirectory() as d:
            root = Path(d) / 'probe'
            report = m.probe(root, H, request)
            self.assertEqual(report['status'], 'historical-query-failed')
            self.assertFalse(report['eligibilityVerified'])
            self.assertFalse(report['publicationReady'])
            self.assertEqual(len(report['sources']), 6)
            self.assertEqual(report['sources'][-1]['httpStatus'], 500)
            self.assertIn('unavailable', (root / 'account-historical.json').read_text())
            with self.assertRaises(FileExistsError):
                m.probe(root, H, request)
    def test_invalid_hash_rejected_before_creating_directory(self):
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / 'probe'
            with self.assertRaises(ValueError):
                m.probe(path, '../bad')
            self.assertFalse(path.exists())

if __name__ == '__main__':
    unittest.main()
