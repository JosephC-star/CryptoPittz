"""Capture both complete Pittz inventories and block-pinned candidate wallet holdings."""
import argparse
import hashlib
import json
import re
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
from pathlib import Path

# Reuse retained-byte collection, rank parsing and HTTP error capture.
import importlib.util

def helper(name):
    spec = importlib.util.spec_from_file_location(name.replace('-', '_'), Path(__file__).with_name(name))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module

base = helper('collect-pittz-evidence.py')
probe = helper('probe-pittz-historical-state.py')
ALPHABET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l'


def address_bytes(address):
    if not isinstance(address, str) or len(address) != 62 or not address.startswith('erd1'):
        raise ValueError('Invalid ERD address')
    try:
        values = [ALPHABET.index(c) for c in address[4:]]
    except ValueError:
        raise ValueError('Invalid Bech32 character') from None
    checksum = 1
    for value in [3, 3, 3, 0, 5, 18, 4, *values]:  # HRP expansion for "erd".
        top = checksum >> 25
        checksum = ((checksum & 0x1ffffff) << 5) ^ value
        for i, generator in enumerate((0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3)):
            if (top >> i) & 1:
                checksum ^= generator
    if checksum != 1:
        raise ValueError('Invalid Bech32 checksum')
    accumulator, bits, output = 0, 0, []
    for value in values[:-6]:
        accumulator = (accumulator << 5) | value
        bits += 5
        while bits >= 8:
            bits -= 8
            output.append((accumulator >> bits) & 255)
    if bits >= 5 or (accumulator << (8 - bits)) & 255 or len(output) != 32 or not any(output):
        raise ValueError('Invalid address padding or empty account')
    return bytes(output)


def shard_for(address):
    raw = address_bytes(address)
    if raw[:8] == bytes(8) and raw[-2:] == b'\xff\xff':
        raise ValueError('Metachain address unsupported in this capture')
    candidate = raw[-1] & 3
    return candidate if candidate < 3 else raw[-1] & 1


def execution_root(block, following):
    if following.get('chainID') != '1' or following.get('shard') != block.get('shard') or following.get('nonce') != block.get('nonce') + 1 or following.get('prevBlockHash') != block.get('hash'):
        raise ValueError('Execution confirmation is not the linked next shard block')
    records = [*following.get('executionResults', []), following.get('lastExecutionResult', {})]
    roots = {r.get('rootHash') for r in records if r.get('headerHash') == block.get('hash') and type(r.get('headerNonce')) is int and r['headerNonce'] == block.get('nonce')}
    if len(roots) != 1 or not base.HASH.fullmatch(next(iter(roots), '') or ''):
        raise ValueError('Requested block execution root not uniquely confirmed')
    return roots.pop()


def verify_wallet(response, block, rows):
    if response.get('code') != 'successful':
        raise ValueError('Wallet state query failed')
    data = response.get('data') or {}
    info = data.get('blockInfo') or {}
    if not base.HASH.fullmatch(block.get('executionRootHash', '')) or type(info.get('nonce')) is not int or info['nonce'] != block['nonce'] or info.get('hash') != block['hash'] or info.get('rootHash') != block['executionRootHash']:
        raise ValueError('Wallet state block/root mismatch')
    tokens = data.get('esdts')
    if not isinstance(tokens, dict):
        raise ValueError('Wallet token map missing')
    matched = []
    for row in rows:
        token = tokens.get(row['identifier'], {})
        if token.get('balance') != '1' or token.get('tokenIdentifier') != row['identifier'] or type(token.get('nonce')) is not int or token['nonce'] != row['nonce']:
            raise ValueError('Candidate owner does not hold expected NFT at pinned block: ' + row['identifier'])
        rank = base.ranks.project_rank(token.get('attributes') or '')
        if rank != row['rank']:
            raise ValueError('Pinned rank differs from observed inventory: ' + row['identifier'])
        matched.append({**row, 'blockNonce': block['nonce'], 'blockHash': block['hash'],
                        'contractHeld': address_bytes(row['observedOwner'])[:8] == bytes(8),
                        'listingStatus': 'unknown', 'evidence': 'ownership-observation-only'})
    return matched


def verify_nft(response, block, row):
    data = response.get('data') or {}
    token = data.get('tokenData') or {}
    if token.get('tokenIdentifier') != row['collection'] or token.get('nonce') != row['nonce']:
        raise ValueError('Targeted NFT identity mismatch')
    normalized = {**response, 'data': {'blockInfo': data.get('blockInfo'),
                  'esdts': {row['identifier']: {**token, 'tokenIdentifier': row['identifier']}}}}
    return verify_wallet(normalized, block, [row])[0]


