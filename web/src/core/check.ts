// Port of src/fiftyrule/check.py. The report has the same shape as `fifty check --json` and the MCP tool.

import { Graph, fmt, stake, type Stake, type Verdict } from "./engine";
import { entityKey, legalFormWords, legalForms, nameVector } from "./normalize";

export const MAX_HOPS = 8;
export const BIS_SUSPENDED_THROUGH = "2027-01-10";
const LEI = /^[A-Z0-9]{18}[0-9]{2}$/;
const UK_NO = /^(?:[A-Z]{2}\d{6}|\d{8})$/;

export type Row = Record<string, any>;
export interface Db {
  query(q: string, params?: Record<string, unknown>): Row[];
}

export interface Candidate {
  kind: "entity" | "listing";
  id: string;
  name: string;
  score: number;
  jurisdiction: string;
  fictional: boolean;
  exact: boolean;
  countries: string[];
}

export interface Edge {
  owner: string;
  owned: string;
  min_pct: number;
  max_pct: number;
  source: string;
  basis: string;
  record_id: string;
  as_of: string;
  /** Set when the record describes ownership at a past time ("2014-2015"): a historical record. */
  period: string;
}

export interface Listing {
  e?: string;
  id: string;
  list: string;
  name: string;
  rules: string[];
  programs: string;
  record_id: string;
  url?: string;
  source_url?: string;
  fictional: boolean;
  method?: string;
  review?: boolean;
  [k: string]: unknown;
}

/** The typed name is a listed name, but nothing ties the company meant to that listing: confirm before acting. */
export type RuleVerdict = Verdict | "name_match";

export interface RuleResult {
  rule: "OFAC" | "BIS";
  verdict: RuleVerdict;
  lo: number;
  hi: number;
  note: string;
  listed: boolean;
  settle: string[];
  paths: string[][];
  listings: Record<string, Listing[]>;
}

export type Headline = RuleVerdict | "no_exact_match" | "ambiguous" | "not_found" | "empty";

/** Set only by the browser explorer, when it looked a company up in GLEIF's live register. */
export interface LiveInfo {
  searched: boolean;
  fetched: number; // companies written to the store from GLEIF
  links: number;
  stoppedAt?: string; // the first company in the chain that was already in the loaded data
  noParent?: { lei: string; reason: string };
  cutOff?: { lei: string; reason: string };
  error?: string;
}

export interface Report {
  live?: LiveInfo;
  query: string;
  target: Candidate | null;
  alternatives: Candidate[];
  verdict: Headline;
  rules: RuleResult[];
  entities: Record<string, Row>;
  edges: Edge[];
  what_if: string;
  /** True for a what-if: the verdict rests on a share the caller supplied, not the records. */
  hypothetical: boolean;
  /** Each source's name, date (as_of) and url: how fresh the data is. */
  sources: Source[];
  disclaimer: string;
}

export interface Source {
  name: string;
  as_of: string;
  url: string;
}

export interface WhatIf {
  owner: string; // entity id or name
  lo: number;
  hi: number;
}

const DISCLAIMER = "Research tool, not legal advice. Check the official lists before acting.";

function lucene(text: string): string {
  const words = entityKey(text).match(/[\p{L}\p{N}_]+/gu) ?? text.match(/[\p{L}\p{N}_]+/gu) ?? [];
  return words.join(" AND ");
}

const cand = (kind: Candidate["kind"], r: Row, score: number, exact: boolean): Candidate => ({
  kind, id: r.id, name: r.name, score, jurisdiction: r.j ?? "", fictional: !!r.f, exact,
  countries: [...(r.countries ?? [])],
});

/** Both names carry a legal form and they share none. */
const clash = (a: Set<string>, b: Set<string>) => a.size > 0 && b.size > 0 && ![...a].some((f) => b.has(f));

