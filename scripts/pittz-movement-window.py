"""Bind movement pages to a window, reconcile parent candidates and prove starting anchors."""
import importlib.util,json,hashlib,tempfile,shutil
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
s=importlib.util.spec_from_file_location('adapter',Path(__file__).with_name('pittz-movement-adapter.py'))
a=importlib.util.module_from_spec(s);s.loader.exec_module(a)
m=a.m
collector=m.helper('collect-pittz-movement-events.py')
load=lambda p:json.loads(Path(p).read_text(),object_pairs_hook=m.base.unique_keys)
sha=lambda p:hashlib.sha256(Path(p).read_bytes()).hexdigest()


def context(events,transfer,inventory,window):
    events,transfer,window=map(Path,(events,transfer,window));w=m.helper('resolve-pittz-window.py').verify(window)
    captured=collector.review(events)
    if (captured['startMs'],captured['cutoffMs'])!=(w['startMs'],w['cutoffMs']):raise ValueError('Movement capture/window mismatch')
    m.base.verify_capture(transfer);api=load(transfer/'capture.json')
    if (api['window']['start'],api['window']['cutoff'])!=(w['startMs']//1000,w['cutoffMs']//1000):raise ValueError('Transfer index/window mismatch')
    all_hits=[r for c in captured['collections'].values() for r in c['windowRows']]+[r for rows in captured['parentClosures'].values() for r in rows]
    legs,market_context=a.decode(all_hits,inventory);moves=a.pair(legs)
    candidate_hashes=set();candidate_rows=0
    for collection in m.base.SPECS:
        sources={s['path']:s for s in api['sources']};prefix=f'history/{collection}';before=load(transfer/(prefix+'-count-before.json'));after=load(transfer/(prefix+'-count-after.json'))
        if type(before) is not int or before!=after or before<0 or before>100000:raise ValueError('Transfer count mismatch')
        rows=[]
        from urllib.parse import urlencode
        params={'token':collection,'after':w['startMs']//1000-1,'before':w['cutoffMs']//1000+1}
        for name in (prefix+'-count-before.json',prefix+'-count-after.json'):
            if sources[name]['url']!=m.base.API+'/transfers/count?'+urlencode(params):raise ValueError('Transfer count query mismatch')
        for page in range((before+99)//100+1):
            name=prefix+f'-page-{page:04}.json';batch=load(transfer/name)
            expected=m.base.API+'/transfers?'+urlencode({**params,'from':page*100,'size':100})
            if sources[name]['url']!=expected or not isinstance(batch,list) or len(batch)>100 or (page==(before+99)//100 and batch):raise ValueError('Transfer page query/shape mismatch')
            rows.extend(batch)
        if len(rows)!=before or len({r['txHash'] for r in rows})!=before:raise ValueError('Transfer pages do not reconcile')
        for row in rows:
            if type(row.get('timestamp')) is not int or not params['after']<=row['timestamp']<=params['before']:raise ValueError('Transfer row outside buffered window')
            for key in ('txHash','originalTxHash'):
                if row.get(key):
                    if not m.base.HASH.fullmatch(row[key]):raise ValueError('Malformed indexed transfer hash')
                    candidate_hashes.add(row[key])
        candidate_rows+=len(rows)
    lo,hi=w['startMs']//1000-1,w['cutoffMs']//1000+1
    window_legs=[leg for leg in legs if lo<=leg['timestampMs']//1000<=hi]
    if any(leg['txHash'] not in candidate_hashes and leg['parentHash'] not in candidate_hashes for leg in window_legs):raise ValueError('Raw movement absent from transfer candidates')
    cutoff_owners={(r['collection'],r['nonce']):r['observedOwner'] for r in inventory}
    starts=a.reverse_start(moves,cutoff_owners,w['startMs'],w['cutoffMs'])
    touched={(r['collection'],r['nonce']) for r in moves if w['startMs']<r['arrivalMs']<=w['cutoffMs']}
    # Detect in-flight boundaries and inconsistent/ambiguous chains before requesting anchors.
    a.reconcile(moves,inventory,starts,cutoff_owners,w['startMs'],w['cutoffMs'])
    return {'window':w,'moves':moves,'startOwners':starts,'cutoffOwners':cutoff_owners,'touched':touched,'marketContext':market_context,
            'bindings':{'events':sha(events/'movements.json'),'transfers':sha(transfer/'capture.json'),'window':sha(window/'window.json')},
            'summary':{'indexedCandidateRows':candidate_rows,'rawPhaseLegs':len(legs),'pairedTransfers':len(moves),'touchedNFTs':len(touched),'marketContextRecords':len(market_context)}}


def anchor_jobs(ctx,inventory):
    reference={(r['collection'],r['nonce']):r for r in inventory};jobs=[]
    for i,key in enumerate(sorted(ctx['touched'])):
        row={**reference[key],'observedOwner':ctx['startOwners'][key]};block=ctx['window']['boundaries'][str(m.shard_for(row['observedOwner']))]['start']['atOrBefore']
        url=m.base.GATEWAY+f'/address/{row["observedOwner"]}/nft/{row["collection"]}/nonce/{row["nonce"]}?blockNonce={block["nonce"]}'
        jobs.append((f'anchor-{i:04}.json',row,block,url))
    return jobs


def capture_anchors(directory,ctx,inventory,request=m.probe.fetch):
    root=Path(directory);root.mkdir(parents=True,exist_ok=False)
    r={'mode':'pittz-movement-start-anchor-capture','bindings':ctx['bindings'],'publicationReady':False,'eligibilityVerified':False,'status':'incomplete','sources':[],'errors':[]}
    def save():
        p=root/'anchors.json.tmp';p.write_text(json.dumps(r,indent=2)+'\n');p.replace(root/'anchors.json')
    def fetch(job):
        name,row,block,url=job
        try:body,status=request(url);return job,body,status,None
        except Exception as error:return job,None,None,str(error)
    save()
    with ThreadPoolExecutor(max_workers=4) as pool:
        for job,body,status,error in pool.map(fetch,anchor_jobs(ctx,inventory)):
            name,row,block,url=job
            try:
                if error:raise ValueError(error)
                (root/name).write_bytes(body);r['sources'].append({'path':name,'url':url,'httpStatus':status,'bytes':len(body),'sha256':hashlib.sha256(body).hexdigest()});save()
                if status!=200:raise ValueError('Starting anchor HTTP '+str(status))
                m.verify_nft(json.loads(body),block,row)
            except Exception as error:r['errors'].append({'identifier':row['identifier'],'error':str(error)})
            save()
    if not r['errors']:r['status']='starting-anchors-retained'
    save();return r


def verify_anchors(directory,ctx,inventory):
    root=Path(directory).resolve();r=load(root/'anchors.json');jobs=anchor_jobs(ctx,inventory)
    if r.get('mode')!='pittz-movement-start-anchor-capture' or r.get('status')!='starting-anchors-retained' or r.get('bindings')!=ctx['bindings'] or r.get('publicationReady') is not False or r.get('eligibilityVerified') is not False or r.get('errors')!=[] or len(r.get('sources',[]))!=len(jobs):raise ValueError('Movement starting anchors incomplete/unbound')
    sources={s['path']:s for s in r['sources']}
    if set(sources)!={job[0] for job in jobs}:raise ValueError('Missing/duplicate anchor identities')
    for name,row,block,url in jobs:
        source=sources[name];path=(root/name).resolve();body=path.read_bytes()
        if not path.is_relative_to(root) or source['url']!=url or source['httpStatus']!=200 or len(body)!=source['bytes'] or hashlib.sha256(body).hexdigest()!=source['sha256']:raise ValueError('Movement anchor source changed')
        m.verify_nft(json.loads(body,object_pairs_hook=m.base.unique_keys),block,row)
    return sha(root/'anchors.json')


if __name__=='__main__':
    import argparse
    p=argparse.ArgumentParser(description=__doc__)
    for name in ('events','transfers','inventory','window','anchors'):p.add_argument(name,type=Path)
    p.add_argument('--capture-anchors',action='store_true');args=p.parse_args();inventory=load(args.inventory)
    # Input is the normalized inventory observation rows from the ending capture.
    ctx=context(args.events,args.transfers,inventory,args.window)
    if args.capture_anchors:capture_anchors(args.anchors,ctx,inventory)
    verify_anchors(args.anchors,ctx,inventory);print(json.dumps(ctx['summary'],indent=2))
