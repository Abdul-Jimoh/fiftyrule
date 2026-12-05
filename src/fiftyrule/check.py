"""Resolve a counterparty in the Relate store and give OFAC and BIS verdicts with the ownership paths behind them."""

from __future__ import annotations

import re
from dataclasses import asdict, dataclass, field
from pathlib import Path

from .engine import Graph, Stake, Verdict
from .normalize import entity_key

MAX_HOPS = 8
BIS_SUSPENDED_THROUGH = "2027-01-10"
RULE_NAMES = {"OFAC": "OFAC 50 Percent Rule", "BIS": "BIS Affiliates Rule (15 CFR 744.8, 744.11, 744.21)"}
_LEI = re.compile(r"^[A-Z0-9]{18}[0-9]{2}$")


@dataclass
class Candidate:
    kind: str  # "entity" or "listing"
    id: str
    name: str
    score: float
    jurisdiction: str = ""
    fictional: bool = False


@dataclass
class Edge:
    owner: str
    owned: str
    min_pct: float
    max_pct: float
    source: str
    basis: str
    record_id: str
    as_of: str


@dataclass
class RuleResult:
    rule: str
    verdict: str
    lo: float
    hi: float
    note: str = ""
    settle: list[str] = field(default_factory=list)
    paths: list[list[str]] = field(default_factory=list)  # entity ids from a listed party down to the target
    listings: dict[str, list[dict]] = field(default_factory=dict)  # entity id -> listings behind it


@dataclass
class Report:
    query: str
    target: Candidate | None
    alternatives: list[Candidate]
    verdict: str  # the most severe across rules
    rules: list[RuleResult]
    entities: dict[str, dict]
    edges: list[Edge]
    what_if: str = ""
    disclaimer: str = "Research tool, not legal advice. Check the official lists before acting."

    def to_dict(self) -> dict:
        return asdict(self)


def _lucene(text: str) -> str:
    words = re.findall(r"\w+", text)
    return " AND ".join(words) if words else '""'


def resolve(conn, query: str, limit: int = 5) -> list[Candidate]:
    q = query.strip()
    if _LEI.match(q.upper()):
        rows = conn.execute("MATCH (e:Entity {lei: $lei}) RETURN e.id AS id, e.name AS name, e.jurisdiction AS j, "
                            "e.fictional AS f", {"lei": q.upper()}).fetchall()
        return [Candidate("entity", r["id"], r["name"], 100.0, r["j"] or "", bool(r["f"])) for r in rows]
    out: list[Candidate] = []
    for index, kind in (("entity_names", "entity"), ("listing_names", "listing")):
        rows = conn.execute(
            f"CALL db.index.fulltext.queryNodes('{index}', $q) YIELD node, score "
            "RETURN node.id AS id, node.name AS name, coalesce(node.jurisdiction, '') AS j, "
            "coalesce(node.fictional, false) AS f, score ORDER BY score DESC LIMIT $limit",
            {"q": _lucene(q), "limit": limit}).fetchall()
        top = max((r["score"] for r in rows), default=1.0) or 1.0  # scores from two indexes aren't comparable
        out += [Candidate(kind, r["id"], r["name"], r["score"] / top, r["j"], bool(r["f"])) for r in rows]
    # An exact name (ignoring legal forms) wins; between equals, the company record beats the bare listing,
    # because it also carries the ownership paths.
    exact = entity_key(q)
    out.sort(key=lambda c: (entity_key(c.name) != exact, -round(c.score, 1), c.kind != "entity"))
    return out[:limit]


