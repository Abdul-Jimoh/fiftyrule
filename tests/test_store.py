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
