"""Walk GLEIF Level 2 consolidation links downward from listed parties that carry an LEI.

GLEIF records *accounting consolidation* (IS_DIRECTLY_CONSOLIDATED_BY), not a share percentage. Consolidation reflects
control, and OFAC FAQ 398 says control alone does not block, so each link becomes a 0-100% share: it can make a verdict
"can't clear", never "restricted" on its own.
Responses are cached under data/raw/gleif-cache so rebuilding the subset doesn't hit the API again.
"""

from __future__ import annotations

import hashlib
import json
import time
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass
from pathlib import Path

API = "https://api.gleif.org/api/v1"
MIN_INTERVAL = 1.05  # GLEIF asks clients to stay under 60 requests a minute


@dataclass
class LeiRecord:
    lei: str
    name: str
    country: str
    registered_as: str  # national registry number, e.g. a UK company number
    status: str


@dataclass
class Link:
    child: str
    parent: str
    record_id: str
    valid_from: str


class Client:
    def __init__(self, cache: Path):
        self.cache = cache
        cache.mkdir(parents=True, exist_ok=True)
        self._last = 0.0

    def get(self, path: str, params: dict[str, str] | None = None) -> dict:
        url = f"{API}{path}" + ("?" + urllib.parse.urlencode(params) if params else "")
        key = self.cache / (hashlib.sha1(url.encode()).hexdigest() + ".json")
        if key.exists():
            return json.loads(key.read_text())
        wait = MIN_INTERVAL - (time.monotonic() - self._last)
        if wait > 0:
            time.sleep(wait)
        req = urllib.request.Request(url, headers={"Accept": "application/vnd.api+json", "User-Agent": "fiftyrule-ingest"})
        for attempt in range(4):
            try:
                with urllib.request.urlopen(req, timeout=60) as r:
                    data = json.load(r)
                break
            except urllib.error.HTTPError as e:
                if e.code == 404:
                    data = {"data": None}
                    break
                if e.code != 429 or attempt == 3:
                    raise
                time.sleep(10 * (attempt + 1))
        self._last = time.monotonic()
        key.write_text(json.dumps(data))
        return data

    def records(self, leis: list[str]) -> list[LeiRecord]:
        out = []
        for i in range(0, len(leis), 100):
            chunk = leis[i : i + 100]
            data = self.get("/lei-records", {"filter[lei]": ",".join(chunk), "page[size]": "100"})
            for d in data.get("data") or []:
                ent = d["attributes"]["entity"]
                out.append(LeiRecord(
                    lei=d["id"],
                    name=ent["legalName"]["name"],
                    country=(ent.get("legalAddress") or {}).get("country") or "",
                    registered_as=ent.get("registeredAs") or "",
                    status=ent.get("status") or "",
                ))
        return out

    def child_links(self, lei: str) -> list[Link]:
        out, page = [], 1
        while True:
            data = self.get(f"/lei-records/{lei}/direct-child-relationships", {"page[size]": "200", "page[number]": str(page)})
            for d in data.get("data") or []:
                rel = d["attributes"]["relationship"]
                if rel["status"] != "ACTIVE":
                    continue
                out.append(Link(child=rel["startNode"]["id"], parent=rel["endNode"]["id"], record_id=d["id"],
                                valid_from=(d["attributes"].get("validFrom") or "")[:10]))
            meta = (data.get("meta") or {}).get("pagination") or {}
            if page >= meta.get("lastPage", 1):
                return out
            page += 1


def walk(client: Client, seeds: list[str], max_depth: int = 4) -> tuple[dict[str, LeiRecord], list[Link]]:
    """Breadth-first walk from the seed LEIs down to `max_depth` levels of subsidiaries."""
    links: list[Link] = []
    seen = set(seeds)
    frontier = list(seeds)
    for _ in range(max_depth):
        nxt = []
        for lei in frontier:
            for link in client.child_links(lei):
                links.append(link)
                if link.child not in seen:
                    seen.add(link.child)
                    nxt.append(link.child)
        frontier = nxt
        if not frontier:
            break
    records = {r.lei: r for r in client.records(sorted(seen))}
    return records, links
