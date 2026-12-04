"""Reconcile saved custody scopes and keep coverage uncertainty out of allocations."""
import argparse
import hashlib
import importlib.util
import json
import shutil
import tempfile
from collections import Counter
from pathlib import Path

spec=importlib.util.spec_from_file_location('holdings',Path(__file__).with_name('check-pittz-historical-holdings.py'))
h=importlib.util.module_from_spec(spec);spec.loader.exec_module(h)
m=h.m
load=lambda p:json.loads(Path(p).read_text(),object_pairs_hook=m.base.unique_keys)
sha=lambda p:hashlib.sha256(Path(p).read_bytes()).hexdigest()
NAMES={'PITTZ-1a4c2d':'original','PITTZVICE-c3ec94':'vice'}


def classify(inventory,venues):
    """Contract custody excludes regardless of whether its marketplace is recognized."""
    identities={(r['collection'],r['nonce']) for r in inventory}
    if len(identities)!=len(inventory):raise ValueError('Duplicate inventory')
    canonical={};seen=set()
    for name,review in venues.items():
        for auction in review['auctions']:
            key=(auction['collection'],auction['nonce'])
            if key not in identities or key in seen:raise ValueError('Unknown or overlapping venue custody')
            seen.add(key);canonical[key]=(name,review['contract'])
    rows=[]
    for nft in inventory:
        key=(nft['collection'],nft['nonce']);owner=nft['observedOwner'];contract=m.address_bytes(owner)[:8]==bytes(8)
        venue=canonical.get(key)
        if venue and (not contract or owner!=venue[1]):raise ValueError('Auction/custody owner mismatch')
        rows.append({'identifier':nft['identifier'],'collection':NAMES[nft['collection']],'nonce':nft['nonce'],'rank':nft['rank'],'wallet':owner,
                     'contractHeld':contract,'canonicalVenue':venue[0] if venue else None,
                     'decision':'excluded-contract-custody' if contract else 'blocked-source-coverage',
                     'canonicalListingScope':'stored-custody-record' if venue else ('other-contract-custody' if contract else 'not-in-reviewed-custody-sets'),
                     'globalListingStatus':'unknown','eligible':False})
    return rows


def venue_review(module_name,query,ownership,inventory,views):
    module=m.helper(module_name);q=Path(query);capture=load(q/'query-capture.json');source=sha(ownership/'capture.json')
    if capture.get('sourceCaptureManifestSha256')!=source or capture.get('publicationReady') is not False or capture.get('eligibilityVerified') is not False:raise ValueError('Venue source binding mismatch')
    contract=module.OOX if hasattr(module,'OOX') else module.XOXNO
    block=load(ownership/'network/shard-2-block.json')['data']['block'];confirmation=load(ownership/'network/shard-2-execution-confirmation.json')['data']['block']
    expected={}
    for collection in m.base.SPECS:
        for view in views:
            name=collection+'-query.json' if len(views)==1 else (collection+'.json' if view=='getTokenItemsForSale' else collection+'-'+view+'.json')
            expected[name]=(block['nonce'],{'scAddress':contract,'funcName':view,'args':[collection.encode().hex()]})
    expected['invalid-block.json']=(999999999999,{'scAddress':contract,'funcName':views[0],'args':['PITTZ-1a4c2d'.encode().hex()]})
    expected['contract-account.json']=(block['nonce'],None)
    sources=capture.get('sources',[])
    if len(sources)!=len(expected) or {s['path'] for s in sources}!=set(expected):raise ValueError('Venue request coverage differs')
    for s in sources:
        path=q/s['path'];body=path.read_bytes();nonce,request=expected[s['path']]
        url=m.base.GATEWAY+(f'/address/{contract}' if request is None else '/vm-values/query')+f'?blockNonce={nonce}'
        if s['url']!=url or s.get('request')!=request or s.get('method')!=('GET' if request is None else 'POST') or s.get('readOnly') is not True or len(body)!=s['bytes'] or hashlib.sha256(body).hexdigest()!=s['sha256']:
            raise ValueError('Venue raw source identity/integrity mismatch')
        if s['path']!='invalid-block.json' and s['httpStatus']!=200:raise ValueError('Unsuccessful venue response')
    if len(views)==1:
        responses={c:load(q/(c+'-query.json')) for c in m.base.SPECS}
    else:
        responses={c:{v:load(q/(c+'.json' if v=='getTokenItemsForSale' else c+'-'+v+'.json')) for v in views} for c in m.base.SPECS}
    return module.review(responses,block,confirmation,inventory,load(q/'invalid-block.json'),load(q/'contract-account.json'))


