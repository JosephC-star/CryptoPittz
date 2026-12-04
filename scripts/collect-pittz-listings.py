"""Read current marketplace indexes; never infer historical listing absence."""
import argparse
import hashlib
import json
import re
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlencode, urlparse
from urllib.request import urlopen, Request
from urllib.error import HTTPError
COLLECTIONS = ('PITTZ-1a4c2d', 'PITTZVICE-c3ec94')


def fetch(url):
    try:response = urlopen(Request(url, headers={"Accept":"application/json"}), timeout=20)
    except HTTPError as error:response = error
    with response:
        if urlparse(response.geturl()).netloc not in {'api.oox.art', 'api.xoxno.com'}:
            raise ValueError('Unexpected marketplace response origin')
        body = response.read(10_000_001)
        if len(body) > 10_000_000:raise ValueError('Marketplace response too large')
        return body, response.code


def capture(directory, request=fetch):
    root = Path(directory);root.mkdir(parents=True, exist_ok=False)
    report = {'mode':'current-marketplace-index-capture','status':'coverage-incomplete','publicationReady':False,
              'eligibilityVerified':False,'historicalListingAbsenceVerified':False,'sources':[],'venues':{},
              'startedAt':datetime.now(timezone.utc).isoformat(),
              'limitations':['Current index observations do not establish historical state or comprehensive venue coverage.']}
    def save():
        tmp=root/'listings.json.tmp';tmp.write_text(json.dumps(report,indent=2)+'\n');tmp.replace(root/'listings.json')
    def get(name,url):
        started=datetime.now(timezone.utc).isoformat();body,status=request(url)
        (root/name).write_bytes(body)
        report['sources'].append({'path':name,'url':url,'startedAt':started,'finishedAt':datetime.now(timezone.utc).isoformat(),
                                  'httpStatus':status,'bytes':len(body),'sha256':hashlib.sha256(body).hexdigest()});save()
        if status!=200:raise ValueError(f'Marketplace HTTP {status}')
        return json.loads(body)
    save()
    for venue in ('OOX','XOXNO'):
        result={'status':'unresolved','collections':{}};report['venues'][venue]=result
        try:
            for collection in COLLECTIONS:
                rows=[];seen=set();seen_nonces=set();expected=None
                for page in range(100):
                    if venue=='OOX':
                        url='https://api.oox.art/v1/listings?'+urlencode({'collection':collection,'from':page*100,'size':100})
                    else:
                        filters={'top':100,'skip':page*100,'includeCount':True,'filters':{'collection':[collection],'onSale':True,'saleInfo':{'marketplace':['xoxno']}}}
                        url='https://api.xoxno.com/nft/query?'+urlencode({'filter':json.dumps(filters,separators=(',',':'))})
                    data=get(f'{venue}-{collection}-{page:03}.json',url)
                    total=data.get('total' if venue=='OOX' else 'count')
                    batch=data.get('items' if venue=='OOX' else 'resources',[] if total==0 else None)
                    if type(total) is not int or total<0 or not isinstance(batch,list) or len(batch)>100:raise ValueError('Invalid marketplace page/count')
                    if expected is None:expected=total
                    if total!=expected:raise ValueError('Marketplace count changed during capture')
                    for row in batch:
                        identifier=row.get('identifier','')
                        if row.get('collection')!=collection or not re.fullmatch(re.escape(collection)+r'-[0-9a-f]+',identifier) or identifier in seen:raise ValueError('Duplicate or mismatched listing identity')
                        nonce=int(identifier.rsplit('-',1)[1],16)
                        if nonce<1 or nonce in seen_nonces or type(row.get('nonce')) is not int or row['nonce']!=nonce:raise ValueError('Duplicate or mismatched listing nonce')
                        seen_nonces.add(nonce)
                        if venue=='XOXNO' and (row.get('onSale') is not True or row.get('saleInfo',{}).get('marketplace')!='xoxno'):raise ValueError('XOXNO listing filter mismatch')
                        seen.add(identifier);rows.append(row)
                    if venue=='XOXNO':
                        if data.get('hasMoreResults') is True:
                            raise ValueError('XOXNO continuation pagination required; collection remains unresolved')
                        if data.get('hasMoreResults') is not False or len(rows)!=expected:
                            raise ValueError('XOXNO terminal page does not match indexed count')
                        break
                    if not batch:
                        if len(rows)!=expected:raise ValueError('Marketplace pages do not match indexed count')
                        break
                else:raise ValueError('Marketplace pagination limit reached')
                result['collections'][collection]={'indexedRecords':len(rows),'identifiers':sorted(seen),'historicalStateVerified':False}
            result['status']='current-index-reconciled'
        except Exception as error:result['error']=str(error)
        save()
    report['finishedAt']=datetime.now(timezone.utc).isoformat();save()
    return report


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('directory',type=Path);args=parser.parse_args()
    result=capture(args.directory)
    print(json.dumps(result['venues'],indent=2))
    # Even successful current index reads leave historical coverage unresolved.
