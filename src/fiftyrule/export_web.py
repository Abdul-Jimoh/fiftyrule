"""Files the web explorer is built and tested from, written from the Python implementation.

  uv run python -m fiftyrule.export_web

web/test/fixtures/parity.json   the Python answers for many queries; the TypeScript port must give the same ones
web/src/content/evaluation.json the evaluation table (same run as `python -m fiftyrule.evaluate`)
web/src/content/stats.json      counts of what the store holds
"""

from __future__ import annotations

import contextlib
import io
import json
from collections import Counter
from pathlib import Path

from .check import check, open_store
from .evaluate import run_all
from .normalize import entity_key, legal_forms, name_vector

ROOT = Path(__file__).resolve().parents[2]
SUBSET = ROOT / "data" / "subset"
WEB = ROOT / "web"

EXTRA_QUERIES = [
    "Shell", "Rosneft Deutchland", "Persia Intl Bank", "Rosneft", "Bank Melli Iran", "Melli Bank PLC",
    "Sberbank", "Huawei Technologies Co., Ltd.", "zzzz nothing here", "  harbor light trading ltd ",
    "Gazprom Neft", "International Cobalt", "Shreeji Gems", "GEA AG", "Solid Inc", "TCL", "", "*", "(", "\\",
    "Persia International Bank GmbH", "Concern Almaz-Antey LLC", "Almaz Antey Telecommunications Inc", "Huawei Technologies Company Limited",
    "Persia International Bank Public Limited Company", "Almaz Antey Telecommunications Limited Liability Company",
]
WHAT_IFS = [("Harbor Light Trading", ("Pearl Holdings", 10.0, 45.0)),
            ("Harbor Light Trading", ("demo:corvane-industrial-group", 0.0, 20.0)),
            ("Ostra Precision", ("Quillfield Components", 40.0, 49.0))]
KEY_SAMPLES = ["OOO \"Rosneft-Kapital\"", "Société Générale S.A.", "PJSC Bank Otkritie", "Ümit Ltd Şti",
               "A & B Holdings, LLC", "JSC 'SCP' Vector", "Ostrava s.r.o.", "Ткани ООО", "Sp. z o.o. Kraków",
               "Fz-LLC Dubai", "co-op co", "Gesellschaft mbH & Co. KG", "Huawei Technologies Co., Ltd.", "X L.L.C.",
               "Y Sp. z o.o."]


def _rows(name: str) -> list[dict]:
    return [json.loads(line) for line in (SUBSET / f"{name}.jsonl").read_text().splitlines() if line.strip()]


def _brief(rep) -> dict:
    d = rep.to_dict()
    return {
        "verdict": d["verdict"],
        "target": d["target"] and {k: d["target"][k] for k in ("kind", "id", "exact")},
        "alternatives": sorted(c["id"] for c in d["alternatives"]),
        "what_if": d["what_if"],
        "hypothetical": d["hypothetical"],
        "sources": d["sources"],
        "edges": len(d["edges"]),
        "rules": [{k: r[k] for k in ("rule", "verdict", "lo", "hi", "note", "listed")}
                  | {"settle": sorted(r["settle"]), "paths": sorted(r["paths"]), "listings": sorted(r["listings"])}
                  for r in d["rules"]],
    }


def parity() -> dict:
    entities = _rows("entities")
    listings = sorted(_rows("listings"), key=lambda r: r["id"])[::500]
    queries = sorted({e["name"] for e in entities}) + [l["name"] for l in listings] + EXTRA_QUERIES
    queries += [e["lei"] for e in entities if e.get("lei")][:5] + [e["uk_number"] for e in entities if e.get("uk_number")][:5]
    conn = open_store()
    try:
        cases = [{"query": q, "report": _brief(check(conn, q))} for q in queries]
        for q, wi in WHAT_IFS:
            cases.append({"query": q, "what_if": list(wi), "report": _brief(check(conn, q, wi))})
    finally:
        conn.close()
    names = [e["name"] for e in entities[:60]] + KEY_SAMPLES
    return {"cases": cases,
            "keys": [{"name": n, "key": entity_key(n), "forms": sorted(legal_forms(n)), "vec": name_vector(n)}
                     for n in names]}


def stats() -> dict:
    owns, listed = _rows("owns"), _rows("listed_as")
    return {
        "listings": len(_rows("listings")), "entities": len(_rows("entities")), "owns": len(owns),
        "owns_by_source": dict(Counter(o["source"].split(":")[0] for o in owns)),
        "listed_as": len(listed), "listed_by_method": dict(Counter(r["method"] for r in listed)),
        "same_as": len(_rows("same_as")),
    }


def main() -> None:
    (WEB / "test" / "fixtures").mkdir(parents=True, exist_ok=True)
    (WEB / "src" / "content").mkdir(parents=True, exist_ok=True)
    (WEB / "test" / "fixtures" / "parity.json").write_text(json.dumps(parity(), indent=1, ensure_ascii=False))
    with contextlib.redirect_stderr(io.StringIO()):
        evaluation = run_all()
    (WEB / "src" / "content" / "evaluation.json").write_text(json.dumps(evaluation, indent=1, ensure_ascii=False))
    (WEB / "src" / "content" / "stats.json").write_text(json.dumps(stats(), indent=1))
    print(f"parity, evaluation ({sum(r['pass'] for r in evaluation)} of {len(evaluation)} pass) and stats written")


if __name__ == "__main__":
    main()
