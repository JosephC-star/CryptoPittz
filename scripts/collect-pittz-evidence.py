"""Read-only source collector. Captures index evidence; never certifies eligibility."""
import argparse
import hashlib
import importlib.util
import json
import math
import re
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlencode, urlparse
from urllib.request import urlopen

API = "https://api.multiversx.com"
GATEWAY = "https://gateway.multiversx.com"
SPECS = {"PITTZ-1a4c2d": 5310, "PITTZVICE-c3ec94": 1395}
HASH = re.compile(r"^[0-9a-f]{64}$")
MAX_PAGES = 200


def load_helper(filename, name):
    spec = importlib.util.spec_from_file_location(name, Path(__file__).with_name(filename))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


ranks = load_helper("audit-staking-ranks.py", "pittz_rank_audit")
movements = load_helper("audit-staking-transfer-range.py", "pittz_transfer_audit")
listings = load_helper("replay-staking-listings.py", "pittz_listing_audit")


def utc_now():
    return datetime.now(timezone.utc).isoformat()


def unique_keys(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("Duplicate JSON key")
        result[key] = value
    return result


def fetch(url):
    # Fixed public HTTPS GET sources only. No private endpoints or wallet access.
    with urlopen(url, timeout=20) as response:
        final = urlparse(response.geturl())
        if final.scheme != "https" or final.netloc not in {"api.multiversx.com", "gateway.multiversx.com"}:
            raise ValueError("Unexpected response origin")
        body = response.read(10_000_001)
        if len(body) > 10_000_000:
            raise ValueError("Response size limit exceeded")
        return body, {key: response.headers.get(key) for key in ("Date", "ETag", "Last-Modified")}, response.status


def valid_count(value):
    if type(value) is not int or not 0 <= value <= 100_000:
        raise ValueError("Invalid indexed count")
    return value


class Collector:
    def __init__(self, directory, start, cutoff, request=fetch, specs=None):
        if type(start) is not int or type(cutoff) is not int or start < 1 or cutoff - start != 172800 or cutoff > int(datetime.now(timezone.utc).timestamp()):
            raise ValueError("Choose a completed, exact 48-hour interval in whole Unix seconds")
        self.root = Path(directory)
        self.root.mkdir(parents=True, exist_ok=False)
        self.start, self.cutoff, self.request = start, cutoff, request
        self.specs = dict(SPECS if specs is None else specs)
        if not self.specs or any(c not in SPECS or type(n) is not int or n < 1 or n > SPECS[c] for c, n in self.specs.items()):
            raise ValueError("Unsupported collection configuration")
        self.report = {"schemaVersion": 1, "mode": "read-only-pittz-evidence-capture", "startedAt": utc_now(),
                       "window": {"start": start, "cutoff": cutoff, "indexGuardSeconds": 1},
                       "status": "capture-incomplete", "publicationReady": False, "eligibilityVerified": False,
                       "replayEvidenceGenerated": False, "sources": [], "collections": {}, "errors": [],
                       "coverageGaps": ["Current owner observations are not historical starting/cutoff anchors.",
                                        "Indexed count/page agreement is not independent finalized-chain completeness.",
                                        "Listing events found in movement parents are not a complete listing history.",
                                        "Historical listing anchors, venue coverage, event ordering and cutoff state reconciliation remain required."]}
        self.save_manifest()

    def save_manifest(self):
        temporary = self.root / "capture.json.tmp"
        temporary.write_text(json.dumps(self.report, indent=2) + "\n")
        temporary.replace(self.root / "capture.json")

    def get(self, relative, url):
        parsed = urlparse(url)
        if parsed.scheme != "https" or parsed.netloc not in {"api.multiversx.com", "gateway.multiversx.com"}:
            raise ValueError("Unapproved source URL")
        started = utc_now()
        try:
            body, headers, status = self.request(url)
        except Exception as error:
            raise RuntimeError(f"GET {url}: {error}") from error
        if status != 200 or not isinstance(body, bytes):
            raise ValueError("Source did not return a successful byte response")
        path = self.root / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(body)
        self.report["sources"].append({"path": relative, "url": url, "startedAt": started, "finishedAt": utc_now(),
                                       "httpStatus": status, "headers": headers, "bytes": len(body),
                                       "sha256": hashlib.sha256(body).hexdigest()})
        self.save_manifest()
        return json.loads(body, object_pairs_hook=unique_keys)

    def inventory(self, collection, expected):
        prefix = f"inventory/{collection}"
        count_url = f"{API}/collections/{collection}/nfts/count"
        before = valid_count(self.get(prefix + "-count-before.json", count_url))
        if before != expected:
            raise ValueError(f"{collection}: inventory count differs from expected {expected}")
        rows = []
        pages = math.ceil(expected / 100)
        for page in range(pages + 1):
            url = f"{API}/collections/{collection}/nfts?" + urlencode({"from": page * 100, "size": 100, "withOwner": "true", "fields": "identifier,collection,nonce,owner,attributes"})
            batch = self.get(prefix + f"-page-{page:04}.json", url)
            if not isinstance(batch, list) or len(batch) > 100 or (page == pages and batch):
                raise ValueError(f"{collection}: invalid or unterminated inventory page")
            rows.extend(batch)
        after = valid_count(self.get(prefix + "-count-after.json", count_url))
        seen, normalized = set(), []
        limit = ranks.COLLECTIONS[collection][1][-1]
        for row in rows:
            identifier = row.get("identifier", "")
            match = re.fullmatch(re.escape(collection) + r"-([0-9a-f]+)", identifier)
            nonce = row.get("nonce")
            if not match or type(nonce) is not int or not 0 < nonce < 2**53 or nonce != int(match[1], 16) or nonce in seen or row.get("collection") != collection:
                raise ValueError(f"{collection}: duplicate/malformed NFT identity")
            rank = ranks.project_rank(row.get("attributes") or "")
            if rank is None or not 1 <= rank <= limit:
                raise ValueError(f"{collection}: embedded project rank missing or out of range")
            owner = row.get("owner")
            if not isinstance(owner, str) or not re.fullmatch(r"erd1[qpzry9x8gf2tvdw0s3jn54khce6mua7l]{58}", owner):
                raise ValueError(f"{collection}: current owner observation missing")
            seen.add(nonce)
            normalized.append({"identifier": identifier, "collection": collection, "nonce": nonce, "rank": rank, "observedOwner": owner})
        if before != after or len(rows) != expected or len(seen) != expected:
            raise ValueError(f"{collection}: inventory capture did not reconcile")
        (self.root / (prefix + "-observations.json")).write_text(json.dumps(normalized, indent=2) + "\n")
        return {"status": "current-observations-only", "expected": expected, "observed": len(rows), "pagesIncludingEmptyTail": pages + 1,
                "isHistoricalAnchor": False, "addressChecksumVerified": False}

    def transfers(self, collection, parent_cache):
        prefix = f"history/{collection}"
        # Preserve one second on both sides so boundary records remain reviewable.
        params = {"token": collection, "after": self.start - 1, "before": self.cutoff + 1}
        count_url = API + "/transfers/count?" + urlencode(params)
        before = valid_count(self.get(prefix + "-count-before.json", count_url))
        pages = math.ceil(before / 100)
        if pages >= MAX_PAGES:
            raise ValueError("Transfer range exceeds the page limit")
        rows = []
        for page in range(pages + 1):
            batch = self.get(prefix + f"-page-{page:04}.json", API + "/transfers?" + urlencode({**params, "from": page * 100, "size": 100}))
            if not isinstance(batch, list) or len(batch) > 100 or (page == pages and batch):
                raise ValueError(f"{collection}: invalid or unterminated transfer page")
            rows.extend(batch)
        after = valid_count(self.get(prefix + "-count-after.json", count_url))
        seen, parents = set(), set()
        for row in rows:
            h = row.get("txHash", "")
            parent = row.get("originalTxHash") or h
            timestamp = row.get("timestamp")
            if not HASH.fullmatch(h) or not HASH.fullmatch(parent) or h in seen or type(timestamp) is not int or not self.start - 1 <= timestamp <= self.cutoff + 1:
                raise ValueError(f"{collection}: duplicate, malformed or out-of-range indexed transfer")
            seen.add(h)
            parents.add(parent)
        if before != after or len(rows) != before:
            raise ValueError(f"{collection}: transfer count/page reconciliation failed")
        touched, unresolved, listing_observations = set(), [], []
        for parent in sorted(parents):
            if parent not in parent_cache:
                tx = self.get(f"transactions/{parent}.json", f"{API}/transactions/{parent}?withLogs=true&withResults=true")
                if tx.get("txHash") != parent or type(tx.get("timestamp")) is not int or not isinstance(tx.get("results", []), list):
                    raise ValueError("Parent transaction identity/shape mismatch")
                parent_cache[parent] = tx
            tx = parent_cache[parent]
            nonces = movements.touched_nonces(tx, collection, self.start - 1, self.cutoff + 1)
            if not nonces:
                unresolved.append(parent)
            touched.update(nonces)
            for nonce in sorted(nonces):
                events = listings.listing_events([tx], f"{collection}-{nonce:02x}", self.cutoff + 1)
                listing_observations.extend({"nonce": nonce, **event} for event in events)
        return {"status": "index-reconciled" if not unresolved else "parent-logs-unresolved", "indexedRows": len(rows),
                "pagesIncludingEmptyTail": pages + 1, "parentTransactions": len(parents), "unresolvedParents": unresolved,
                "touchedNoncesHex": [f"{n:x}" for n in sorted(touched)], "listingEventObservations": listing_observations,
                "listingAbsenceVerified": False, "independentCompletenessVerified": False,
                "timing": "Buffered second-resolution range; raw timestampMs retained when supplied, no replay order certified"}

    def collect(self):
        try:
            config = self.get("network/config-before.json", GATEWAY + "/network/config")
            if config.get("data", {}).get("config", {}).get("erd_chain_id") != "1":
                raise ValueError("Mainnet read-only source required")
            parents = {}
            for collection, expected in self.specs.items():
                self.report["collections"][collection] = {"inventory": self.inventory(collection, expected)}
                self.save_manifest()
                self.report["collections"][collection]["transfers"] = self.transfers(collection, parents)
                self.save_manifest()
            config = self.get("network/config-after.json", GATEWAY + "/network/config")
            if config.get("data", {}).get("config", {}).get("erd_chain_id") != "1":
                raise ValueError("Network identity changed during capture")
            unresolved = any(c["transfers"]["unresolvedParents"] for c in self.report["collections"].values())
            self.report["status"] = "capture-incomplete" if unresolved else "captured-with-coverage-gaps"
        except Exception as error:
            self.report["errors"].append({"type": type(error).__name__, "message": str(error)})
        finally:
            self.report["finishedAt"] = utc_now()
            # Include normalized diagnostic files too; no derived file is evidence certification.
            self.report["files"] = [{"path": str(p.relative_to(self.root)), "bytes": p.stat().st_size,
                                     "sha256": hashlib.sha256(p.read_bytes()).hexdigest()}
                                    for p in sorted(self.root.rglob("*")) if p.is_file() and p.name not in {"capture.json", "capture.json.tmp"}]
            self.save_manifest()
        return self.report


def verify_capture(directory, expected_mode="read-only-pittz-evidence-capture"):
    root = Path(directory).resolve()
    report = json.loads((root / "capture.json").read_text(), object_pairs_hook=unique_keys)
    if report.get("mode") != expected_mode or report.get("publicationReady") is not False or report.get("eligibilityVerified") is not False or report.get("replayEvidenceGenerated") is not False:
        raise ValueError("Unexpected capture manifest")
    if not report.get("files") or not report.get("sources") or not report.get("coverageGaps"):
        raise ValueError("Capture manifest has no retained evidence or coverage gaps")
    seen = set()
    for item in report.get("files", []):
        path = (root / item["path"]).resolve()
        if path == root or root not in path.parents or item["path"] in seen:
            raise ValueError("Unsafe or duplicate capture file path")
        seen.add(item["path"])
        body = path.read_bytes()
        if len(body) != item["bytes"] or hashlib.sha256(body).hexdigest() != item["sha256"]:
            raise ValueError("Capture bytes no longer match manifest: " + item["path"])
    actual = {str(p.relative_to(root)) for p in root.rglob("*") if p.is_file() and p.name != "capture.json"}
    if actual != seen:
        raise ValueError("Capture file list differs from directory contents")
    for source in report["sources"]:
        if source["path"] not in seen:
            raise ValueError("Source missing from file manifest")
        body = (root / source["path"]).read_bytes()
        if len(body) != source["bytes"] or hashlib.sha256(body).hexdigest() != source["sha256"]:
            raise ValueError("Source descriptor differs from retained bytes")
    return {"status": "integrity-checked", "filesChecked": len(seen), "captureStatus": report["status"],
            "publicationReady": False, "eligibilityVerified": False, "coverageGaps": report["coverageGaps"]}


def timestamp(value):
    date = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if date.utcoffset() is None or date.microsecond:
        raise argparse.ArgumentTypeError("Use a timezone-qualified whole-second timestamp")
    return int(date.timestamp())


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    parser.add_argument("--start", type=timestamp)
    parser.add_argument("--cutoff", type=timestamp)
    parser.add_argument("--verify", action="store_true")
    args = parser.parse_args()
    if args.verify:
        print(json.dumps(verify_capture(args.directory), indent=2))
    else:
        if args.start is None or args.cutoff is None:
            parser.error("--start and --cutoff are required")
        result = Collector(args.directory, args.start, args.cutoff).collect()
        print(json.dumps({"status": result["status"], "manifest": str(args.directory / "capture.json"), "errors": result["errors"], "publicationReady": False}, indent=2))
        if result["status"] == "capture-incomplete":
            raise SystemExit(1)