export function resolve(db: Db, query: string, limit = 5): Candidate[] {
  const q = query.trim();
  if (LEI.test(q.toUpperCase()) || UK_NO.test(q.toUpperCase())) {
    const rows = db.query(
      "MATCH (e:Entity) WHERE e.lei = $q OR e.uk_number = $q RETURN e.id AS id, e.name AS name, " +
        "coalesce(e.jurisdiction, '') AS j, coalesce(e.fictional, false) AS f", { q: q.toUpperCase() });
    if (rows.length) return rows.map((r) => cand("entity", r, 1, true));
  }
  const key = entityKey(q), forms = legalForms(q);
  // A company record matches only if the legal forms agree ("X GmbH" is not "X PLC"). A listing matches on the name
  // alone, but then it only ever gives "name_match", with the clash stated.
  const isExact = (kind: Candidate["kind"], r: Row) => [r.name, ...(r.aliases ?? [])].some((n: string) =>
    entityKey(n) === key && (kind === "listing" || !clash(forms, legalForms(n))));
  if (!lucene(q)) return [];
  const out: Candidate[] = [];
  for (const [index, kind] of [["entity_names", "entity"], ["listing_names", "listing"]] as const) {
    const rows = db.query(
      `CALL db.index.fulltext.queryNodes('${index}', $q) YIELD node, score ` +
        "RETURN node.id AS id, node.name AS name, coalesce(node.jurisdiction, '') AS j, " +
        "coalesce(node.fictional, false) AS f, coalesce(node.aliases, []) AS aliases, " +
        "coalesce(node.countries, []) AS countries, score ORDER BY score DESC LIMIT $limit",
      { q: lucene(q), limit: limit * 4 });
    for (const r of rows) out.push(cand(kind, r, r.score, isExact(kind, r)));
  }
  if (!out.some((c) => c.exact)) {
    const seen = new Set(out.map((c) => c.id));
    const rows = db.query(
      "CALL db.index.vector.queryNodes('entity_vectors', $k, $vec) YIELD node, score WHERE score >= 0.85 " +
        "RETURN node.id AS id, node.name AS name, coalesce(node.jurisdiction, '') AS j, " +
        "coalesce(node.fictional, false) AS f, coalesce(node.aliases, []) AS aliases, " +
        "coalesce(node.countries, []) AS countries, score", { k: limit, vec: nameVector(q) });
    for (const r of rows) if (!seen.has(r.id)) out.push(cand("entity", r, r.score * 10, isExact("entity", r)));
  }
  // Exact first; among exact, company records before bare listings (they carry the ownership paths). Stable sort.
  out.sort((a, b) => Number(!a.exact) - Number(!b.exact) || Number(a.kind !== "entity") - Number(b.kind !== "entity") ||
    b.score - a.score);
  const exact = out.filter((c) => c.exact);
  return [...exact, ...out.filter((c) => !c.exact).slice(0, Math.max(0, limit - exact.length))];
}

function upstream(db: Db, target: string) {
  const entities: Record<string, Row> = {};
  const edges: Edge[] = [];
  const same: [string, string][] = [];
  const seen = new Set([target]);
  let frontier = [target];
  for (let i = 0; i < MAX_HOPS && frontier.length; i++) {
    const nxt: string[] = [];
    for (const r of db.query(
      "MATCH (o:Entity)-[r:OWNS]->(x:Entity) WHERE x.id IN $ids " +
        "RETURN o.id AS owner, x.id AS owned, r.min_pct AS lo, r.max_pct AS hi, r.source AS source, " +
        "r.basis AS basis, r.record_id AS rid, r.as_of AS as_of, r.period AS period", { ids: frontier })) {
      edges.push({ owner: r.owner, owned: r.owned, min_pct: r.lo, max_pct: r.hi, source: r.source, basis: r.basis,
        record_id: r.rid, as_of: r.as_of ?? "", period: r.period ?? "" });
      if (!seen.has(r.owner)) {
        seen.add(r.owner);
        nxt.push(r.owner);
      }
    }
    for (const r of db.query("MATCH (a:Entity)-[:SAME_AS]-(b:Entity) WHERE a.id IN $ids RETURN a.id AS a, b.id AS b",
      { ids: frontier })) {
      same.push([r.a, r.b]);
      if (!seen.has(r.b)) {
        seen.add(r.b);
        nxt.push(r.b);
      }
    }
    frontier = nxt;
  }
  // Where the walk stopped although the records name owners above.
  const cut = frontier.length ? [...new Set(db.query("MATCH (o:Entity)-[:OWNS]->(x:Entity) WHERE x.id IN $ids RETURN x.id AS x",
    { ids: frontier }).map((r) => r.x as string))].sort() : [];
  for (const r of db.query("MATCH (e:Entity) WHERE e.id IN $ids RETURN e", { ids: [...seen].sort() })) {
    const p = props(r.e);
    entities[p.id] = p;
  }
  return { entities, edges, same, cut };
}

