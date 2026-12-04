"""Strict OOX collection-auction decoding. Covers saved OOX custody only, not global eligibility."""
import argparse
import base64
import json
import hashlib
from urllib.request import Request, urlopen
from urllib.error import HTTPError
import importlib.util
from pathlib import Path

spec=importlib.util.spec_from_file_location('ownership',Path(__file__).with_name('collect-pittz-ownership.py'))
ownership=importlib.util.module_from_spec(spec);spec.loader.exec_module(ownership)
OOX='erd1qqqqqqqqqqqqqpgqwp73w2a9eyzs64eltupuz3y3hv798vlv899qrjnflg'

class Reader:
    def __init__(self,raw):self.raw=raw;self.offset=0
    def take(self,n):
        if n<0 or self.offset+n>len(self.raw):raise ValueError('Truncated OOX auction')
        result=self.raw[self.offset:self.offset+n];self.offset+=n;return result
    def uint(self,n):return int.from_bytes(self.take(n),'big')
    def blob(self):
        n=self.uint(4)
        if n>1024:raise ValueError('Oversized nested auction field')
        return self.take(n)
    def integer(self):return int.from_bytes(self.blob(),'big')
    def text(self):return self.blob().decode('utf-8',errors='strict')


def decode_auction(value):
    if not isinstance(value,str) or len(value)>8192:raise ValueError('Invalid OOX auction encoding')
    r=Reader(base64.b64decode(value,validate=True))
    collection=r.text();nonce=r.uint(8);quantity=r.integer();auction_type=r.uint(1);auction_id=r.uint(8)
    payment_token=r.text();payment_nonce=r.uint(8);minimum=r.integer();option=r.uint(1)
    if option not in (0,1):raise ValueError('Unknown OOX option discriminant')
    maximum=r.integer() if option else None
    increment=r.integer();start=r.uint(8);deadline=r.uint(8);seller=r.take(32).hex()
    current_bid=r.integer();winner=r.take(32).hex();market_cut=r.integer();royalties=r.integer()
    if r.offset!=len(r.raw):raise ValueError('Unexpected trailing auction bytes')
    if collection not in ownership.base.SPECS or nonce<1 or quantity!=1 or auction_type!=1 or auction_id<1:
        raise ValueError('Expected a unit Pittz NFT auction')
    return {'collection':collection,'nonce':nonce,'auctionId':auction_id,'quantity':quantity,'auctionType':auction_type,
            'paymentToken':payment_token,'paymentNonce':payment_nonce,'minBid':str(minimum),'maxBid':str(maximum) if maximum is not None else None,
            'minBidDiff':str(increment),'startTime':start,'deadline':deadline,'sellerHex':seller,
            'currentBid':str(current_bid),'winnerHex':winner,'marketplaceCutPercentage':str(market_cut),'royaltiesPercentage':str(royalties)}


def check_block_info(response,block):
    info=(response.get('data') or {}).get('blockInfo') or {}
    if response.get('code')!='successful' or type(info.get('nonce')) is not int or info['nonce']!=block['nonce'] or info.get('hash')!=block['hash'] or info.get('rootHash')!=block['executionRootHash']:
        raise ValueError('OOX query block/execution root mismatch')


def review(responses,block,confirmation,inventory,control,account):
    if block.get('chainID')!='1' or block.get('shard')!=ownership.shard_for(OOX):raise ValueError('Wrong OOX network/shard')
    block={**block,'executionRootHash':ownership.execution_root(block,confirmation)}
    error=str(control.get('error','')).lower()
    if control.get('code')=='successful' or not any(word in error for word in ('block','nonce','header')):
        raise ValueError('Historical query selector control not confirmed')
    check_block_info(account,block)
    contract=(account.get('data') or {}).get('account') or {}
    if contract.get('address')!=OOX or not isinstance(contract.get('codeHash'),str):raise ValueError('OOX account/code identity missing')
    if len(base64.b64decode(contract['codeHash'],validate=True))!=32:raise ValueError('Malformed OOX code hash')
    reference={};counts={c:0 for c in ownership.base.SPECS}
    for row in inventory:
        collection=row['collection'];nonce=row['nonce'];key=(collection,nonce)
        if collection not in counts or type(nonce) is not int or nonce<1 or key in reference:raise ValueError('Invalid reference identity')
        counts[collection]+=1;reference[key]=row
    if counts!=ownership.base.SPECS:raise ValueError('Complete ownership inventory required')
    auctions=[];seen_ids=set();seen_nfts=set();per_collection={}
    for collection in ownership.base.SPECS:
        response=responses[collection];check_block_info(response,block)
        data=(response['data'].get('data') or {})
        values=data.get('returnData')
        if data.get('returnCode')!='ok' or not isinstance(values,list) or len(values)>counts[collection]:raise ValueError('OOX view failed or returned invalid row count')
        for encoded in values:
            row=decode_auction(encoded);key=(row['collection'],row['nonce'])
            if row['collection']!=collection or row['auctionId'] in seen_ids or key in seen_nfts:raise ValueError('Duplicate or mismatched OOX auction')
            if key not in reference:raise ValueError('OOX auction not in reference inventory')
            seen_ids.add(row['auctionId']);seen_nfts.add(key);auctions.append(row)
        per_collection[collection]=len(values)
    custody={key for key,row in reference.items() if row['observedOwner']==OOX}
    if seen_nfts!=custody:raise ValueError('OOX view identities do not exactly reconcile with saved OOX-held inventory')
    return {'mode':'oox-block-pinned-collection-state-review','status':'oox-custody-auctions-reconciled',
            'contract':OOX,'codeHash':contract['codeHash'],'blockNonce':block['nonce'],'blockHash':block['hash'],
            'executionRootHash':block['executionRootHash'],'collectionCounts':per_collection,'matchedOOXHeldNFTs':len(custody),
            'auctions':auctions,'publicationReady':False,'eligibilityVerified':False,'globalListingCoverageComplete':False,
            'continuous48HourOwnershipVerified':False,
            'limitations':['These two collection views reconcile saved custody at this OOX contract only.',
                           'No global unlisted status, unsupported venue coverage or 48-hour event completeness is established.',
                           'Stored auction records are not classified as currently purchasable; deadlines and other contract rules are preserved as data.',
                           'Query provenance and ownership checkpoint integrity must be retained with these responses.']}


