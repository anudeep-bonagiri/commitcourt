"""The court's web API. See docs/api-contract.md."""

import logging
import threading
from contextlib import asynccontextmanager
from datetime import UTC, datetime
from typing import Annotated
from uuid import UUID

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, ConfigDict, Field

from court import cases, clerk, docket, guard, meaning, memory
from court.config import ROOT
from court.errors import CourtError
from court.trial import Courtroom, Tally, Trial

log = logging.getLogger("court")
room = Courtroom()
started_at = datetime.now(UTC).isoformat()


def _open_court() -> None:
    try:
        room.finish_pending()
        memory.recall("warm up", [cases.LAW], 1)  # loads the embedding model
        meaning.chart(memory.shown_graph())
    except Exception as error:
        log.error("The court did not open cleanly: %s", error)


@asynccontextmanager
async def lifespan(_: FastAPI):
    # Before the first request, so that no trial can start ahead of an unfinished verdict.
    log.warning("The court opens. Verdicts still to be entered: %d", room.expect_pending())
    threading.Thread(target=_open_court, daemon=True).start()
    yield


app = FastAPI(title="Commit Court", lifespan=lifespan)
guard.install(app, room)


class Body(BaseModel):
    model_config = ConfigDict(extra="forbid")


class ArraignBody(Body):
    sha: Annotated[str, Field(pattern=r"^[0-9a-f]{7,40}$")]


class VoteBody(Body):
    voter: UUID
    guilty: Annotated[bool, Field(strict=True)]


class CloseBody(Body):
    pass


CaseNumber = Annotated[int, Field(strict=True, ge=1, le=1_000_000)]


class ExpungeBody(Body):
    number: CaseNumber


class AppealBody(Body):
    number: CaseNumber
    reason: Annotated[str, Field(min_length=3, max_length=500)]


class ClerkBody(Body):
    question: Annotated[str, Field(min_length=3, max_length=500)]


@app.exception_handler(CourtError)
async def court_error(_: Request, error: CourtError) -> JSONResponse:
    return JSONResponse({"detail": str(error)}, status_code=error.status)


@app.exception_handler(RequestValidationError)
async def invalid_body(_: Request, error: RequestValidationError) -> JSONResponse:
    first = error.errors()[0]
    where = ".".join(str(part) for part in first["loc"][1:]) or "body"
    return JSONResponse({"detail": f"{where}: {first['msg']}"}, status_code=422)


@app.get("/api/state")
def state() -> dict:
    # The trial first: if it says a case was entered, the graph read after it has the case.
    trial = room.trial()
    view = memory.shown_graph()
    return {
        "officers": cases.officers(view),
        "trial": trial,
        "cases": room.all_cases(view),
        "started_at": started_at,
    }


@app.get("/api/docket")
def list_docket() -> dict:
    return {"commits": docket.commits()}


@app.post("/api/arraign", status_code=202)
def arraign(body: ArraignBody) -> Trial:
    return room.arraign(docket.find(body.sha))


@app.post("/api/vote")
def vote(body: VoteBody) -> dict[str, Tally]:
    return {"tally": room.vote(body.voter, body.guilty)}


@app.post("/api/close")
def close(_: CloseBody | None = None) -> Trial:
    return room.close()


@app.post("/api/appeal")
def appeal(body: AppealBody) -> cases.Case:
    return room.appeal(body.number, body.reason)


@app.post("/api/expunge")
def expunge(body: ExpungeBody) -> dict[str, int]:
    return {"expunged": room.expunge(body.number)}


@app.post("/api/clerk")
def ask_clerk(body: ClerkBody) -> clerk.Answer:
    return clerk.ask(body.question)


@app.get("/api/graph")
def graph() -> dict:
    view = memory.shown_graph()
    chart = meaning.chart(view)
    trial = room.trial()
    cited: list[str] = []
    if trial:
        cited = [step.id for step in trial.path]
        for speech in (trial.prosecution, trial.defense, trial.instructions):
            cited += [c.node_id for c in speech.citations if c.node_id] if speech else []
    return {
        "nodes": [
            {"id": i, "label": n["name"], "type": n["kind"].lower(), **chart["nodes"][i]}
            for i, n in view.nodes.items()
        ],
        "edges": [{"source": a, "target": b, "label": r} for a, r, b in view.links],
        "similar": chart["similar"],
        "highlight": [i for i in dict.fromkeys(cited) if i in view.nodes],
    }


# The UI is built in its own worktree and served when it is there.
if (ROOT / "web").is_dir():
    app.mount("/", StaticFiles(directory=ROOT / "web", html=True), name="web")
