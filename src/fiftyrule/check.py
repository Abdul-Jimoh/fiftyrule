"""Resolve a counterparty in the Relate store and give OFAC and BIS verdicts with the ownership paths behind them."""

from __future__ import annotations

import re
from dataclasses import asdict, dataclass, field
from pathlib import Path

from .engine import Graph, Stake, Verdict
from .normalize import entity_key, legal_form_words, legal_forms, name_vector

MAX_HOPS = 8
BIS_SUSPENDED_THROUGH = "2027-01-10"
RULE_NAMES = {"OFAC": "OFAC 50 Percent Rule", "BIS": "BIS Affiliates Rule (15 CFR 744.8, 744.11, 744.21)"}
_LEI = re.compile(r"^[A-Z0-9]{18}[0-9]{2}$")
_UK_NO = re.compile(r"^(?:[A-Z]{2}\d{6}|\d{8})$")
# The typed name is a listed name, but nothing ties the company meant to that listing: confirm before acting.
NAME_MATCH = "name_match"


@dataclass
class Candidate:
    kind: str  # "entity" or "listing"
    id: str
    name: str
    score: float
    jurisdiction: str = ""
    fictional: bool = False
    exact: bool = False  # the query is this record's name or alias (legal forms ignored), LEI or UK company number
    countries: list[str] = field(default_factory=list)  # a listing's address countries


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
    period: str = ""  # set when the record describes ownership at a past time ("2014-2015"): a historical record


@dataclass
class RuleResult:
    rule: str
    verdict: str
    lo: float
    hi: float
    note: str = ""
    listed: bool = False  # the target is itself on a list for this rule; lo/hi then describe only its owners
    settle: list[str] = field(default_factory=list)
    paths: list[list[str]] = field(default_factory=list)  # entity ids from a listed party down to the target
    listings: dict[str, list[dict]] = field(default_factory=dict)  # entity id -> listings behind it


@dataclass
class Report:
    query: str
    target: Candidate | None
    alternatives: list[Candidate]
    verdict: str  # most severe across rules (restricted, name_match, cant_clear, clear); "no_exact_match",
    # "ambiguous", "not_found" and "empty" give no verdict
    rules: list[RuleResult]
    entities: dict[str, dict]
    edges: list[Edge]
    what_if: str = ""
    hypothetical: bool = False  # true for a what-if: the verdict rests on a share the caller supplied, not the records
    sources: list[dict] = field(default_factory=list)  # each source's name, date (as_of) and url: how fresh the data is
    disclaimer: str = "Research tool, not legal advice. Check the official lists before acting."

    def to_dict(self) -> dict:
        return asdict(self)


def _lucene(text: str) -> str:
    """All significant words must appear. Legal forms are left out, so "X Ltd" also finds "X LLC"."""
    words = re.findall(r"\w+", entity_key(text)) or re.findall(r"\w+", text)
    return " AND ".join(words)


def _clash(a: set[str], b: set[str]) -> bool:
    """Both names carry a legal form and they share none."""
    return bool(a and b and not a & b)


