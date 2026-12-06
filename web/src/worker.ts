// Relate WASM runs here, off the page thread: execute() is synchronous and a store build takes a few seconds.
import init, { RelateDb } from "@relate/relate-wasm";
import wasmUrl from "@relate/relate-wasm/relate_bg.wasm?url";
import { isWasmTrap } from "@relate/relate-wasm/trap.js";
import { check, type Candidate, type Db, type Report, type WhatIf } from "./core/check";
import { asCandidate, exactMatches, ingestChain, search } from "./core/gleif";
import { adapt, buildStore, parseJsonl, TABLES, type Subset } from "./core/store";
import type { FromWorker, ToWorker } from "./lib/protocol";

let db: Db | null = null;
const post = (m: FromWorker) => self.postMessage(m);

async function fetchText(url: string, onBytes: (n: number) => void): Promise<string> {
  const res = await fetch(url);
  if (!res.ok || !res.body) throw new Error(`could not load ${url} (${res.status})`);
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    onBytes(value.length);
  }
  return new TextDecoder().decode(await new Blob(chunks as BlobPart[]).arrayBuffer());
}

async function load(base: string) {
  const t0 = performance.now();
  post({ type: "progress", stage: "engine", done: 0, total: 1 });
  await init({ module_or_path: wasmUrl });
  const manifest = await (await fetch(new URL("manifest.json", base))).json();
  const bytesTotal = Object.values(manifest.bytes as Record<string, number>).reduce((a, b) => a + b, 0);
  let got = 0;
  const texts = await Promise.all(TABLES.map((t) => fetchText(new URL(`${t}.jsonl`, base).href, (n) => {
    got += n;
    post({ type: "progress", stage: "download", done: got, total: bytesTotal });
  })));
  const subset = Object.fromEntries(TABLES.map((t, i) => [t, parseJsonl(texts[i])])) as Subset;
  const d = adapt(new RelateDb());
  buildStore(d, subset, (done, total) => post({ type: "progress", stage: "build", done, total }));
  db = d;
  post({ type: "ready", ms: Math.round(performance.now() - t0) });
}

const LEI = /^[A-Z0-9]{18}[0-9]{2}$/;

/**
 * A check against the loaded data first. If that finds no exact match, the company may still be in GLEIF's register:
 * look it up live, write it and its parent chain into the store, and check again. Suggestions never get a verdict,
 * and several companies with the same name are offered as a choice, exactly as for the loaded data.
 */
async function checkLive(d: Db, id: number, query: string, whatIf?: WhatIf): Promise<Report> {
  const local = check(d, query, whatIf);
  if (whatIf || (local.verdict !== "not_found" && local.verdict !== "no_exact_match")) return local;
  post({ type: "note", id, text: "Not in the loaded data. Asking GLEIF's live register…" });
  const q = query.trim();
  try {
    let lei = LEI.test(q.toUpperCase()) ? q.toUpperCase() : "";
    let near: Candidate[] = [];
    if (!lei) {
      const recs = await search(q);
      const exact = exactMatches(q, recs);
      if (exact.length > 1)
        return { ...local, verdict: "ambiguous", alternatives: exact.map((r) => asCandidate(r, true)),
          live: { searched: true, fetched: 0, links: 0 } };
      if (exact.length === 1) lei = exact[0].lei;
      else near = recs.filter((r) => r.active).slice(0, 6).map((r) => asCandidate(r, false));
    }
    if (lei) {
      post({ type: "note", id, text: "Found in GLEIF. Following its parent companies…" });
      const f = await ingestChain(d, lei);
      if (f) {
        const r = check(d, lei);
        if (r.target) return { ...r, query, live: { searched: true, fetched: f.created.length, links: f.links,
          stoppedAt: f.stoppedAt, noParent: f.noParent, cutOff: f.cutOff } };
      }
    }
    const seen = new Set(local.alternatives.map((c) => c.id));
    const alternatives = [...local.alternatives, ...near.filter((c) => !seen.has(c.id))].slice(0, 8);
    return { ...local, alternatives, verdict: alternatives.length ? "no_exact_match" : "not_found",
      live: { searched: true, fetched: 0, links: 0 } };
  } catch (err) {
    return { ...local, live: { searched: false, fetched: 0, links: 0, error: String((err as Error)?.message ?? err) } };
  }
}

// One message at a time: a live lookup awaits the network, and two lookups must not write the same company twice.
let queue: Promise<void> = Promise.resolve();
self.onmessage = (ev: MessageEvent<ToWorker>) => {
  queue = queue.then(() => handle(ev.data));
};

async function handle(m: ToWorker) {
  try {
    if (m.type === "load") await load(m.base);
    else if (m.type === "check") {
      if (!db) throw new Error("the store is still loading");
      const t0 = performance.now();
      const report = await checkLive(db, m.id, m.query, m.whatIf);
      post({ type: "report", id: m.id, report, ms: Math.round(performance.now() - t0) });
    }
  } catch (err) {
    const dead = isWasmTrap(err);
    post({ type: "error", id: "id" in m ? m.id : undefined, message: String((err as Error)?.message ?? err), dead });
  }
}