def _upstream(conn, target: str) -> tuple[dict[str, dict], list[Edge], list[tuple[str, str]]]:
    """Every entity that owns the target directly or indirectly, following SAME_AS links between sources."""
    entities: dict[str, dict] = {}
    edges: list[Edge] = []
    same: list[tuple[str, str]] = []
    seen, frontier = {target}, [target]
    for _ in range(MAX_HOPS):
        if not frontier:
            break
        rows = conn.execute(
            "MATCH (o:Entity)-[r:OWNS]->(x:Entity) WHERE x.id IN $ids "
            "RETURN o.id AS owner, x.id AS owned, r.min_pct AS lo, r.max_pct AS hi, r.source AS source, "
            "r.basis AS basis, r.record_id AS rid, r.as_of AS as_of", {"ids": frontier}).fetchall()
        nxt = []
        for r in rows:
            edges.append(Edge(r["owner"], r["owned"], r["lo"], r["hi"], r["source"], r["basis"], r["rid"], r["as_of"] or ""))
            if r["owner"] not in seen:
                seen.add(r["owner"])
                nxt.append(r["owner"])
        rows = conn.execute("MATCH (a:Entity)-[:SAME_AS]-(b:Entity) WHERE a.id IN $ids RETURN a.id AS a, b.id AS b",
                            {"ids": frontier}).fetchall()
        for r in rows:
            same.append((r["a"], r["b"]))
            if r["b"] not in seen:
                seen.add(r["b"])
                nxt.append(r["b"])
        frontier = nxt
    rows = conn.execute("MATCH (e:Entity) WHERE e.id IN $ids RETURN e", {"ids": sorted(seen)}).fetchall()
    for r in rows:
        props = _node_props(r["e"])
        entities[props["id"]] = props
    return entities, edges, same


def _listings(conn, ids: list[str]) -> dict[str, list[dict]]:
    rows = conn.execute(
        "MATCH (e:Entity)-[r:LISTED_AS]->(l:Listing) WHERE e.id IN $ids "
        "RETURN e.id AS e, l.id AS id, l.list AS list, l.name AS name, l.rules AS rules, l.programs AS programs, "
        "l.record_id AS record_id, l.source_url AS url, l.fictional AS fictional, r.method AS method, r.review AS review",
        {"ids": ids}).fetchall()
    out: dict[str, list[dict]] = {}
    for r in rows:
        out.setdefault(r["e"], []).append(dict(r))
    return out


class _Union:
    def __init__(self) -> None:
        self.parent: dict[str, str] = {}

    def find(self, x: str) -> str:
        self.parent.setdefault(x, x)
        while self.parent[x] != x:
            self.parent[x] = self.parent[self.parent[x]]
            x = self.parent[x]
        return x

    def union(self, a: str, b: str) -> None:
        ra, rb = self.find(a), self.find(b)
        if ra != rb:
            self.parent[max(ra, rb)] = min(ra, rb)


def _paths(graph: Graph, target: str, sources: set[str], limit: int = 20) -> list[list[str]]:
    """Ownership paths from (possibly) listed parties to the target through possibly restricted entities."""
    out: list[list[str]] = []

    def dfs(node: str, trail: list[str]) -> None:
        if len(out) >= limit:
            return
        if node in sources and len(trail) > 1:
            out.append(list(reversed(trail)))
            return
        for s in graph.into.get(node, ()):
            if s.owner in graph.possible and s.owner not in trail:
                dfs(s.owner, trail + [s.owner])

    dfs(target, [target])
    return out


def _node_props(node) -> dict:
    return dict(node.properties) if hasattr(node, "properties") else dict(node)


def _listing_report(conn, cand: Candidate, query: str) -> Report:
    row = conn.execute("MATCH (l:Listing {id: $id}) RETURN l", {"id": cand.id}).single()
    props = _node_props(row["l"])
    rules = []
    for rule in props.get("rules", []):
        rules.append(RuleResult(rule, Verdict.RESTRICTED.value, 100.0, 100.0,
                                note=f"Listed on the {props['list']} list itself.", listings={cand.id: [props]}))
    return Report(query, cand, [], Verdict.RESTRICTED.value, rules, {cand.id: props}, [])


