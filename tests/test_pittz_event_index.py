import copy,importlib.util,unittest
from pathlib import Path
s=importlib.util.spec_from_file_location('events',Path(__file__).parents[1]/'scripts/check-pittz-event-index.py');m=importlib.util.module_from_spec(s);s.loader.exec_module(m)
class EventIndexTests(unittest.TestCase):
 def response(self):
  return {'timed_out':False,'_shards':{'total':2,'successful':2,'failed':0},'hits':{'total':{'value':1,'relation':'eq'},'hits':[{'_source':{'topics':['abcd'],'timestamp':1000,'timestampMs':1000400}}]}}
 def test_second_ranges_have_explicit_format_and_string_bounds(self):
  q=m.query('abcd',100,200);r=q['query']['bool']['filter'][1]['range']['timestamp']
  self.assertEqual(r,{'gte':'100','lte':'200','format':'epoch_second'})
 def test_topic_and_time_are_checked_in_returned_rows(self):
  self.assertEqual(m.check(self.response(),'abcd',999,1001)[0],1)
  for topic,start,end in [('wrong',999,1001),('abcd',1001,1002)]:
   with self.assertRaises(ValueError):m.check(self.response(),topic,start,end)
 def test_partial_shards_and_inexact_counts_are_not_empty_history(self):
  for field,value in [('timed_out',True)]:
   r=self.response();r[field]=value
   with self.assertRaises(ValueError):m.check(r,'abcd')
  r=self.response();r['_shards']['failed']=1
  with self.assertRaises(ValueError):m.check(r,'abcd')
  r=self.response();r['hits']['total']['relation']='gte'
  with self.assertRaises(ValueError):m.check(r,'abcd')
 def test_legacy_control_can_lack_ms_but_window_events_cannot(self):
  r=self.response();del r['hits']['hits'][0]['_source']['timestampMs']
  self.assertEqual(m.check(r,'abcd',require_ms=False)[0],1)
  with self.assertRaises(ValueError):m.check(r,'abcd')
 def test_inconsistent_ms_rejected_even_in_legacy_control(self):
  r=self.response();r['hits']['hits'][0]['_source']['timestampMs']=1
  with self.assertRaises(ValueError):m.check(r,'abcd',require_ms=False)
