"""Retain linked shard blocks bracketing a past 48-hour observation window.

Block proposal timestamps define the brackets, not proof of cross-shard execution
completion. This tool never certifies continuous ownership or eligibility.
"""
import argparse
import hashlib
import json
from pathlib import Path
import importlib.util

spec = importlib.util.spec_from_file_location('ownership', Path(__file__).with_name('collect-pittz-ownership.py'))
ownership = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ownership)


def timestamp_ms(block):
    value = block.get('timestampMs')
    if type(value) is not int or value < 1 or block.get('timestamp') != value // 1000:
        raise ValueError('Exact, consistent block milliseconds required')
    return value


def bracket(get, target, upper):
    """Find adjacent blocks with left timestamp <= target < right timestamp."""
    if type(target) is not int or target < 1 or type(upper) is not int or upper < 2:
        raise ValueError('Invalid boundary input')
    left, right = get(1), get(upper)
    if not timestamp_ms(left) <= target < timestamp_ms(right):
        raise ValueError('Target outside available search interval')
    while right['nonce'] - left['nonce'] > 1:
        span = right['nonce'] - left['nonce']
        elapsed = timestamp_ms(right) - timestamp_ms(left)
        estimate = left['nonce'] + (target - timestamp_ms(left)) * span // elapsed
        # Interpolation accelerates regular chains; midpoint bounds worst-case work.
        margin = max(1, span // 16)
        nonce = max(left['nonce'] + margin, min(right['nonce'] - margin, estimate))
        mid = get(nonce)
        if not timestamp_ms(left) <= timestamp_ms(mid) <= timestamp_ms(right):
            raise ValueError('Non-monotonic block timestamps')
        if timestamp_ms(mid) <= target:
            left = mid
        else:
            right = mid
    if right.get('prevBlockHash') != left['hash']:
        raise ValueError('Boundary blocks are not linked')
    result = dict(left)
    result['executionRootHash'] = ownership.execution_root(left, right)
    return {'targetMs': target, 'atOrBefore': result, 'firstAfter': right,
            'distanceBeforeMs': target - timestamp_ms(left),
            'distanceAfterMs': timestamp_ms(right) - target}


def capture(directory, source, request=ownership.probe.fetch):
    source = Path(source)
    ownership.base.verify_capture(source, expected_mode='pittz-block-pinned-ownership-capture')
    original = json.loads((source / 'capture.json').read_text())
    cutoff = max(timestamp_ms(b) for b in original['blocks'].values())
    root = Path(directory)
    root.mkdir(parents=True, exist_ok=False)
    report = {'mode': 'pittz-window-boundary-probe', 'status': 'incomplete',
              'sourceManifestSha256': hashlib.sha256((source / 'capture.json').read_bytes()).hexdigest(),
              'startMs': cutoff - 172800000, 'cutoffMs': cutoff, 'sources': [], 'boundaries': {},
              'publicationReady': False, 'eligibilityVerified': False,
              'continuousOwnershipVerified': False,
              'limitations': ['Proposal-time brackets are not a common finalized execution boundary.',
                              'Earlier NFT holdings and complete transfer/listing history remain unverified.']}
    def save():
        (root / 'window.json').write_text(json.dumps(report, indent=2) + '\n')
    save()
    try:
        for shard in range(3):
            cache = {}
            def get(nonce):
                if nonce in cache:
                    return cache[nonce]
                url = ownership.base.GATEWAY + f'/block/{shard}/by-nonce/{nonce}'
                body, status = request(url)
                name = f'shard-{shard}-block-{nonce}.json'
                (root / name).write_bytes(body)
                report['sources'].append({'path': name, 'url': url, 'httpStatus': status,
                    'bytes': len(body), 'sha256': hashlib.sha256(body).hexdigest()})
                save()
                response = json.loads(body)
                b = response.get('data', {}).get('block', {})
                if status != 200 or response.get('code') != 'successful' or b.get('nonce') != nonce or b.get('shard') != shard or b.get('chainID') != '1' or not ownership.base.HASH.fullmatch(b.get('hash', '')):
                    raise ValueError('Block response identity mismatch')
                cache[nonce] = b
                return b
            upper = original['blocks'][str(shard)]['nonce'] + 1000
            report['boundaries'][str(shard)] = {}
            for name, target in [('start', report['startMs']), ('cutoff', cutoff)]:
                report['boundaries'][str(shard)][name] = bracket(get, target, upper)
                save()
                print(f'Shard {shard} {name} resolved', flush=True)
        report['status'] = 'proposal-time-brackets-retained-review-required'
    except Exception as error:
        report['error'] = str(error)
        raise
    finally:
        save()
    return report


def verify(directory):
    root = Path(directory).resolve()
    report = json.loads((root / 'window.json').read_text(), object_pairs_hook=ownership.base.unique_keys)
    if report.get('status') != 'proposal-time-brackets-retained-review-required' or report.get('cutoffMs', 0) - report.get('startMs', 0) != 172800000:
        raise ValueError('Complete 48-hour bracket capture required')
    if any(report.get(k) is not False for k in ('publicationReady', 'eligibilityVerified', 'continuousOwnershipVerified')):
        raise ValueError('Unexpected readiness claim')
    blocks = {}
    for source in report['sources']:
        path = (root / source['path']).resolve()
        if not path.is_relative_to(root):
            raise ValueError('Unsafe source path')
        body = path.read_bytes()
        if len(body) != source['bytes'] or hashlib.sha256(body).hexdigest() != source['sha256'] or source['httpStatus'] != 200:
            raise ValueError('Source integrity mismatch')
        response = json.loads(body, object_pairs_hook=ownership.base.unique_keys)
        b = response['data']['block']
        expected = ownership.base.GATEWAY + f"/block/{b['shard']}/by-nonce/{b['nonce']}"
        key = (b['shard'], b['nonce'])
        if source['url'] != expected or key in blocks or response.get('code') != 'successful' or b.get('chainID') != '1':
            raise ValueError('Unexpected block source identity')
        blocks[key] = b
    if set(report['boundaries']) != {'0', '1', '2'}:
        raise ValueError('All three shards required')
    for shard, boundaries in report['boundaries'].items():
        if set(boundaries) != {'start', 'cutoff'}:
            raise ValueError('Both boundaries required')
        for name, boundary in boundaries.items():
            target = report[name + 'Ms']
            left = blocks[(int(shard), boundary['atOrBefore']['nonce'])]
            right = blocks[(int(shard), boundary['firstAfter']['nonce'])]
            expected_left = dict(left, executionRootHash=ownership.execution_root(left, right))
            if boundary['atOrBefore'] != expected_left or boundary['firstAfter'] != right or boundary['targetMs'] != target or not timestamp_ms(left) <= target < timestamp_ms(right):
                raise ValueError('Retained boundary mismatch')
            if boundary['distanceBeforeMs'] != target - timestamp_ms(left) or boundary['distanceAfterMs'] != timestamp_ms(right) - target:
                raise ValueError('Boundary distance mismatch')
    return report


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('directory')
    parser.add_argument('source', nargs='?')
    parser.add_argument('--verify', action='store_true')
    args = parser.parse_args()
    if args.verify:
        verify(args.directory)
        print('Retained boundary integrity verified; eligibility remains unverified')
    elif args.source:
        capture(args.directory, args.source)
    else:
        parser.error('source required for capture')
