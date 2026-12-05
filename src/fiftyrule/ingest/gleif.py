"""GLEIF Level 1 (legal entities) and Level 2 (consolidation links), read from the golden-copy CSV files.

A GLEIF parent link (IS_DIRECTLY_CONSOLIDATED_BY) means the parent consolidates the child in its accounts. That
reflects control, and OFAC FAQ 398 says control alone does not block, so every GLEIF link is a 0-100% stake: it can
make a verdict "can't clear", never "restricted" or "clear" on its own.

About 13% of active direct links also carry a QuantifierAmount in PERCENTAGE units under the measurement method
ACCOUNTING_CONSOLIDATION. The RR-CDF schema defines it only as "the quantity measured", not as an equity share, and
most values are exactly 100 (full consolidation). Fifty records it as evidence text and does not use it as a share.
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
from .csl import Listing, best_matches, name_index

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
    reported: float | None  # QuantifierAmount reported with the link, if a valid percentage (evidence only)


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
        pct = reported_percentage(r)
        start = ""
        for i in range(1, 6):
            if r.get(f"Relationship.Period.{i}.periodType") == "RELATIONSHIP_PERIOD":
                start = (r[f"Relationship.Period.{i}.startDate"] or "")[:10]
        by_parent[parent].append(Link(child, parent, f"{child}|IS_DIRECTLY_CONSOLIDATED_BY|{parent}", start, pct))
    return by_parent


def reported_percentage(r: dict) -> float | None:
    """The first quantifier in PERCENTAGE units, if it is a number between 0 and 100. Out-of-range values
    (1000, 6304...) occur in the file and are rejected rather than clamped."""
    for i in range(1, 6):
        if r.get(f"Relationship.Quantifiers.{i}.QuantifierUnits") == "PERCENTAGE":
            try:
                v = float(r[f"Relationship.Quantifiers.{i}.QuantifierAmount"])
            except (KeyError, ValueError):
                return None
            return v if 0.0 <= v <= 100.0 else None
    return None


def _record(r: dict) -> LeiRecord:
    return LeiRecord(r["LEI"], r["Entity.LegalName"], r["Entity.LegalAddress.Country"],
                     (r["Entity.RegistrationAuthority.RegistrationAuthorityEntityID"] or "").strip(),
                     r["Entity.RegistrationAuthority.RegistrationAuthorityID"], r["Entity.EntityStatus"])


def match_names(l1_zip: Path, listings: list[Listing]) -> list[tuple[LeiRecord, Listing]]:
    """GLEIF entities whose name (legal, other or transliterated) equals a listed entity's name or alias, with the
    legal or headquarters country among the listing's countries. These are review matches, not proof."""
    index = name_index(listings)
    out = []
    for i, r in enumerate(_rows(l1_zip)):
        if r["Entity.EntityStatus"] != "ACTIVE":
            continue
        countries = {r["Entity.LegalAddress.Country"], r["Entity.HeadquartersAddress.Country"]}
        hits = []
        for col in _NAME_COLS:
            name = r.get(col)
            if name:
                hits += [(l, p) for l, p in index.get(entity_key(name), ()) if countries & set(l.countries)]
        if hits:
            rec = _record(r)
            out += [(rec, l) for l in best_matches(hits)]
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
