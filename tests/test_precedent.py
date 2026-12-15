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


def test_an_overruled_case_is_not_followed(shas):
    room_case = next(c for c in court("cases") if c["decided_by"] == "room" and c["cites"] == []
                     and c["source"] == "room")  # fmt: skip
    before = court("weight", str(room_case["number"]))
    assert court("appeal", str(room_case["number"]))["status"] == "overruled"
    assert court("weight", str(room_case["number"])) < before  # cognee.improve did this
    trial = court("try", shas["xfail_stock"])
    assert trial["phase"] == "voting", trial["error"]
    cited = [c["quote"] for c in trial["instructions"]["citations"] if c["kind"] == "case"]
    assert cited, "the judge still cites the overruled case"


def test_an_expunged_case_is_not_followed(shas):
    court("try", shas["skip_cart"], "4", "0")
    again = court("try", shas["xfail_stock"])
    assert again["decided_by"] == "precedent", again["error"]
    number = again["ruling"]["cites"][0]
    assert court("expunge", str(number)) == number
    assert number not in [case["number"] for case in court("cases")]
    # The judge's own earlier ruling under the rule is still there and is not enough.
    assert court("try", shas["xfail_stock"])["phase"] == "voting"


def test_an_acquittal_does_not_convict(shas):
    acquitted = court("try", shas["skip_cart"], "2", "2")
    assert acquitted["ruling"]["verdict"] == "NOT GUILTY", "a tie acquits"
    assert court("try", shas["xfail_stock"])["phase"] == "voting"
