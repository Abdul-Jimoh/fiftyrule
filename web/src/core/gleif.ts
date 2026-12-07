// Live lookup in GLEIF's public API, for companies outside the loaded subset.
//
// Why this is enough: the subset already holds every GLEIF company tied to a listed party (by the LEI on the list, or
// by name and country) and their subsidiaries four levels down. So for any other company, Fifty only needs its parent
// chain: it walks up until it reaches a company already in the store, where the store's own list links and
// ownership take over, or until GLEIF reports no parent. Each link is recorded the same way the subset records GLEIF:
// an accounting-consolidation link is a 0–100% share, never an exact one.

import type { Candidate, Db, Row } from "./check";
import { entityKey, nameVector } from "./normalize";

export const API = "https://api.gleif.org/api/v1";
export const MAX_HOPS = 8;
const LEI = /^[A-Z0-9]{18}[0-9]{2}$/;
const UK_NO = /^(?:[A-Z]{2}\d{6}|\d{8})$/;

export type FetchJson = (url: string) => Promise<any | null>; // null on 404

export const fetchJson: FetchJson = async (url) => {
  const res = await fetch(url, { headers: { Accept: "application/vnd.api+json" }, signal: AbortSignal.timeout(10000) });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`GLEIF answered ${res.status}`);
  return res.json();
};

export interface LeiRecord {
  lei: string;
  name: string;
  names: string[]; // legal name plus other and transliterated names
  country: string;
  ukNumber: string;
  active: boolean;
  registration: string;
}

export function toRecord(d: any): LeiRecord {
  const a = d.attributes, e = a.entity;
  const names = [e.legalName?.name, ...(e.otherNames ?? []).map((n: any) => n.name),
    ...(e.transliteratedOtherNames ?? []).map((n: any) => n.name)].filter(Boolean);
  const uk = (e.jurisdiction ?? "").startsWith("GB") && e.registeredAs ? String(e.registeredAs).trim().toUpperCase() : "";
  return {
    lei: d.id, name: e.legalName?.name ?? d.id, names, country: e.legalAddress?.country ?? e.jurisdiction ?? "",
    ukNumber: UK_NO.test(uk) ? uk : /^\d{1,8}$/.test(uk) ? uk.padStart(8, "0") : "",
    active: e.status === "ACTIVE", registration: a.registration?.status ?? "",
  };
}

/** Why GLEIF has no parent for a company, in plain words. These are what the company itself reported to GLEIF. */
export const EXCEPTION_REASON: Record<string, string> = {
  NATURAL_PERSONS: "the company reported that no other company sits above it, only people or shareholders",
  NON_CONSOLIDATING: "no company consolidates it in its accounts",
  NO_KNOWN_PERSON: "no person or company is known to control it",
  NON_PUBLIC: "its parent isn't disclosed publicly",
  NO_LEI: "its parent has no LEI",
  BINDING_LEGAL_COMMITMENTS: "its parent isn't disclosed (legal commitments)",
  LEGAL_OBSTACLES: "its parent isn't disclosed (legal obstacles)",
  DISCLOSURE_DETRIMENTAL: "its parent isn't disclosed (disclosure would harm it)",
  DETRIMENT_NOT_EXCLUDED: "its parent isn't disclosed (harm can't be excluded)",
  CONSENT_NOT_OBTAINED: "its parent isn't disclosed (consent not obtained)",
};

/** GLEIF companies whose name could be the query: a name search plus a full-text search, deduplicated. */
export async function search(q: string, get: FetchJson = fetchJson): Promise<LeiRecord[]> {
  const term = encodeURIComponent(q.trim());
  const urls = UK_NO.test(q.trim().toUpperCase())
    ? [`${API}/lei-records?filter[entity.registeredAs]=${term}&page[size]=10`]
    : [`${API}/lei-records?filter[entity.names]=${term}&page[size]=20`,
      `${API}/lei-records?filter[fulltext]=${term}&page[size]=10`];
  const pages = await Promise.all(urls.map((u) => get(u)));
  const seen = new Set<string>();
  const out: LeiRecord[] = [];
  for (const p of pages) for (const d of p?.data ?? []) if (!seen.has(d.id)) {
    seen.add(d.id);
    out.push(toRecord(d));
  }
  return out;
}

