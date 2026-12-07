"""Write the subset into a single-file Relate store, and read it back for checks."""

from __future__ import annotations

import json
import sys
from pathlib import Path

import relate

from .normalize import VECTOR_DIMS, name_vector

BATCH = 5000

SCHEMA = [
    "CREATE INDEX entity_id IF NOT EXISTS FOR (e:Entity) ON (e.id)",
    "CREATE INDEX listing_id IF NOT EXISTS FOR (l:Listing) ON (l.id)",
    "CREATE FULLTEXT INDEX entity_names IF NOT EXISTS FOR (e:Entity) ON EACH [e.name, e.lei, e.uk_number]",
    "CREATE FULLTEXT INDEX listing_names IF NOT EXISTS FOR (l:Listing) ON EACH [l.name, l.alias_text]",
    f"CREATE VECTOR INDEX entity_vectors IF NOT EXISTS FOR (e:Entity) ON e.name_vec OPTIONS {{indexConfig: "
    f"{{`vector.dimensions`: {VECTOR_DIMS}, `vector.similarity_function`: 'cosine'}}}}",
]

WRITES = {
    "entities": "UNWIND $rows AS r CREATE (e:Entity) SET e = r",
    "listings": "UNWIND $rows AS r CREATE (l:Listing) SET l = r, l.alias_text = reduce(s = '', a IN r.aliases | s + a + ' ; ')",
    "listed_as": """UNWIND $rows AS r MATCH (e:Entity {id: r.entity}), (l:Listing {id: r.listing})
                    CREATE (e)-[:LISTED_AS {method: r.method, review: r.review}]->(l)""",
    "owns": """UNWIND $rows AS r MATCH (a:Entity {id: r.owner}), (b:Entity {id: r.owned})
               CREATE (a)-[:OWNS {min_pct: r.min_pct, max_pct: r.max_pct, source: r.source, basis: r.basis,
                                  record_id: r.record_id, as_of: r.as_of, period: r.period}]->(b)""",
    "same_as": """UNWIND $rows AS r MATCH (a:Entity {id: r.a}), (b:Entity {id: r.b})
                  CREATE (a)-[:SAME_AS {method: r.method, score: r.score}]->(b)""",
    "sources": "UNWIND $rows AS r CREATE (s:Source {name: r.name, as_of: r.as_of, url: r.url})",
}


def _rows(path: Path):
    with open(path) as f:
        for line in f:
            yield json.loads(line)


def build_store(subset: Path, store: Path) -> None:
    if store.exists():
        store.unlink()
    conn = relate.connect(str(store))
    for q in SCHEMA[:2]:
        conn.execute(q)
    for name, query in WRITES.items():
        batch, n = [], 0
        if not (subset / f"{name}.jsonl").exists():  # evaluation fixtures carry no sources
            continue
        for row in _rows(subset / f"{name}.jsonl"):
            if name == "entities":  # companies only: vectors on all 21k listings would double the store
                row["name_vec"] = name_vector(row["name"])
            batch.append(row)
            if len(batch) == BATCH:
                conn.execute(query, {"rows": batch})
                n += len(batch)
                batch = []
        if batch:
            conn.execute(query, {"rows": batch})
            n += len(batch)
        print(f"{name}: {n:,}", file=sys.stderr)
    for q in SCHEMA[2:]:
        conn.execute(q)
    conn.close()
    print(f"wrote {store} ({store.stat().st_size:,} bytes)", file=sys.stderr)


def connect(store: Path, read_only: bool = True):
    return relate.connect(str(store), read_only=read_only)