def resolve(conn, query: str, limit: int = 5) -> list[Candidate]:
    """Candidates for a query, exact matches first. Only an exact match is allowed to produce a verdict."""
    q = query.strip()
    if _LEI.match(q.upper()) or _UK_NO.match(q.upper()):
        rows = conn.execute("MATCH (e:Entity) WHERE e.lei = $q OR e.uk_number = $q RETURN e.id AS id, e.name AS name, "
                            "coalesce(e.jurisdiction, '') AS j, coalesce(e.fictional, false) AS f", {"q": q.upper()}).fetchall()
        if rows:
            return [Candidate("entity", r["id"], r["name"], 1.0, r["j"], bool(r["f"]), exact=True) for r in rows]
    key, forms = entity_key(q), legal_forms(q)

    def is_exact(kind: str, names: list[str]) -> bool:
        # A company record matches only if the legal forms agree ("X GmbH" is not "X PLC"). A listing matches on the
        # name alone, but then it only ever gives "name_match", with the clash stated.
        return any(entity_key(n) == key and (kind == "listing" or not _clash(forms, legal_forms(n))) for n in names)

    if not _lucene(q):
        return []
    out: list[Candidate] = []
    for index, kind in (("entity_names", "entity"), ("listing_names", "listing")):
        rows = conn.execute(
            f"CALL db.index.fulltext.queryNodes('{index}', $q) YIELD node, score "
            "RETURN node.id AS id, node.name AS name, coalesce(node.jurisdiction, '') AS j, "
            "coalesce(node.fictional, false) AS f, coalesce(node.aliases, []) AS aliases, "
            "coalesce(node.countries, []) AS countries, score ORDER BY score DESC LIMIT $limit",
            {"q": _lucene(q), "limit": limit * 4}).fetchall()
        for r in rows:
            exact = is_exact(kind, [r["name"], *r["aliases"]])
            out.append(Candidate(kind, r["id"], r["name"], r["score"], r["j"], bool(r["f"]), exact, list(r["countries"])))
    if not any(c.exact for c in out):
        # Spelling variants the word index misses ("Intl", typos): nearest company names by trigram vector.
        seen = {c.id for c in out}
        vec = name_vector(q)
        for index, kind in (("entity_vectors", "entity"),):
            rows = conn.execute(
                f"CALL db.index.vector.queryNodes('{index}', $k, $vec) YIELD node, score WHERE score >= 0.85 "
                "RETURN node.id AS id, node.name AS name, coalesce(node.jurisdiction, '') AS j, "
                "coalesce(node.fictional, false) AS f, coalesce(node.aliases, []) AS aliases, "
                "coalesce(node.countries, []) AS countries, score", {"k": limit, "vec": vec}).fetchall()
            for r in rows:
                if r["id"] not in seen:
                    exact = is_exact(kind, [r["name"], *r["aliases"]])
                    out.append(Candidate(kind, r["id"], r["name"], r["score"] * 10, r["j"], bool(r["f"]), exact,
                                         list(r["countries"])))
    # Exact first; among exact, company records before bare listings (they carry the ownership paths).
    out.sort(key=lambda c: (not c.exact, c.kind != "entity", -c.score))
    exact = [c for c in out if c.exact]
    return exact + [c for c in out if not c.exact][: max(0, limit - len(exact))]


def _upstream(conn, target: str) -> tuple[dict[str, dict], list[Edge], list[tuple[str, str]], list[str]]:
    """Every entity that owns the target directly or indirectly, following SAME_AS links between sources, up to
    MAX_HOPS levels. Also returns the companies where the walk stopped although the records name owners above them."""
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
            "r.basis AS basis, r.record_id AS rid, r.as_of AS as_of, r.period AS period", {"ids": frontier}).fetchall()
        nxt = []
        for r in rows:
            edges.append(Edge(r["owner"], r["owned"], r["lo"], r["hi"], r["source"], r["basis"], r["rid"], r["as_of"] or "",
                              r["period"] or ""))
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
    cut = sorted({r["x"] for r in conn.execute(
        "MATCH (o:Entity)-[:OWNS]->(x:Entity) WHERE x.id IN $ids RETURN x.id AS x", {"ids": frontier})}) if frontier else []
    rows = conn.execute("MATCH (e:Entity) WHERE e.id IN $ids RETURN e", {"ids": sorted(seen)}).fetchall()
    for r in rows:
        props = _node_props(r["e"])
        entities[props["id"]] = props
    return entities, edges, same, cut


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


def _clusters(conn, ids: list[str]) -> list[set[str]]:
    """Group entity ids that SAME_AS links say are one company."""
    uf = _Union()
    for i in ids:
        uf.find(i)
    for r in conn.execute("MATCH (a:Entity)-[:SAME_AS]-(b:Entity) WHERE a.id IN $ids AND b.id IN $ids "
                          "RETURN a.id AS a, b.id AS b", {"ids": ids}):
        uf.union(r["a"], r["b"])
    groups: dict[str, set[str]] = {}
    for i in ids:
        groups.setdefault(uf.find(i), set()).add(i)
    return list(groups.values())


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


