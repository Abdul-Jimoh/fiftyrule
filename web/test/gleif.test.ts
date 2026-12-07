// The live GLEIF lookup, against canned API answers: no network needed.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { initSync, RelateDb } from "@relate/relate-wasm";
import { beforeAll, describe, expect, it } from "vitest";
import { check, type Db } from "../src/core/check";
import { API, exactMatches, ingestChain, toRecord, type FetchJson } from "../src/core/gleif";
import { adapt, buildStore, parseJsonl, TABLES, type Subset } from "../src/core/store";

const root = join(__dirname, "..", "..");
let db: Db;

beforeAll(() => {
  initSync({ module: readFileSync(join(__dirname, "..", "node_modules", "@relate", "relate-wasm", "relate_bg.wasm")) });
  const subset = Object.fromEntries(TABLES.map((t) =>
    [t, parseJsonl(readFileSync(join(root, "data", "subset", `${t}.jsonl`), "utf8"))])) as Subset;
  db = adapt(new RelateDb());
  buildStore(db, subset);
}, 60_000);

// A company already in the subset and on the SDN list by its LEI.
const LISTED = "253400V1H6ART1UQ0N98";
// Made-up LEIs for the canned answers (valid shape, not real companies).
const CHILD = "TESTCHILD00000000001";
const MID = "TESTMIDCO00000000002";
const LONE = "TESTLONE000000000003";

const rec = (lei: string, name: string, country = "DE", status = "ACTIVE") => ({
  data: { id: lei, attributes: { entity: { legalName: { name }, legalAddress: { country }, status, otherNames: [] },
    registration: { status: "ISSUED" } } },
});
const rel = (child: string, parent: string) => ({
  data: { attributes: { relationship: { startNode: { id: child }, endNode: { id: parent } },
    registration: { lastUpdateDate: "2026-01-15T00:00:00Z" } } },
});
const canned = (answers: Record<string, unknown>): { get: FetchJson; calls: string[] } => {
  const calls: string[] = [];
  return { calls, get: async (url) => {
    calls.push(url);
    return (answers[url.replace(API, "")] ?? null) as any;
  } };
};

describe("live GLEIF lookup", () => {
  it("walks up the parent chain and stops at the first company already loaded", async () => {
    const { get, calls } = canned({
      [`/lei-records/${CHILD}`]: rec(CHILD, "Test Child GmbH"),
      [`/lei-records/${CHILD}/direct-parent-relationship`]: rel(CHILD, MID),
      [`/lei-records/${MID}`]: rec(MID, "Test Mid Holding AG"),
      [`/lei-records/${MID}/direct-parent-relationship`]: rel(MID, LISTED),
    });
    const f = await ingestChain(db, CHILD, get);
    expect(f).toMatchObject({ created: [`lei:${CHILD}`, `lei:${MID}`], links: 2, stoppedAt: `lei:${LISTED}` });
    expect(calls.some((u) => u.includes(`/lei-records/${LISTED}`) && !u.includes("direct"))).toBe(false);

    // Consolidation links are 0–100%, so a listed parent above makes it Can't clear, never Restricted.
    const r = check(db, CHILD);
    expect(r.target?.id).toBe(`lei:${CHILD}`);
    const ofac = r.rules.find((x) => x.rule === "OFAC")!;
    expect(ofac.verdict).toBe("cant_clear");
    expect([ofac.lo, ofac.hi]).toEqual([0, 100]);
    expect(ofac.paths).toContainEqual([`lei:${LISTED}`, `lei:${MID}`, `lei:${CHILD}`]);
    expect(r.edges.every((e) => e.min_pct === 0 && e.max_pct === 100 && e.source === "GLEIF")).toBe(true);
  });

  it("writes nothing twice: a second lookup of the same company makes no calls", async () => {
    const { get, calls } = canned({});
    expect(await ingestChain(db, CHILD, get)).toMatchObject({ created: [], links: 0 });
    expect(calls).toEqual([]);
  });

  it("records why there is no parent, and a company with no owners is not cleared", async () => {
    const { get } = canned({
      [`/lei-records/${LONE}`]: rec(LONE, "Lone Widget Inc.", "US"),
      [`/lei-records/${LONE}/direct-parent-reporting-exception`]: { data: { attributes: { reason: "NATURAL_PERSONS" } } },
    });
    const f = await ingestChain(db, LONE, get);
    expect(f?.noParent).toEqual({ lei: LONE, reason: "the company reported that no other company sits above it, only people or shareholders (GLEIF reason: NATURAL_PERSONS)" });
    const r = check(db, LONE);
    expect(r.rules.every((x) => x.verdict === "cant_clear" && x.note.startsWith("Fifty has no ownership records"))).toBe(true);
  });

  it("says where it stopped when a parent LEI has no current record", async () => {
    const GONE = "TESTGONE000000000005", KID = "TESTKID0000000000006";
    const { get } = canned({
      [`/lei-records/${KID}`]: rec(KID, "Test Kid Ltd", "GB"),
      [`/lei-records/${KID}/direct-parent-relationship`]: rel(KID, GONE),
    });
    const f = await ingestChain(db, KID, get);
    expect(f).toMatchObject({ created: [`lei:${KID}`], links: 0, cutOff: { lei: KID } });
    expect(f?.cutOff?.reason).toContain(GONE);
  });

  it("stops after MAX_HOPS parent links and says so", async () => {
    const id = (i: number) => `TESTLOOP${String(i).padStart(10, "0")}00`;
    const answers: Record<string, unknown> = {};
    for (let i = 0; i <= 9; i++) {
      answers[`/lei-records/${id(i)}`] = rec(id(i), `Test Loop ${i} AG`);
      answers[`/lei-records/${id(i)}/direct-parent-relationship`] = rel(id(i), id(i + 1));
    }
    const f = await ingestChain(db, id(0), canned(answers).get);
    expect(f).toMatchObject({ links: 8, cutOff: { lei: id(8), reason: "Fifty follows at most 8 parent links" } });
  });

  it("never puts a malformed parent id into a URL", async () => {
    const ODD = "TESTODD0000000000007";
    const { get, calls } = canned({
      [`/lei-records/${ODD}`]: rec(ODD, "Test Odd SA", "FR"),
      [`/lei-records/${ODD}/direct-parent-relationship`]: rel(ODD, "../../evil?x="),
    });
    const f = await ingestChain(db, ODD, get);
    expect(f?.cutOff?.reason).toBe("GLEIF gave its parent in an unexpected form");
    expect(calls.some((u) => u.includes("evil"))).toBe(false);
  });

  it("returns null for an LEI GLEIF doesn't have", async () => {
    expect(await ingestChain(db, "TESTNONE000000000004", canned({}).get)).toBeNull();
  });

  it("matches names the way the loaded data does: legal forms aside, inactive companies never", () => {
    const recs = [rec("A0000000000000000001", "NVIDIA CORPORATION", "US"), rec("A0000000000000000002", "NVIDIA International, Inc.", "US"),
      rec("A0000000000000000003", "Nvidia Corp", "US", "INACTIVE")].map((x) => toRecord(x.data));
    expect(exactMatches("nvidia", recs).map((r) => r.lei)).toEqual(["A0000000000000000001"]);
    expect(exactMatches("Nvidia Corp.", recs).map((r) => r.lei)).toEqual(["A0000000000000000001"]);
  });
});
