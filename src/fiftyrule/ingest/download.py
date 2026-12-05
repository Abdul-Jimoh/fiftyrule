"""Download the raw public datasets into data/raw/ (not committed; rebuildable)."""

from __future__ import annotations

import argparse
import datetime as dt
import re
import shutil
import sys
import urllib.request
from pathlib import Path

RAW = Path(__file__).resolve().parents[3] / "data" / "raw"

CSL_URL = "https://data.trade.gov/downloadable_consolidated_screening_list/v1/consolidated.csv"
PSC_URL = "https://download.companieshouse.gov.uk/psc-snapshot-{date}_{i}of{n}.zip"
PSC_PARTS = 33
CH_INDEX = "https://download.companieshouse.gov.uk/en_output.html"


def fetch(url: str, dest: Path, force: bool = False) -> Path:
    if dest.exists() and dest.stat().st_size > 0 and not force:
        print(f"have {dest.name}", file=sys.stderr)
        return dest
    tmp = dest.with_suffix(dest.suffix + ".part")
    req = urllib.request.Request(url, headers={"User-Agent": "fiftyrule-ingest"})
    with urllib.request.urlopen(req, timeout=120) as r, open(tmp, "wb") as f:
        shutil.copyfileobj(r, f, length=1 << 20)
    tmp.rename(dest)
    print(f"got {dest.name} ({dest.stat().st_size:,} bytes)", file=sys.stderr)
    return dest


def fetch_company_names() -> Path:
    """Companies House basic company data: names and status for every UK company (the PSC file has numbers only)."""
    page = urllib.request.urlopen(CH_INDEX, timeout=60).read().decode()
    name = re.search(r'href="(BasicCompanyDataAsOneFile-[\d-]+\.zip)"', page).group(1)
    return fetch(CH_INDEX.rsplit("/", 1)[0] + "/" + name, RAW / name)


GLEIF_LATEST = "https://goldencopy.gleif.org/api/v2/golden-copies/publishes/latest"


def fetch_gleif_golden_copy() -> list[Path]:
    """GLEIF Level 1 (legal entities) and Level 2 relationship records, as CSV. CC0."""
    import json

    req = urllib.request.Request(GLEIF_LATEST, headers={"User-Agent": "fiftyrule-ingest"})
    data = json.load(urllib.request.urlopen(req, timeout=60))["data"]
    out = []
    for kind in ("lei2", "rr"):
        url = data[kind]["full_file"]["csv"]["url"]
        out.append(fetch(url, RAW / f"gleif-{kind}.csv.zip"))
    return out


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--psc-date", help="snapshot date YYYY-MM-DD (Companies House publishes daily)")
    ap.add_argument("--skip-psc", action="store_true")
    a = ap.parse_args()
    RAW.mkdir(parents=True, exist_ok=True)
    fetch(CSL_URL, RAW / "consolidated.csv", force=True)
    if a.skip_psc:
        return
    fetch_company_names()
    fetch_gleif_golden_copy()
    date = a.psc_date or (dt.date.today() - dt.timedelta(days=1)).isoformat()
    psc_dir = RAW / f"psc-{date}"
    psc_dir.mkdir(exist_ok=True)
    for i in range(1, PSC_PARTS + 1):
        fetch(PSC_URL.format(date=date, i=i, n=PSC_PARTS), psc_dir / f"part{i:02d}.zip")


if __name__ == "__main__":
    main()
