"""Collector tests use deterministic responses; no network or wallet access."""
import base64
import importlib.util
import json
import tempfile
import unittest
from pathlib import Path
from urllib.parse import urlparse, parse_qs

spec = importlib.util.spec_from_file_location('collector', Path(__file__).parents[1] / 'scripts/collect-pittz-evidence.py')
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)
C = 'PITTZ-1a4c2d'
START = 1793985791
OWNER = 'erd1pdw067lnt8vgp2fugc05p4yx9f2k2q9ef65p4qup8y3m6k7ndcmst8l0m6'
H = 'a' * 64

def b64(value):
    return base64.b64encode(value).decode()

class Fixture:
    def __init__(self, defect=None, total=2):
        self.defect = defect
        self.total = total
        self.counts = 0

    def __call__(self, url):
        path = urlparse(url).path
        query = parse_qs(urlparse(url).query)
        if path == '/network/config':
            value = {'data': {'config': {'erd_chain_id': 'D' if self.defect == 'network' else '1'}}}
        elif path.endswith('/nfts/count'):
            self.counts += 1
            value = 1 if self.defect == 'count' and self.counts == 2 else self.total
        elif path.endswith('/nfts'):
            offset, size = int(query['from'][0]), int(query['size'][0])
            assert size <= 100, 'withOwner API complexity limit'
            value = [{'identifier': f'{C}-{n:02x}', 'collection': C, 'nonce': n, 'owner': OWNER,
                      'attributes': b64(b'tags:Rank-10')} for n in range(offset + 1, min(offset + size, self.total) + 1)]
            if value and self.defect == 'duplicate':
                value[1] = value[0]
            if value and self.defect == 'rank':
                value[0]['attributes'] = b64(b'no rank')
        elif path == '/transfers/count':
            value = 2 if self.defect == 'transfer-count' else 1
        elif path == '/transfers':
            value = [{'txHash': H, 'timestamp': START + 10, 'timestampMs': (START + 10) * 1000 + 123}] if query['from'] == ['0'] else []
        elif path.startswith('/transactions/'):
            value = {'txHash': H, 'timestamp': START + 10, 'status': 'success', 'results': [], 'logs': {'events': [
                {'identifier': 'ESDTNFTTransfer', 'address': OWNER, 'topics': [b64(C.encode()), b64(b'\x01'), b64(b'\x01'), b64(bytes(32))]}]}}
            if self.defect == 'logs':
                value['logs']['events'] = []
            if self.defect == 'parent':
                value['txHash'] = 'b' * 64
        else:
            raise AssertionError(url)
        return json.dumps(value).encode(), {}, 200

class CollectorTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name) / 'capture'
    def tearDown(self):
        self.temp.cleanup()
    def capture(self, defect=None):
        return m.Collector(self.root, START, START + 172800, request=Fixture(defect), specs={C: 2}).collect()
    def test_success_retains_raw_bytes_without_certifying(self):
        report = self.capture()
        self.assertEqual(report['status'], 'captured-with-coverage-gaps')
        self.assertFalse(report['publicationReady'])
        self.assertFalse(report['eligibilityVerified'])
        self.assertFalse(report['collections'][C]['inventory']['isHistoricalAnchor'])
        self.assertFalse(report['collections'][C]['transfers']['listingAbsenceVerified'])
        raw = json.loads((self.root / f'history/{C}-page-0000.json').read_text())
        self.assertEqual(raw[0]['timestampMs'], (START + 10) * 1000 + 123)
        self.assertGreater(m.verify_capture(self.root)['filesChecked'], 10)
    def test_inventory_paginates_and_checks_empty_tail(self):
        report = m.Collector(self.root, START, START + 172800, request=Fixture(total=201), specs={C: 201}).collect()
        self.assertEqual(report['status'], 'captured-with-coverage-gaps')
        self.assertEqual(report['collections'][C]['inventory']['observed'], 201)
        self.assertEqual(report['collections'][C]['inventory']['pagesIncludingEmptyTail'], 4)
    def test_bad_sources_remain_incomplete(self):
        for defect in ('network', 'count', 'duplicate', 'rank', 'transfer-count', 'parent'):
            with self.subTest(defect=defect):
                self.root = Path(self.temp.name) / defect
                report = self.capture(defect)
                self.assertEqual(report['status'], 'capture-incomplete')
                self.assertTrue(report['errors'])
                self.assertFalse(report['publicationReady'])
    def test_missing_parent_logs_do_not_prove_absence(self):
        report = self.capture('logs')
        self.assertEqual(report['status'], 'capture-incomplete')
        self.assertEqual(report['collections'][C]['transfers']['unresolvedParents'], [H])
    def test_tampering_is_detected(self):
        self.capture()
        (self.root / 'network/config-before.json').write_text('{}')
        with self.assertRaises(ValueError):
            m.verify_capture(self.root)
    def test_extra_file_is_detected(self):
        self.capture()
        (self.root / 'untracked.json').write_text('{}')
        with self.assertRaises(ValueError):
            m.verify_capture(self.root)
    def test_unsafe_manifest_paths_are_rejected(self):
        self.capture()
        p = self.root / 'capture.json'
        report = json.loads(p.read_text())
        report['files'][0]['path'] = '../outside'
        p.write_text(json.dumps(report))
        with self.assertRaises(ValueError):
            m.verify_capture(self.root)
    def test_refuses_existing_directory(self):
        self.capture()
        with self.assertRaises(FileExistsError):
            self.capture()
    def test_window_must_be_completed_and_48_hours(self):
        with self.assertRaises(ValueError):
            m.Collector(self.root, START, START + 1)
        with self.assertRaises(ValueError):
            m.Collector(self.root, 9999999999, 9999999999 + 172800)
    def test_timestamps_need_zone_and_whole_seconds(self):
        for value in ('2026-11-08T17:23:11', '2026-11-08T17:23:11.1Z'):
            with self.assertRaises(Exception):
                m.timestamp(value)
        self.assertEqual(m.timestamp('2026-11-08T17:23:11Z'), START + 172800)
    def test_duplicate_json_keys_are_rejected(self):
        with self.assertRaises(ValueError):
            json.loads('{"a":1,"a":2}', object_pairs_hook=m.unique_keys)

if __name__ == '__main__':
    unittest.main()
