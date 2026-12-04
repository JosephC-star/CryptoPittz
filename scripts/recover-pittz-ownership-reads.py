"""Explicit read-only targeted recovery for unresolved ownership wallets; keeps original errors."""
import argparse
import hashlib
import json
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import importlib.util
spec=importlib.util.spec_from_file_location('review_capture',Path(__file__).with_name('review-pittz-ownership-capture.py'))
reviewer=importlib.util.module_from_spec(spec);spec.loader.exec_module(reviewer)
m=reviewer.collector


def recover(capture_directory, output_directory, request=m.probe.fetch):
    root=Path(capture_directory);initial=reviewer.review(root)
    if initial.get('bulkWalletAttemptsComplete') is not True:
        raise ValueError('Finish or resume all bulk wallet batches before targeted recovery')
    output=Path(output_directory);output.mkdir(parents=True,exist_ok=False)
    report={'mode':'targeted-pittz-ownership-recovery','status':'incomplete','publicationReady':False,'eligibilityVerified':False,
            'sourceCaptureManifestSha256':hashlib.sha256((root/'capture.json').read_bytes()).hexdigest(),
            'sources':[],'matchedNFTs':0,'errors':[]}
    def save():(output/'recovery.json').write_text(json.dumps(report,indent=2)+'\n')
    save();unresolved={w['owner'] for w in initial['unresolvedWallets']};rows=[];blocks={}
    for collection in m.base.SPECS:
        rows.extend(r for r in json.loads((root/f'inventory/{collection}-observations.json').read_text()) if r['observedOwner'] in unresolved)
    for shard in range(3):
        b=json.loads((root/f'network/shard-{shard}-block.json').read_text())['data']['block']
        following=json.loads((root/f'network/shard-{shard}-execution-confirmation.json').read_text())['data']['block']
        b['executionRootHash']=m.execution_root(b,following);blocks[shard]=b
    report['expectedNFTs']=len(rows);save()
    def read(row):
        owner=row['observedOwner'];block=blocks[m.shard_for(owner)]
        url=m.base.GATEWAY+f'/address/{owner}/nft/{row["collection"]}/nonce/{row["nonce"]}?blockNonce={block["nonce"]}'
        started=m.base.utc_now()
        try:
            body,status=request(url)
            return row,block,url,started,body,status,None
        except Exception as error:return row,block,url,started,None,None,str(error)
    with ThreadPoolExecutor(max_workers=4) as pool:
        for i,(row,block,url,started,body,status,error) in enumerate(pool.map(read,rows)):
            owner=row['observedOwner']
            try:
                if error:raise ValueError(error)
                name=f'nft-{i:04}.json';(output/name).write_bytes(body)
                report['sources'].append({'path':name,'url':url,'startedAt':started,'finishedAt':m.base.utc_now(),'httpStatus':status,
                                          'bytes':len(body),'sha256':hashlib.sha256(body).hexdigest(),'identifier':row['identifier'],'owner':owner})
                save()
                if status!=200:raise ValueError(f'Targeted HTTP {status}')
                m.verify_nft(json.loads(body,object_pairs_hook=m.base.unique_keys),block,row)
                report['matchedNFTs']+=1
            except Exception as error:report['errors'].append({'identifier':row['identifier'],'owner':owner,'reason':str(error)})
            save()
    if not report['errors'] and report['matchedNFTs']==len(rows):report['status']='targeted-reads-matched'
    save();return report


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('capture_directory',type=Path);parser.add_argument('output_directory',type=Path)
    args=parser.parse_args();r=recover(args.capture_directory,args.output_directory)
    print(json.dumps({k:r[k] for k in ('status','expectedNFTs','matchedNFTs','errors')},indent=2))
    if r['status']=='incomplete':raise SystemExit(1)
