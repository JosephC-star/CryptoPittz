import importlib.util
import json
import tempfile
import unittest
from pathlib import Path
from urllib.parse import parse_qs,urlparse
s=importlib.util.spec_from_file_location('listings',Path(__file__).parents[1]/'scripts/collect-pittz-listings.py')
m=importlib.util.module_from_spec(s);s.loader.exec_module(m)

class ListingCaptureTests(unittest.TestCase):
    def request(self,url,defect=None):
        p=urlparse(url);q=parse_qs(p.query)
        if p.netloc=='api.oox.art':return b'{"error":"Forbidden"}',403
        f=json.loads(q['filter'][0]);c=f['filters']['collection'][0];offset=f['skip']
        row={'identifier':c+'-01','collection':c,'nonce':1,'onSale':True,'saleInfo':{'marketplace':'xoxno'}}
        if defect=='identity':row['collection']='wrong'
        value={'count':2 if defect=='count' else 1,'hasMoreResults':False,'resources':[row,row] if defect=='duplicate' else [row]}
        return json.dumps(value).encode(),200
    def test_partial_venue_coverage_never_proves_absence(self):
        with tempfile.TemporaryDirectory() as d:
            r=m.capture(Path(d)/'capture',self.request)
            self.assertEqual(r['venues']['OOX']['status'],'unresolved')
            self.assertEqual(r['venues']['XOXNO']['status'],'current-index-reconciled')
            self.assertFalse(r['historicalListingAbsenceVerified']);self.assertFalse(r['publicationReady'])
            self.assertEqual(r['sources'][0]['httpStatus'],403)
    def test_duplicate_changed_count_and_wrong_collection_block(self):
        for defect in ('identity','count','duplicate'):
            with self.subTest(defect=defect),tempfile.TemporaryDirectory() as d:
                r=m.capture(Path(d)/'capture',lambda url:self.request(url,defect))
                self.assertEqual(r['venues']['XOXNO']['status'],'unresolved')
                self.assertIn('error',r['venues']['XOXNO'])

if __name__=='__main__':unittest.main()