function listingsOf(db: Db, ids: string[]): Record<string, Listing[]> {
  const out: Record<string, Listing[]> = {};
  for (const r of db.query(
    "MATCH (e:Entity)-[r:LISTED_AS]->(l:Listing) WHERE e.id IN $ids " +
      "RETURN e.id AS e, l.id AS id, l.list AS list, l.name AS name, l.rules AS rules, l.programs AS programs, " +
      "l.record_id AS record_id, l.source_url AS url, l.fictional AS fictional, r.method AS method, r.review AS review",
    { ids })) (out[r.e] ??= []).push(r as Listing);
  return out;
}

class Union {
  private parent = new Map<string, string>();
  find(x: string): string {
    if (!this.parent.has(x)) this.parent.set(x, x);
    while (this.parent.get(x) !== x) {
      this.parent.set(x, this.parent.get(this.parent.get(x)!)!);
      x = this.parent.get(x)!;
    }
    return x;
  }
  union(a: string, b: string) {
    const ra = this.find(a), rb = this.find(b);
    if (ra !== rb) this.parent.set(ra > rb ? ra : rb, ra > rb ? rb : ra);
  }
}

function clusters(db: Db, ids: string[]): Set<string>[] {
  const uf = new Union();
  ids.forEach((i) => uf.find(i));
  for (const r of db.query("MATCH (a:Entity)-[:SAME_AS]-(b:Entity) WHERE a.id IN $ids AND b.id IN $ids " +
    "RETURN a.id AS a, b.id AS b", { ids })) uf.union(r.a, r.b);
  const groups = new Map<string, Set<string>>();
  for (const i of ids) {
    const root = uf.find(i);
    if (!groups.has(root)) groups.set(root, new Set());
    groups.get(root)!.add(i);
  }
  return [...groups.values()];
}

function paths(graph: Graph, target: string, sources: Set<string>, limit = 20): string[][] {
  const out: string[][] = [];
  const dfs = (node: string, trail: string[]) => {
    if (out.length >= limit) return;
    if (sources.has(node) && trail.length > 1) {
      out.push([...trail].reverse());
      return;
    }
    for (const s of graph.into.get(node) ?? [])
      if (graph.possible.has(s.owner) && !trail.includes(s.owner)) dfs(s.owner, [...trail, s.owner]);
  };
  dfs(target, [target]);
  return out;
}

const props = (node: any): Row => ({ ...(node?.properties ?? node) });

/** The query is a listed name, and no company record is firmly linked to that listing. A name alone doesn't show
 * the company the user means is the listed one ("GEA AG" is not "GEA OOO"), so the answer is a name match to
 * confirm, never "restricted". */
function listingReport(db: Db, listings: Candidate[], query: string, alternatives: Candidate[]): Report {
  const ps = listings.map((c) => props(db.query("MATCH (l:Listing {id: $id}) RETURN l", { id: c.id })[0].l));
  const key = entityKey(query), forms = legalForms(query);
  const up = (f: Set<string>) => [...f].sort().join(", ").toUpperCase();
  const rules: RuleResult[] = [];
  for (const rule of ["OFAC", "BIS"] as const) {
    const hits = ps.filter((p) => (p.rules ?? []).includes(rule));
    if (hits.length) {
      const parts: string[] = [], settle: string[] = [];
      for (const p of hits) {
        const matched = [p.name, ...(p.aliases ?? [])].find((n: string) => entityKey(n) === key) ?? p.name;
        const theirs = legalForms(matched);
        const where = (p.countries ?? []).join(", ");
        parts.push(`${p.list} ${p.name} (record ${p.record_id}${where ? ", " + where : ""})` +
          (matched === p.name ? "" : `, through the alias ${matched}`) +
          (clash(forms, theirs) ? `; the legal form differs (${up(legalFormWords(query))} typed, ${up(legalFormWords(matched))} listed)` : ""));
        settle.push(`whether ${query.trim()} is the listed ${p.name} (${p.list} record ${p.record_id}): ` +
          "compare its country, address and registration number with the list entry");
      }
      rules.push({ rule, verdict: "name_match", lo: 0, hi: 100, note: "Same name as: " + parts.join("; "), listed: false,
        settle, paths: [], listings: Object.fromEntries(hits.map((p) => [p.id, [p as Listing]])) });
    } else {
      rules.push({ rule, verdict: "cant_clear", lo: 0, hi: 100, note: "Fifty has no ownership records for this name.",
        listed: false, settle: [`who owns the ${query.trim()} you deal with, and with what shares`], paths: [], listings: {} });
    }
  }
  return { query, target: listings[0], alternatives, verdict: "name_match", rules,
    entities: Object.fromEntries(ps.map((p) => [p.id, p])), edges: [], what_if: "", hypothetical: false, sources: [], disclaimer: DISCLAIMER };
}

