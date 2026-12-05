"""Parse the US Consolidated Screening List into the restricted parties Fifty propagates from."""

from __future__ import annotations

import csv
import re
from dataclasses import dataclass, field
from pathlib import Path

# CSL "source" prefix -> (list code, rule). Only lists that carry a 50%-ownership rule are kept.
LISTS = {
    "Specially Designated Nationals (SDN)": ("SDN", "OFAC 50% rule"),
    "Entity List (EL)": ("EL", "BIS Affiliates Rule"),
    "Military End User (MEU) List": ("MEU", "BIS Affiliates Rule"),
}
OWNER_TYPES = {"Entity", "Individual", ""}  # vessels and aircraft don't own companies

_LEI_RE = re.compile(r"Legal Entity Number,\s*([A-Z0-9]{20})")
_CO_NUM_RE = re.compile(r"(?:Company Number|Registration Number|Registration ID),\s*([A-Z0-9]+),\s*GB\b")


@dataclass
class Listing:
    record_id: str
    list: str
    rule: str
    kind: str  # "entity" or "person"
    name: str
    aliases: list[str] = field(default_factory=list)
    programs: str = ""
    countries: list[str] = field(default_factory=list)
    birth_dates: list[str] = field(default_factory=list)
    leis: list[str] = field(default_factory=list)
    uk_company_numbers: list[str] = field(default_factory=list)
    listed_on: str = ""
    federal_register: str = ""
    source_url: str = ""


def _split(value: str) -> list[str]:
    return [v.strip() for v in value.split(";") if v.strip()]


def _countries(addresses: str) -> list[str]:
    out = []
    for addr in _split(addresses):
        tail = addr.rsplit(",", 1)[-1].strip()
        if re.fullmatch(r"[A-Z]{2}", tail) and tail not in out:
            out.append(tail)
    return out


def parse(path: Path) -> list[Listing]:
    out: list[Listing] = []
    with open(path, encoding="utf-8-sig", newline="") as f:
        for row in csv.DictReader(f):
            prefix = row["source"].split(" - ")[0]
            if prefix not in LISTS or row["type"] not in OWNER_TYPES:
                continue
            code, rule = LISTS[prefix]
            ids = row.get("ids", "")
            out.append(Listing(
                record_id=row["_id"],
                list=code,
                rule=rule,
                kind="person" if row["type"] == "Individual" else "entity",
                name=row["name"].strip(),
                aliases=_split(row["alt_names"]),
                programs=row["programs"],
                countries=_countries(row["addresses"]),
                birth_dates=_split(row["dates_of_birth"]),
                leis=sorted(set(_LEI_RE.findall(ids))),
                uk_company_numbers=sorted({n.zfill(8) for n in _CO_NUM_RE.findall(ids)}),
                listed_on=row["start_date"],
                federal_register=row["federal_register_notice"],
                source_url=row["source_list_url"],
            ))
    return out
