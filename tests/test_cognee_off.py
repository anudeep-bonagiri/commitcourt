"""Without recall there is no evidence, no statute and no precedent: the trial cannot be held."""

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
