"""fifty: check a counterparty against the OFAC 50% rule and the BIS Affiliates Rule.

  fifty check "Harbor Light Trading"
  fifty check "Persia International Bank" --json
  fifty check "Harbor Light Trading" --what-if "Pearl Holdings" 10 45
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from .check import RULE_NAMES, Report, check, open_store

LABEL = {"restricted": "RESTRICTED", "name_match": "NAME ON A LIST", "cant_clear": "CAN'T CLEAR", "clear": "NO LISTED OWNER FOUND", "not_found": "NOT FOUND",
         "no_exact_match": "NO EXACT MATCH", "ambiguous": "AMBIGUOUS"}


def _ident(c) -> str:
    if c.kind == "listing":
        return "listed party"
    if c.id.startswith("lei:"):
        return f"LEI {c.id[4:]}"
    if c.id.startswith("gb:"):
        return f"UK company {c.id[3:]}"
    return ""


def _cand(c) -> str:
    where = c.jurisdiction or ", ".join(c.countries)
    tags = [t for t in (where, _ident(c), "fictional" if c.fictional else "") if t]
    return f"  {c.name}" + (f"  [{'; '.join(tags)}]" if tags else "")


def _pct(lo: float, hi: float) -> str:
    return f"{lo:g}%" if lo == hi else f"{lo:g}-{hi:g}%"


def render(rep: Report) -> str:
    if rep.target is None:
        if rep.verdict == "empty":
            return "Give a company name, an LEI or a UK company number."
        if not rep.alternatives:
            return f"No company or listed party matches {rep.query!r}. That is not a clearance."
        if rep.verdict == "ambiguous":
            lines = [f"Several different companies are named {rep.query!r}, so no verdict. "
                     "Check the one you mean by its LEI or company number:"]
        else:
            lines = [f"No exact match for {rep.query!r}, so no verdict. Did you mean one of these?"]
        lines += [_cand(c) for c in rep.alternatives]
        return "\n".join(lines)
    t = rep.target
    names = {eid: e.get("name", eid) for eid, e in rep.entities.items()}
    lines = [f"{t.name}" + (f"  [{t.jurisdiction}]" if t.jurisdiction else "") +
             ("  (FICTIONAL demo entity)" if t.fictional else ""),
             f"Verdict: {LABEL[rep.verdict]}", ""]
    old = [e for e in rep.edges if e.period]
    if old:
        lines[2:2] = [f"HISTORICAL RECORD: {e.source} describes ownership in {e.period}. Check who owns it today."
                      for e in old]
    if rep.what_if:
        lines[1:1] = [f"HYPOTHETICAL: {rep.what_if} This uses the share you gave, not the records."]
    for r in rep.rules:
        head = f"{RULE_NAMES[r.rule]}: {LABEL[r.verdict]}"
        if not r.listed and r.verdict != "name_match" and (r.paths or r.settle or r.hi > 0):  # a share only means something with ownership evidence
            head += f" (listed parties hold {_pct(r.lo, r.hi)})"
        lines.append(head)
        if r.note:
            lines.append(f"  {r.note}")
        for path in r.paths:
            lines.append("  path: " + _render_path(path, rep, names, r))
        for fact in r.settle:
            lines.append(f"  would settle it: {fact}")
        lines.append("")
    same_name = [c for c in rep.alternatives if c.exact and c.kind == "entity"]
    if same_name and rep.target.kind == "listing":
        lines.append("Other company records share this name. They may be different companies, so the verdict above "
                     "is for the listed party only. Check yours by its identifier:")
        lines += [_cand(c) for c in same_name]
        lines.append("")
    elif rep.alternatives:
        lines.append("Other matches: " + "; ".join(c.name for c in rep.alternatives[:4]))
    if rep.sources:
        lines.append("Data as of: " + "; ".join(f"{s['name']} {s['as_of']}" for s in rep.sources))
    lines.append(rep.disclaimer)
    return "\n".join(lines)


def _render_path(path: list[str], rep: Report, names: dict[str, str], r) -> str:
    parts = []
    for i, node in enumerate(path):
        label = names.get(node, node)
        if i == 0:
            ls = r.listings.get(node) or []
            tags = ", ".join(f"{l['list']}{' (name match, review)' if l.get('review') else ''}" for l in ls)
            label += f" [{tags}]" if tags else ""
        if rep.entities.get(node, {}).get("fictional"):
            label += " (fictional)"
        if i + 1 < len(path):
            ev = [e for e in rep.edges if e.owner == node and e.owned == path[i + 1]]
            share = " + ".join(f"{_pct(e.min_pct, e.max_pct)} {e.source}" for e in ev) or "SAME_AS"
            parts.append(f"{label} --{share}-->")
        else:
            parts.append(label)
    return " ".join(parts)


def main(argv: list[str] | None = None) -> None:
    ap = argparse.ArgumentParser(prog="fifty", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    c = sub.add_parser("check", help="check a company name or LEI")
    c.add_argument("query")
    c.add_argument("--json", action="store_true", help="machine-readable output")
    c.add_argument("--store", type=Path, help="path to a .rl store (default: data/fifty.rl)")
    c.add_argument("--what-if", nargs=3, metavar=("OWNER", "LO", "HI"),
                   help="replace the share OWNER holds in the target with LO-HI percent")
    a = ap.parse_args(argv)

    conn = open_store(a.store)
    what_if = None
    if a.what_if:
        what_if = (a.what_if[0], float(a.what_if[1]), float(a.what_if[2]))
    try:
        rep = check(conn, a.query, what_if=what_if)
    except ValueError as e:
        print(f"fifty: {e}", file=sys.stderr)
        sys.exit(2)
    print(json.dumps(rep.to_dict(), indent=2, ensure_ascii=False, default=str) if a.json else render(rep))
    sys.exit(0 if rep.target else 2)


if __name__ == "__main__":
    main()