def review(ownership,recovery,history,cutoff,oox,xoxno,movement_events=None,movement_anchors=None,capture_movement_anchors=False):
    ownership,recovery,history,cutoff,oox,xoxno=map(Path,(ownership,recovery,history,cutoff,oox,xoxno))
    window=cutoff/'window';w=h.window.verify(window)
    initial=m.helper('review-pittz-ownership-capture.py').review(ownership,recovery)
    if initial['matchedNFTs']!=6705 or initial['unresolvedWallets']:raise ValueError('Full ownership reconciliation required')
    inventory=[r for c in m.base.SPECS for r in load(ownership/f'inventory/{c}-observations.json')]
    movement=None;anchor_hash=None
    if (movement_events is None)!=(movement_anchors is None):raise ValueError('Both movement events and starting anchors required')
    if movement_events is not None:
        movement_module=m.helper('pittz-movement-window.py')
        movement=movement_module.context(movement_events,history/'transfer-index',inventory,window)
        if capture_movement_anchors:movement_module.capture_anchors(movement_anchors,movement,inventory)
        anchor_hash=movement_module.verify_anchors(movement_anchors,movement,inventory)
    def no_network(url):raise ValueError('Missing retained holdings response; coverage review cannot fetch '+url)
    # Never mutate original evidence merely to revalidate its derived outcomes.
    with tempfile.TemporaryDirectory() as temporary:
        results={}
        for name,path,side,reuse in [('starting',history/'holdings','start',False),('cutoff',cutoff/'cutoff-holdings','cutoff',True)]:
            dest=Path(temporary)/name;shutil.copytree(path,dest)
            r=h.run(dest,ownership,recovery,window,True,0,no_network,boundary_name=side,reuse_equal_roots=reuse)
            if movement is None or name=='cutoff':
                if r['summary']['sameOwnerObserved']!=6705 or r['summary']['unresolvedNFTs'] or r['summary']['absentFromCandidateWallet']:raise ValueError('Full endpoint holdings mismatch')
            else:
                statuses={row['identifier']:row['status'] for result in r['results'].values() for row in result.get('rows',[])}
                for nft in inventory:
                    key=(nft['collection'],nft['nonce']);status=statuses.get(nft['identifier'])
                    if key not in movement['touched'] and status!='same-owner-observed':raise ValueError('Untouched NFT lacks a confirmed starting holding')
                    if key in movement['touched'] and ((status=='same-owner-observed' and movement['startOwners'][key]!=movement['cutoffOwners'][key]) or (status=='absent-from-candidate-wallet' and movement['startOwners'][key]==movement['cutoffOwners'][key])):raise ValueError('Starting candidate and supplemental anchor contradict')
                r['summary']['supplementalStartingProofs']=len(movement['touched'])
            results[name]=r['summary']
    if movement is None:
        events=m.helper('check-pittz-event-index.py').review(cutoff/'raw-events',window)
        if any(c['windowTopicEvents']!=0 for c in events['collections'].values()):raise ValueError('Nonempty event range requires ordered movement replay')
        transfer_root=history/'transfer-index';m.base.verify_capture(transfer_root)
        transfer=load(transfer_root/'capture.json')
        w=load(window/'window.json')
        if transfer['window']['start']!=w['startMs']//1000 or transfer['window']['cutoff']!=w['cutoffMs']//1000:raise ValueError('Transfer window mismatch')
        for c in m.base.SPECS:
            prefix=transfer_root/f'history/{c}'
            if load(str(prefix)+'-count-before.json')!=0 or load(str(prefix)+'-count-after.json')!=0 or load(str(prefix)+'-page-0000.json')!=[]:raise ValueError('Nonempty transfer range requires movement replay')
    inventory=[r for c in m.base.SPECS for r in load(ownership/f'inventory/{c}-observations.json')]
    venues={'OOX':venue_review('review-oox-collection-state.py',oox,ownership,inventory,['getAuctionsByCollection']),
            'XOXNO':venue_review('review-xoxno-collection-state.py',xoxno,ownership,inventory,['getTokenItemsForSale','getTokenItemsForSaleCount','getAuctionsForTicker','getFullAuctionsForTicker'])}
    target=w['boundaries']['2']['cutoff']['atOrBefore']
    if any((v['blockNonce'],v['blockHash'],v['executionRootHash'])!=(target['nonce'],target['hash'],target['executionRootHash']) for v in venues.values()):raise ValueError('Venue state is not at the exact cutoff')
    rows=classify(inventory,venues);counts=Counter(r['decision'] for r in rows)
    contracts=Counter(r['wallet'] for r in rows if r['contractHeld'])
    blockers=[{'code':'history-assurance','reason':'Public transfer and raw-event indexes agree, but independent complete history has not been established.'},
              {'code':'listing-scope','reason':'Canonical OOX/XOXNO custody sets are reconciled; universal unlisted status is not established for wallet-held NFTs.'},
              {'code':'production-boundary','reason':'The reviewed proposal-time cutoff convention and production launch date need final confirmation.'}]
    report={'schemaVersion':1,'mode':'read-only-pittz-coverage-review','status':'blocked-coverage','publicationReady':False,'eligibilityVerified':False,
            'continuousOwnershipVerified':False,'globalListingCoverageComplete':False,'cutoffMs':w['cutoffMs'],'startingMs':w['startMs'],
            'summary':{'totalNFTs':len(rows),'confirmedContractExclusions':counts['excluded-contract-custody'],'walletHeldBlocked':counts['blocked-source-coverage'],
                       'canonicalCustodyRecords':sum(len(v['auctions']) for v in venues.values()),'otherContractExclusions':sum(r['contractHeld'] and r['canonicalVenue'] is None for r in rows)},
            'endpointHoldings':results,'venueScopes':{name:{'contract':v['contract'],'codeHash':v['codeHash'],'NFTs':len(v['auctions']),'scope':'canonical-contract-stored-custody-only'} for name,v in venues.items()},
            'contractExclusions':[{'wallet':owner,'NFTs':n,'requiresVenueDecoderToExclude':False} for owner,n in sorted(contracts.items())],
            'blockers':blockers,'rows':rows,'sourceManifestSha256':{name:sha(path) for name,path in [('ownership',ownership/'capture.json'),('recovery',recovery/'recovery.json'),('starting',history/'holdings/holdings.json'),('cutoff',cutoff/'cutoff-holdings/holdings.json'),('window',window/'window.json'),('events',Path(movement_events)/'movements.json' if movement is not None else cutoff/'raw-events/events.json'),('oox',oox/'query-capture.json'),('xoxno',xoxno/'query-capture.json')]}}


    if movement is not None:
        report['movementEvidence']=movement_module.a.reconcile(movement['moves'],inventory,movement['startOwners'],movement['cutoffOwners'],w['startMs'],w['cutoffMs'])
        report['movementReview']=movement['summary']
        report['movementSourceBindings']={**movement['bindings'],'startingAnchors':anchor_hash}
        report['sourceManifestSha256']['events']=hashlib.sha256(json.dumps({'eventCapture':movement['bindings']['events'],'startingAnchors':anchor_hash},sort_keys=True).encode()).hexdigest()
        report['sourceManifestSha256']['starting']=hashlib.sha256(json.dumps({'candidateHoldings':sha(history/'holdings/holdings.json'),'startingAnchors':anchor_hash},sort_keys=True).encode()).hexdigest()
    return report


