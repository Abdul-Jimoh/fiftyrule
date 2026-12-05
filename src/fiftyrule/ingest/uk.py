"""Build the UK part of the ownership subset from the Companies House PSC snapshot.

1. Extract: stream all snapshot parts and keep every shareholding held by a company or legal person.
   The result goes to data/raw/uk-holdings.jsonl.
2. Seed: find PSC owners who are listed parties: by UK company number (firm), or by name when the country agrees too
   (flagged for review).

Individuals are not matched. Name and birth month are too weak to tell a private UK resident from an SDN individual,
and publishing a wrong match would harm a real person. Ownership by listed individuals comes in through declarations.
3. Walk: follow shareholdings down from the seeds, up to `max_depth` companies deep.
"""

from __future__ import annotations

import csv
import io
import json
import re
import sys
import zipfile
from collections import defaultdict
from dataclasses import dataclass
from pathlib import Path

import pycountry

from ..normalize import entity_key
from . import psc
from .csl import Listing

_UK_NUM = re.compile(r"^(SC|NI|OC|SO|NC|R0|FC|IP|SP|NP|LP|SL|NL)?0*(\d{1,8})$")
_UK_COUNTRY = re.compile(r"england|wales|scotland|northern ireland|united kingdom|\buk\b|great britain|cardiff|edinburgh|belfast", re.I)


def uk_number(raw: str) -> str | None:
    """Canonical Companies House number ("01234567", "SC123456"), or None if it doesn't look like one."""
    s = re.sub(r"[\s.-]", "", raw.upper())
    m = _UK_NUM.match(s)
    if not m:
        return None
    prefix, digits = m.group(1) or "", m.group(2)
    return prefix + digits.zfill(8 - len(prefix))


def owner_node(h: dict) -> str:
    """Node id for a PSC owner. A UK-registered company is the same node as the company it is."""
    if h["owner_kind"] != "individual":
        num = uk_number(h["owner_reg_number"]) if h["owner_reg_number"] else None
        if num and (not h["owner_country"] or _UK_COUNTRY.search(h["owner_country"])):
            return f"gb:{num}"
        return f"psc-org:{entity_key(h['owner_name'])}|{h['owner_country'].lower()}"
    raise ValueError("individual owners are not part of the subset")


def country_code(name: str) -> str:
    """ISO 3166 alpha-2 for a free-text PSC country ("England & Wales", "Russia"), or "" if unknown."""
    if not name:
        return ""
    if _UK_COUNTRY.search(name):
        return "GB"
    try:
        return pycountry.countries.lookup(name.strip()).alpha_2
    except LookupError:
        try:
            return pycountry.countries.search_fuzzy(name.strip())[0].alpha_2
        except LookupError:
            return ""


def node_country(node: str, h: dict | None = None) -> str:
    if node.startswith("gb:"):
        return "GB"
    return country_code(h["owner_country"]) if h else ""


def extract(psc_dir: Path, out: Path) -> int:
    n = 0
    with open(out, "w") as f:
        for part in sorted(psc_dir.glob("part*.zip")):
            for h in psc.holdings(part):
                if h.owner_kind == "individual":
                    continue
                f.write(psc.to_json(h) + "\n")
                n += 1
            print(f"{part.name}: {n:,} holdings kept so far", file=sys.stderr)
    return n


@dataclass
class Match:
    node: str
    listing: Listing
    method: str  # "uk-company-number" or "name+country"
    review: bool  # True when a person should check it before relying on it


def seed(holdings: list[dict], listings: list[Listing]) -> list[Match]:
    by_number = {n: l for l in listings for n in l.uk_company_numbers}
    by_name: dict[str, list[Listing]] = defaultdict(list)
    for l in listings:
        if l.kind == "entity":
            for n in [l.name, *l.aliases]:
                k = entity_key(n)
                if len(k) >= 6 and " " in k:  # one short word ("Alpha") matches too much to be evidence
                    by_name[k].append(l)

    matches: dict[tuple[str, str], Match] = {}

    def add(node: str, l: Listing, method: str, review: bool) -> None:
        key = (node, l.record_id)
        if key not in matches or (matches[key].review and not review):
            matches[key] = Match(node, l, method, review)

    for num, l in by_number.items():
        add(f"gb:{uk_number(num)}", l, "uk-company-number", False)
    for h in holdings:
        node = owner_node(h)
        country = node_country(node, h)
        for l in by_name.get(entity_key(h["owner_name"]), []):
            if country and country in l.countries:
                add(node, l, "name+country", True)
    return list(matches.values())


def walk(holdings: list[dict], seeds: set[str], max_depth: int = 4) -> list[dict]:
    """Shareholdings reachable downward from the seed nodes."""
    by_owner: dict[str, list[dict]] = defaultdict(list)
    for h in holdings:
        by_owner[owner_node(h)].append(h)
    kept, seen, frontier = [], set(seeds), set(seeds)
    for _ in range(max_depth):
        nxt = set()
        for node in frontier:
            for h in by_owner.get(node, ()):
                kept.append(h)
                child = f"gb:{uk_number(h['company_number'])}"
                if child not in seen:
                    seen.add(child)
                    nxt.add(child)
        frontier = nxt
        if not frontier:
            break
    return kept


def company_names(zip_path: Path, numbers: set[str]) -> dict[str, dict]:
    """Name, status and country for the UK companies in the subset, from Companies House basic company data."""
    out = {}
    with zipfile.ZipFile(zip_path) as z, z.open(z.namelist()[0]) as raw:
        reader = csv.reader(io.TextIOWrapper(raw, encoding="utf-8", errors="replace"))
        header = [h.strip() for h in next(reader)]
        i_name, i_num, i_status = header.index("CompanyName"), header.index("CompanyNumber"), header.index("CompanyStatus")
        need = max(i_name, i_num, i_status)
        for row in reader:
            if len(row) <= need:  # a few rows are broken by stray line breaks in addresses
                continue
            num = uk_number(row[i_num])
            if num in numbers:
                out[num] = {"name": row[i_name], "status": row[i_status]}
    return out


def load_holdings(path: Path) -> list[dict]:
    with open(path) as f:
        return [json.loads(line) for line in f]
