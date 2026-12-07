"""Evaluation: hand-built ownership cases with expected verdicts, run end to end through a Relate store.

  uv run python -m fiftyrule.evaluate          # prints the table that goes in the README

Every entity here is fictional. Each case is a small graph built into its own temporary .rl store, then checked
through the same resolve -> Cypher -> propagate path as a real query.
"""

from __future__ import annotations

import json
import sys
import tempfile
from dataclasses import dataclass, field
from pathlib import Path

from .check import check
from .store import build_store, connect


@dataclass
class Case:
    name: str
    rule_text: str  # what the case tests, with its source
    target: str
    expect_ofac: str
    owns: list[tuple]  # (owner, owned, lo, hi[, source])
    listed: dict[str, tuple[str, bool]] = field(default_factory=dict)  # entity -> (list, review)
    same_as: list[tuple[str, str]] = field(default_factory=list)
    expect_range: tuple[float, float] | None = None
    expect_bis: str | None = None
    query: str | None = None  # what the user types, when it differs from the target's name
    target_country: str = "XX"
    unlinked_listings: list[tuple[str, str, list[str]]] = field(default_factory=list)  # (name, list, countries)
    extra_entities: list[tuple[str, str]] = field(default_factory=list)  # (id suffix, name): same-name companies
    expect_kind: str | None = None  # "entity" or "listing": which record the answer is about