def _listing_props(conn, listing_id: str) -> dict:
    return _node_props(conn.execute("MATCH (l:Listing {id: $id}) RETURN l", {"id": listing_id}).single()["l"])


def _listing_report(conn, listings: list[Candidate], query: str, alternatives: list[Candidate]) -> Report:
    """The query is a listed name, and no company record is firmly linked to that listing. A name alone doesn't show
    the company the user means is the listed one ("GEA AG" is not "GEA OOO"), so the answer is a name match to
    confirm, never "restricted"."""
    props = [_listing_props(conn, c.id) for c in listings]
    key, forms = entity_key(query), legal_forms(query)
    rules = []
    for rule in ("OFAC", "BIS"):
        hits = [p for p in props if rule in (p.get("rules") or [])]
        if hits:
            parts, settle = [], []
            for p in hits:
                matched = next((n for n in [p["name"], *(p.get("aliases") or [])] if entity_key(n) == key), p["name"])
                theirs = legal_forms(matched)
                where = ", ".join(p.get("countries") or [])
                parts.append(f"{p['list']} {p['name']} (record {p['record_id']}{', ' + where if where else ''})"
                             + ("" if matched == p["name"] else f", through the alias {matched}")
                             + (f"; the legal form differs ({', '.join(sorted(legal_form_words(query))).upper()} typed, "
                                f"{', '.join(sorted(legal_form_words(matched))).upper()} listed)" if _clash(forms, theirs)
                                else ""))
                settle.append(f"whether {query.strip()} is the listed {p['name']} ({p['list']} record {p['record_id']}): "
                              "compare its country, address and registration number with the list entry")
            rules.append(RuleResult(rule, NAME_MATCH, 0.0, 100.0, note="Same name as: " + "; ".join(parts),
                                    settle=settle, listings={p["id"]: [p] for p in hits}))
        else:  # no ownership data is not a clearance
            rules.append(RuleResult(rule, Verdict.CANT_CLEAR.value, 0.0, 100.0,
                                    note="Fifty has no ownership records for this name.",
                                    settle=[f"who owns the {query.strip()} you deal with, and with what shares"]))
    return Report(query, listings[0], alternatives, NAME_MATCH, rules, {p["id"]: p for p in props}, [])


def check(conn, query: str, what_if: tuple[str, float, float] | None = None) -> Report:
    """`what_if` = (owner name or id, lo, hi): replace the share that owner holds directly in the target."""
    rep = _check(conn, query, what_if)
    rep.sources = [{"name": r["name"], "as_of": r["as_of"], "url": r["url"]} for r in conn.execute(
        "MATCH (s:Source) RETURN s.name AS name, s.as_of AS as_of, s.url AS url ORDER BY name").fetchall()]
    return rep


