"""Revalidate retained ownership bytes against linked execution results; no eligibility output."""
import argparse
import json
from pathlib import Path
import importlib.util
spec=importlib.util.spec_from_file_location('ownership_capture',Path(__file__).with_name('collect-pittz-ownership.py'))
collector=importlib.util.module_from_spec(spec);spec.loader.exec_module(collector)


def review(directory, recovery_directory=None):
    root=Path(directory)
    integrity=collector.base.verify_capture(root,expected_mode='pittz-block-pinned-ownership-capture')
    manifest=json.loads((root/'capture.json').read_text(),object_pairs_hook=collector.base.unique_keys)
    grouped={};blocks={};errors=[];matched=[]
    for collection,expected in collector.base.SPECS.items():
        rows=json.loads((root/f'inventory/{collection}-observations.json').read_text())
        if len(rows)!=expected or len({r['nonce'] for r in rows})!=expected or any(r['collection']!=collection for r in rows):
            raise ValueError('Incomplete or duplicate ownership inventory')
        for row in rows:grouped.setdefault(row['observedOwner'],[]).append(row)
    for shard in range(3):
        block=json.loads((root/f'network/shard-{shard}-block.json').read_text())['data']['block']
        following=json.loads((root/f'network/shard-{shard}-execution-confirmation.json').read_text())['data']['block']
        block['executionRootHash']=collector.execution_root(block,following)
        blocks[shard]=block
    controls=[s for s in manifest['sources'] if s['url'].endswith('/esdt?blockNonce=999999999999')]
    if len(controls)!=3:raise ValueError('Three shard selector controls required')
    control_shards=set()
    for source in controls:
        owner=source['url'].split('/address/',1)[1].split('/',1)[0]
        control_shards.add(collector.shard_for(owner))
        response=json.loads((root/source['path']).read_text())
        error=str(response.get('error','')).lower()
        if response.get('code')=='successful' or not any(w in error for w in ('block','nonce','header')):raise ValueError('Invalid block control not confirmed')
    if control_shards!={0,1,2}:raise ValueError('Missing shard selector control')
    for owner,rows in sorted(grouped.items()):
        block=blocks[collector.shard_for(owner)]
        url=collector.base.GATEWAY+f'/address/{owner}/esdt?blockNonce={block["nonce"]}'
        sources=[s for s in manifest['sources'] if s['url']==url]
        try:
            if len(sources)!=1 or sources[0]['httpStatus']!=200:raise ValueError('Successful wallet response not uniquely retained')
            response=json.loads((root/sources[0]['path']).read_text(),object_pairs_hook=collector.base.unique_keys)
            matched.extend(collector.verify_wallet(response,block,rows))
        except Exception as error:errors.append({'owner':owner,'expectedNFTs':len(rows),'reason':str(error)})
    original_errors=list(errors)
    if recovery_directory is not None:
        import hashlib
        recovery_root=Path(recovery_directory)
        recovery=json.loads((recovery_root/'recovery.json').read_text(),object_pairs_hook=collector.base.unique_keys)
        if recovery.get('mode')!='targeted-pittz-ownership-recovery' or recovery.get('publicationReady') is not False or recovery.get('eligibilityVerified') is not False or recovery.get('sourceCaptureManifestSha256')!=hashlib.sha256((root/'capture.json').read_bytes()).hexdigest():
            raise ValueError('Recovery is not bound to this source capture')
        recovered={};unresolved_owners={e['owner'] for e in errors}
        for source in recovery['sources']:
            path=(recovery_root/source['path']).resolve()
            if recovery_root.resolve() not in path.parents:raise ValueError('Unsafe recovery source path')
            body=path.read_bytes()
            if len(body)!=source['bytes'] or hashlib.sha256(body).hexdigest()!=source['sha256']:raise ValueError('Recovery source bytes changed')
            owner=source['owner']
            if owner not in unresolved_owners:raise ValueError('Unexpected recovery owner')
            row=next((r for r in grouped[owner] if r['identifier']==source['identifier']),None)
            key=(owner,source['identifier'])
            if row is None or key in recovered:raise ValueError('Unexpected or duplicate recovery NFT')
            block=blocks[collector.shard_for(owner)]
            expected_url=collector.base.GATEWAY+f'/address/{owner}/nft/{row["collection"]}/nonce/{row["nonce"]}?blockNonce={block["nonce"]}'
            if source['url']!=expected_url or source['httpStatus']!=200:continue
            try:recovered[key]=collector.verify_nft(json.loads(body,object_pairs_hook=collector.base.unique_keys),block,row)
            except ValueError:continue
        errors=[]
        for owner in sorted(unresolved_owners):
            if all((owner,row['identifier']) in recovered for row in grouped[owner]):
                matched.extend(recovered[(owner,row['identifier'])] for row in grouped[owner])
            else:errors.append({'owner':owner,'expectedNFTs':len(grouped[owner]),'reason':'Targeted recovery incomplete'})
    return {'mode':'retained-pittz-ownership-review','status':'ownership-reconciled-with-coverage-gaps' if not errors else 'blocked',
            'bulkWalletAttemptsComplete':len(manifest['walletResults'])==len(grouped),
            'recoveryUsed':recovery_directory is not None,'originalBulkUnresolvedWallets':original_errors,
            'expectedNFTs':sum(collector.base.SPECS.values()),'matchedNFTs':len(matched),'wallets':len(grouped),
            'contractHeldNFTs':sum(r['contractHeld'] for r in matched),'unresolvedWallets':errors,
            'integrity':integrity,'publicationReady':False,'eligibilityVerified':False,
            'listingStatus':'unknown','continuous48HourOwnershipVerified':False,
            'executionRoots':{str(shard):block['executionRootHash'] for shard,block in blocks.items()}}


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('directory',type=Path);parser.add_argument('--recovery',type=Path);args=parser.parse_args()
    result=review(args.directory,args.recovery);print(json.dumps(result,indent=2))
    if result['status']=='blocked':raise SystemExit(1)
