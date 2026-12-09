// The TypeScript check on small hand-built stores: cases the real data doesn't exercise.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { initSync, RelateDb } from "@relate/relate-wasm";
import { beforeAll, describe, expect, it } from "vitest";
import { check, MAX_HOPS, type Db } from "../src/core/check";
import { adapt, buildStore, type Subset } from "../src/core/store";

beforeAll(() => {
  initSync({ module: readFileSync(join(__dirname, "..", "node_modules", "@relate", "relate-wasm", "relate_bg.wasm")) });
});

const entity = (id: string, name: string) => ({ id, name, jurisdiction: "XX", source: "Test", fictional: true });
const listing = (id: string, name: string, countries: string[]) =>
  ({ id, list: "SDN", rules: ["OFAC"], name, aliases: [], countries, record_id: id, fictional: true });

function store(s: Partial<Subset>): Db {
  const db = adapt(new RelateDb());
  buildStore(db, { entities: [], listings: [], listed_as: [], owns: [], same_as: [], sources: [], ...s } as Subset);
  return db;
}

describe("a chain longer than Fifty follows", () => {
  it("is not cleared, and names where the walk stopped", () => {
    const n = MAX_HOPS + 2; // the listed owner sits beyond the last level walked
    const ids = Array.from({ length: n + 1 }, (_, i) => `t:${i}`); // t:0 is the target, t:n the listed owner
    const db = store({
      entities: ids.map((id, i) => entity(id, i === 0 ? "Target Co" : `Link ${i}`)),
      listings: [listing("l:top", "Link Top", ["XX"])],
      listed_as: [{ entity: ids[n], listing: "l:top", method: "fixture", review: false }],
      owns: ids.slice(1).map((id, i) => ({ owner: id, owned: ids[i], min_pct: 100, max_pct: 100, source: "Test",
        basis: "fixture", record_id: `r${i}`, as_of: "" })),
    });
    const ofac = check(db, "Target Co").rules.find((r) => r.rule === "OFAC")!;
    expect(ofac.verdict).toBe("cant_clear");
    expect(ofac.note).toContain(`at most ${MAX_HOPS} levels`);
    expect(ofac.settle).toEqual([`who owns Link ${MAX_HOPS} above the ${MAX_HOPS} levels Fifty follows`]);
  });
});

describe("a listed name with no firm link", () => {
  const db = () => store({ listings: [listing("l:gea", "GEA OOO", ["RU"])] });

  it("is a name match to confirm, never restricted, and flags a clashing legal form", () => {
    const rep = check(db(), "GEA AG");
    expect(rep.verdict).toBe("name_match");
    const ofac = rep.rules.find((r) => r.rule === "OFAC")!;
    expect(ofac.verdict).toBe("name_match");
    expect(ofac.note).toContain("the legal form differs (AG typed, OOO listed)");
    expect(rep.rules.every((r) => r.verdict !== "restricted")).toBe(true);
  });

  it("gives no verdict for an empty query", () => {
    expect(check(db(), "   ").verdict).toBe("empty");
  });
});

describe("a what-if by a name two owners share", () => {
  const own = (a: string, b: string, p: number) =>
    ({ owner: a, owned: b, min_pct: p, max_pct: p, source: "Test", basis: "fixture", record_id: `${a}>${b}`, as_of: "" });
  const db = () => store({
    entities: [entity("t", "Target Co"), entity("a1", "Alpha Trading"), entity("a2", "Alpha Trading"), entity("x", "Xyzzy Org")],
    listings: [listing("l:x", "Xyzzy Org", ["XX"])],
    listed_as: [{ entity: "x", listing: "l:x", method: "fixture", review: false }],
    owns: [own("x", "a1", 100), own("a1", "t", 60), own("a2", "t", 10)],
  });

  it("is refused instead of replacing both stakes, and works by id", () => {
    expect(check(db(), "Target Co").rules[0].verdict).toBe("restricted");
    expect(() => check(db(), "Target Co", { owner: "Alpha Trading", lo: 10, hi: 10 })).toThrow("give the owner's id");
    const byId = check(db(), "Target Co", { owner: "a2", lo: 10, hi: 10 }).rules[0];
    expect([byId.verdict, byId.lo]).toEqual(["restricted", 60]);
  });
});

describe("a declaration next to a register band", () => {
  it("raises the lower bound but can't clear what the register leaves open", () => {
    const stake = (source: string, lo: number, hi: number, id: string) =>
      ({ owner: "x", owned: "t", min_pct: lo, max_pct: hi, source, basis: "fixture", record_id: id, as_of: "" });
    const db = store({
      entities: [entity("t", "Target Co"), entity("x", "Xyzzy Org")],
      listings: [listing("l:x", "Xyzzy Org", ["XX"])],
      listed_as: [{ entity: "x", listing: "l:x", method: "fixture", review: false }],
      owns: [stake("Companies House PSC", 25, 50, "p1"), stake("Declaration: Q", 30, 30, "d1")],
    });
    const ofac = check(db, "Target Co").rules[0];
    expect([ofac.verdict, ofac.lo, ofac.hi]).toEqual(["cant_clear", 30, 50]);
  });
});