CASES = [
    Case("Direct 50%", "FAQ 399: owned 50 percent or more by one blocked person", "Tern Logistics", "restricted",
         [("Ashgrove Metals", "Tern Logistics", 50, 50)], {"Ashgrove Metals": ("SDN", False)}, expect_range=(50, 50)),
    Case("Direct 49%", "FAQ 399: below 50 percent is not blocked by the rule", "Tern Logistics", "clear",
         [("Ashgrove Metals", "Tern Logistics", 49, 49)], {"Ashgrove Metals": ("SDN", False)}, expect_range=(49, 49)),
    Case("Aggregate 30% + 25%", "FAQ 399: aggregated across blocked persons and programmes", "Tern Logistics",
         "restricted", [("Ashgrove Metals", "Tern Logistics", 30, 30), ("Brindle Oil", "Tern Logistics", 25, 25)],
         {"Ashgrove Metals": ("SDN", False), "Brindle Oil": ("SDN", False)}, expect_range=(55, 55)),
    Case("Indirect through a 100%-owned holding", "FAQ 401 ex. 1: a blocked company's stake counts in full",
         "Tern Logistics", "restricted",
         [("Ashgrove Metals", "Cobalt Holdings", 100, 100), ("Cobalt Holdings", "Tern Logistics", 50, 50)],
         {"Ashgrove Metals": ("SDN", False)}),
    Case("No multiplication down the chain", "FAQ 401 ex. 1: 50% of 50% is 50%, not 25%", "Tern Logistics",
         "restricted", [("Ashgrove Metals", "Cobalt Holdings", 50, 50), ("Cobalt Holdings", "Tern Logistics", 50, 50)],
         {"Ashgrove Metals": ("SDN", False)}),
    Case("Unblocked intermediary", "FAQ 401 ex. 4: stakes through a non-blocked company don't count",
         "Tern Logistics", "clear",
         [("Ashgrove Metals", "Cobalt Holdings", 25, 25), ("Ashgrove Metals", "Dune Partners", 50, 50),
          ("Cobalt Holdings", "Tern Logistics", 25, 25), ("Dune Partners", "Tern Logistics", 25, 25)],
         {"Ashgrove Metals": ("SDN", False)}, expect_range=(25, 25)),
    Case("Band straddling 50%", "PSC band 25-50% is too coarse to decide", "Tern Logistics", "cant_clear",
         [("Ashgrove Metals", "Tern Logistics", 25, 50)], {"Ashgrove Metals": ("SDN", False)}, expect_range=(25, 50)),
    Case("Two bands that must reach 50%", "Two >25% PSC bands total more than 50% whatever the exact shares",
         "Tern Logistics", "restricted",
         [("Ashgrove Metals", "Tern Logistics", 25, 50), ("Brindle Oil", "Tern Logistics", 25, 50)],
         {"Ashgrove Metals": ("SDN", False), "Brindle Oil": ("SDN", False)}),
    Case("Cycle", "Cross-holdings terminate; only listed ownership propagates", "Tern Logistics", "restricted",
         [("Ashgrove Metals", "Cobalt Holdings", 60, 60), ("Cobalt Holdings", "Tern Logistics", 60, 60),
          ("Tern Logistics", "Cobalt Holdings", 40, 40)], {"Ashgrove Metals": ("SDN", False)}),
    Case("Cycle with no listed owner", "Mutual ownership alone blocks nothing", "Tern Logistics", "clear",
         [("Cobalt Holdings", "Tern Logistics", 60, 60), ("Tern Logistics", "Cobalt Holdings", 60, 60)], {}),
    Case("Consolidation only (GLEIF)", "FAQ 398: control is not ownership; the share is unknown", "Tern Logistics",
         "cant_clear", [("Ashgrove Metals", "Tern Logistics", 0, 100, "GLEIF")], {"Ashgrove Metals": ("SDN", False)},
         expect_range=(0, 100)),
    Case("Cross-source resolution", "GLEIF and Companies House records of one company merge via SAME_AS",
         "Tern Logistics", "restricted",
         [("Ashgrove Metals", "Cobalt Holdings (GLEIF)", 0, 100, "GLEIF"),
          ("Ashgrove Metals", "Cobalt Holdings Ltd", 75, 100, "Companies House PSC"),
          ("Cobalt Holdings (GLEIF)", "Tern Logistics", 0, 100, "GLEIF"),
          ("Cobalt Holdings Ltd", "Tern Logistics", 50, 75, "Companies House PSC")],
         {"Ashgrove Metals": ("SDN", False)}, same_as=[("Cobalt Holdings (GLEIF)", "Cobalt Holdings Ltd")]),
    Case("Name match under review", "A name-only list match can't make a firm verdict", "Tern Logistics",
         "cant_clear", [("Ashgrove Metals", "Tern Logistics", 75, 100)], {"Ashgrove Metals": ("SDN", True)}),
    Case("Two records of one owner's stake", "Separate holdings add up; repeats don't: bounds cover both readings",
         "Tern Logistics", "cant_clear",
         [("Ashgrove Metals", "Tern Logistics", 20, 20, "Declaration"), ("Ashgrove Metals", "Tern Logistics", 35, 35,
                                                                         "Declaration")],
         {"Ashgrove Metals": ("SDN", False)}, expect_range=(35, 55)),
    Case("Partial name gives no verdict", "A different company with a similar name is not the target",
         "Tern Logistics", "no_exact_match", [("Ashgrove Metals", "Tern Logistics", 60, 60)],
         {"Ashgrove Metals": ("SDN", False)}, query="Tern"),
    Case("Misspelt name gets suggestions, no verdict", "Near spellings come from the vector index as suggestions only",
         "Tern Logistics", "no_exact_match", [("Ashgrove Metals", "Tern Logistics", 60, 60)],
         {"Ashgrove Metals": ("SDN", False)}, query="Tern Logistcs"),
    Case("Listed name typed", "A listed name alone is a match to confirm, never a verdict on its own",
         "TERN LOGISTICS LLC", "name_match", [("Cobalt Holdings", "Tern Logistics Ltd", 10, 10)],
         target_country="GB", unlinked_listings=[("TERN LOGISTICS LLC", "SDN", ["GB"])], query="Tern Logistics Ltd"),
    Case("Same-name company checked by identifier", "Sharing a listed name, even in the same country, is not proof",
         "Tern Logistics Ltd", "clear", [("Cobalt Holdings", "Tern Logistics Ltd", 10, 10)],
         target_country="GB", unlinked_listings=[("TERN LOGISTICS LLC", "SDN", ["GB"])], query="SC000001"),
    Case("Listed under BIS only, no ownership data", "No ownership data is not an OFAC clearance",
         "Ashgrove Metals", "cant_clear", [], {"Ashgrove Metals": ("EL", False)}, expect_bis="restricted",
         query="Ashgrove Metals"),
    Case("Name-matched record shares a listed name", "Only a firm (LEI or company number) link lets a record answer "
         "for a listing", "Tern Logistics", "name_match", [("Cobalt Holdings", "Tern Logistics", 10, 10)],
         {"Tern Logistics": ("SDN", True)}, expect_kind="listing"),
    Case("Legal form differs from the listing", "\"GEA AG\" is not \"GEA OOO\": same words, different company form",
         "TERN LOGISTICS OOO", "name_match", [], unlinked_listings=[("TERN LOGISTICS OOO", "SDN", ["RU"])],
         query="Tern Logistics AG"),
    Case("Chain longer than Fifty follows", "Owners beyond the 8 levels walked are unseen, so no clearance",
         "Tern Logistics", "cant_clear",
         [("Ashgrove Metals", "Link 9", 100, 100)] + [(f"Link {i}", f"Link {i - 1}", 100, 100) for i in range(9, 1, -1)]
         + [("Link 1", "Tern Logistics", 100, 100)], {"Ashgrove Metals": ("SDN", False)}),
    Case("Two companies, one name", "Different companies sharing a name get no verdict until identified",
         "Tern Logistics", "ambiguous", [("Cobalt Holdings", "Tern Logistics", 10, 10)],
         extra_entities=[("second", "Tern Logistics")]),
    Case("Entity List owner, OFAC vs BIS", "15 CFR 744.11: EL ownership is a BIS matter, not OFAC",
         "Tern Logistics", "clear", [("Ashgrove Metals", "Tern Logistics", 60, 60)],
         {"Ashgrove Metals": ("EL", False)}, expect_bis="restricted"),
]


