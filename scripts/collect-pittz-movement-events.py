"""Retain paginated raw events and parent-linked phase closure for a completed window."""
import argparse,hashlib,importlib.util,json,tempfile,contextlib,io
from collections import defaultdict,deque
from datetime import datetime,timezone
from pathlib import Path
s=importlib.util.spec_from_file_location('events',Path(__file__).with_name('check-pittz-event-index.py'))
e=importlib.util.module_from_spec(s);s.loader.exec_module(e)
PAGE=100
MAX_PAGES=100
MAX_PARENTS=2000


def query(collection,start=None,end=None,parent=None,size=PAGE,offset=0):
    q=e.query(collection.encode().hex(),start,end,size)
    q['_source']+=['address','logAddress']
    if parent:q['query']['bool']['filter'].append({'bool':{'should':[{'term':{'txHash':parent}},{'term':{'originalTxHash':parent}}],'minimum_should_match':1}})
    if size:q.update({'from':offset,'sort':[{'timestampMs':'asc'},{'shardID':'asc'},{'txOrder':'asc'},{'order':'asc'}]})
    return q


def capture(directory,start,cutoff,request=e.fetch):
    if type(start) is not int or type(cutoff) is not int or cutoff-start!=172800000 or cutoff>int(datetime.now(timezone.utc).timestamp()*1000):raise ValueError('Completed exact 48-hour millisecond window required')
    root=Path(directory);root.mkdir(parents=True,exist_ok=False)
    report={'schemaVersion':1,'mode':'pittz-movement-event-capture','status':'incomplete','startMs':start,'cutoffMs':cutoff,'publicationReady':False,'eligibilityVerified':False,'sources':[],'collections':{},'parentClosures':{},'independentCompletenessVerified':False}
    def save():
        p=root/'movements.json.tmp';p.write_text(json.dumps(report,indent=2)+'\n');p.replace(root/'movements.json')
    def get(name,q,topic,lo=None,hi=None,precise=True):
        raw,status=request(q);path=name+'.json';(root/path).write_bytes(raw)
        report['sources'].append({'path':path,'url':e.URL,'request':q,'httpStatus':status,'bytes':len(raw),'sha256':hashlib.sha256(raw).hexdigest()});save()
        if status!=200:raise ValueError('Raw index HTTP '+str(status))
        return e.check(json.loads(raw),topic,lo,hi,require_ms=precise)
    def pages(prefix,collection,lo=None,hi=None,parent=None):
        topic=collection.encode().hex();seen={};total=None
        for page in range(MAX_PAGES):
            count,rows=get(prefix+f'-page-{page:03}',query(collection,lo,hi,parent,size=PAGE,offset=page*PAGE),topic,lo,hi)
            if total is None:total=count
            if count!=total:raise ValueError('Index count changed during pagination')
            if len(rows)>PAGE:raise ValueError('Oversized page')
            for row in rows:
                key=row.get('_id')
                if not isinstance(key,str) or key in seen:raise ValueError('Duplicate/missing event ID across pages')
                source=row['_source']
                if parent and parent not in (source.get('txHash'),source.get('originalTxHash')):raise ValueError('Parent filter ignored')
                seen[key]=row
            # Require an empty tail, even after a short page.
            if not rows:
                if len(seen)!=total:raise ValueError('Truncated event pages')
                after,_=get(prefix+'-count-after',query(collection,lo,hi,parent,size=0),topic,lo,hi)
                if after!=total:raise ValueError('Index count changed after pagination')
                return list(seen.values())
        raise ValueError('Event page limit exceeded')
    save()
    try:
        topic='not-a-real-pittz-collection'.encode().hex();n,_=get('negative-topic',e.query(topic),topic)
        if n:raise ValueError('Negative topic control failed')
        for c in e.wmod.ownership.base.SPECS:
            topic=c.encode().hex();n,sample=get(c+'-positive',e.query(topic),topic,precise=False)
            if n<1 or len(sample)!=1:raise ValueError('Positive topic control failed')
            t=sample[0]['_source']['timestamp'];n,_=get(c+'-positive-time',e.query(topic,t-1,t+1),topic,t-1,t+1,False)
            if n<1:raise ValueError('Positive timestamp control failed')
            rows=pages(c+'-window',c,start//1000-1,cutoff//1000+1);report['collections'][c]={'windowRows':rows,'rawWindowEvents':len(rows)};save()
            parents={r['_source'].get('originalTxHash') or r['_source'].get('txHash') for r in rows}
            if len(parents)>MAX_PARENTS or any(not e.wmod.ownership.base.HASH.fullmatch(p or '') for p in parents):raise ValueError('Invalid/excessive parent closure set')
            for parent in sorted(parents):
                related=pages(c+'-'+parent,c,parent=parent);report['parentClosures'][c+':'+parent]=related;save()
            print(c,'window events',len(rows),'parent closures',len(parents),flush=True)
        report['status']='event-pages-and-parent-phases-retained'
    except Exception as error:report['error']=str(error);raise
    finally:save()
    return report


def review(directory):
    root=Path(directory).resolve();r=json.loads((root/'movements.json').read_text())
    if r.get('status')!='event-pages-and-parent-phases-retained' or r.get('mode')!='pittz-movement-event-capture' or any(r.get(k) is not False for k in ('publicationReady','eligibilityVerified','independentCompletenessVerified')):raise ValueError('Completed read-only movement capture required')
    cache=defaultdict(deque)
    for source in r['sources']:
        path=(root/source['path']).resolve()
        if not path.is_relative_to(root) or source['url']!=e.URL:raise ValueError('Unsafe source')
        raw=path.read_bytes()
        if len(raw)!=source['bytes'] or hashlib.sha256(raw).hexdigest()!=source['sha256']:raise ValueError('Movement source bytes changed')
        cache[json.dumps(source['request'],sort_keys=True)].append((raw,source['httpStatus']))
    def retained(q):
        key=json.dumps(q,sort_keys=True)
        if not cache[key]:raise ValueError('Missing retained movement query')
        return cache[key].popleft()
    with tempfile.TemporaryDirectory() as t,contextlib.redirect_stdout(io.StringIO()):replayed=capture(Path(t)/'replay',r['startMs'],r['cutoffMs'],retained)
    if any(cache.values()) or replayed['collections']!=r['collections'] or replayed['parentClosures']!=r['parentClosures']:raise ValueError('Derived movement capture differs')
    return replayed


def milliseconds(value):
    date=datetime.fromisoformat(value.replace('Z','+00:00'))
    if date.utcoffset() is None:raise argparse.ArgumentTypeError('Timezone required')
    return int(date.timestamp()*1000)

if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('directory');p.add_argument('--start',type=milliseconds);p.add_argument('--cutoff',type=milliseconds);p.add_argument('--verify',action='store_true');a=p.parse_args()
    if a.verify:review(a.directory)
    elif a.start is not None and a.cutoff is not None:capture(a.directory,a.start,a.cutoff)
    else:p.error('--start and --cutoff required')
