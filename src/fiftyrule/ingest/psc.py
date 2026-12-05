"""Stream the Companies House PSC snapshot and keep only shareholding statements.

Only `ownership-of-shares-*` natures count: OFAC's rule is about ownership, and voting rights or the right to appoint
directors are control (OFAC FAQ 398). The statutory PSC bands become share bounds:
  25-to-50  -> more than 25%, up to 50%   (min 25, max 50)
  50-to-75  -> more than 50%, less than 75% (min 50, max 75)
  75-to-100 -> 75% or more                (min 75, max 100)
A minimum is the infimum of the band; comparing sums of minimums with >= 50 stays sound when the true value is above it.
"""

from __future__ import annotations

import io
import json
import re
import zipfile
from collections.abc import Iterator
from dataclasses import asdict, dataclass
from pathlib import Path

BANDS = {"25-to-50": (25.0, 50.0), "50-to-75": (50.0, 75.0), "75-to-100": (75.0, 100.0)}
_NATURE_RE = re.compile(r"^ownership-of-shares-(25-to-50|50-to-75|75-to-100)-percent(?:-as-(firm|trust))?$")


@dataclass
class Holding:
    company_number: str  # the company that is owned
    owner_kind: str  # "corporate", "legal-person" or "individual"
    owner_name: str
    min_pct: float
    max_pct: float
    held_as: str  # "", "firm" or "trust"
    owner_reg_number: str = ""
    owner_country: str = ""
    owner_birth: str = ""  # YYYY-MM for individuals; Companies House publishes month and year only
    notified_on: str = ""
    record_id: str = ""  # Companies House "self" link


def band(natures: list[str]) -> tuple[float, float, str] | None:
    for n in natures:
        m = _NATURE_RE.match(n) if isinstance(n, str) else None
        if m:
            lo, hi = BANDS[m.group(1)]
            return lo, hi, m.group(2) or ""
    return None


def _kind(kind: str) -> str | None:
    if kind.startswith("corporate-entity"):
        return "corporate"
    if kind.startswith("legal-person"):
        return "legal-person"
    if kind.startswith("individual"):
        return "individual"
    return None  # super-secure records carry no name


def holdings(zip_path: Path) -> Iterator[Holding]:
    with zipfile.ZipFile(zip_path) as z:
        for member in z.namelist():
            with z.open(member) as raw:
                for line in io.TextIOWrapper(raw, encoding="utf-8"):
                    rec = json.loads(line)
                    d = rec.get("data") or {}
                    kind = _kind(d.get("kind", ""))
                    if kind is None or d.get("ceased_on"):
                        continue
                    b = band(d.get("natures_of_control") or [])
                    if b is None:
                        continue
                    ident = d.get("identification") or {}
                    dob = d.get("date_of_birth") or {}
                    yield Holding(
                        company_number=rec["company_number"],
                        owner_kind=kind,
                        owner_name=d.get("name", "").strip(),
                        min_pct=b[0],
                        max_pct=b[1],
                        held_as=b[2],
                        owner_reg_number=(ident.get("registration_number") or "").strip(),
                        owner_country=(ident.get("country_registered") or d.get("country_of_residence") or "").strip(),
                        owner_birth=f"{dob['year']:04d}-{dob['month']:02d}" if dob.get("year") and dob.get("month") else "",
                        notified_on=d.get("notified_on", ""),
                        record_id=(d.get("links") or {}).get("self", ""),
                    )


def to_json(h: Holding) -> str:
    return json.dumps(asdict(h), ensure_ascii=False)
