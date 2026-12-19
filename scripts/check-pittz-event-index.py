"""Cross-check public raw indexed events; never assert complete chain history."""
import argparse
import hashlib
import importlib.util
import json
from pathlib import Path
from urllib.request import Request,urlopen
from urllib.error import HTTPError

spec=importlib.util.spec_from_file_location('window',Path(__file__).with_name('resolve-pittz-window.py'))
wmod=importlib.util.module_from_spec(spec);spec.loader.exec_module(wmod)
URL='https://index.multiversx.com/events/_search'


def query(topic,start=None,end=None,size=1):
    filters=[{'term':{'topics':topic}}]
    if start is not None:filters.append({'range':{'timestamp':{'gte':str(start),'lte':str(end),'format':'epoch_second'}}})
    return {'size':size,'track_total_hits':True,'_source':['identifier','timestamp','timestampMs','txHash','originalTxHash','topics','shardID','txOrder','order'],
            'query':{'bool':{'filter':filters}}}


def check(response,topic,start=None,end=None,require_ms=True):
    shards=response.get('_shards',{})
    total=response.get('hits',{}).get('total',{})
    if response.get('timed_out') is not False or shards.get('failed')!=0 or shards.get('successful')!=shards.get('total') or not isinstance(shards.get('total'),int) or shards['total']<1 or total.get('relation')!='eq' or type(total.get('value')) is not int or total['value']<0:
        raise ValueError('Incomplete or inexact index response')
    hits=response['hits'].get('hits')
    if not isinstance(hits,list) or len(hits)>total['value']:raise ValueError('Invalid hits')
    for hit in hits:
        row=hit.get('_source',{});timestamp=row.get('timestamp')
        if topic not in row.get('topics',[]) or type(timestamp) is not int or (start is not None and not start<=timestamp<=end):raise ValueError('Index ignored topic/time filter')
        ms=row.get('timestampMs')
        if (require_ms and type(ms) is not int) or (ms is not None and (type(ms) is not int or ms//1000!=timestamp)):raise ValueError('Missing or inconsistent event milliseconds')
    return total['value'],hits


def fetch(body):
    try:r=urlopen(Request(URL,data=json.dumps(body).encode(),headers={'Content-Type':'application/json'},method='POST'),timeout=25)
    except HTTPError as e:r=e
    with r:
        if r.geturl()!=URL:raise ValueError('Unexpected event index redirect')
        raw=r.read(2000001)
        if len(raw)>2000000:raise ValueError('Event response exceeds bound')
        return raw,r.code


def capture(directory,boundary,request=fetch):
    w=wmod.verify(boundary);root=Path(directory);root.mkdir(parents=True,exist_ok=False)
    report={'mode':'pittz-raw-event-index-cross-check','sourceWindowSha256':hashlib.sha256((Path(boundary)/'window.json').read_bytes()).hexdigest(),
            'publicationReady':False,'eligibilityVerified':False,'continuousOwnershipVerified':False,'independentCompletenessVerified':False,
            'status':'incomplete','sources':[],'collections':{},'limitations':['Raw events and transfer API may share upstream indexing.','Topic matches do not cover every possible listing-state change.','No independently complete finalized-chain range has been established.']}
    def save():(root/'events.json').write_text(json.dumps(report,indent=2)+'\n')
    def get(name,body):
        raw,status=request(body);path=name+'.json';(root/path).write_bytes(raw)
        report['sources'].append({'path':path,'url':URL,'request':body,'httpStatus':status,'bytes':len(raw),'sha256':hashlib.sha256(raw).hexdigest()});save()
        if status!=200:raise ValueError('Event index HTTP '+str(status))
        return json.loads(raw)
    save()
    try:
        negative='not-a-real-pittz-collection'.encode().hex()
        n,_=check(get('negative-topic',query(negative)),negative)
        if n!=0:raise ValueError('Negative topic control failed')
        for collection in wmod.ownership.base.SPECS:
            topic=collection.encode().hex();n,hits=check(get(collection+'-positive',query(topic)),topic,require_ms=False)
            if n<1 or len(hits)!=1:raise ValueError('Positive topic control failed')
            timestamp=hits[0]['_source']['timestamp']
            positive,_=check(get(collection+'-positive-time',query(topic,timestamp-1,timestamp+1)),topic,timestamp-1,timestamp+1,require_ms=False)
            if positive<1:raise ValueError('Positive time control failed')
            start,end=w['startMs']//1000-1,w['cutoffMs']//1000+1
            count,rows=check(get(collection+'-window',query(topic,start,end,100)),topic,start,end)
            if len(rows)!=count:raise ValueError('Window requires additional pagination; no empty-history inference allowed')
            report['collections'][collection]={'allTimeTopicEvents':n,'positiveTimeEvents':positive,'windowTopicEvents':count,'windowRows':rows};save()
            print(collection,'raw window events:',count,flush=True)
        report['status']='raw-topic-events-retained-continuity-unverified'
    except Exception as error:
        report['error']=str(error);raise
    finally:save()
    return report


def review(directory,boundary):
    import tempfile,contextlib,io
    root=Path(directory).resolve();report=json.loads((root/'events.json').read_text())
    if report.get('status')!='raw-topic-events-retained-continuity-unverified' or any(report.get(k) is not False for k in ('publicationReady','eligibilityVerified','continuousOwnershipVerified','independentCompletenessVerified')):
        raise ValueError('Completed, non-authorizing event evidence required')
    cache={}
    for source in report['sources']:
        path=(root/source['path']).resolve()
        if not path.is_relative_to(root) or source['url']!=URL:raise ValueError('Unsafe source')
        body=path.read_bytes();key=json.dumps(source['request'],sort_keys=True)
        if len(body)!=source['bytes'] or hashlib.sha256(body).hexdigest()!=source['sha256'] or key in cache:raise ValueError('Source integrity mismatch')
        cache[key]=(body,source['httpStatus'])
    def retained(request):
        key=json.dumps(request,sort_keys=True)
        if key not in cache:raise ValueError('Expected retained request missing')
        return cache.pop(key)
    with tempfile.TemporaryDirectory() as temporary,contextlib.redirect_stdout(io.StringIO()):
        replay=capture(Path(temporary)/'replay',boundary,retained)
    if cache or replay['collections']!=report['collections'] or replay['sourceWindowSha256']!=report['sourceWindowSha256']:
        raise ValueError('Retained source review differs')
    return replay

if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('directory');p.add_argument('boundary');p.add_argument('--verify',action='store_true');a=p.parse_args();review(a.directory,a.boundary) if a.verify else capture(a.directory,a.boundary)
