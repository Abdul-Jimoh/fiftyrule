"""Build the committed subset (data/subset/*.jsonl) from the raw sources, then the Relate store from the subset.

  uv run python -m fiftyrule.build subset   # needs data/raw (fiftyrule.ingest.download); calls the GLEIF API
  uv run python -m fiftyrule.build store    # subset -> data/fifty.rl; no network
"""

from __future__ import annotations

import argparse
import csv
import json
import re
import sys
from pathlib import Path

from .ingest import csl, gleif, uk

ROOT = Path(__file__).resolve().parents[2]
RAW = ROOT / "data" / "raw"
SUBSET = ROOT / "data" / "subset"
DEMO = ROOT / "data" / "demo"
RECORDS = ROOT / "data" / "records"
STORE = ROOT / "data" / "fifty.rl"

# 15 CFR 744.8(a)(1): SDN programmes whose 50%-owned affiliates the BIS Affiliates Rule also covers
BIS_744_8_PROGRAMS = {
    "BELARUS", "BELARUS-EO14038", "FTO", "NPWMD", "RUSSIA-EO14024", "SDGT", "SDNT", "SDNTK", "TCO",
    "UKRAINE-EO13660", "UKRAINE-EO13661", "UKRAINE-EO13662", "UKRAINE-EO13685",
}


def rules_for(listing_list: str, programs: str) -> list[str]:
    """Which 50% rules a listing seeds: "OFAC" (SDN) and/or "BIS" (EL, MEU, and SDNs under 744.8(a)(1))."""
    if listing_list == "SDN":
        progs = {p.strip() for p in re.split(r"[;,]", programs) if p.strip()}
        return ["OFAC", "BIS"] if progs & BIS_744_8_PROGRAMS else ["OFAC"]
    return ["BIS"]


