"""Read-only XOXNO state reconciliation for saved canonical-contract custody only."""
import argparse
import base64
import json
import importlib.util
from pathlib import Path

spec=importlib.util.spec_from_file_location('ownership',Path(__file__).with_name('collect-pittz-ownership.py'))
ownership=importlib.util.module_from_spec(spec);spec.loader.exec_module(ownership)
oox=ownership.helper('review-oox-collection-state.py')
XOXNO='erd1qqqqqqqqqqqqqpgq6wegs2xkypfpync8mn2sa5cmpqjlvrhwz5nqgepyg8'
VIEWS=('getTokenItemsForSale','getTokenItemsForSaleCount','getAuctionsForTicker','getFullAuctionsForTicker')


def read_auction(r):
    collection=r.text();nonce=r.uint(8);quantity=r.integer();kind=r.uint(1);payment=r.text();payment_nonce=r.uint(8)
    minimum=r.integer();option=r.uint(1)
    if option not in (0,1):raise ValueError('Unknown XOXNO option')
    maximum=r.integer() if option else None
    start=r.uint(8);deadline=r.uint(8);seller=r.take(32).hex();bid=r.integer();winner=r.take(32).hex();cut=r.integer();royalties=r.integer()
    if collection not in ownership.base.SPECS or nonce<1 or quantity!=1 or kind not in (1,2):raise ValueError('Expected unit Pittz NFT auction')
    return {'collection':collection,'nonce':nonce,'quantity':quantity,'auctionType':kind,'paymentToken':payment,'paymentNonce':payment_nonce,
            'minBid':str(minimum),'maxBid':str(maximum) if maximum is not None else None,'startTime':start,'deadline':deadline,
            'sellerHex':seller,'currentBid':str(bid),'winnerHex':winner,'marketplaceCutPercentage':str(cut),'royaltiesPercentage':str(royalties)}


def decoded(value):
    if not isinstance(value,str) or len(value)>1_000_000:raise ValueError('Invalid XOXNO output encoding')
    return base64.b64decode(value,validate=True)


def scalar(value):
    raw=decoded(value)
    if len(raw)>8:raise ValueError('Oversized u64')
    return int.from_bytes(raw,'big')


def read_values(response,block):
    oox.check_block_info(response,block)
    result=response['data'].get('data') or {};values=result.get('returnData')
    if result.get('returnCode')!='ok' or not isinstance(values,list):raise ValueError('XOXNO view failed')
    return values


