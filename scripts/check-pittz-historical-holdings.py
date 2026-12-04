"""Resumable historical holdings comparison; never certifies continuous eligibility."""
import argparse
import hashlib
import importlib.util
import json
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

spec=importlib.util.spec_from_file_location('window',Path(__file__).with_name('resolve-pittz-window.py'))
window=importlib.util.module_from_spec(spec);spec.loader.exec_module(window)
m=window.ownership


def digest(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def check_response(response, block, rows, point=False):
    info=response.get('data',{}).get('blockInfo',{})
    if response.get('code')!='successful' or type(info.get('nonce')) is not int or info['nonce']!=block['nonce'] or info.get('hash')!=block['hash'] or info.get('rootHash')!=block['executionRootHash']:
        raise ValueError('Historical block/root mismatch')
    if point:
        m.verify_nft(response,block,rows[0])
        return [{'identifier':rows[0]['identifier'],'status':'same-owner-observed'}]
    tokens=response.get('data',{}).get('esdts')
    if not isinstance(tokens,dict):raise ValueError('Historical token map missing')
    out=[]
    for row in rows:
        token=tokens.get(row['identifier'])
        if token is None:
            out.append({'identifier':row['identifier'],'status':'absent-from-candidate-wallet'})
        else:
            m.verify_wallet(response,block,[row])
            out.append({'identifier':row['identifier'],'status':'same-owner-observed'})
    return out


def equivalent_root_rows(source, target, rows):
    """Reuse validated membership only when the entire shard execution trie agrees."""
    root=source.get('executionRootHash')
    if source.get('shard')!=target.get('shard') or not m.base.HASH.fullmatch(root or '') or root!=target.get('executionRootHash'):
        return None
    return {'status':'root-equivalent-source-reuse',
            'sourceBlock':{k:source[k] for k in ('shard','nonce','hash','executionRootHash')},
            'targetBlock':{k:target[k] for k in ('shard','nonce','hash','executionRootHash')},
            'rows':[{'identifier':r['identifier'],'status':'same-owner-observed'} for r in rows]}


def run(output, ownership, recovery, boundary, resume=False, limit=None, request=m.probe.fetch, boundary_name="start", reuse_equal_roots=False):
    if boundary_name not in ("start","cutoff") or (reuse_equal_roots and boundary_name!="cutoff"):
        raise ValueError("Root reuse is restricted to saved ending holdings and the cutoff boundary")
    ownership,recovery,boundary=map(Path,(ownership,recovery,boundary))
    # Revalidate both full inventories, raw ownership bytes and targeted recoveries.
    reviewer=m.helper('review-pittz-ownership-capture.py')
    prior=reviewer.review(ownership,recovery)
    if prior['matchedNFTs']!=6705 or prior['unresolvedWallets']:raise ValueError('Full source ownership reconciliation required')
    w=window.verify(boundary)
    if w['sourceManifestSha256']!=digest(ownership/'capture.json'):raise ValueError('Window belongs to another ownership capture')
    bindings={'ownership':digest(ownership/'capture.json'),'recovery':digest(recovery/'recovery.json'),'window':digest(boundary/'window.json')}
    grouped={}
    for collection in m.base.SPECS:
        for row in json.loads((ownership/f'inventory/{collection}-observations.json').read_text()):grouped.setdefault(row['observedOwner'],[]).append(row)
    owners=sorted(grouped);blocks={int(s):v[boundary_name]['atOrBefore'] for s,v in w['boundaries'].items()}
    saved_blocks={}
    if reuse_equal_roots:
        for shard in range(3):
            b=json.loads((ownership/f"network/shard-{shard}-block.json").read_text())["data"]["block"]
            following=json.loads((ownership/f"network/shard-{shard}-execution-confirmation.json").read_text())["data"]["block"]
            b["executionRootHash"]=m.execution_root(b,following);saved_blocks[shard]=b
    root=Path(output)
    if resume:
        report=json.loads((root/'holdings.json').read_text(),object_pairs_hook=m.base.unique_keys)
        if report.get('bindings')!=bindings or report.get('mode')!='historical-pittz-holdings-comparison' or any(report.get(k) is not False for k in ('publicationReady','eligibilityVerified','continuousOwnershipVerified')) or report.get('startMs')!=w['startMs'] or report.get('cutoffMs')!=w['cutoffMs']:raise ValueError('Resume source/readiness mismatch')
        if report.get('boundaryName','start')!=boundary_name or report.get('reuseEqualRoots',False)!=reuse_equal_roots:raise ValueError('Resume boundary/reuse mismatch')
        allowed={f'control-{s}' for s in range(3)} | {f'wallet-{i:04}' for i in range(len(owners))} | {f'nft-{i:04}-{r["identifier"]}' for i,o in enumerate(owners) for r in grouped[o]}
        if (set(report['sources']) | set(report['results'])) - allowed:raise ValueError('Unexpected retained request key')
        # Only bulk outcomes survive long enough to be recomputed below. Point
        # outcomes are regenerated from retained bytes for failed bulk wallets.
        report['results']={k:v for k,v in report['results'].items() if k.startswith('wallet-')}
    else:
        root.mkdir(parents=True,exist_ok=False)
        report={'mode':'historical-pittz-holdings-comparison','bindings':bindings,'boundaryName':boundary_name,'reuseEqualRoots':reuse_equal_roots,'startMs':w['startMs'],'cutoffMs':w['cutoffMs'],
                'publicationReady':False,'eligibilityVerified':False,'continuousOwnershipVerified':False,
                'sources':{},'results':{},'controls':{},'expectedWallets':len(owners),'expectedNFTs':6705,
                'limitations':['Matching endpoints do not prove uninterrupted ownership.',
                               *(['Saved ending holdings precede this proposal cutoff by up to 20 seconds on shards 0 and 1.'] if boundary_name=='start' else []),
                               'Finalized execution boundaries, complete transfer history and marketplace scope remain unverified.']}
    def save():
        tmp=root/'holdings.json.tmp';tmp.write_text(json.dumps(report,indent=2)+'\n');tmp.replace(root/'holdings.json')
    def retained(key,url):
        source=report['sources'].get(key)
        if not source:return None
        if source['url']!=url:raise ValueError('Retained request identity mismatch')
        path=(root/source['path']).resolve()
        if not path.is_relative_to(root.resolve()):raise ValueError('Unsafe evidence path')
        body=path.read_bytes()
        if len(body)!=source['bytes'] or hashlib.sha256(body).hexdigest()!=source['sha256']:raise ValueError('Retained response changed')
        return body,source['httpStatus']
    def fetch(job):
        key,url=job
        try:
            old=retained(key,url)
            if old:return key,url,*old,None
            body,status=request(url);return key,url,body,status,None
        except Exception as error:return key,url,None,None,str(error)
    def record(result):
        key,url,body,status,error=result
        if error:report['results'][key]={'status':'unresolved','error':error};save();return None
        if key not in report['sources']:
            name=f'{key}.json';(root/name).write_bytes(body)
            report['sources'][key]={'path':name,'url':url,'httpStatus':status,'bytes':len(body),'sha256':hashlib.sha256(body).hexdigest()}
        save();return json.loads(body,object_pairs_hook=m.base.unique_keys),status
    save()
    # Fresh bulk-selector controls for each shard; existing point controls alone are insufficient.
    for shard in range(3):
        owner=next(o for o in owners if m.shard_for(o)==shard)
        key=f'control-{shard}';url=m.base.GATEWAY+f'/address/{owner}/esdt?blockNonce=999999999999'
        data=record(fetch((key,url)))
        if not data or data[1]==200 or not any(t in str(data[0].get('error','')).lower() for t in ('nonce','block','header')):raise ValueError('Bulk selector control failed')
        report['controls'][str(shard)]=True;save()
    pending=[]
    for i,owner in enumerate(owners):
        block=blocks[m.shard_for(owner)];key=f'wallet-{i:04}'
        url=m.base.GATEWAY+f'/address/{owner}/esdt?blockNonce={block["nonce"]}'
        if reuse_equal_roots:
            reused=equivalent_root_rows(saved_blocks[m.shard_for(owner)],block,grouped[owner])
            if reused is not None:
                report['results'][key]=reused
                continue
        if key in report['results']:
            # Recompute from retained bytes rather than trusting saved derived success.
            data=retained(key,url)
            if data is None:
                report['results'][key]={'status':'unresolved','error':'No retained response bytes'}
            else:
                try:
                    if data[1]!=200:raise ValueError('Bulk HTTP error')
                    report['results'][key]={'status':'reviewed','rows':check_response(json.loads(data[0],object_pairs_hook=m.base.unique_keys),block,grouped[owner])}
                except ValueError as e:report['results'][key]={'status':'unresolved','error':str(e)}
            continue
        pending.append((key,url,owner))
    if limit is not None:pending=pending[:limit]
    lookup={key:owner for key,url,owner in pending}
    with ThreadPoolExecutor(max_workers=4) as pool:
        for future in as_completed([pool.submit(fetch,(key,url)) for key,url,owner in pending]):
            result=future.result();key=result[0];data=record(result);owner=lookup[key]
            if data:
                try:
                    if data[1]!=200:raise ValueError(f'Bulk HTTP {data[1]}')
                    report['results'][key]={'status':'reviewed','rows':check_response(data[0],blocks[m.shard_for(owner)],grouped[owner])}
                except ValueError as e:report['results'][key]={'status':'unresolved','error':str(e)}
            save()
            if sum(k.startswith('wallet-') for k in report['results'])%50==0:print('Bulk wallets reviewed:',sum(k.startswith('wallet-') for k in report['results']),flush=True)
    complete=all(f'wallet-{i:04}' in report['results'] for i in range(len(owners)))
    if complete:
        jobs=[];points={}
        for i,owner in enumerate(owners):
            if report['results'][f'wallet-{i:04}']['status']!='unresolved':continue
            block=blocks[m.shard_for(owner)]
            for row in grouped[owner]:
                key=f'nft-{i:04}-{row["identifier"]}';url=m.base.GATEWAY+f'/address/{owner}/nft/{row["collection"]}/nonce/{row["nonce"]}?blockNonce={block["nonce"]}'
                points[key]=(row,block)
                jobs.append((key,url))
        with ThreadPoolExecutor(max_workers=4) as pool:
            for result in pool.map(fetch,jobs):
                key=result[0];data=record(result)
                if data:
                    try:
                        if data[1]!=200:raise ValueError(f'Point HTTP {data[1]}')
                        row,block=points[key];report['results'][key]={'status':'reviewed','rows':check_response(data[0],block,[row],True)}
                    except ValueError as e:report['results'][key]={'status':'unresolved','error':str(e)}
                save()
    rows={}
    for result in report['results'].values():
        for row in result.get('rows',[]):
            if row['identifier'] in rows:raise ValueError('Duplicate derived NFT outcome')
            rows[row['identifier']]=row['status']
    report['summary']={'bulkWalletsAttempted':sum(f'wallet-{i:04}' in report['results'] for i in range(len(owners))),
        'sameOwnerObserved':sum(v=='same-owner-observed' for v in rows.values()),
        'absentFromCandidateWallet':sum(v=='absent-from-candidate-wallet' for v in rows.values()),'unresolvedNFTs':6705-len(rows)}
    if boundary_name=='cutoff':
        reused=[r for r in report['results'].values() if r.get('status')=='root-equivalent-source-reuse']
        report['summary'].update(walletsReviewed=report['summary']['bulkWalletsAttempted'],bulkWalletsAttempted=sum(k.startswith('wallet-') for k in report['sources']),rootEquivalentWallets=len(reused),rootEquivalentNFTs=sum(len(r['rows']) for r in reused))
    report['status']='historical-holdings-compared-continuity-unverified' if len(rows)==6705 else ('needs-source-review' if complete else 'paused')
    save();return report

if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    for name in ('output','ownership','recovery','boundary'):parser.add_argument(name)
    parser.add_argument('--resume',action='store_true');parser.add_argument('--wallet-limit',type=int)
    parser.add_argument('--boundary-name',choices=['start','cutoff'],default='start')
    parser.add_argument('--reuse-equal-roots',action='store_true')
    args=parser.parse_args()
    if args.wallet_limit is not None and args.wallet_limit<0:parser.error('wallet limit must be nonnegative')
    r=run(args.output,args.ownership,args.recovery,args.boundary,args.resume,args.wallet_limit,boundary_name=args.boundary_name,reuse_equal_roots=args.reuse_equal_roots)
    print(json.dumps({'status':r['status'],**r['summary']},indent=2))
