// Mirrors src/fiftyrule/store.py: the same subset, schema and writes, into an in-memory Relate WASM store.

import type { RelateDb } from "@relate/relate-wasm";
import type { Db, Row } from "./check";
import { VECTOR_DIMS, nameVector } from "./normalize";

export const TABLES = ["entities", "listings", "listed_as", "owns", "same_as", "sources"] as const;
export type Subset = Record<(typeof TABLES)[number], Row[]>;

const SCHEMA_FIRST = [
  "CREATE INDEX entity_id IF NOT EXISTS FOR (e:Entity) ON (e.id)",
  "CREATE INDEX listing_id IF NOT EXISTS FOR (l:Listing) ON (l.id)",
];
const SCHEMA_LAST = [
  "CREATE FULLTEXT INDEX entity_names IF NOT EXISTS FOR (e:Entity) ON EACH [e.name, e.lei, e.uk_number]",
  "CREATE FULLTEXT INDEX listing_names IF NOT EXISTS FOR (l:Listing) ON EACH [l.name, l.alias_text]",
  `CREATE VECTOR INDEX entity_vectors IF NOT EXISTS FOR (e:Entity) ON e.name_vec OPTIONS {indexConfig: ` +
    `{\`vector.dimensions\`: ${VECTOR_DIMS}, \`vector.similarity_function\`: 'cosine'}}`,
];
const WRITES: Record<(typeof TABLES)[number], string> = {
  entities: "UNWIND $rows AS r CREATE (e:Entity) SET e = r",
  // Properties spelled out: on Relate WASM this is about three times faster than `SET l = r` for 21k listings,
  // and stores the same values (a missing key stays unset either way).
  listings: `UNWIND $rows AS r CREATE (l:Listing {id: r.id, name: r.name, list: r.list, aliases: r.aliases,
               countries: r.countries, rules: r.rules, programs: r.programs, record_id: r.record_id,
               source_url: r.source_url, fictional: r.fictional, federal_register: r.federal_register,
               listed_on: r.listed_on, alias_text: r.alias_text})`,
  listed_as: `UNWIND $rows AS r MATCH (e:Entity {id: r.entity}), (l:Listing {id: r.listing})
              CREATE (e)-[:LISTED_AS {method: r.method, review: r.review}]->(l)`,
  owns: `UNWIND $rows AS r MATCH (a:Entity {id: r.owner}), (b:Entity {id: r.owned})
         CREATE (a)-[:OWNS {min_pct: r.min_pct, max_pct: r.max_pct, source: r.source, basis: r.basis,
                            record_id: r.record_id, as_of: r.as_of, period: r.period}]->(b)`,
  same_as: `UNWIND $rows AS r MATCH (a:Entity {id: r.a}), (b:Entity {id: r.b})
            CREATE (a)-[:SAME_AS {method: r.method, score: r.score}]->(b)`,
  sources: "UNWIND $rows AS r CREATE (s:Source {name: r.name, as_of: r.as_of, url: r.url})",
};
const BATCH = 3000; // keeps each statement well under the 4 MiB cap

export class CypherError extends Error {}

export function adapt(rdb: RelateDb): Db {
  return {
    query(q, params) {
      const r = JSON.parse(rdb.execute(q, params ? JSON.stringify(params) : null));
      if (r.error) throw new CypherError(`${r.error} (in: ${q.slice(0, 80)})`);
      return r.rows as Row[];
    },
  };
}

export const parseJsonl = (text: string): Row[] =>
  text.split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l));

/** Writes the subset; `progress` gets (rows written, rows total). */
export function buildStore(db: Db, subset: Subset, progress?: (done: number, total: number) => void): void {
  const total = TABLES.reduce((n, t) => n + (subset[t]?.length ?? 0), 0);
  let done = 0;
  for (const q of SCHEMA_FIRST) db.query(q);
  for (const t of TABLES) {
    const rows = t === "entities" ? subset[t].map((r) => ({ ...r, name_vec: nameVector(r.name) }))
      : t === "listings" ? subset[t].map((r) => ({ ...r, alias_text: (r.aliases ?? []).map((x: string) => `${x} ; `).join("") }))
      : subset[t] ?? [];
    for (let i = 0; i < rows.length; i += BATCH) {
      const batch = rows.slice(i, i + BATCH);
      db.query(WRITES[t], { rows: batch });
      done += batch.length;
      progress?.(done, total);
    }
  }
  for (const q of SCHEMA_LAST) db.query(q);
}
