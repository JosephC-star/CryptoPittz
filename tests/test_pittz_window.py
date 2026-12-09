import importlib.util
import unittest
from pathlib import Path
s=importlib.util.spec_from_file_location('window',Path(__file__).parents[1]/'scripts/resolve-pittz-window.py')
m=importlib.util.module_from_spec(s);s.loader.exec_module(m)
class BoundaryTests(unittest.TestCase):
    def blocks(self):
        out={}
        for n,t in enumerate([1000,1600,4000,4000,7000,9000],1):
            out[n]={'nonce':n,'timestampMs':t,'timestamp':t//1000,'hash':f'{n:064x}',
                'chainID':'1','shard':0,'prevBlockHash':f'{n-1:064x}',
                'executionResults':[{'headerHash':f'{n-1:064x}','headerNonce':n-1,'rootHash':'a'*64}]}
        return out
    def test_exact_boundary_includes_equal_timestamps(self):
        b=self.blocks();r=m.bracket(b.__getitem__,4000,6)
        self.assertEqual(r['atOrBefore']['nonce'],4)
        self.assertEqual(r['firstAfter']['nonce'],5)
        self.assertEqual(r['atOrBefore']['executionRootHash'],'a'*64)
    def test_gap_without_assuming_block_rate(self):
        b=self.blocks();r=m.bracket(b.__getitem__,3999,6)
        self.assertEqual(r['atOrBefore']['nonce'],2)
        self.assertEqual(r['firstAfter']['nonce'],3)
    def test_bad_link_or_execution_proof_rejected(self):
        for change in ('prevBlockHash','executionResults'):
            b=self.blocks();b[5][change]='bad' if change=='prevBlockHash' else []
            with self.assertRaises(ValueError):m.bracket(b.__getitem__,4000,6)
    def test_outside_history_and_missing_ms_rejected(self):
        b=self.blocks()
        for t in (999,9000):
            with self.assertRaises(ValueError):m.bracket(b.__getitem__,t,6)
        del b[1]['timestampMs']
        with self.assertRaises(ValueError):m.bracket(b.__getitem__,4000,6)