const ORDER: RuleVerdict[] = ["restricted", "name_match", "cant_clear", "clear"];

export function check(db: Db, query: string, whatIf?: WhatIf): Report {
  const rep = checkCore(db, query, whatIf);
  rep.sources = db.query("MATCH (s:Source) RETURN s.name AS name, s.as_of AS as_of, s.url AS url ORDER BY name")
    .map((r) => ({ name: r.name, as_of: r.as_of, url: r.url }));
  return rep;
}

function checkCore(db: Db, query: string, whatIf?: WhatIf): Report {
  const empty = { rules: [], entities: {}, edges: [], what_if: "", hypothetical: false, sources: [] as Source[], disclaimer: DISCLAIMER };
  // nothing to search for: empty, or only punctuation such as "*" or "("
  if (!/[\p{L}\p{N}_]/u.test(query)) return { query, target: null, alternatives: [], verdict: "empty", ...empty };
  const cands = resolve(db, query);
  const exact = cands.filter((c) => c.exact);
  if (!exact.length)
    return { query, target: null, alternatives: cands, verdict: cands.length ? "no_exact_match" : "not_found", ...empty };
  const exactEntities = exact.filter((c) => c.kind === "entity");
  const exactListings = exact.filter((c) => c.kind === "listing");
  const others = (keep: Candidate[]) => cands.filter((c) => !keep.includes(c));
  const qk = entityKey(query);
  exactListings.sort((a, b) => Number(entityKey(a.name) !== qk) - Number(entityKey(b.name) !== qk));
  let target: Candidate;
  let ownListings = new Set<string>(); // the target's own listings aren't other matches
  if (exactListings.length) {
    const pairs = db.query(
      "MATCH (e:Entity)-[r:LISTED_AS]->(l:Listing) WHERE e.id IN $e AND l.id IN $l AND r.review = false " +
        "RETURN DISTINCT e.id AS e, l.id AS l", { e: exactEntities.map((c) => c.id), l: exactListings.map((c) => c.id) },
    );
    const linked = exactEntities.filter((c) => pairs.some((p) => p.e === c.id));
    if (!linked.length) return listingReport(db, exactListings, query, others(exactListings));
    target = linked[0];
    ownListings = new Set(pairs.filter((p) => p.e === target.id).map((p) => p.l));
  } else {
    if (clusters(db, exactEntities.map((c) => c.id)).length > 1)
      return { query, target: null, alternatives: [...exactEntities, ...others(exactEntities)], verdict: "ambiguous",
        ...empty };
    target = exactEntities[0];
  }

  const { entities, edges: rawEdges0, same, cut } = upstream(db, target.id);
  let rawEdges = rawEdges0;
  const listedBy = listingsOf(db, Object.keys(entities).sort());
  const uf = new Union();
  for (const [a, b] of same) uf.union(a, b);
  const root = uf.find(target.id);
  let stakes: Stake[] = rawEdges.map((e) =>
    stake(uf.find(e.owner), uf.find(e.owned), e.min_pct, e.max_pct, e.source, e.record_id));
  let whatIfText = "";
  if (whatIf) {
    const { owner: who, lo, hi } = whatIf;
    if (!(0 <= lo && lo <= hi && hi <= 100))
      throw new Error(`what-if share must satisfy 0 <= lo <= hi <= 100, got ${fmt(lo)}-${fmt(hi)}`);
    // An id names one owner. A name can be shared by several owners; then the caller must say which one.
    const owners = new Set(Object.hasOwn(entities, who) ? [uf.find(who)] : Object.entries(entities)
      .filter(([, e]) => (e.name ?? "").toLowerCase() === who.trim().toLowerCase())
      .map(([eid]) => uf.find(eid)));
    const hit = stakes.filter((s) => owners.has(s.owner) && s.owned === root);
    if (!hit.length) throw new Error(`'${who}' holds no direct stake in ${target.name}`);
    const holders = [...new Set(hit.map((s) => s.owner))].sort();
    if (holders.length > 1)
      throw new Error(`${holders.length} different owners of ${target.name} are named '${who}': ` +
        `give the owner's id instead (${holders.join(", ")})`);
    stakes = [...stakes.filter((s) => !hit.includes(s)), stake(hit[0].owner, root, lo, hi, "what-if", "")];
    rawEdges = rawEdges.filter((e) => !(uf.find(e.owner) === hit[0].owner && uf.find(e.owned) === root));
    rawEdges.push({ owner: hit[0].owner, owned: target.id, min_pct: lo, max_pct: hi, source: "what-if",
      basis: "hypothetical", record_id: "", as_of: "", period: "" });
    whatIfText = `What if ${entities[hit[0].owner]?.name ?? who} held ${fmt(lo)}-${fmt(hi)}% of ${target.name}?`;
  }

  const results: RuleResult[] = [];
  for (const rule of ["OFAC", "BIS"] as const) {
    const listed = new Set<string>(), maybe = new Set<string>();
    for (const [eid, ls] of Object.entries(listedBy))
      for (const l of ls) if ((l.rules ?? []).includes(rule)) (l.review ? maybe : listed).add(uf.find(eid));
    const graph = new Graph(stakes, listed, maybe);
    const f = graph.check(root);
    const rr: RuleResult = {
      rule, verdict: f.verdict, lo: f.lo, hi: f.hi, note: "", listed: false, settle: f.settle,
      paths: paths(graph, root, new Set([...listed, ...maybe])),
      listings: Object.fromEntries(Object.entries(listedBy).filter(([, ls]) => ls.some((l) => (l.rules ?? []).includes(rule)))),
    };
    if (f.listed) {
      rr.listed = true;
      rr.note = "Listed itself.";
    }
    if (!graph.into.get(root)?.length && rr.verdict === "clear") {
      rr.verdict = "cant_clear";
      rr.hi = 100;
      rr.note = "Fifty has no ownership records for this company.";
      rr.settle = [`who owns ${target.name}, and with what shares`];
    }
    if (cut.length && rr.verdict === "clear") {
      // Owners beyond the levels Fifty follows are unseen, so a clearance would overreach.
      rr.verdict = "cant_clear";
      rr.hi = 100;
      rr.note = `Fifty follows at most ${MAX_HOPS} levels of owners, and the records go further.`;
      rr.settle = cut.map((x) => `who owns ${x} above the ${MAX_HOPS} levels Fifty follows`);
    }
    if (rule === "BIS" && !f.listed && f.verdict !== "clear")
      rr.note = `Affiliates Rule: suspended through ${BIS_SUSPENDED_THROUGH}; shown so you can prepare.`;
    results.push(rr);
  }
  const headline = results.map((r) => r.verdict).sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b))[0];
  const names = Object.fromEntries(Object.entries(entities).map(([id, e]) => [id, e.name ?? id]));
  const ids = Object.keys(names).sort((a, b) => b.length - a.length);
  for (const r of results) r.settle = r.settle.map((s) => ids.reduce((t, id) => t.replaceAll(id, names[id]), s));
  return { query, target, alternatives: cands.filter((c) => c !== target && !ownListings.has(c.id)), verdict: headline, rules: results, entities,
    edges: rawEdges, what_if: whatIfText, hypothetical: !!whatIf, sources: [], disclaimer: DISCLAIMER };
}
