"""Without recall there is no evidence, no statute and no precedent: the trial cannot be held."""

import pytest

from tests.helpers import court


def test_no_recall_no_trial(shas):
    court("load")
    assert court("try", shas["skip_cart"], "3", "0")["ruling"]["verdict"] == "GUILTY"
    trial = court("try", shas["xfail_stock"], COURT_RECALL="off")
    assert trial["phase"] == "failed"
    assert "memory returned no evidence" in trial["error"]
    assert trial["ruling"] is None and trial["prosecution"] is None
    assert court("cases", COURT_RECALL="off") == []
    # The same step with recall on is ruled on at once.
    assert court("try", shas["xfail_stock"])["decided_by"] == "precedent"


def test_no_recall_no_precedent_even_when_the_charge_is_ready(shas):
    """The stub model always convicts, so only the missing memory can stop this ruling."""
    found = court("precedent", shas["xfail_stock"])
    assert found == {"recall_on": True, "recall_off": False, "model_asked": False}


def test_loading_is_refused_so_that_no_link_is_cut(shas):
    with pytest.raises(AssertionError, match="Recall is off"):
        court("load", COURT_RECALL="off")
    assert court("try", shas["xfail_stock"])["decided_by"] == "precedent"
