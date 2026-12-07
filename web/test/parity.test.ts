// The TypeScript port, running on Relate WASM, must give the same answers as the Python implementation
// (fixtures written by `uv run python -m fiftyrule.export_web`).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { initSync, RelateDb } from "@relate/relate-wasm";
import { beforeAll, describe, expect, it } from "vitest";
import { check, type Db, type Report } from "../src/core/check";
import { entityKey, legalForms, nameVector } from "../src/core/normalize";
import { adapt, buildStore, parseJsonl, TABLES, type Subset } from "../src/core/store";

const root = join(__dirname, "..", "..");
const fx: { keys: any[]; cases: any[] } = JSON.parse(readFileSync(join(__dirname, "fixtures", "parity.json"), "utf8"));
let db: Db;

beforeAll(() => {
  initSync({ module: readFileSync(join(__dirname, "..", "node_modules", "@relate", "relate-wasm", "relate_bg.wasm")) });
  const subset = Object.fromEntries(TABLES.map((t) =>
    [t, parseJsonl(readFileSync(join(root, "data", "subset", `${t}.jsonl`), "utf8"))])) as Subset;
  db = adapt(new RelateDb());
  buildStore(db, subset);
}, 60_000);

const sorted = <T>(xs: T[]) => [...xs].sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1));
const brief = (r: Report) => ({
  verdict: r.verdict,
  target: r.target && { kind: r.target.kind, id: r.target.id, exact: r.target.exact },
  alternatives: r.alternatives.map((c) => c.id).sort(),
  what_if: r.what_if,
  hypothetical: r.hypothetical,
  sources: r.sources,
  edges: r.edges.length,
  rules: r.rules.map((x) => ({ rule: x.rule, verdict: x.verdict, lo: x.lo, hi: x.hi, note: x.note, listed: x.listed,
    settle: [...x.settle].sort(), paths: sorted(x.paths), listings: Object.keys(x.listings).sort() })),
});

describe("name keys and vectors match Python", () => {
  it.each(fx.keys.map((k) => [k.name, k] as [string, any]))("%s", (_n: string, k: any) => {
    expect(entityKey(k.name)).toBe(k.key);
    expect([...legalForms(k.name)].sort()).toEqual(k.forms);
    nameVector(k.name).forEach((x, i) => expect(x).toBeCloseTo(k.vec[i], 4));
  });
});

describe("check() matches Python", () => {
  it.each(fx.cases.map((c) => [c.query + (c.what_if ? ` / what-if ${c.what_if.join(" ")}` : ""), c] as [string, any]))(
    "%s", (_n: string, c: any) => {
      const wi = c.what_if && { owner: c.what_if[0], lo: c.what_if[1], hi: c.what_if[2] };
      const want = { ...c.report, rules: c.report.rules.map((r: any) => ({ ...r, paths: sorted(r.paths) })) };
      expect(brief(check(db, c.query, wi))).toEqual(want);
    });
});
