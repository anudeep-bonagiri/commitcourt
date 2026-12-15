"""A sample case never lets the judge rule without a vote."""

from tests.helpers import court


def test_a_sample_case_is_cited_but_not_followed(shas):
    court("load")
    samples = [case["statute"] for case in court("cases") if case["source"] == "sample"]
    trial = court("try", shas["answer"])
    assert trial["phase"] == "voting", trial["error"]
    assert trial["decided_by"] is None
    cited = [c for c in trial["instructions"]["citations"] if c["kind"] == "statute"]
    assert cited[0]["label"] in samples, "the charge must be one a sample case was decided under"
