"""The OFAC FAQ 399/401 examples, plus property tests on the bounds."""

from __future__ import annotations

from hypothesis import given, settings
from hypothesis import strategies as st

from fiftyrule.engine import Graph, Stake, Verdict


def g(stakes, listed):
    return Graph([Stake(*s) for s in stakes], listed)


# FAQ 399: two blocked persons with 25% each -> blocked in aggregate.
def test_faq399_aggregate_25_plus_25():
    f = g([("X", "A", 25, 25), ("Y", "A", 25, 25)], {"X", "Y"}).check("A")
    assert f.verdict is Verdict.RESTRICTED and f.lo == 50


# FAQ 401 example 1: X 50% of A, A 50% of B -> B blocked (not 25%: stakes are not multiplied).
def test_faq401_ex1_no_multiplication():
    graph = g([("X", "A", 50, 50), ("A", "B", 50, 50)], {"X"})
    assert graph.check("B").verdict is Verdict.RESTRICTED
    assert graph.check("B").lo == 50


# FAQ 401 example 2: X 50% of A and of B; A and B 25% each of C -> C blocked.
def test_faq401_ex2_through_two_blocked_entities():
    graph = g([("X", "A", 50, 50), ("X", "B", 50, 50), ("A", "C", 25, 25), ("B", "C", 25, 25)], {"X"})
    assert graph.check("C").verdict is Verdict.RESTRICTED


# FAQ 401 example 3: X 50% of A, A 40% of B, X 10% of B directly -> B blocked.
def test_faq401_ex3_direct_plus_indirect():
    graph = g([("X", "A", 50, 50), ("A", "B", 40, 40), ("X", "B", 10, 10)], {"X"})
    assert graph.check("B").verdict is Verdict.RESTRICTED


# FAQ 401 example 4: X 50% of A, 25% of B; A and B 25% each of C -> C not blocked (B isn't blocked).
def test_faq401_ex4_unblocked_intermediary_does_not_count():
    graph = g([("X", "A", 50, 50), ("X", "B", 25, 25), ("A", "C", 25, 25), ("B", "C", 25, 25)], {"X"})
    assert graph.check("B").verdict is Verdict.CLEAR
    f = graph.check("C")
    assert f.verdict is Verdict.CLEAR and f.hi == 25


# FAQ 401 example 5: X 25% of A and of B; A and B 50% each of C -> nothing blocked.
def test_faq401_ex5_nothing_blocked():
    graph = g([("X", "A", 25, 25), ("X", "B", 25, 25), ("A", "C", 50, 50), ("B", "C", 50, 50)], {"X"})
    assert all(graph.check(t).verdict is Verdict.CLEAR for t in "ABC")


def test_band_straddling_threshold_cant_clear_and_names_the_fact():
    f = g([("X", "T", 25, 50)], {"X"}).check("T")
    assert f.verdict is Verdict.CANT_CLEAR and (f.lo, f.hi) == (25, 50)
    assert any("exact share X holds in T" in s for s in f.settle)


def test_cycle_without_listed_owner_is_clear():
    graph = g([("A", "B", 60, 60), ("B", "A", 60, 60), ("X", "A", 10, 10)], {"X"})
    assert graph.check("A").verdict is Verdict.CLEAR and graph.check("B").verdict is Verdict.CLEAR


def test_cycle_reached_from_listed_owner():
    graph = g([("A", "B", 60, 60), ("B", "A", 40, 40), ("X", "A", 10, 10)], {"X"})
    assert graph.check("A").verdict is Verdict.CLEAR  # 10% only; B is not restricted yet
    graph = g([("A", "B", 60, 60), ("B", "A", 40, 40), ("X", "A", 50, 50)], {"X"})
    assert graph.check("B").verdict is Verdict.RESTRICTED


def test_same_pair_from_two_sources_is_intersected_not_added():
    graph = Graph([Stake("X", "T", 0, 100, "gleif"), Stake("X", "T", 50, 75, "psc")], {"X"})
    f = graph.check("T")
    assert f.verdict is Verdict.RESTRICTED and (f.lo, f.hi) == (50, 75)


def test_two_rows_same_source_may_be_separate_holdings():
    # 20% and 35% from one source: separate holdings would total 55%, so this can't be cleared.
    f = Graph([Stake("X", "T", 20, 20, "decl", "r1"), Stake("X", "T", 35, 35, "decl", "r2")], {"X"}).check("T")
    assert f.verdict is Verdict.CANT_CLEAR and (f.lo, f.hi) == (35, 55)
    assert any("separate holdings" in s for s in f.settle)


def test_a_declaration_cannot_lower_a_register_band():
    # PSC says 25-50%; a supplier declares 30%. The declaration may be part of the holding: 30-50%, not cleared.
    f = Graph([Stake("X", "T", 25, 50, "Companies House PSC", "p1"), Stake("X", "T", 30, 30, "Declaration: Q", "d1")],
              {"X"}).check("T")
    assert f.verdict is Verdict.CANT_CLEAR and (f.lo, f.hi) == (30, 50)


