"""Ownership propagation with share bounds.

OFAC's 50 Percent Rule (FAQs 399 and 401), and BIS's Affiliates Rule, which is modelled on it:
an entity is restricted when restricted owners hold 50% or more of it in aggregate, and a restricted entity's own
stakes then count in full toward the entities it owns. Only stakes held by restricted owners count (FAQ 401, ex. 4).

Shares are often known only as a band, so every edge carries [lo, hi]. Two least fixed points bracket the truth:
  definite: computed with every share at its lo  -> entities restricted whatever the exact shares are
  possible: computed with every share at its hi  -> entities that could be restricted
The propagation is monotone in both the set and the shares, so for any exact shares within the bands,
definite <= truth <= possible.

A listed-party match that still needs review (a name match, say) seeds only the possible set: it can make a verdict
"can't clear", never "restricted".
"""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Iterable, Mapping
from dataclasses import dataclass, field
from enum import Enum

THRESHOLD = 50.0


@dataclass(frozen=True)
class Stake:
    owner: str
    owned: str
    lo: float
    hi: float
    source: str = ""
    record_id: str = ""

    def __post_init__(self) -> None:
        if not (0.0 <= self.lo <= self.hi <= 100.0):
            raise ValueError(f"bad share band [{self.lo}, {self.hi}] for {self.owner} -> {self.owned}")

    @property
    def exact(self) -> bool:
        return self.lo == self.hi


class Verdict(str, Enum):
    RESTRICTED = "restricted"
    CANT_CLEAR = "cant_clear"
    CLEAR = "clear"


@dataclass
class Finding:
    target: str
    verdict: Verdict
    lo: float  # share of the target held by restricted owners: lower bound
    hi: float  # upper bound
    listed: bool  # the target is itself on the list
    contributing: list[Stake] = field(default_factory=list)  # stakes into the target from possibly restricted owners
    settle: list[str] = field(default_factory=list)  # facts that would turn "can't clear" into a firm verdict


def _fixpoint(listed: set[str], into: Mapping[str, list[Stake]], use_hi: bool) -> set[str]:
    """Least fixed point: start from the listed parties, add entities whose restricted owners hold >= 50%."""
    restricted = set(listed)
    out: dict[str, list[Stake]] = defaultdict(list)
    for stakes in into.values():
        for s in stakes:
            out[s.owner].append(s)
    queue = list(restricted)
    while queue:
        owner = queue.pop()
        for s in out.get(owner, ()):
            t = s.owned
            if t in restricted:
                continue
            total = sum((x.hi if use_hi else x.lo) for x in into[t] if x.owner in restricted)
            if total >= THRESHOLD:
                restricted.add(t)
                queue.append(t)
    return restricted


DECLARATION = "Declaration"  # the family of user-supplied declarations, such as supplier questionnaires


def source_family(source: str) -> str:
    """Declarations from different suppliers may each describe only part of a holding, so they form one family
    (combined as possibly separate holdings). Registers such as GLEIF or Companies House each state the total."""
    return source.split(":", 1)[0].strip()


def _within_source(ss: list[Stake]) -> tuple[float, float]:
    """Several stakes from one source for the same pair may be separate holdings (which add up) or the same
    holding stated twice. Both readings stay inside [largest lo, sum of his]."""
    unique = list({(s.record_id, s.lo, s.hi) if s.record_id else id(s): s for s in ss}.values())
    return max(s.lo for s in unique), min(100.0, sum(s.hi for s in unique))


