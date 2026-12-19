"""Probe public historical account support without certifying NFT eligibility."""
import argparse
import hashlib
import json
import re
from datetime import datetime, timezone
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import urlopen

GATEWAY = 'https://gateway.multiversx.com'
HASH = re.compile(r'^[0-9a-f]{64}$')
ADDRESS = re.compile(r'^erd1[qpzry9x8gf2tvdw0s3jn54khce6mua7l]{58}$')
INVALID_NONCE = 999_999_999_999


def now():
    return datetime.now(timezone.utc).isoformat()


def fetch(url):
    try:
        response = urlopen(url, timeout=20)
    except HTTPError as error:
        response = error
    with response:
        if not response.geturl().startswith(GATEWAY + '/'):
            raise ValueError('Unexpected response origin')
        body = response.read(10_000_001)
        if len(body) > 10_000_000:
            raise ValueError('Response exceeds capture limit')
        return body, response.code


def evaluate(historical, control, nonce, block_hash):
    """Reject providers which silently ignore the block selector."""
    hist_status, hist = historical
    control_status, ctrl = control
    if control_status == 200 and ctrl.get('code') == 'successful':
        return 'block-selector-control-failed'
    if hist_status != 200 or hist.get('code') != 'successful':
        return 'historical-query-failed'
    control_error = str(ctrl.get('error', '')).lower()
    if control_status not in (400, 404, 500) or not any(word in control_error for word in ('block', 'nonce', 'trie')):
        return 'block-selector-control-unconfirmed'
    info = hist.get('data', {}).get('blockInfo', {})
    if type(info.get('nonce')) is not int or info['nonce'] != nonce or info.get('hash') != block_hash:
        return 'historical-block-not-confirmed'
    # A positive account probe still does not establish NFT or listing state.
    return 'historical-account-block-confirmed'


def probe(directory, tx_hash, request=fetch):
    if not HASH.fullmatch(tx_hash):
        raise ValueError('Expected a lowercase transaction hash')
    root = Path(directory)
    root.mkdir(parents=True, exist_ok=False)
    report = {'schemaVersion': 1, 'mode': 'historical-account-capability-probe', 'startedAt': now(),
              'transactionHash': tx_hash, 'status': 'probe-incomplete', 'publicationReady': False,
              'eligibilityVerified': False, 'sources': [], 'errors': [],
              'limitations': ['A transaction block is a capability sample, not an eligibility-window boundary.',
                              'Account query support does not establish NFT balances or marketplace state.',
                              'No ownership/listing anchor or verified eligibility evidence is generated.']}

    def save():
        p = root / 'probe.json.tmp'
        p.write_text(json.dumps(report, indent=2) + '\n')
        p.replace(root / 'probe.json')

    def get(name, path):
        url = GATEWAY + path
        started = now()
        body, status = request(url)
        (root / name).write_bytes(body)
        report['sources'].append({'path': name, 'url': url, 'startedAt': started, 'finishedAt': now(),
                                  'httpStatus': status, 'bytes': len(body), 'sha256': hashlib.sha256(body).hexdigest()})
        save()
        parsed = json.loads(body)
        if not isinstance(parsed, dict):
            raise ValueError('Expected a JSON object response')
        return status, parsed

    save()
    try:
        code, config = get('network.json', '/network/config')
        if code != 200 or config.get('data', {}).get('config', {}).get('erd_chain_id') != '1':
            raise ValueError('Mainnet network identity not confirmed')
        code, tx_response = get('transaction.json', f'/transaction/{tx_hash}?withResults=true')
        tx = tx_response.get('data', {}).get('transaction', {})
        nonce, shard, block_hash, sender = (tx.get(k) for k in ('blockNonce', 'sourceShard', 'blockHash', 'sender'))
        if code != 200 or tx.get('hash') != tx_hash or type(nonce) is not int or not 0 <= nonce < INVALID_NONCE or type(shard) is not int or shard not in (0, 1, 2) or not isinstance(block_hash, str) or not HASH.fullmatch(block_hash) or not isinstance(sender, str) or not ADDRESS.fullmatch(sender):
            raise ValueError('Transaction identity or source block not confirmed')
        code, block_response = get('block.json', f'/block/{shard}/by-nonce/{nonce}')
        block = block_response.get('data', {}).get('block', {})
        if code != 200 or type(block.get('nonce')) is not int or block['nonce'] != nonce or block.get('hash') != block_hash or block.get('shard') != shard:
            raise ValueError('Transaction and source shard block disagree')
        report['sample'] = {'address': sender, 'shard': shard, 'blockNonce': nonce, 'blockHash': block_hash,
                            'blockTimestamp': block.get('timestamp')}
        get('account-current.json', f'/address/{sender}')
        historical = get('account-historical.json', f'/address/{sender}?blockNonce={nonce}')
        control = get('account-invalid-block-control.json', f'/address/{sender}?blockNonce={INVALID_NONCE}')
        report['status'] = evaluate(historical, control, nonce, block_hash)
    except Exception as error:
        report['errors'].append({'type': type(error).__name__, 'message': str(error)})
    finally:
        report['finishedAt'] = now()
        save()
    return report


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('directory', type=Path)
    parser.add_argument('transaction_hash')
    args = parser.parse_args()
    result = probe(args.directory, args.transaction_hash)
    print(json.dumps(result, indent=2))
    if result['status'] != 'historical-account-block-confirmed':
        raise SystemExit(1)
