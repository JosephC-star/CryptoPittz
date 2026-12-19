"""Strict raw-event decoding and endpoint reconciliation for the selected v1 scope."""
import importlib.util,json,re
from pathlib import Path
from collections import defaultdict
spec=importlib.util.spec_from_file_location('ownership',Path(__file__).with_name('collect-pittz-ownership.py'))
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
listing=m.helper('replay-staking-listings.py')
HEX=re.compile(r'^(?:[0-9a-f]{2})*$')
MAX_SAFE=9007199254740991


def address(raw):
    if len(raw)!=32 or not any(raw):raise ValueError('Invalid receiver bytes')
    acc=bits=0;values=[]
    for b in raw:
        acc=(acc<<8)|b;bits+=8
        while bits>=5:bits-=5;values.append((acc>>bits)&31)
    if bits:values.append((acc<<(5-bits))&31)
    checksum=1
    for v in [3,3,3,0,5,18,4,*values,0,0,0,0,0,0]:
        top=checksum>>25;checksum=((checksum&0x1ffffff)<<5)^v
        for i,g in enumerate((0x3b6a57b2,0x26508e6d,0x1ea119fa,0x3d4233dd,0x2a1462b3)):
            if (top>>i)&1:checksum^=g
    checksum^=1
    result='erd1'+''.join(m.ALPHABET[v] for v in values)+''.join(m.ALPHABET[(checksum>>(5*(5-i)))&31] for i in range(6))
    m.address_bytes(result);return result


def unique_hits(hits):
    seen={}
    for hit in hits:
        key=hit.get('_id');row=hit.get('_source')
        if not isinstance(row,dict) or not isinstance(key,str):raise ValueError('Malformed indexed event')
        if key in seen and seen[key]!=row:raise ValueError('Conflicting duplicate event identity')
        seen[key]=row
    return [(key,row) for key,row in seen.items()]


def decode(hits,inventory):
    reference={(r['collection'],r['nonce']):r for r in inventory}
    if len(reference)!=len(inventory):raise ValueError('Duplicate reference inventory')
    legs=[];context=[]
    for event_id,row in unique_hits(hits):
        tx=row.get('txHash');parent=row.get('originalTxHash') or tx
        shard=row.get('shardID');order=row.get('order');tx_order=row.get('txOrder');ms=row.get('timestampMs')
        if not m.base.HASH.fullmatch(tx or '') or not m.base.HASH.fullmatch(parent or '') or type(shard) is not int or shard not in (0,1,2) or type(order) is not int or order<0 or type(tx_order) is not int or tx_order<0 or type(ms) is not int or not 0<ms<=MAX_SAFE or row.get('timestamp')!=ms//1000 or event_id!=f'{tx}-{shard}-{order}':
            raise ValueError('Missing or inconsistent event identity/order/milliseconds')
        sender=row.get('address');m.address_bytes(sender)
        topics=row.get('topics')
        if not isinstance(topics,list) or not topics or len(topics)>4096 or any(not isinstance(t,str) or len(t)>8192 or not HEX.fullmatch(t) for t in topics):raise ValueError('Malformed hex topics')
        raw=[bytes.fromhex(t) for t in topics];kind=row.get('identifier')
        if kind not in ('ESDTNFTTransfer','MultiESDTNFTTransfer'):
            venue=listing.VENUES.get(sender);known=listing.EVENTS.get((venue,kind))
            if not known or len(raw)<4 or raw[0]!=known[0] or raw[1].decode('ascii') not in m.base.SPECS or (raw[1].decode('ascii'),int.from_bytes(raw[2],'big')) not in reference:
                raise ValueError('Unsupported collection event requires explicit handling: '+str(kind))
            context.append({'eventId':event_id,'venue':venue,'kind':kind,'timestampMs':ms});continue
        if len(raw)<4 or (len(raw)-1)%3 or len(raw[-1])!=32 or (kind=='ESDTNFTTransfer' and len(raw)!=4):raise ValueError('Malformed transfer topics')
        receiver=address(raw[-1]);found=set()
        for i in range(0,len(raw)-1,3):
            collection=raw[i].decode('ascii')
            if collection not in m.base.SPECS:continue
            nonce=int.from_bytes(raw[i+1],'big');quantity=int.from_bytes(raw[i+2],'big');key=(collection,nonce)
            if len(raw[i+1])>8 or nonce<1 or quantity!=1 or key not in reference or key in found:raise ValueError('Unknown/duplicate/non-unit Pittz transfer')
            found.add(key)
            legs.append({'collection':collection,'nonce':nonce,'sender':sender,'receiver':receiver,'timestampMs':ms,'shard':shard,'position':[ms,shard,tx_order,order],
                         'txHash':tx,'parentHash':parent,'eventId':event_id,'kind':kind})
        if not found:raise ValueError('Transfer event does not contain a reference Pittz')
    return legs,context