/** Records whose name matches the query the way Fifty's own exact match does (legal forms like "Inc." aside). */
export function exactMatches(q: string, recs: LeiRecord[]): LeiRecord[] {
  if (UK_NO.test(q.trim().toUpperCase())) return recs.filter((r) => r.active && r.ukNumber === q.trim().toUpperCase());
  const key = entityKey(q);
  if (!key) return [];
  return recs.filter((r) => r.active && r.names.some((n) => entityKey(n) === key));
}

export const asCandidate = (r: LeiRecord, exact: boolean): Candidate => ({
  kind: "entity", id: `lei:${r.lei}`, name: r.name, score: 0, jurisdiction: r.country, fictional: false, exact,
  countries: [],
});

export interface Fetched {
  lei: string;
  created: string[]; // entity ids written to the store
  links: number;
  stoppedAt?: string; // the first company already in the store, if the chain reached one
  noParent?: { lei: string; reason: string }; // where the chain ended without a parent
  cutOff?: { lei: string; reason: string }; // where Fifty stopped following a chain that goes on
}

const today = () => new Date().toISOString().slice(0, 10);

/**
 * Writes `lei` and its parent chain into the store, stopping at the first company the store already holds.
 * Returns null when GLEIF has no such LEI.
 */
export async function ingestChain(db: Db, lei: string, get: FetchJson = fetchJson): Promise<Fetched | null> {
  lei = lei.toUpperCase();
  if (!LEI.test(lei)) return null;
  const have = (l: string) => db.query("MATCH (e:Entity {id: $id}) RETURN e.id AS id", { id: `lei:${l}` }).length > 0;
  const out: Fetched = { lei, created: [], links: 0 };
  if (have(lei)) return out;
  const first = await get(`${API}/lei-records/${lei}`);
  if (!first?.data) return null;
  const write = (r: LeiRecord) => {
    const row: Row = {
      id: `lei:${r.lei}`, name: r.name, jurisdiction: r.country, lei: r.lei, uk_number: r.ukNumber,
      source: "GLEIF (live)", record_id: r.lei, status: r.active ? "ACTIVE" : "INACTIVE", live: true,
      name_vec: nameVector(r.name),
    };
    db.query("UNWIND $rows AS r CREATE (e:Entity) SET e = r", { rows: [row] });
    out.created.push(row.id);
  };
  write(toRecord(first.data));
  let child = lei;
  for (let hop = 0; hop < MAX_HOPS; hop++) {
    const rel = await get(`${API}/lei-records/${child}/direct-parent-relationship`);
    const parent: string | undefined = rel?.data?.attributes?.relationship?.endNode?.id;
    if (!parent) {
      const ex = await get(`${API}/lei-records/${child}/direct-parent-reporting-exception`);
      const reason = ex?.data?.attributes?.reason ?? "";
      out.noParent = { lei: child, reason: reason
        ? `${EXCEPTION_REASON[reason] ?? reason.toLowerCase().replaceAll("_", " ")} (GLEIF reason: ${reason})`
        : "GLEIF gives no reason" };
      break;
    }
    if (!LEI.test(parent)) {
      out.cutOff = { lei: child, reason: "GLEIF gave its parent in an unexpected form" };
      break;
    }
    const known = have(parent);
    if (!known) {
      const p = await get(`${API}/lei-records/${parent}`);
      if (!p?.data) {
        out.cutOff = { lei: child, reason: `its parent's LEI (${parent}) has no current GLEIF record` };
        break;
      }
      write(toRecord(p.data));
    }
    db.query(
      `MATCH (a:Entity {id: $owner}), (b:Entity {id: $owned})
       CREATE (a)-[:OWNS {min_pct: 0.0, max_pct: 100.0, source: 'GLEIF', basis: $basis, record_id: $rid, as_of: $asOf}]->(b)`,
      {
        owner: `lei:${parent}`, owned: `lei:${child}`,
        basis: "accounting consolidation; ownership share not published (fetched live from the GLEIF register)",
        rid: `${child}|IS_DIRECTLY_CONSOLIDATED_BY|${parent}`,
        asOf: (rel.data.attributes.registration?.lastUpdateDate ?? today()).slice(0, 10),
      });
    out.links++;
    if (known) {
      out.stoppedAt = `lei:${parent}`;
      break;
    }
    child = parent;
    if (hop === MAX_HOPS - 1) out.cutOff = { lei: child, reason: `Fifty follows at most ${MAX_HOPS} parent links` };
  }
  return out;
}
