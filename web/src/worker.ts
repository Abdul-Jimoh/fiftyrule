// Relate WASM runs here, off the page thread: execute() is synchronous and a store build takes a few seconds.
import init, { RelateDb } from "@relate/relate-wasm";
import wasmUrl from "@relate/relate-wasm/relate_bg.wasm?url";
import { isWasmTrap } from "@relate/relate-wasm/trap.js";
import { check, type Db } from "./core/check";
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

self.onmessage = async (ev: MessageEvent<ToWorker>) => {
  const m = ev.data;
  try {
    if (m.type === "load") await load(m.base);
    else if (m.type === "check") {
      if (!db) throw new Error("the store is still loading");
      const t0 = performance.now();
      const report = check(db, m.query, m.whatIf);
      post({ type: "report", id: m.id, report, ms: Math.round(performance.now() - t0) });
    }
  } catch (err) {
    const dead = isWasmTrap(err);
    post({ type: "error", id: "id" in m ? m.id : undefined, message: String((err as Error)?.message ?? err), dead });
  }
};