def capture_queries(directory, ownership_directory, recovery_directory, venue="OOX"):
    if venue not in ("OOX","XOXNO"):raise ValueError("Unsupported readonly venue")
    contract=OOX if venue=="OOX" else "erd1qqqqqqqqqqqqqpgq6wegs2xkypfpync8mn2sa5cmpqjlvrhwz5nqgepyg8"
    views=("getAuctionsByCollection",) if venue=="OOX" else ("getTokenItemsForSale","getTokenItemsForSaleCount","getAuctionsForTicker","getFullAuctionsForTicker")
    p=Path(ownership_directory)
    reviewer=ownership.helper('review-pittz-ownership-capture.py')
    source_review=reviewer.review(p,recovery_directory)
    if source_review['status']!='ownership-reconciled-with-coverage-gaps' or source_review['matchedNFTs']!=6705:
        raise ValueError('Complete reconciled ownership checkpoint required before queries')
    block=json.loads((p/'network/shard-2-block.json').read_text())['data']['block']
    following=json.loads((p/'network/shard-2-execution-confirmation.json').read_text())['data']['block']
    ownership.execution_root(block,following)
    q=Path(directory);q.mkdir(parents=True,exist_ok=False)
    report={'mode':f'readonly-{venue.lower()}-collection-state-capture','status':'incomplete','publicationReady':False,
            'eligibilityVerified':False,'sourceCaptureManifestSha256':hashlib.sha256((p/'capture.json').read_bytes()).hexdigest(),'sources':[]}
    def save():(q/'query-capture.json').write_text(json.dumps(report,indent=2)+'\n')
    requests=[]
    for collection in ownership.base.SPECS:
        for view in views:
            name=collection+'-query.json' if venue=='OOX' else (collection+'.json' if view=='getTokenItemsForSale' else collection+'-'+view+'.json')
            requests.append((name,f'/vm-values/query?blockNonce={block["nonce"]}',{'scAddress':contract,'funcName':view,'args':[collection.encode().hex()]}))
    requests += [('invalid-block.json','/vm-values/query?blockNonce=999999999999',{'scAddress':contract,'funcName':views[0],'args':['PITTZ-1a4c2d'.encode().hex()]}),('contract-account.json',f'/address/{contract}?blockNonce={block["nonce"]}',None)]
    save()
    try:
        for name,path,payload in requests:
            url=ownership.base.GATEWAY+path;started=ownership.base.utc_now()
            request=Request(url,data=json.dumps(payload).encode() if payload is not None else None,headers={'Content-Type':'application/json'})
            try:response=urlopen(request,timeout=30)
            except HTTPError as error:response=error
            with response:
                if not response.geturl().startswith(ownership.base.GATEWAY+'/'):raise ValueError('Unexpected query response origin')
                body=response.read(2_000_001)
                if len(body)>2_000_000:raise ValueError('Query response too large')
                (q/name).write_bytes(body)
                report['sources'].append({'path':name,'url':url,'method':'POST' if payload is not None else 'GET','readOnly':True,
                                          'request':payload,'startedAt':started,'finishedAt':ownership.base.utc_now(),
                                          'httpStatus':response.code,'bytes':len(body),'sha256':hashlib.sha256(body).hexdigest()});save()
                if name!='invalid-block.json' and response.code!=200:raise ValueError(f'OOX query HTTP {response.code}')
        report['status']='responses-retained-review-required'
    except Exception as error:report['error']=str(error)
    save();return report


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('query_directory',type=Path);parser.add_argument('ownership_directory',type=Path);parser.add_argument('--capture',action='store_true');parser.add_argument('--recovery',type=Path);args=parser.parse_args()
    q=args.query_directory;p=args.ownership_directory
    if args.capture:
        if args.recovery is None:parser.error('--capture requires --recovery from the same saved ownership package')
        captured=capture_queries(q,p,args.recovery)
        if captured['status']=='incomplete':raise ValueError(captured.get('error','Query capture failed'))
    load=lambda f:json.loads(f.read_text(),object_pairs_hook=ownership.base.unique_keys)
    block=load(p/'network/shard-2-block.json')['data']['block'];following=load(p/'network/shard-2-execution-confirmation.json')['data']['block']
    inventory=[row for c in ownership.base.SPECS for row in load(p/f'inventory/{c}-observations.json')]
    result=review({c:load(q/(c+'-query.json')) for c in ownership.base.SPECS},block,following,inventory,load(q/'invalid-block.json'),load(q/'contract-account.json'))
    print(json.dumps(result,indent=2))