def review(responses,block,confirmation,inventory,control,account):
    if block.get('chainID')!='1' or block.get('shard')!=ownership.shard_for(XOXNO):raise ValueError('Wrong XOXNO network/shard')
    block={**block,'executionRootHash':ownership.execution_root(block,confirmation)}
    error=str(control.get('error','')).lower()
    if control.get('code')=='successful' or not any(w in error for w in ('block','nonce','header')):raise ValueError('Invalid-block control not confirmed')
    oox.check_block_info(account,block);contract=(account.get('data') or {}).get('account') or {}
    if contract.get('address')!=XOXNO or not isinstance(contract.get('codeHash'),str) or len(base64.b64decode(contract['codeHash'],validate=True))!=32:raise ValueError('XOXNO account/code identity missing')
    reference={};counts={c:0 for c in ownership.base.SPECS}
    for row in inventory:
        c,n=row['collection'],row['nonce'];key=(c,n)
        if c not in counts or type(n) is not int or n<1 or key in reference:raise ValueError('Invalid ownership inventory')
        counts[c]+=1;reference[key]=row
    if counts!=ownership.base.SPECS:raise ValueError('Complete ownership inventory required')
    all_auctions=[];all_ids=set();collection_counts={};auction_ids={}
    for collection in ownership.base.SPECS:
        data=responses[collection]
        nonces=[scalar(v) for v in read_values(data['getTokenItemsForSale'],block)]
        count_values=read_values(data['getTokenItemsForSaleCount'],block)
        if len(count_values)!=1:raise ValueError('Invalid collection count output')
        count=scalar(count_values[0])
        ids_values=read_values(data['getAuctionsForTicker'],block)
        full_values=read_values(data['getFullAuctionsForTicker'],block)
        if len(ids_values)!=1 or len(full_values)!=1:raise ValueError('Expected one top-encoded vector')
        raw_ids=decoded(ids_values[0])
        if len(raw_ids)%8:raise ValueError('Truncated auction ID vector')
        ids=[int.from_bytes(raw_ids[i:i+8],'big') for i in range(0,len(raw_ids),8)]
        if any(i<1 for i in ids) or len(set(ids))!=len(ids) or all_ids.intersection(ids):raise ValueError('Duplicate or invalid auction IDs')
        all_ids.update(ids)
        r=oox.Reader(decoded(full_values[0]));rows=[]
        while r.offset<len(r.raw):
            if len(rows)>=counts[collection]:raise ValueError('Too many auction records')
            rows.append(read_auction(r))
        keys={(row['collection'],row['nonce']) for row in rows}
        custody={key for key,row in reference.items() if key[0]==collection and row['observedOwner']==XOXNO}
        if any(n<1 for n in nonces) or len(set(nonces))!=len(nonces) or count!=len(nonces) or count!=len(ids) or count!=len(rows) or len(keys)!=len(rows):raise ValueError('XOXNO counts or identities do not reconcile')
        if any(row['collection']!=collection for row in rows) or keys!={(collection,n) for n in nonces} or keys!=custody:raise ValueError('XOXNO state does not exactly match saved custody')
        all_auctions.extend(rows);collection_counts[collection]=count;auction_ids[collection]=ids
    return {'mode':'xoxno-block-pinned-collection-state-review','status':'xoxno-custody-auctions-reconciled','contract':XOXNO,
            'codeHash':contract['codeHash'],'blockNonce':block['nonce'],'blockHash':block['hash'],'executionRootHash':block['executionRootHash'],
            'collectionCounts':collection_counts,'matchedXOXNOHeldNFTs':len(all_auctions),'auctionIdSets':auction_ids,'auctions':all_auctions,
            'publicationReady':False,'eligibilityVerified':False,'globalListingCoverageComplete':False,'continuous48HourOwnershipVerified':False,
            'limitations':['Scope is the saved canonical XOXNO contract custody only, not universal unlisted status.',
                           'Auction ID sets are retained independently; no ID-to-NFT mapping is inferred from vector order.',
                           'Stored records are not classified as currently purchasable; deadlines are retained.',
                           'Common finalized cutoff boundaries, unsupported venues and complete 48-hour event coverage remain required.']}


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('query_directory',type=Path);parser.add_argument('ownership_directory',type=Path);parser.add_argument('--capture',action='store_true');parser.add_argument('--recovery',type=Path);args=parser.parse_args()
    load=lambda p:json.loads(p.read_text(),object_pairs_hook=ownership.base.unique_keys)
    q,p=args.query_directory,args.ownership_directory
    if args.capture:
        if args.recovery is None:parser.error('--capture requires --recovery from the same ownership checkpoint')
        captured=oox.capture_queries(q,p,args.recovery,venue='XOXNO')
        if captured['status']=='incomplete':raise ValueError(captured.get('error','Query capture failed'))
    responses={c:{view:load(q/(c+'.json' if view=='getTokenItemsForSale' else c+'-'+view+'.json')) for view in VIEWS} for c in ownership.base.SPECS}
    inventory=[r for c in ownership.base.SPECS for r in load(p/f'inventory/{c}-observations.json')]
    result=review(responses,load(p/'network/shard-2-block.json')['data']['block'],load(p/'network/shard-2-execution-confirmation.json')['data']['block'],inventory,load(q/'invalid-block.json'),load(q/'contract-account.json'))
    print(json.dumps(result,indent=2))