def slug(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")


class Subset:
    def __init__(self) -> None:
        self.entities: dict[str, dict] = {}
        self.listings: dict[str, dict] = {}
        self.listed_as: list[dict] = []
        self.owns: list[dict] = []
        self.same_as: list[dict] = []

    def entity(self, id: str, **props) -> None:
        cur = self.entities.setdefault(id, {"id": id})
        for k, v in props.items():
            if v not in (None, "") and not cur.get(k):
                cur[k] = v

    def listing(self, l: csl.Listing, fictional: bool = False) -> str:
        lid = f"{l.list.lower()}:{l.record_id}"
        self.listings[lid] = {
            "id": lid, "list": l.list, "rules": rules_for(l.list, l.programs), "name": l.name,
            "aliases": l.aliases, "programs": l.programs, "countries": l.countries, "record_id": l.record_id,
            "listed_on": l.listed_on, "federal_register": l.federal_register, "source_url": l.source_url,
            "fictional": fictional,
        }
        return lid

    def write(self, out: Path) -> None:
        out.mkdir(parents=True, exist_ok=True)
        for name, rows in [("entities", sorted(self.entities.values(), key=lambda r: r["id"])),
                           ("listings", sorted(self.listings.values(), key=lambda r: r["id"])),
                           # sorted so a rebuild from the same sources writes the same bytes
                           ("listed_as", sorted(self.listed_as, key=lambda r: (r["entity"], r["listing"]))),
                           ("owns", sorted(self.owns, key=lambda r: (r["owned"], r["owner"], r["record_id"]))),
                           ("same_as", sorted(self.same_as, key=lambda r: (r["a"], r["b"])))]:
            with open(out / f"{name}.jsonl", "w") as f:
                for r in rows:
                    f.write(json.dumps(r, ensure_ascii=False, sort_keys=True) + "\n")
            print(f"{name}: {len(rows):,}", file=sys.stderr)


def add_gleif(s: Subset, listings: list[csl.Listing], max_depth: int) -> None:
    l1, rr = RAW / "gleif-lei2.csv.zip", RAW / "gleif-rr.csv.zip"
    by_lei: dict[str, list[csl.Listing]] = {}
    for l in listings:
        for lei in l.leis:
            by_lei.setdefault(lei, []).append(l)
    # A listing that names its own LEI or company number identifies its company exactly; another company with the
    # same name is almost certainly a different one.
    name_matches = [(rec, l) for rec, l in gleif.match_names(l1, listings)
                    if rec.lei not in by_lei and not l.leis and not l.uk_company_numbers]
    links = gleif.load_links(rr)
    seeds = set(by_lei) | {rec.lei for rec, _ in name_matches}
    reached, kept = gleif.walk(links, seeds, max_depth)
    recs = gleif.records(l1, reached)
    for r in recs.values():
        num = uk.uk_number(r.uk_number) if r.uk_number else None
        s.entity(f"lei:{r.lei}", name=r.name, jurisdiction=r.country, lei=r.lei, uk_number=num or "",
                 source="GLEIF", record_id=r.lei, status=r.status)
    for lei, ls in by_lei.items():
        if f"lei:{lei}" in s.entities:
            for l in ls:
                s.listed_as.append({"entity": f"lei:{lei}", "listing": s.listing(l), "method": "lei", "review": False})
    for rec, l in name_matches:
        s.listed_as.append({"entity": f"lei:{rec.lei}", "listing": s.listing(l), "method": "name+country",
                            "review": True})
    for link in kept:
        if f"lei:{link.child}" not in s.entities or f"lei:{link.parent}" not in s.entities:
            continue  # lapsed or retired LEIs without a current record
        basis = "accounting consolidation; ownership share not published"
        if link.reported is not None:
            basis += f" (consolidation quantity reported: {link.reported:g}%, not an ownership share)"
        s.owns.append({"owner": f"lei:{link.parent}", "owned": f"lei:{link.child}", "min_pct": 0.0, "max_pct": 100.0,
                       "source": "GLEIF", "basis": basis,
                       "record_id": link.record_id, "as_of": link.valid_from})


def add_uk(s: Subset, listings: list[csl.Listing], max_depth: int) -> None:
    holdings_path = RAW / "uk-holdings.jsonl"
    if not holdings_path.exists():
        psc_dir = max(RAW.glob("psc-*"))
        print(f"extracting holdings from {psc_dir.name}", file=sys.stderr)
        uk.extract(psc_dir, holdings_path)
    holdings = uk.load_holdings(holdings_path)
    as_of = max(RAW.glob("psc-*")).name.removeprefix("psc-")
    # The PSC snapshot still carries statements for dissolved companies. They hold nothing and can't be
    # counterparties, so only companies on the live register are kept.
    wanted = {uk.uk_number(h["company_number"]) for h in holdings}
    wanted |= {uk.owner_node(h).removeprefix("gb:") for h in holdings if uk.owner_node(h).startswith("gb:")}
    names = uk.company_names(max(RAW.glob("BasicCompanyData*.zip")), wanted)
    holdings = [h for h in holdings if uk.uk_number(h["company_number"]) in names
                and (not uk.owner_node(h).startswith("gb:") or uk.owner_node(h).removeprefix("gb:") in names)]
    print(f"{len(holdings):,} holdings in live companies", file=sys.stderr)

    matches = [m for m in uk.seed(holdings, listings)
               if not m.node.startswith("gb:") or m.node.removeprefix("gb:") in names]
    seeds = {m.node for m in matches}
    # GLEIF entities registered in the UK continue their chains through the PSC register
    seeds |= {f"gb:{e['uk_number']}" for e in s.entities.values() if e.get("uk_number")}
    kept = uk.walk(holdings, seeds, max_depth)

    nodes = {uk.owner_node(h) for h in kept} | {f"gb:{uk.uk_number(h['company_number'])}" for h in kept}
    nodes |= {m.node for m in matches}
    owner_names = {uk.owner_node(h): (h["owner_name"], h["owner_country"]) for h in kept + holdings
                   if uk.owner_node(h) in nodes}

    for n in nodes:
        if n.startswith("gb:"):
            num = n.removeprefix("gb:")
            info = names.get(num) or {}
            s.entity(n, name=info.get("name") or owner_names.get(n, ("",))[0] or f"UK company {num}",
                     jurisdiction="GB", uk_number=num, source="Companies House", record_id=num,
                     status=info.get("status", ""))
        else:
            name, country = owner_names[n]
            s.entity(n, name=name, jurisdiction=uk.country_code(country), source="Companies House PSC",
                     record_id=n)
    for m in matches:
        if m.node in s.entities:
            s.listed_as.append({"entity": m.node, "listing": s.listing(m.listing), "method": m.method,
                                "review": m.review})
    for h in kept:
        s.owns.append({"owner": uk.owner_node(h), "owned": f"gb:{uk.uk_number(h['company_number'])}",
                       "min_pct": h["min_pct"], "max_pct": h["max_pct"], "source": "Companies House PSC",
                       "basis": "shareholding" + (f" held as {h['held_as']}" if h["held_as"] else ""),
                       "record_id": h["record_id"], "as_of": as_of})
    # A GLEIF record and a Companies House record with the same UK company number are the same company
    for e in list(s.entities.values()):
        if e["id"].startswith("lei:") and e.get("uk_number") and f"gb:{e['uk_number']}" in s.entities:
            s.same_as.append({"a": e["id"], "b": f"gb:{e['uk_number']}", "method": "uk-company-number", "score": 1.0})


def add_demo(s: Subset) -> None:
    with open(DEMO / "listings.csv", newline="") as f:
        for row in csv.DictReader(f):
            l = csl.Listing(record_id=row["record_id"], list=row["list"], rule="", kind="entity", name=row["name"],
                            aliases=[a for a in row["aliases"].split(";") if a], programs=row["program"],
                            countries=[row["country"]], source_url="data/demo/listings.csv")
            eid = f"demo:{slug(row['name'])}"
            s.entity(eid, name=row["name"], jurisdiction=row["country"], source="Demo (fictional)",
                     record_id=row["record_id"], fictional=True)
            s.listed_as.append({"entity": eid, "listing": s.listing(l, fictional=True), "method": "demo",
                                "review": False})
    with open(DEMO / "declarations.csv", newline="") as f:
        for i, row in enumerate(csv.DictReader(f), start=2):
            for side in ("owner", "owned"):
                s.entity(f"demo:{slug(row[side])}", name=row[side], jurisdiction=row[f"{side}_country"],
                         source="Demo (fictional)", record_id=f"declarations.csv:{i}", fictional=True)
            s.owns.append({"owner": f"demo:{slug(row['owner'])}", "owned": f"demo:{slug(row['owned'])}",
                           "min_pct": float(row["min_pct"]), "max_pct": float(row["max_pct"]),
                           "source": f"Declaration: {row['supplied_by']}", "basis": "declared shareholding",
                           "record_id": f"data/demo/declarations.csv:{i}", "as_of": row["as_of"]})


def add_records(s: Subset) -> None:
    """Real ownership stated in an official public document (data/records/ownership.csv), each row quoting its source.
    The owner is linked to its listing by record number, the way the document names it, never by a name search."""
    with open(RECORDS / "ownership.csv", newline="") as f:
        for row in csv.DictReader(f):
            ids = {}
            for side in ("owner", "owned"):
                ids[side] = f"rec:{slug(row[side])}"
                s.entity(ids[side], name=row[side], jurisdiction=row[f"{side}_country"], source=row["source"],
                         record_id=row["source_url"])
            if row["owner_listing"]:
                assert row["owner_listing"] in s.listings, f"unknown listing {row['owner_listing']}"
                s.listed_as.append({"entity": ids["owner"], "listing": row["owner_listing"], "method": "record-id",
                                    "review": False})
            s.owns.append({"owner": ids["owner"], "owned": ids["owned"], "min_pct": float(row["min_pct"]),
                           "max_pct": float(row["max_pct"]), "source": row["source"], "basis": row["basis"],
                           "record_id": row["source_url"], "as_of": row["as_of"], "period": row["period"]})


def write_sources(out: Path) -> None:
    """The date of each source (download day, or snapshot date for the PSC), so every report can say how fresh it is."""
    import datetime

    day = lambda p: datetime.date.fromtimestamp(p.stat().st_mtime).isoformat()  # noqa: E731
    psc = sorted(RAW.glob("psc-*"))[-1].name.removeprefix("psc-")
    rows = [
        {"name": "US Consolidated Screening List", "as_of": day(RAW / "consolidated.csv"),
         "url": "https://www.trade.gov/consolidated-screening-list"},
        {"name": "GLEIF golden copy", "as_of": day(RAW / "gleif-rr.csv.zip"),
         "url": "https://www.gleif.org/en/lei-data/gleif-golden-copy"},
        {"name": "Companies House PSC snapshot", "as_of": psc,
         "url": "https://download.companieshouse.gov.uk/en_pscdata.html"},
    ]
    with open(out / "sources.jsonl", "w") as f:
        for r in rows:
            f.write(json.dumps(r, sort_keys=True) + "\n")


def build_subset(max_depth: int = 4) -> None:
    listings = csl.parse(RAW / "consolidated.csv")
    s = Subset()
    for l in listings:  # every listed party is searchable, matched to an ownership record or not
        s.listing(l)
    add_gleif(s, listings, max_depth)
    add_uk(s, listings, max_depth)
    add_records(s)
    add_demo(s)
    s.write(SUBSET)
    write_sources(SUBSET)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("step", choices=["subset", "store", "all"])
    ap.add_argument("--depth", type=int, default=4)
    a = ap.parse_args()
    if a.step in ("subset", "all"):
        build_subset(a.depth)
    if a.step in ("store", "all"):
        from .store import build_store
        build_store(SUBSET, STORE)


if __name__ == "__main__":
    main()
