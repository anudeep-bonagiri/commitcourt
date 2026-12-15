"""The demo: the room convicts, the app dies, and the judge follows the room's case."""

from tests.helpers import court


def test_judge_rules_on_the_rooms_case_after_a_restart(shas):
    court("load")
    first = court("try", shas["skip_cart"], "5", "1")
    assert first["phase"] == "closed", first["error"]
    assert (first["decided_by"], first["ruling"]["verdict"]) == ("room", "GUILTY")
    assert first["ruling"]["status"] == "entered"

    # Another process: nothing is shared but the store. Another file, other words.
    second = court("try", shas["xfail_stock"])
    assert second["phase"] == "closed", second["error"]
    ruling = second["ruling"]
    assert (second["decided_by"], ruling["verdict"]) == ("precedent", "GUILTY")
    assert ruling["cites"] == [first["ruling"]["number"]]
    assert ruling["statute"] == first["ruling"]["statute"]
    assert ruling["decided_by"] == "precedent"
    assert first["ruling"]["name"] in second["instructions"]["text"]
    assert [step["type"] for step in second["path"]] == ["commit", "statute", "case"]
    assert second["path"][2]["label"] == first["ruling"]["name"]
    assert second["seconds"] > 0


def test_another_rule_still_needs_the_room(shas):
    trial = court("try", shas["secret"])
    assert trial["phase"] == "voting", trial["error"]
    assert trial["decided_by"] is None and trial["path"] == []