class OwnershipCollector(base.Collector):
    def __init__(self, directory, request=base.fetch, wallet_request=probe.fetch, resume=False):
        self.resuming = resume
        if resume:
            base.verify_capture(directory, expected_mode='pittz-block-pinned-ownership-capture')
            self.root = Path(directory)
            self.report = json.loads((self.root / 'capture.json').read_text(), object_pairs_hook=base.unique_keys)
            if not self.report.get('prepared') or self.report['status'] not in ('capture-paused', 'capture-incomplete'):
                raise ValueError('Resume requires a completed preparation checkpoint')
            if len(self.report['walletResults']) >= self.report['expectedWallets']:
                raise ValueError('Bulk wallet attempts are complete; use review or targeted recovery without changing this capture')
            self.request, self.wallet_request = request, wallet_request
            return
        now = int(datetime.now(timezone.utc).timestamp())
        super().__init__(directory, now - 172800, now, request=request)
        self.wallet_request = wallet_request
        self.report.pop('window')
        self.report.update(mode='pittz-block-pinned-ownership-capture', status='capture-incomplete',
                           blocks={}, walletResults=[], expectedNFTs=sum(base.SPECS.values()),
                           coverageGaps=['Three shard observations are not a single finalized cutoff boundary.',
                                         'Continuous 48-hour ownership has not been replayed.',
                                         'Marketplace listing state and complete event coverage remain unverified.',
                                         'Current inventory owner candidates must match block-pinned wallet holdings; mismatches block capture.'])
        self.save_manifest()

    def retain_wallet(self, number, owner, url, started, body, status, allow_error=False):
        relative = f'wallets/{number:04}.json'
        path = self.root / relative
        path.parent.mkdir(exist_ok=True)
        path.write_bytes(body)
        self.report['sources'].append({'path': relative, 'url': url, 'startedAt': started, 'finishedAt': base.utc_now(),
                                       'httpStatus': status, 'bytes': len(body), 'sha256': hashlib.sha256(body).hexdigest()})
        self.save_manifest()
        if status != 200 and not allow_error:
            raise ValueError(f'Wallet HTTP {status}: {owner}')
        return json.loads(body, object_pairs_hook=base.unique_keys)

    def collect_ownership(self, workers=4, wallet_limit=None):
        if type(workers) is not int or not 1 <= workers <= 4:
            raise ValueError('Choose 1 through 4 read workers')
        if wallet_limit is not None and (type(wallet_limit) is not int or wallet_limit < 0):
            raise ValueError('Wallet limit must be a nonnegative integer')
        verified = []
        try:
            if not self.resuming:
                config = self.get('network/config.json', base.GATEWAY + '/network/config')
                settings = config.get('data', {}).get('config', {})
                if settings.get('erd_chain_id') != '1' or settings.get('erd_num_shards_without_meta') != 3:
                    raise ValueError('Expected Mainnet three-shard configuration')
                grouped = {}
                for collection, expected in base.SPECS.items():
                    self.report['collections'][collection] = self.inventory(collection, expected)
                    for row in json.loads((self.root / f'inventory/{collection}-observations.json').read_text()):
                        shard_for(row['observedOwner'])
                        grouped.setdefault(row['observedOwner'], []).append(row)
                    self.save_manifest()
                for shard in range(3):
                    status = self.get(f'network/shard-{shard}-status.json', base.GATEWAY + f'/network/status/{shard}')['data']['status']
                    nonce = min(status['erd_nonce'], status['erd_highest_final_nonce']) - 20
                    if type(nonce) is not int or nonce < 1:
                        raise ValueError('Invalid shard sample nonce')
                    block = self.get(f'network/shard-{shard}-block.json', base.GATEWAY + f'/block/{shard}/by-nonce/{nonce}')['data']['block']
                    if block.get('nonce') != nonce or block.get('shard') != shard or block.get('chainID') != '1' or not base.HASH.fullmatch(block.get('hash', '')) or not base.HASH.fullmatch(block.get('stateRootHash', '')):
                        raise ValueError('Shard block identity mismatch')
                    following = self.get(f'network/shard-{shard}-execution-confirmation.json', base.GATEWAY + f'/block/{shard}/by-nonce/{nonce + 1}')['data']['block']
                    block['executionRootHash'] = execution_root(block, following)
                    self.report['blocks'][str(shard)] = block
                    self.save_manifest()
                self.report['expectedWallets'] = len(grouped)
                for shard in range(3):
                    owner = next((a for a in grouped if shard_for(a) == shard), None)
                    if owner is None:
                        raise ValueError('No account available for shard negative control')
                    url = base.GATEWAY + f'/address/{owner}/esdt?blockNonce=999999999999'
                    started = base.utc_now()
                    body, code = self.wallet_request(url)
                    control = self.retain_wallet(-shard - 1, owner, url, started, body, code, allow_error=True)
                    error = str(control.get('error', '')).lower()
                    if control.get('code') == 'successful' or not any(word in error for word in ('block', 'nonce', 'header')):
                        raise ValueError('Bulk wallet invalid block control not confirmed')


                self.report['prepared'] = True
                self.save_manifest()
            else:
                grouped = {}
                for collection, expected in base.SPECS.items():
                    rows = json.loads((self.root / f'inventory/{collection}-observations.json').read_text())
                    if len(rows) != expected or len({r['nonce'] for r in rows}) != expected or any(r['collection'] != collection for r in rows):
                        raise ValueError('Saved inventory does not reconcile')
                    for row in rows: grouped.setdefault(row['observedOwner'], []).append(row)
                if self.report['expectedWallets'] != len(grouped): raise ValueError('Saved wallet count differs')
                for shard in range(3):
                    block = json.loads((self.root / f'network/shard-{shard}-block.json').read_text())['data']['block']
                    following = json.loads((self.root / f'network/shard-{shard}-execution-confirmation.json').read_text())['data']['block']
                    block['executionRootHash'] = execution_root(block, following)
                    if self.report['blocks'][str(shard)] != block: raise ValueError('Saved block differs from execution proof')
                seen = set()
                for result in self.report['walletResults']:
                    owner = result['owner']
                    if owner not in grouped or owner in seen: raise ValueError('Saved wallet result identity differs')
                    seen.add(owner)
                    if result['status'] == 'ownership-observed':
                        block = self.report['blocks'][str(shard_for(owner))]
                        url = base.GATEWAY + f'/address/{owner}/esdt?blockNonce={block["nonce"]}'
                        sources = [x for x in self.report['sources'] if x['url'] == url]
                        if len(sources) != 1 or sources[0]['httpStatus'] != 200: raise ValueError('Saved successful wallet response missing')
                        response = json.loads((self.root / sources[0]['path']).read_text(), object_pairs_hook=base.unique_keys)
                        verified.extend(verify_wallet(response, block, grouped[owner]))
            self.report['status'] = 'capture-incomplete'
            def read_wallet(number, owner):
                block = self.report['blocks'][str(shard_for(owner))]
                url = base.GATEWAY + f'/address/{owner}/esdt?blockNonce={block["nonce"]}'
                started = base.utc_now()
                try:
                    body, code = self.wallet_request(url)
                    return number, owner, url, started, body, code, None
                except Exception as error:
                    return number, owner, url, started, None, None, str(error)

            with ThreadPoolExecutor(max_workers=workers) as pool:
                completed = {x['owner'] for x in self.report['walletResults']}
                pending = [(number, owner) for number, owner in enumerate(sorted(grouped)) if owner not in completed]
                selected = pending if wallet_limit is None else pending[:wallet_limit]
                jobs = [pool.submit(read_wallet, number, owner) for number, owner in selected]
                for job in as_completed(jobs):
                    number, owner, url, started, body, code, error = job.result()
                    result = {'owner': owner, 'expectedNFTs': len(grouped[owner]), 'status': 'unresolved'}
                    try:
                        if error:
                            raise ValueError(error)
                        response = self.retain_wallet(number, owner, url, started, body, code)
                        rows = verify_wallet(response, self.report['blocks'][str(shard_for(owner))], grouped[owner])
                        verified.extend(rows)
                        result.update(status='ownership-observed', matchedNFTs=len(rows))
                    except Exception as error:
                        result['error'] = str(error)
                    self.report['walletResults'].append(result)
                    self.report['matchedNFTs'] = len(verified)
                    self.save_manifest()
                    if len(self.report['walletResults']) % 25 == 0:
                        print(json.dumps({'walletsRead': len(self.report['walletResults']), 'totalWallets': len(grouped), 'matchedNFTs': len(verified)}), flush=True)
            if len(self.report['walletResults']) < len(grouped):
                self.report['status'] = 'capture-paused'
            if len(verified) == sum(base.SPECS.values()) and all(w['status'] == 'ownership-observed' for w in self.report['walletResults']):
                self.report['status'] = 'ownership-captured-with-coverage-gaps'
        except Exception as error:
            self.report['errors'].append({'type': type(error).__name__, 'message': str(error)})
        finally:
            (self.root / 'ownership-observations.json').write_text(json.dumps(sorted(verified, key=lambda r: r['identifier']), indent=2) + '\n')
            self.report['finishedAt'] = base.utc_now()
            self.report['files'] = [{'path': str(p.relative_to(self.root)), 'bytes': p.stat().st_size, 'sha256': hashlib.sha256(p.read_bytes()).hexdigest()}
                                    for p in sorted(self.root.rglob('*')) if p.is_file() and p.name not in {'capture.json', 'capture.json.tmp'}]
            self.save_manifest()
        return self.report


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('directory', type=Path)
    parser.add_argument('--workers', type=int, default=4)
    parser.add_argument('--verify', action='store_true')
    parser.add_argument('--resume', action='store_true')
    parser.add_argument('--wallet-limit', type=int, help='Read at most this many unprocessed wallets; 0 saves preparation only')
    args = parser.parse_args()
    if args.verify:
        print(json.dumps(base.verify_capture(args.directory, expected_mode='pittz-block-pinned-ownership-capture'), indent=2))
        raise SystemExit(0)
    result = OwnershipCollector(args.directory, resume=args.resume).collect_ownership(args.workers, args.wallet_limit)
    print(json.dumps({k:result.get(k) for k in ('status', 'expectedWallets', 'matchedNFTs', 'errors', 'publicationReady', 'eligibilityVerified')}, indent=2))
    if result['status'] == 'capture-incomplete':
        raise SystemExit(1)