def v1_evidence(report):
    """Create scoped draft evidence only after the caller's complete offline review."""
    if report.get('mode')!='read-only-pittz-coverage-review' or report.get('publicationReady') is not False or report.get('eligibilityVerified') is not False or report['cutoffMs']-report['startingMs']!=172800000:
        raise ValueError('Complete read-only source review required')
    rows=report['rows']
    if len(rows)!=6705 or len({(r['collection'],r['nonce']) for r in rows})!=6705 or set(report['venueScopes'])!={'OOX','XOXNO'}:
        raise ValueError('Complete inventory and canonical scopes required')
    cutoff=__import__('datetime').datetime.fromtimestamp(report['cutoffMs']/1000,__import__('datetime').timezone.utc).isoformat()
    inventory=[{k:r[k] for k in ('collection','nonce','rank')} for r in rows]
    reference=sorted([[f"{r['collection']}:{r['nonce']}",r['rank']] for r in rows])
    digest=hashlib.sha256(json.dumps(reference,separators=(',',':')).encode()).hexdigest()
    marker={'schemaVersion':1,'mode':'official-index-v1-reviewed-evidence','policyProfile':'official-index-OOX-XOXNO-v1',
            'status':'source-reconciled','assurance':'official-index-reconciled','listingScope':'canonical-OOX-XOXNO-plus-all-contract-held',
            'cutoff':cutoff,'inventorySha256':digest,'sourceManifestSha256':report['sourceManifestSha256']}
    nfts=[]
    for row in rows:
        contract=m.address_bytes(row['wallet'])[:8]==bytes(8)
        if contract!=row['contractHeld']:raise ValueError('Custody classification mismatch')
        nfts.append({**{k:row[k] for k in ('collection','nonce','rank')},'evidence':'verified',
                     'anchor':{'wallet':row['wallet'],'listed':row['canonicalVenue'] is not None,'escrow':contract},'events':[]})
    if 'movementEvidence' in report:
        movement_rows=report['movementEvidence']
        expected={(r['collection'],r['nonce']):r['rank'] for r in inventory}
        observed={(r['collection'],r['nonce']):r['rank'] for r in movement_rows}
        if len(movement_rows)!=len(inventory) or expected!=observed:raise ValueError('Movement evidence inventory mismatch')
        nfts=movement_rows
    return {'cutoff':cutoff,'sourceCoverage':marker,'nfts':nfts},inventory

