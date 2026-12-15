"""Each counsel's private notes reach that counsel only."""

from court import cases
from tests.helpers import court


def test_notes_are_private(shas):
    court("load")
    assert court("try", shas["skip_cart"], "3", "0")["phase"] == "closed"
    notes = court("notes")
    assert len(notes["prosecution"]) == len(notes["defense"]) == 1
    assert "won" in notes["prosecution"][0] and "lost" in notes["defense"][0]
    private = {notes["prosecution"][0], notes["defense"][0]}
    assert not private & set(notes["open"]), "notes leak into the shared node sets"


def test_each_side_asks_only_for_its_own_notes():
    assert cases.NOTES["prosecution"] != cases.NOTES["defense"]
