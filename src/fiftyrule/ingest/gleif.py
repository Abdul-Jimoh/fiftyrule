"""GLEIF Level 1 (legal entities) and Level 2 (consolidation links), read from the golden-copy CSV files.

A GLEIF parent link (IS_DIRECTLY_CONSOLIDATED_BY) means the parent consolidates the child in its accounts. About a third
of the links also carry a percentage, reported under the measurement method ACCOUNTING_CONSOLIDATION; Fifty uses it
as the stake when present. Without it the stake is 0-100%: consolidation reflects control, and OFAC FAQ 398 says
control alone does not block, so such a link can make a verdict "can't clear", never "restricted" on its own.
"""

from __future__ import annotations

import csv
import io
import sys
import zipfile
from collections import defaultdict
from collections.abc import Iterator
from dataclasses import dataclass
from pathlib import Path

from ..normalize import entity_key
from .csl import Listing

COMPANIES_HOUSE_RA = "RA000585"  # GLEIF's code for the Companies House register
_NAME_COLS = ["Entity.LegalName"] + [f"Entity.OtherEntityNames.OtherEntityName.{i}" for i in range(1, 6)] + \
             [f"Entity.TransliteratedOtherEntityNames.TransliteratedOtherEntityName.{i}" for i in range(1, 6)]


@dataclass
class LeiRecord:
    lei: str
    name: str
    country: str
    registered_as: str  # national registry number
    registry: str  # GLEIF registration authority code
    status: str

    @property
    def uk_number(self) -> str:
        return self.registered_as if self.registry == COMPANIES_HOUSE_RA else ""


@dataclass
class Link:
    child: str
    parent: str
    record_id: str
    valid_from: str
    pct: float | None  # consolidation percentage reported to GLEIF, if any


def _rows(zip_path: Path) -> Iterator[dict]:
    with zipfile.ZipFile(zip_path) as z, z.open(z.namelist()[0]) as raw:
        yield from csv.DictReader(io.TextIOWrapper(raw, encoding="utf-8", newline=""))


def load_links(rr_zip: Path) -> dict[str, list[Link]]:
    """Active direct consolidation links, keyed by parent LEI."""
    by_parent: dict[str, list[Link]] = defaultdict(list)
    for r in _rows(rr_zip):
        if r["Relationship.RelationshipType"] != "IS_DIRECTLY_CONSOLIDATED_BY" or \
                r["Relationship.RelationshipStatus"] != "ACTIVE":
            continue
        child, parent = r["Relationship.StartNode.NodeID"], r["Relationship.EndNode.NodeID"]
        pct = None
        for i in range(1, 4):
            if r.get(f"Relationship.Quantifiers.{i}.QuantifierUnits") == "PERCENTAGE":
                try:
                    pct = max(0.0, min(100.0, float(r[f"Relationship.Quantifiers.{i}.QuantifierAmount"])))
                except ValueError:
                    pass
                break
        start = ""
        for i in range(1, 6):
            if r.get(f"Relationship.Period.{i}.periodType") == "RELATIONSHIP_PERIOD":
                start = (r[f"Relationship.Period.{i}.startDate"] or "")[:10]
        by_parent[parent].append(Link(child, parent, f"{child}|IS_DIRECTLY_CONSOLIDATED_BY|{parent}", start, pct))
    return by_parent


def _record(r: dict) -> LeiRecord:
    return LeiRecord(r["LEI"], r["Entity.LegalName"], r["Entity.LegalAddress.Country"],
                     (r["Entity.RegistrationAuthority.RegistrationAuthorityEntityID"] or "").strip(),
                     r["Entity.RegistrationAuthority.RegistrationAuthorityID"], r["Entity.EntityStatus"])


def match_names(l1_zip: Path, listings: list[Listing]) -> list[tuple[LeiRecord, Listing]]:
    """GLEIF entities whose name (legal, other or transliterated) equals a listed entity's name or alias, with the
    legal or headquarters country among the listing's countries. These are review matches, not proof."""
    index: dict[str, list[Listing]] = defaultdict(list)
    for l in listings:
        if l.kind != "entity":
            continue
        for n in [l.name, *l.aliases]:
            k = entity_key(n)
            if len(k) >= 6 and " " in k:  # a single short word is too weak to be evidence
                index[k].append(l)
    out = []
    for i, r in enumerate(_rows(l1_zip)):
        if r["Entity.EntityStatus"] != "ACTIVE":
            continue
        countries = {r["Entity.LegalAddress.Country"], r["Entity.HeadquartersAddress.Country"]}
        seen = set()
        for col in _NAME_COLS:
            name = r.get(col)
            if not name:
                continue
            for l in index.get(entity_key(name), ()):
                if l.record_id not in seen and countries & set(l.countries):
                    seen.add(l.record_id)
                    out.append((_record(r), l))
        if i % 500_000 == 0:
            print(f"GLEIF L1: {i:,} rows scanned, {len(out)} name matches", file=sys.stderr)
    return out


def records(l1_zip: Path, leis: set[str]) -> dict[str, LeiRecord]:
    return {r["LEI"]: _record(r) for r in _rows(l1_zip) if r["LEI"] in leis}


def walk(links: dict[str, list[Link]], seeds: set[str], max_depth: int = 4) -> tuple[set[str], list[Link]]:
    """Subsidiaries down to `max_depth` levels from the seed LEIs."""
    kept: list[Link] = []
    seen, frontier = set(seeds), set(seeds)
    for _ in range(max_depth):
        nxt = set()
        for lei in frontier:
            for link in links.get(lei, ()):
                kept.append(link)
                if link.child not in seen:
                    seen.add(link.child)
                    nxt.add(link.child)
        frontier = nxt
        if not frontier:
            break
    return seen, kept