def check(conn, query: str, what_if: tuple[str, float, float] | None = None) -> Report:
    """`what_if` = (owner name or id, lo, hi): replace the share that owner holds directly in the target."""
    cands = resolve(conn, query)
    if not cands:
        return Report(query, None, [], "not_found", [], {}, [])
    target = cands[0]
    if target.kind == "listing":
        rep = _listing_report(conn, target, query)
        rep.alternatives = cands[1:]
        return rep

    entities, raw_edges, same = _upstream(conn, target.id)
    listed_by = _listings(conn, sorted(entities))
    uf = _Union()
    for a, b in same:
        uf.union(a, b)
    root = uf.find(target.id)
    stakes = [Stake(uf.find(e.owner), uf.find(e.owned), e.min_pct, e.max_pct, e.source, e.record_id) for e in raw_edges]
    what_if_text = ""
    if what_if:
        who, lo, hi = what_if
        owners = {uf.find(eid) for eid, e in entities.items()
                  if eid == who or (e.get("name") or "").lower() == who.strip().lower()}
        hit = [s for s in stakes if s.owner in owners and s.owned == root]
        if not hit:
            raise ValueError(f"{who!r} holds no direct stake in {target.name}")
        stakes = [s for s in stakes if s not in hit] + [Stake(hit[0].owner, root, lo, hi, "what-if", "")]
        raw_edges = [e for e in raw_edges if not (uf.find(e.owner) == hit[0].owner and uf.find(e.owned) == root)]
        raw_edges.append(Edge(hit[0].owner, target.id, lo, hi, "what-if", "hypothetical", "", ""))
        what_if_text = f"What if {entities.get(hit[0].owner, {}).get('name', who)} held {lo:g}-{hi:g}% of {target.name}?"

    results = []
    for rule in ("OFAC", "BIS"):
        listed, maybe = set(), set()
        for eid, ls in listed_by.items():
            for l in ls:
                if rule in (l["rules"] or []):
                    (maybe if l["review"] else listed).add(uf.find(eid))
        graph = Graph(stakes, listed, maybe)
        f = graph.check(root)
        rr = RuleResult(rule, f.verdict.value, f.lo, f.hi, settle=f.settle,
                        paths=_paths(graph, root, listed | maybe),
                        listings={eid: ls for eid, ls in listed_by.items()
                                  if any(rule in (l["rules"] or []) for l in ls)})
        if f.listed:
            rr.note = "Listed itself."
        if rule == "BIS" and not f.listed and f.verdict is not Verdict.CLEAR:
            rr.note = f"Affiliates Rule: suspended through {BIS_SUSPENDED_THROUGH}; shown so you can prepare."
        results.append(rr)

    # The name searched is itself a listed name: that settles the rule whatever the ownership record says.
    exact_listings = [c for c in cands if c.kind == "listing" and entity_key(c.name) == entity_key(query)]
    for c in exact_listings:
        props = _node_props(conn.execute("MATCH (l:Listing {id: $id}) RETURN l", {"id": c.id}).single()["l"])
        for rr in results:
            if rr.rule in (props.get("rules") or []) and rr.verdict != Verdict.RESTRICTED.value:
                rr.verdict = Verdict.RESTRICTED.value
                rr.settle = []
                rr.note = f"The name searched is on the {props['list']} list: {props['name']} (record {props['record_id']})."

    order = [Verdict.RESTRICTED.value, Verdict.CANT_CLEAR.value, Verdict.CLEAR.value]
    headline = min((r.verdict for r in results), key=order.index)
    names = {eid: e.get("name", eid) for eid, e in entities.items()}
    for r in results:  # paths and facts read better with names than ids
        r.settle = [_named(s, names) for s in r.settle]
    return Report(query, target, cands[1:], headline, results, entities, raw_edges, what_if_text)


def _named(text: str, names: dict[str, str]) -> str:
    for eid in sorted(names, key=len, reverse=True):
        if eid in text:
            text = text.replace(eid, names[eid])
    return text


def open_store(path: Path | None = None):
    """The committed store, or FIFTY_STORE if set."""
    import os

    from .store import connect
    default = Path(os.environ.get("FIFTY_STORE") or Path(__file__).resolve().parents[2] / "data" / "fifty.rl")
    return connect(path or default)