if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__)
    for name in ('ownership','recovery','history','cutoff','oox','xoxno','output'):p.add_argument(name,type=Path)
    p.add_argument('--policy-profile',choices=['review-only','official-index-OOX-XOXNO-v1'],default='review-only')
    p.add_argument('--movement-events',type=Path);p.add_argument('--movement-anchors',type=Path);p.add_argument('--capture-movement-anchors',action='store_true')
    a=p.parse_args()
    if bool(a.movement_events)!=bool(a.movement_anchors) or (a.capture_movement_anchors and not a.movement_events):p.error('Movement event capture and anchor directory must be supplied together')
    r=review(a.ownership,a.recovery,a.history,a.cutoff,a.oox,a.xoxno,a.movement_events,a.movement_anchors,a.capture_movement_anchors);a.output.mkdir(parents=True,exist_ok=False)
    (a.output/'coverage.json').write_text(json.dumps(r,indent=2)+'\n')
    cutoff=__import__('datetime').datetime.fromtimestamp(r['cutoffMs']/1000,__import__('datetime').timezone.utc).isoformat()
    inventory=[{k:row[k] for k in ('collection','nonce','rank')} for row in r['rows']]
    evidence={'cutoff':cutoff,'sourceCoverage':{k:r[k] for k in ('schemaVersion','mode','status','summary','blockers')},'nfts':[{**row,'evidence':'unverified'} for row in inventory]}
    if a.policy_profile=='official-index-OOX-XOXNO-v1':
        evidence,inventory=v1_evidence(r)
        r['selectedPolicyProfile']=a.policy_profile
        r['status']='policy-qualified-review'
        histories={(n['collection'],n['nonce']):n for n in evidence['nfts']}
        under48=set()
        for key,nft in histories.items():
            if any(e['before']['wallet']!=e['after']['wallet'] or (e['before']['escrow'] and not e['after']['escrow']) for e in nft['events']):under48.add(key)
        r['summary']['heldUnder48Hours']=sum(not row['contractHeld'] and (row['collection'],row['nonce']) in under48 for row in r['rows'])
        r['summary']['policyQualifiedWalletHeld']=r['summary']['walletHeldBlocked']-r['summary']['heldUnder48Hours']
        r['summary']['walletHeldBlocked']=0
        r['continuousOwnershipUnderSelectedPolicy']=True
        r['listingCoverageUnderSelectedScope']=True
        r['sourceLimitations']=[b['reason'] for b in r['blockers'][:2]]
        r['blockers']=r['blockers'][2:]
        for row in r['rows']:
            if not row['contractHeld']:
                reset=(row['collection'],row['nonce']) in under48
                row['decision']='excluded-under-48-hours' if reset else 'policy-qualified-wallet-held'
                row['eligible']=not reset
        r['policySelection']='User selected official indexes with safeguards and OOX/XOXNO plus all contract custody exclusion; retrospective draft only.'
        (a.output/'coverage.json').write_text(json.dumps(r,indent=2)+'\n')
    (a.output/'inventory.json').write_text(json.dumps(inventory,indent=2)+'\n');(a.output/'eligibility-input.json').write_text(json.dumps(evidence,indent=2)+'\n')
    print(json.dumps(r['summary'],indent=2))
