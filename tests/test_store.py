"""Checks against the committed store (data/fifty.rl): real records, end to end."""

import pytest

from fiftyrule.check import check, open_store


@pytest.fixture(scope="module")
def conn():
    c = open_store()
    yield c
    c.close()


def test_cobham_customer_is_restricted_through_its_listed_owner(conn):
    # OFAC enforcement notice, 27 Nov 2018: AAT "was 51 percent owned by Joint-Stock Company Concern Almaz-Antey"
    rep = check(conn, "Almaz Antey Telecommunications")
    assert rep.target.name == "Almaz Antey Telecommunications LLC"
    ofac = next(r for r in rep.rules if r.rule == "OFAC")
    assert (ofac.verdict, ofac.lo, ofac.hi, ofac.listed) == ("restricted", 51.0, 51.0, False)
    assert [rep.entities[n]["name"] for n in ofac.paths[0]] == [
        "Joint-Stock Company Concern Almaz-Antey", "Almaz Antey Telecommunications LLC"]
    assert rep.edges[0].record_id.startswith("https://ofac.treasury.gov/")


def test_listed_owner_is_linked_by_record_number(conn):
    rep = check(conn, "Joint-Stock Company Concern Almaz-Antey")
    assert rep.target.kind == "entity"
    assert all(r.listed and r.verdict == "restricted" for r in rep.rules)


@pytest.mark.parametrize("query, listed", [("GEA AG", "GEA OOO"), ("Solid Inc", "SOLID LTD"), ("TCL", "Techno-Commercial")])
def test_a_listed_name_alone_is_a_match_to_confirm_not_a_verdict(conn, query, listed):
    rep = check(conn, query)
    assert rep.verdict == "name_match" and rep.target.name == listed
    assert all(r.verdict != "restricted" for r in rep.rules)
    assert any(r.verdict == "name_match" and r.settle and r.listings for r in rep.rules)


def test_a_clashing_legal_form_is_reported(conn):
    ofac = next(r for r in check(conn, "GEA AG").rules if r.rule == "OFAC")
    assert "the legal form differs (AG typed, OOO listed)" in ofac.note



def test_an_empty_query_gets_no_verdict_and_no_error(conn):
    assert check(conn, "  ").verdict == "empty"


def test_a_query_of_only_punctuation_is_empty_not_an_error(conn):
    for q in ("*", "?", '"', "(", "\\", "- / ."):
        assert check(conn, q).verdict == "empty"


def test_a_what_if_is_marked_hypothetical(conn):
    assert check(conn, "Harbor Light Trading").hypothetical is False
    assert check(conn, "Harbor Light Trading", what_if=("Pearl Holdings", 10, 45)).hypothetical is True


def test_every_report_dates_its_sources(conn):
    names = {s["name"]: s["as_of"] for s in check(conn, "Polyus Finance").sources}
    assert set(names) == {"US Consolidated Screening List", "GLEIF golden copy", "Companies House PSC snapshot"}
    assert all(len(d) == 10 for d in names.values())


def test_a_company_s_own_listing_is_not_offered_as_another_match(conn):
    rep = check(conn, "Persia International Bank")
    assert rep.target.kind == "entity"
    assert not any(c.kind == "listing" and c.name.upper().startswith("PERSIA INTERNATIONAL BANK") for c in rep.alternatives)


@pytest.mark.parametrize("query", ["Persia International Bank GmbH", "Concern Almaz-Antey LLC"])
def test_a_different_legal_form_never_borrows_a_linked_company_s_verdict(conn, query):
    rep = check(conn, query)
    assert rep.verdict == "name_match"
    assert all("the legal form differs" in r.note for r in rep.rules if r.verdict == "name_match")


def test_a_company_name_with_another_legal_form_is_no_exact_match(conn):
    assert check(conn, "Almaz Antey Telecommunications Inc").verdict == "no_exact_match"


@pytest.mark.parametrize("query", ["Persia International Bank Public Limited Company",
                                   "Almaz Antey Telecommunications Limited Liability Company",
                                   "Almaz Antey Telecommunications OOO"])
def test_another_spelling_of_the_same_legal_form_still_matches(conn, query):
    assert check(conn, query).verdict == "restricted"


def test_the_cobham_record_is_marked_historical(conn):
    rep = check(conn, "Almaz Antey Telecommunications")
    assert [e.period for e in rep.edges] == ["2014-2015"]
    assert all(e.period == "" for e in check(conn, "Polyus Finance").edges)


def _small_store(tmp_path, entities, listings, listed_as, owns):
    import contextlib
    import io
    import json

    from fiftyrule.store import build_store, connect

    for name, rows in (("entities", entities), ("listings", listings), ("listed_as", listed_as), ("owns", owns)):
        (tmp_path / f"{name}.jsonl").write_text("".join(json.dumps(r) + "\n" for r in rows))
    with contextlib.redirect_stderr(io.StringIO()):
        build_store(tmp_path, tmp_path / "s.rl")
    return connect(tmp_path / "s.rl")


def test_a_what_if_by_a_shared_name_is_refused_not_applied_to_both(tmp_path):
    # Two different owners named "Alpha Trading": one holds 60% and is owned by a listed party, the other 10%.
    ent = lambda i, n: {"id": i, "name": n, "jurisdiction": "XX", "source": "Test", "record_id": i}
    own = lambda a, b, p: {"owner": a, "owned": b, "min_pct": p, "max_pct": p, "source": "Test", "basis": "",
                           "record_id": f"{a}>{b}", "as_of": ""}
    c = _small_store(
        tmp_path,
        [ent("t", "Target Co"), ent("a1", "Alpha Trading"), ent("a2", "Alpha Trading"), ent("x", "Xyzzy Org")],
        [{"id": "sdn:1", "name": "Xyzzy Org", "list": "SDN", "rules": ["OFAC"], "aliases": [], "programs": "X",
          "countries": [], "record_id": "1", "source_url": ""}],
        [{"entity": "x", "listing": "sdn:1", "method": "lei", "review": False}],
        [own("x", "a1", 100), own("a1", "t", 60), own("a2", "t", 10)],
    )
    try:
        assert check(c, "Target Co").rules[0].verdict == "restricted"
        with pytest.raises(ValueError, match="give the owner's id"):
            check(c, "Target Co", ("Alpha Trading", 10, 10))
        by_id = check(c, "Target Co", ("a2", 10, 10))  # the 10% holder, named by id: still restricted at 60%
        assert by_id.rules[0].verdict == "restricted" and by_id.rules[0].lo == 60
    finally:
        c.close()