def _id(name: str) -> str:
    return "case:" + name.lower().replace(" ", "-").replace("(", "").replace(")", "")


def _write_subset(case: Case, out: Path) -> None:
    names = {n for o in case.owns for n in o[:2]} | set(case.listed) | {n for p in case.same_as for n in p}
    extra = [{"id": _id(n) + "-" + sfx, "name": n, "jurisdiction": "XX", "source": "Evaluation (fictional)",
              "fictional": True} for sfx, n in case.extra_entities]
    rows = {
        "entities": extra + [{"id": _id(n), "name": n, "source": "Evaluation (fictional)", "fictional": True,
                      "jurisdiction": case.target_country if n == case.target else "XX",
                      **({"uk_number": "SC000001"} if n == case.target and case.target_country == "GB" else {})}
                     for n in sorted(names)],
        "listings": [{"id": f"list:{_id(n)}", "list": l, "rules": ["OFAC"] if l == "SDN" else ["BIS"], "name": n,
                      "aliases": [], "record_id": n, "fictional": True} for n, (l, _) in case.listed.items()]
                    + [{"id": f"unlinked:{_id(n)}", "list": l, "rules": ["OFAC"] if l == "SDN" else ["BIS"],
                        "name": n, "aliases": [], "countries": cs, "record_id": n, "fictional": True}
                       for n, l, cs in case.unlinked_listings],
        "listed_as": [{"entity": _id(n), "listing": f"list:{_id(n)}", "method": "name+country" if r else "fixture",
                       "review": r} for n, (_, r) in case.listed.items()],
        "owns": [{"owner": _id(o[0]), "owned": _id(o[1]), "min_pct": float(o[2]), "max_pct": float(o[3]),
                  "source": o[4] if len(o) > 4 else "Declaration", "basis": "fixture", "record_id": f"case:{i}",
                  "as_of": ""} for i, o in enumerate(case.owns)],
        "same_as": [{"a": _id(a), "b": _id(b), "method": "fixture", "score": 1.0} for a, b in case.same_as],
    }
    out.mkdir(parents=True, exist_ok=True)
    for name, rs in rows.items():
        (out / f"{name}.jsonl").write_text("".join(json.dumps(r) + "\n" for r in rs))


def run_case(case: Case, workdir: Path) -> dict:
    sub = workdir / "subset"
    _write_subset(case, sub)
    store = workdir / "case.rl"
    build_store(sub, store)
    conn = connect(store)
    try:
        rep = check(conn, case.query or case.target)
    finally:
        conn.close()
    if rep.target is None:
        ok = rep.verdict == case.expect_ofac
        return {"case": case.name, "tests": case.rule_text, "expected": case.expect_ofac, "got": rep.verdict,
                "range": "-", "bis": "-", "pass": ok}
    by_rule = {r.rule: r for r in rep.rules}
    ofac = by_rule["OFAC"]
    ok = rep.target is not None and rep.target.name == case.target and ofac.verdict == case.expect_ofac
    if case.expect_kind is not None:
        ok = ok and rep.target.kind == case.expect_kind
    if case.expect_range is not None:
        ok = ok and (ofac.lo, ofac.hi) == case.expect_range
    if case.expect_bis is not None:
        ok = ok and by_rule["BIS"].verdict == case.expect_bis
    return {"case": case.name, "tests": case.rule_text, "expected": case.expect_ofac, "got": ofac.verdict,
            "range": f"{ofac.lo:g}-{ofac.hi:g}%", "bis": by_rule["BIS"].verdict, "pass": ok}


def run_all() -> list[dict]:
    results = []
    with tempfile.TemporaryDirectory() as tmp:
        for i, case in enumerate(CASES):
            results.append(run_case(case, Path(tmp) / str(i)))
    return results


def table(results: list[dict]) -> str:
    lines = ["| Case | What it tests | Expected (OFAC) | Fifty | Share held by listed parties | Pass |",
             "|---|---|---|---|---|---|"]
    for r in results:
        lines.append(f"| {r['case']} | {r['tests']} | {r['expected']} | {r['got']} | {r['range']} | "
                     f"{'yes' if r['pass'] else '**no**'} |")
    passed = sum(r["pass"] for r in results)
    lines.append(f"\n{passed} of {len(results)} cases pass.")
    return "\n".join(lines)


def main() -> None:
    import contextlib
    import io

    with contextlib.redirect_stderr(io.StringIO()):
        results = run_all()
    print(table(results))
    sys.exit(0 if all(r["pass"] for r in results) else 1)


if __name__ == "__main__":
    main()