def pair(legs):
    """One same-shard record, or one source and one destination record per NFT."""
    groups=defaultdict(list);moves=[]
    for leg in legs:
        sender_shard=m.shard_for(leg['sender']);receiver_shard=m.shard_for(leg['receiver'])
        if sender_shard==receiver_shard:
            if leg['shard']!=sender_shard:raise ValueError('Same-shard transfer emitted on another shard')
            moves.append({**leg,'departureMs':leg['timestampMs'],'arrivalMs':leg['timestampMs'],'sourcePosition':leg['position'],'destinationPosition':leg['position'],'sourceEventId':leg['eventId'],'destinationEventId':leg['eventId']})
        else:
            if leg['shard'] not in (sender_shard,receiver_shard):raise ValueError('Transfer phase on unrelated shard')
            groups[(leg['parentHash'],leg['collection'],leg['nonce'],leg['sender'],leg['receiver'])].append(leg)
    for _,group in groups.items():
        source=[r for r in group if r['shard']==m.shard_for(r['sender'])];destination=[r for r in group if r['shard']==m.shard_for(r['receiver'])]
        if len(source)!=1 or len(destination)!=1:raise ValueError('Missing or ambiguous cross-shard phase pairing')
        a,b=source[0],destination[0]
        if b['timestampMs']<a['timestampMs']:raise ValueError('Arrival precedes departure')
        moves.append({**a,'departureMs':a['timestampMs'],'arrivalMs':b['timestampMs'],'sourcePosition':a['position'],'destinationPosition':b['position'],'sourceEventId':a['eventId'],'destinationEventId':b['eventId']})
    return sorted(moves,key=lambda r:(r['arrivalMs'],r['destinationPosition'],r['collection'],r['nonce']))


def state(wallet):
    return {'wallet':wallet,'listed':wallet in listing.VENUES,'escrow':m.address_bytes(wallet)[:8]==bytes(8)}


def reconcile(movements,inventory,starting_owners,cutoff_owners,start,cutoff):
    if type(start) is not int or type(cutoff) is not int or cutoff-start!=172800000:raise ValueError('Exact 48-hour millisecond window required')
    reference={(r['collection'],r['nonce']):r for r in inventory}
    if set(starting_owners)!=set(reference) or set(cutoff_owners)!=set(reference):raise ValueError('Complete starting and cutoff owners required')
    grouped=defaultdict(list)
    for move in movements:
        key=(move['collection'],move['nonce'])
        if key not in reference:raise ValueError('Unknown movement identity')
        if move['departureMs']<=start<move['arrivalMs'] or move['departureMs']<=cutoff<move['arrivalMs']:raise ValueError('NFT is in flight at a boundary; do not assign a wallet')
        if start<move['arrivalMs']<=cutoff:grouped[key].append(move)
    rows=[]
    for key,nft in reference.items():
        owner=starting_owners[key];anchor=state(owner);events=[];previous=None
        for move in sorted(grouped[key],key=lambda r:r['destinationPosition']):
            if previous:
                if previous['arrivalMs']>move['departureMs']:raise ValueError('Overlapping ownership intervals')
                if previous['arrivalMs']==move['arrivalMs'] and (previous['destinationPosition'][1]!=move['destinationPosition'][1] or previous['destinationPosition']==move['destinationPosition']):raise ValueError('Ambiguous same-millisecond execution order')
            if owner!=move['sender']:raise ValueError('Transfer sender does not match replayed owner')
            events.append({'timestamp':move['arrivalMs'],'before':state(owner),'after':state(move['receiver']),
                           'sourceEventId':move['sourceEventId'],'destinationEventId':move['destinationEventId'],'departureMs':move['departureMs']})
            owner=move['receiver'];previous=move
        if owner!=cutoff_owners[key]:raise ValueError('Replayed owner differs from cutoff holdings')
        rows.append({'collection':'original' if nft['collection']=='PITTZ-1a4c2d' else 'vice','nonce':nft['nonce'],'rank':nft['rank'],'evidence':'verified','anchor':anchor,'events':events})
    return rows


def reverse_start(movements,cutoff_owners,start,cutoff):
    """Candidate anchors only. Callers must verify returned starting owners at blocks."""
    owners=dict(cutoff_owners);active=[r for r in movements if start<r['arrivalMs']<=cutoff]
    for move in sorted(active,key=lambda r:r['destinationPosition'],reverse=True):
        key=(move['collection'],move['nonce'])
        if owners.get(key)!=move['receiver']:raise ValueError('Cannot reconcile reverse ownership chain')
        owners[key]=move['sender']
    return owners