def test_a_declaration_alone_is_taken_as_given():
    f = Graph([Stake("X", "T", 30, 30, "Declaration: Q", "d1")], {"X"}).check("T")
    assert f.verdict is Verdict.CLEAR and (f.lo, f.hi) == (30, 30)


def test_declarations_from_different_suppliers_may_add_up():
    f = Graph([Stake("X", "T", 20, 20, "Declaration: A", "a1"), Stake("X", "T", 35, 35, "Declaration: B", "b1")],
              {"X"}).check("T")
    assert f.verdict is Verdict.CANT_CLEAR and (f.lo, f.hi) == (35, 55)


def test_same_record_twice_is_one_holding():
    f = Graph([Stake("X", "T", 30, 30, "decl", "r1"), Stake("X", "T", 30, 30, "decl", "r1")], {"X"}).check("T")
    assert f.verdict is Verdict.CLEAR and (f.lo, f.hi) == (30, 30)


def test_what_if_changes_verdict():
    graph = g([("X", "T", 30, 30), ("Y", "H", 100, 100), ("H", "T", 25, 25)], {"X", "Y"})
    assert graph.check("T").verdict is Verdict.RESTRICTED and graph.check("T").lo == 55
    f = graph.what_if("H", "T", 10, 45).check("T")
    assert f.verdict is Verdict.CANT_CLEAR and (f.lo, f.hi) == (40, 75)


def test_name_match_under_review_cannot_make_restricted():
    graph = Graph([Stake("X", "T", 75, 100)], listed=set(), maybe_listed={"X"})
    f = graph.check("T")
    assert f.verdict is Verdict.CANT_CLEAR and (f.lo, f.hi) == (0, 100)
    assert any("matched to by name" in s for s in f.settle)


# --- properties ---------------------------------------------------------------

NODES = list("ABCDEFG")


@st.composite
def banded_graphs(draw):
    # Draw the true holdings first, then records whose bands contain them. A pair can have several records from
    # one source: either separate holdings (true shares add up) or the same holding stated more than once.
    pairs = draw(st.lists(st.tuples(st.sampled_from(NODES), st.sampled_from(NODES)), max_size=10, unique=True))
    stakes, exact = [], []
    rid = 0

    def band_around(v):
        return draw(st.integers(0, v)), draw(st.integers(v, 100))

    for o, t in pairs:
        if o == t:
            continue
        n = draw(st.integers(1, 3))
        if n > 1 and draw(st.booleans()):  # separate holdings
            vals = [draw(st.integers(0, 100 // n)) for _ in range(n)]
        else:  # one holding, stated n times
            vals = [draw(st.integers(0, 100))]
        for v in vals:
            exact.append(Stake(o, t, v, v, "src", f"e{rid}"))
            rid += 1
        records = vals if len(vals) > 1 else vals * n
        for v in records:
            lo, hi = band_around(v)
            stakes.append(Stake(o, t, lo, hi, "src", f"r{rid}"))
            rid += 1
    listed = set(draw(st.lists(st.sampled_from(NODES), max_size=3)))
    maybe = set(draw(st.lists(st.sampled_from(NODES), max_size=2))) - listed
    return stakes, exact, listed, maybe


@settings(max_examples=400)
@given(banded_graphs())
def test_bounds_contain_the_exact_answer(case):
    stakes, exact, listed, maybe = case
    banded = Graph(stakes, listed, maybe)
    # the truth: whichever review matches turn out real, with exact shares inside the bands
    for confirmed in (set(), maybe):
        truth = Graph(exact, listed | confirmed)
        assert banded.definite <= truth.definite <= banded.possible
    truth = Graph(exact, listed)
    for t in NODES:
        f, e = banded.check(t), truth.check(t)
        if f.verdict is not Verdict.CANT_CLEAR:
            assert f.verdict is e.verdict
        assert f.lo <= e.lo + 1e-9 and e.hi <= f.hi + 1e-9


@settings(max_examples=300)
@given(banded_graphs(), st.randoms())
def test_order_independent(case, rnd):
    stakes, _, listed, maybe = case
    shuffled = stakes[:]
    rnd.shuffle(shuffled)
    assert Graph(stakes, listed, maybe).definite == Graph(shuffled, listed, maybe).definite
    assert Graph(stakes, listed, maybe).possible == Graph(shuffled, listed, maybe).possible


@settings(max_examples=300)
@given(banded_graphs(), st.sampled_from(NODES))
def test_monotone_adding_a_listed_party_never_clears_anything(case, extra):
    stakes, _, listed, _ = case
    before, after = Graph(stakes, listed), Graph(stakes, listed | {extra})
    assert before.definite <= after.definite and before.possible <= after.possible