def merge(stakes: Iterable[Stake]) -> tuple[list[Stake], dict[tuple[str, str], list[Stake]]]:
    """One stake per (owner, owned) pair.

    Within a source, see _within_source. Across sources, each register describes the same total holding, so the
    bands are intersected: a GLEIF 0-100% link and a PSC 50-75% band give 50-75%. A declaration next to a register
    counts as at least its figure (it may be part of the holding): PSC 25-50% and a declared 30% give 30-50%. If they don't overlap the sources
    disagree, and the union is kept so the verdict can't be firmer than the evidence."""
    by_pair: dict[tuple[str, str], list[Stake]] = defaultdict(list)
    for s in stakes:
        if s.owner != s.owned:
            by_pair[(s.owner, s.owned)].append(s)
    merged = []
    for (owner, owned), ss in by_pair.items():
        by_source: dict[str, list[Stake]] = defaultdict(list)
        for s in ss:
            by_source[source_family(s.source)].append(s)
        bands = []
        for family, group in by_source.items():
            b_lo, b_hi = _within_source(group)
            # A declaration may describe only part of a holding, so next to a register's total it can raise the
            # lower bound but never lower the upper one: a supplier's own figure can't clear what a register leaves open.
            if family == DECLARATION and len(by_source) > 1:
                b_hi = 100.0
            bands.append((b_lo, b_hi))
        lo, hi = max(b[0] for b in bands), min(b[1] for b in bands)
        if lo > hi:
            lo, hi = min(b[0] for b in bands), max(b[1] for b in bands)
        merged.append(Stake(owner, owned, lo, hi, "; ".join(sorted(by_source)),
                            "; ".join(s.record_id for s in ss if s.record_id)))
    return merged, dict(by_pair)


class Graph:
    def __init__(self, stakes: Iterable[Stake], listed: Iterable[str], maybe_listed: Iterable[str] = ()):
        self.listed = set(listed)
        self.maybe_listed = set(maybe_listed) - self.listed
        merged, self.evidence = merge(stakes)
        self.into: dict[str, list[Stake]] = defaultdict(list)
        for s in merged:
            self.into[s.owned].append(s)
        self.definite = _fixpoint(self.listed, self.into, use_hi=False)
        self.possible = _fixpoint(self.listed | self.maybe_listed, self.into, use_hi=True)

    def check(self, target: str) -> Finding:
        listed = target in self.listed
        stakes = self.into.get(target, [])
        lo = min(100.0, sum(s.lo for s in stakes if s.owner in self.definite))
        hi = min(100.0, sum(s.hi for s in stakes if s.owner in self.possible))
        contributing = [s for s in stakes if s.owner in self.possible]
        if target in self.maybe_listed and target not in self.definite:
            verdict = Verdict.CANT_CLEAR
        elif listed or target in self.definite:
            verdict = Verdict.RESTRICTED
        elif target in self.possible:
            verdict = Verdict.CANT_CLEAR
        else:
            verdict = Verdict.CLEAR
        f = Finding(target, verdict, lo, hi, listed, contributing)
        if verdict is Verdict.CANT_CLEAR:
            f.settle = self._settle(contributing)
            if target in self.maybe_listed:
                f.settle.insert(0, f"whether {target} is the listed party it was matched to by name")
        return f

    def _settle(self, contributing: list[Stake]) -> list[str]:
        facts = []
        for s in contributing:
            if s.owner in self.maybe_listed and s.owner not in self.definite:
                facts.append(f"whether {s.owner} is the listed party it was matched to by name")
            elif s.owner not in self.definite:
                facts.append(f"whether {s.owner} is itself 50% or more owned by listed parties")
            if not s.exact:
                given = "your what-if gives" if s.source == "what-if" else "recorded as"
                facts.append(f"the exact share {s.owner} holds in {s.owned} ({given} {s.lo:g}-{s.hi:g}%)")
                if len(self.evidence.get((s.owner, s.owned), ())) > 1:
                    facts.append(f"whether the records of {s.owner}'s stake in {s.owned} are separate holdings")
        return facts

    def what_if(self, owner: str, owned: str, lo: float, hi: float) -> Graph:
        """A copy of the graph with one stake replaced, for "if this stake were exactly 26%..." questions."""
        stakes = []
        for ss in self.into.values():
            for s in ss:
                if s.owner == owner and s.owned == owned:
                    s = Stake(owner, owned, lo, hi, "what-if", "")
                stakes.append(s)
        return Graph(stakes, self.listed, self.maybe_listed)