def _check(conn, query: str, what_if: tuple[str, float, float] | None) -> Report:
    if not re.search(r"\w", query):  # nothing to search for: empty, or only punctuation such as "*" or "("
        return Report(query, None, [], "empty", [], {}, [])
    cands = resolve(conn, query)
    exact = [c for c in cands if c.exact]
    if not exact:
        # A partial name hit is a different company until shown otherwise: offer the candidates, give no verdict.
        return Report(query, None, cands, "not_found" if not cands else "no_exact_match", [], {}, [])
    exact_entities = [c for c in exact if c.kind == "entity"]
    exact_listings = [c for c in exact if c.kind == "listing"]
    others = lambda keep: [c for c in cands if c not in keep]  # noqa: E731
    exact_listings.sort(key=lambda c: entity_key(c.name) != entity_key(query))  # primary-name matches before aliases
    if exact_listings:
        # The name typed is a listed name. A company record answers for it only when it is firmly linked to that
        # listing (by LEI, company number or list record number). Any other record with the same name may be a different company:
        # it is offered with its identifier, never given the listed party's verdict.
        pairs = [(r["e"], r["l"]) for r in conn.execute(
            "MATCH (e:Entity)-[r:LISTED_AS]->(l:Listing) WHERE e.id IN $e AND l.id IN $l AND r.review = false "
            "RETURN DISTINCT e.id AS e, l.id AS l", {"e": [c.id for c in exact_entities],
                                                     "l": [c.id for c in exact_listings]})]
        linked = [c for c in exact_entities if any(e == c.id for e, _ in pairs)]
        if not linked:
            return _listing_report(conn, exact_listings, query, others(exact_listings))
        target = linked[0]
        own_listings = {l for e, l in pairs if e == target.id}  # the target's own listing isn't another match
    else:
        if len(_clusters(conn, [c.id for c in exact_entities])) > 1:
            # Several different companies have this name: ask for an identifier rather than guess.
            return Report(query, None, exact_entities + others(exact_entities), "ambiguous", [], {}, [])
        target = exact_entities[0]
        own_listings = set()

    entities, raw_edges, same, cut = _upstream(conn, target.id)
    listed_by = _listings(conn, sorted(entities))
    uf = _Union()
    for a, b in same:
        uf.union(a, b)
    root = uf.find(target.id)
    stakes = [Stake(uf.find(e.owner), uf.find(e.owned), e.min_pct, e.max_pct, e.source, e.record_id) for e in raw_edges]
    what_if_text = ""
    if what_if:
        who, lo, hi = what_if
        if not (0 <= lo <= hi <= 100):
            raise ValueError(f"what-if share must satisfy 0 <= lo <= hi <= 100, got {lo:g}-{hi:g}")
        # An id names one owner. A name can be shared by several owners; then the caller must say which one.
        owners = ({uf.find(who)} if who in entities else
                  {uf.find(eid) for eid, e in entities.items() if (e.get("name") or "").lower() == who.strip().lower()})
        hit = [s for s in stakes if s.owner in owners and s.owned == root]
        if not hit:
            raise ValueError(f"{who!r} holds no direct stake in {target.name}")
        if len({s.owner for s in hit}) > 1:
            raise ValueError(f"{len({s.owner for s in hit})} different owners of {target.name} are named {who!r}: "
                             f"give the owner's id instead ({', '.join(sorted({s.owner for s in hit}))})")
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
            rr.listed = True
            rr.note = "Listed itself."
        if not graph.into.get(root) and rr.verdict == Verdict.CLEAR.value:
            # Nothing known about the owners is not a clearance.
            rr.verdict, rr.hi = Verdict.CANT_CLEAR.value, 100.0
            rr.note = "Fifty has no ownership records for this company."
            rr.settle = [f"who owns {target.name}, and with what shares"]
        if cut and rr.verdict == Verdict.CLEAR.value:
            # Owners beyond the levels Fifty follows are unseen, so a clearance would overreach.
            rr.verdict, rr.hi = Verdict.CANT_CLEAR.value, 100.0
            rr.note = f"Fifty follows at most {MAX_HOPS} levels of owners, and the records go further."
            rr.settle = [f"who owns {x} above the {MAX_HOPS} levels Fifty follows" for x in cut]
        if rule == "BIS" and not f.listed and f.verdict is not Verdict.CLEAR:
            rr.note = f"Affiliates Rule: suspended through {BIS_SUSPENDED_THROUGH}; shown so you can prepare."
        results.append(rr)

    order = [Verdict.RESTRICTED.value, NAME_MATCH, Verdict.CANT_CLEAR.value, Verdict.CLEAR.value]
    headline = min((r.verdict for r in results), key=order.index)
    names = {eid: e.get("name", eid) for eid, e in entities.items()}
    for r in results:  # paths and facts read better with names than ids
        r.settle = [_named(s, names) for s in r.settle]
    return Report(query, target, [c for c in cands if c is not target and c.id not in own_listings], headline, results, entities, raw_edges,
                  what_if_text, hypothetical=bool(what_if))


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
