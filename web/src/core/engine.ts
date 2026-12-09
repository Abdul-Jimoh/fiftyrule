// Port of src/fiftyrule/engine.py: 50% propagation with share bounds (two least fixed points).

export const THRESHOLD = 50;

export interface Stake {
  owner: string;
  owned: string;
  lo: number;
  hi: number;
  source: string;
  recordId: string;
}

export type Verdict = "restricted" | "cant_clear" | "clear";

export interface Finding {
  target: string;
  verdict: Verdict;
  lo: number;
  hi: number;
  listed: boolean;
  contributing: Stake[];
  settle: string[];
}

export function stake(owner: string, owned: string, lo: number, hi: number, source = "", recordId = ""): Stake {
  if (!(0 <= lo && lo <= hi && hi <= 100)) throw new Error(`bad share band [${lo}, ${hi}] for ${owner} -> ${owned}`);
  return { owner, owned, lo, hi, source, recordId };
}

const g = (x: number) => String(Number(x.toPrecision(6))); // Python's :g for these values

function fixpoint(listed: Set<string>, into: Map<string, Stake[]>, useHi: boolean): Set<string> {
  const restricted = new Set(listed);
  const out = new Map<string, Stake[]>();
  for (const stakes of into.values())
    for (const s of stakes) {
      if (!out.has(s.owner)) out.set(s.owner, []);
      out.get(s.owner)!.push(s);
    }
  const queue = [...restricted];
  while (queue.length) {
    const owner = queue.pop()!;
    for (const s of out.get(owner) ?? []) {
      const t = s.owned;
      if (restricted.has(t)) continue;
      let total = 0;
      for (const x of into.get(t) ?? []) if (restricted.has(x.owner)) total += useHi ? x.hi : x.lo;
      if (total >= THRESHOLD) {
        restricted.add(t);
        queue.push(t);
      }
    }
  }
  return restricted;
}

/** The family of user-supplied declarations, such as supplier questionnaires. */
export const DECLARATION = "Declaration";
export const sourceFamily = (source: string) => source.split(":", 1)[0].trim();

function withinSource(ss: Stake[]): [number, number] {
  const unique = new Map<unknown, Stake>();
  ss.forEach((s, i) => unique.set(s.recordId ? `${s.recordId}|${s.lo}|${s.hi}` : i, s));
  const u = [...unique.values()];
  return [Math.max(...u.map((s) => s.lo)), Math.min(100, u.reduce((a, s) => a + s.hi, 0))];
}

export function merge(stakes: Iterable<Stake>): { merged: Stake[]; evidence: Map<string, Stake[]> } {
  const byPair = new Map<string, Stake[]>();
  for (const s of stakes) {
    if (s.owner === s.owned) continue;
    const k = `${s.owner}\u0000${s.owned}`;
    if (!byPair.has(k)) byPair.set(k, []);
    byPair.get(k)!.push(s);
  }
  const merged: Stake[] = [];
  for (const ss of byPair.values()) {
    const bySource = new Map<string, Stake[]>();
    for (const s of ss) {
      const f = sourceFamily(s.source);
      if (!bySource.has(f)) bySource.set(f, []);
      bySource.get(f)!.push(s);
    }
    // A declaration may describe only part of a holding, so next to a register's total it can raise the lower
    // bound but never lower the upper one: a supplier's own figure can't clear what a register leaves open.
    const bands = [...bySource.entries()].map(([family, group]): [number, number] => {
      const [bLo, bHi] = withinSource(group);
      return family === DECLARATION && bySource.size > 1 ? [bLo, 100] : [bLo, bHi];
    });
    let lo = Math.max(...bands.map((b) => b[0]));
    let hi = Math.min(...bands.map((b) => b[1]));
    if (lo > hi) {
      lo = Math.min(...bands.map((b) => b[0]));
      hi = Math.max(...bands.map((b) => b[1]));
    }
    merged.push({
      owner: ss[0].owner, owned: ss[0].owned, lo, hi,
      source: [...bySource.keys()].sort().join("; "),
      recordId: ss.filter((s) => s.recordId).map((s) => s.recordId).join("; "),
    });
  }
  return { merged, evidence: byPair };
}

export class Graph {
  readonly listed: Set<string>;
  readonly maybeListed: Set<string>;
  readonly into = new Map<string, Stake[]>();
  readonly evidence: Map<string, Stake[]>;
  readonly definite: Set<string>;
  readonly possible: Set<string>;

  constructor(stakes: Iterable<Stake>, listed: Iterable<string>, maybeListed: Iterable<string> = []) {
    this.listed = new Set(listed);
    this.maybeListed = new Set([...maybeListed].filter((x) => !this.listed.has(x)));
    const { merged, evidence } = merge(stakes);
    this.evidence = evidence;
    for (const s of merged) {
      if (!this.into.has(s.owned)) this.into.set(s.owned, []);
      this.into.get(s.owned)!.push(s);
    }
    this.definite = fixpoint(this.listed, this.into, false);
    this.possible = fixpoint(new Set([...this.listed, ...this.maybeListed]), this.into, true);
  }

  check(target: string): Finding {
    const listed = this.listed.has(target);
    const stakes = this.into.get(target) ?? [];
    const lo = Math.min(100, stakes.filter((s) => this.definite.has(s.owner)).reduce((a, s) => a + s.lo, 0));
    const hi = Math.min(100, stakes.filter((s) => this.possible.has(s.owner)).reduce((a, s) => a + s.hi, 0));
    const contributing = stakes.filter((s) => this.possible.has(s.owner));
    let verdict: Verdict;
    if (this.maybeListed.has(target) && !this.definite.has(target)) verdict = "cant_clear";
    else if (listed || this.definite.has(target)) verdict = "restricted";
    else if (this.possible.has(target)) verdict = "cant_clear";
    else verdict = "clear";
    const f: Finding = { target, verdict, lo, hi, listed, contributing, settle: [] };
    if (verdict === "cant_clear") {
      f.settle = this.settle(contributing);
      if (this.maybeListed.has(target)) f.settle.unshift(`whether ${target} is the listed party it was matched to by name`);
    }
    return f;
  }

  private settle(contributing: Stake[]): string[] {
    const facts: string[] = [];
    for (const s of contributing) {
      if (this.maybeListed.has(s.owner) && !this.definite.has(s.owner))
        facts.push(`whether ${s.owner} is the listed party it was matched to by name`);
      else if (!this.definite.has(s.owner))
        facts.push(`whether ${s.owner} is itself 50% or more owned by listed parties`);
      if (s.lo !== s.hi) {
        facts.push(`the exact share ${s.owner} holds in ${s.owned} (${s.source === "what-if" ? "your what-if gives" : "recorded as"} ${g(s.lo)}-${g(s.hi)}%)`);
        if ((this.evidence.get(`${s.owner}\u0000${s.owned}`)?.length ?? 0) > 1)
          facts.push(`whether the records of ${s.owner}'s stake in ${s.owned} are separate holdings`);
      }
    }
    return facts;
  }
}

export { g as fmt };
