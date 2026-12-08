"""Ingest rules: GLEIF quantifiers, PSC bands, and which names are strong enough to match on."""

from fiftyrule.ingest.csl import Listing, best_matches, name_index
from fiftyrule.ingest.gleif import reported_percentage
from fiftyrule.ingest.psc import band


def q(amount, units="PERCENTAGE"):
    return {"Relationship.Quantifiers.1.QuantifierUnits": units, "Relationship.Quantifiers.1.QuantifierAmount": amount}


def test_gleif_percentage_rejects_out_of_range_values():
    assert reported_percentage(q("31.06")) == 31.06
    assert reported_percentage(q("1000.00")) is None
    assert reported_percentage(q("-5")) is None
    assert reported_percentage(q("abc")) is None
    assert reported_percentage(q("50", units="")) is None


def test_psc_counts_shareholdings_only():
    assert band(["ownership-of-shares-25-to-50-percent"]) == (25.0, 50.0, "")
    assert band(["ownership-of-shares-75-to-100-percent-as-firm"]) == (75.0, 100.0, "firm")
    assert band(["voting-rights-75-to-100-percent", "right-to-appoint-and-remove-directors"]) is None
    assert band([None]) is None


def L(rid, name, aliases=()):
    return Listing(record_id=rid, list="SDN", rule="", kind="entity", name=name, aliases=list(aliases))


def test_generic_names_are_not_matched():
    idx = name_index([L("1", "New Technologies LLC"), L("2", "Northern Star Ltd"), L("3", "Shreeji Gems Ltd")])
    assert "new technologies" not in idx and "northern star" not in idx
    assert "shreeji gems" in idx


def test_primary_name_beats_alias():
    idx = name_index([L("parent", "Bank Melli Iran", ["Melli Bank"]), L("sub", "Melli Bank PLC")])
    chosen = best_matches(idx["melli bank"])
    assert [l.record_id for l in chosen] == ["sub"]


def test_legal_forms_compare_in_one_spelling():
    from fiftyrule.normalize import legal_forms
    assert legal_forms("Huawei Technologies Co., Ltd.") == legal_forms("Huawei Technologies Company Limited")
    assert legal_forms("X L.L.C.") == legal_forms("X Limited Liability Company") == legal_forms("X OOO") == {"llc"}
    assert legal_forms("Y Sp. z o.o.") == {"spzoo"}
    # a free-zone LLC is still an LLC
    assert legal_forms("X FZ-LLC") == legal_forms("X FZLLC") == legal_forms("X LLC") == {"llc"}
    assert legal_forms("GEA AG").isdisjoint(legal_forms("GEA OOO"))
