"""Validate one gateway NFT-state sample; never certify full eligibility."""
import argparse
import json
import re
from pathlib import Path

COLLECTIONS = {'PITTZ-1a4c2d', 'PITTZVICE-c3ec94'}


def review(block_response, nft_response, control_response, collection, nonce):
    if collection not in COLLECTIONS or type(nonce) is not int or nonce < 1:
        raise ValueError('Unsupported NFT identity')
    block = block_response.get('data', {}).get('block', {})
    data = nft_response.get('data') or {}
    info, token = data.get('blockInfo', {}), data.get('tokenData', {})
    reasons = []
    if block_response.get('code') != 'successful' or nft_response.get('code') != 'successful':
        reasons.append('Block or historical NFT request failed')
    if block.get('chainID') != '1' or block.get('shard') not in (0, 1, 2):
        reasons.append('Mainnet shard block not confirmed')
    if type(block.get('nonce')) is not int or not isinstance(block.get('hash'), str) or not re.fullmatch(r'[0-9a-f]{64}', block['hash']) or not isinstance(block.get('stateRootHash'), str) or not re.fullmatch(r'[0-9a-f]{64}', block['stateRootHash']):
        reasons.append('Block identity incomplete')
    if type(info.get('nonce')) is not int or info.get('nonce') != block.get('nonce') or info.get('hash') != block.get('hash') or info.get('rootHash') != block.get('stateRootHash'):
        reasons.append('Historical NFT state does not match requested block and root')
    if token.get('tokenIdentifier') != collection or type(token.get('nonce')) is not int or token['nonce'] != nonce or token.get('balance') != '1':
        reasons.append('Expected NFT identity and unit balance not confirmed')
    error = str(control_response.get('error', '')).lower()
    if control_response.get('code') == 'successful' or not error or not any(word in error for word in ('block', 'nonce', 'header')):
        reasons.append('Invalid block selector control not confirmed')
    return {'mode': 'single-nft-state-sample-review', 'status': 'sample-confirmed' if not reasons else 'blocked',
            'collection': collection, 'nonce': nonce, 'blockNonce': block.get('nonce'), 'blockHash': block.get('hash'),
            'publicationReady': False, 'eligibilityVerified': False, 'reasons': reasons,
            'limitations': ['The request URL must bind this response to the intended account and block.',
                            'One state sample does not prove 48-hour ownership continuity.',
                            'Listing coverage, inventory completeness, execution timing and finality remain separate gates.']}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('capture_directory', type=Path)
    parser.add_argument('collection', choices=sorted(COLLECTIONS))
    parser.add_argument('nonce', type=int)
    args = parser.parse_args()
    values = [json.loads((args.capture_directory / name).read_text()) for name in ('recent-block.json', 'recent-nft.json', 'invalid-nft-control.json')]
    result = review(*values, args.collection, args.nonce)
    print(json.dumps(result, indent=2))
    if result['status'] != 'sample-confirmed':
        raise SystemExit(1)
