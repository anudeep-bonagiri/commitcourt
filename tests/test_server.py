"""The HTTP API, with the STUB model, in this process."""

import time
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient


@pytest.fixture(scope="module")
def client(shas):
    from court import cases, model
    from tests import stub_model

    real = model._complete
    stub_model.install()
    import server

    cases.load()
    with TestClient(server.app) as client:
        yield client
    model._complete = real


def wait_for(client, *phases):
    for _ in range(300):
        trial = client.get("/api/state").json()["trial"]
        if trial["phase"] in phases:
            return trial
        time.sleep(0.1)
    raise AssertionError(trial)


def test_docket_and_first_state(client, shas):
    commits = client.get("/api/docket").json()["commits"]
    assert {commit["sha"] for commit in commits} == set(shas.values())
    state = client.get("/api/state").json()
    assert state["trial"] is None and len(state["officers"]) == 4
    assert {case["source"] for case in state["cases"]} == {"sample"}


@pytest.mark.parametrize(
    ("path", "body"),
    [
        ("arraign", {"sha": "--output=/tmp/x"}),
        ("arraign", {}),
        ("vote", {"voter": "me", "guilty": True}),
        ("vote", {"voter": str(uuid4()), "guilty": "yes"}),
        ("expunge", {"number": -1}),
        ("appeal", {"number": 1, "reason": ""}),
        ("clerk", {"question": "x" * 501}),
    ],
)
def test_bad_bodies_are_refused(client, path, body):
    answer = client.post(f"/api/{path}", json=body)
    assert answer.status_code == 422 and isinstance(answer.json()["detail"], str)


def test_unknown_things_are_not_found(client):
    assert client.post("/api/arraign", json={"sha": "0" * 40}).status_code == 404
    assert client.post("/api/expunge", json={"number": 999}).status_code == 404
    assert client.post("/api/close", json={}).status_code == 409


def test_a_full_trial(client, shas):
    answer = client.post("/api/arraign", json={"sha": shas["skip_cart"]})
    assert answer.status_code == 202
    assert client.post("/api/arraign", json={"sha": shas["secret"]}).status_code == 409
    trial = wait_for(client, "voting", "failed")
    assert trial["phase"] == "voting", trial["error"]
    voter = str(uuid4())
    client.post("/api/vote", json={"voter": voter, "guilty": False})
    tally = client.post("/api/vote", json={"voter": voter, "guilty": True}).json()["tally"]
    assert tally == {"guilty": 1, "not_guilty": 0}, "one vote per voter, and it can change"
    assert client.post("/api/close", json={}).json()["phase"] == "ruling"
    trial = wait_for(client, "closed", "failed")
    assert trial["ruling"]["status"] == "entered", trial["error"]
    graph = client.get("/api/graph").json()
    ids = {node["id"] for node in graph["nodes"]}
    assert graph["highlight"] and set(graph["highlight"]) <= ids
    assert all({edge["source"], edge["target"]} <= ids for edge in graph["edges"])
    number = trial["ruling"]["number"]
    appealed = client.post("/api/appeal", json={"number": number, "reason": "A new reason"})
    assert appealed.json()["status"] == "overruled", appealed.text
    assert client.post("/api/expunge", json={"number": number}).json() == {"expunged": number}
