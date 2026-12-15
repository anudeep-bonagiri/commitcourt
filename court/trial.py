"""One trial at a time: its phases, the votes and the ruling. No HTTP in here."""

import threading
import time
from typing import Literal
from uuid import UUID, uuid4

from pydantic import BaseModel

from court import cases, memory, precedent, sdk
from court.cases import Case
from court.docket import Commit
from court.errors import Conflict, CourtError, ModelUnavailable
from court.precedent import PathStep
from court.sdk import Charge, Speech

Phase = Literal[
    "evidence", "precedent_check", "arguments", "instructions", "voting", "ruling", "closed", "failed"
]  # fmt: skip
DONE = ("closed", "failed")


class Tally(BaseModel):
    guilty: int = 0
    not_guilty: int = 0


class Issue(BaseModel):
    opened: bool
    url: str | None = None
    reason: str


class Trial(BaseModel):
    id: str
    phase: Phase = "evidence"
    commit: Commit
    prosecution: Speech | None = None
    defense: Speech | None = None
    instructions: Speech | None = None
    tally: Tally = Tally()
    ruling: Case | None = None
    decided_by: Literal["room", "precedent"] | None = None
    path: list[PathStep] = []
    seconds: float | None = None
    issue: Issue | None = None
    error: str | None = None


def carry_out_sentence(trial: Trial) -> Issue | None:
    """The one call site for court/actions.py, after a guilty verdict was entered.

    That module is built on its own branch. Connect it here: it takes the ruling, the
    commit and the names of the cited cases, and returns opened, url and reason.
    """
    return None


class Courtroom:
    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._trial: Trial | None = None
        self._charge: Charge | None = None
        self._votes: dict[UUID, bool] = {}
        self._started = 0.0
        # Verdicts that are not in Cognee yet, so /api/state can say so.
        self._filing: dict[int, Case] = {}

    # --- Reading ---

    def trial(self) -> Trial | None:
        with self._lock:
            return self._trial.model_copy(deep=True) if self._trial else None

    def all_cases(self, view: memory.GraphView) -> list[Case]:
        """What the graph holds, then what is still being written. Never the other way round."""
        with self._lock:
            filing = dict(self._filing)
        entered = [case for case in cases.from_graph(view) if case.number not in filing]
        return sorted([*entered, *filing.values()], key=lambda case: case.number)

    # --- The trial ---

    def arraign(self, commit: Commit) -> Trial:
        with self._lock:
            if self._trial and self._trial.phase not in DONE:
                raise Conflict("A trial is already under way.")
            self._trial = Trial(id=str(uuid4()), commit=commit)
            self._charge, self._votes = None, {}
            self._started = time.monotonic()
            self._in_background(self._run_phases)
            return self.trial()

    def vote(self, voter: UUID, guilty: bool) -> Tally:
        with self._lock:
            if not self._trial or self._trial.phase != "voting":
                raise Conflict("The vote is not open.")
            self._votes[voter] = guilty
            yes = sum(self._votes.values())
            self._trial.tally = Tally(guilty=yes, not_guilty=len(self._votes) - yes)
            return self._trial.tally.model_copy()

    def close(self) -> Trial:
        """Close the vote. The tally decides, and a tie acquits."""
        with self._lock:
            if not self._trial or self._trial.phase != "voting":
                raise Conflict("The vote is not open.")
            self._trial.phase = "ruling"
            self._in_background(self._rule_on_vote)
            return self.trial()

    def _in_background(self, work) -> None:
        def run() -> None:
            try:
                work()
            except Exception as error:
                known = isinstance(error, CourtError)
                with self._lock:
                    self._trial.phase = "failed"
                    self._trial.error = (
                        str(error) if known else f"Internal error: {type(error).__name__}"
                    )

        threading.Thread(target=run, daemon=True).start()

    def _set(self, **changes) -> None:
        with self._lock:
            for name, value in changes.items():
                setattr(self._trial, name, value)

    def _run_phases(self) -> None:
        commit = sdk.arraign(self._trial.commit.sha)
        self._set(phase="precedent_check")
        charged = self._charge = sdk.charge(commit)
        ruling = precedent.check(commit, charged)
        if ruling:
            return self._rule_on_precedent(charged, ruling)
        self._set(phase="arguments")
        self._argue(commit, charged)
        self._set(phase="instructions")
        self._set(instructions=sdk.instruct(commit, charged))
        self._set(phase="voting")

    def _argue(self, commit: Commit, charged: Charge) -> None:
        """Both counsel prepare at the same time."""
        failed: list[Exception] = []

        def speak(side: sdk.Side) -> None:
            try:
                self._set(**{side: sdk.argue(side, commit, charged)})
            except Exception as error:
                failed.append(error)

        threads = [threading.Thread(target=speak, args=(s,)) for s in ("prosecution", "defense")]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join()
        if failed:
            raise failed[0]

    def _rule_on_precedent(self, charged: Charge, ruling: precedent.PrecedentRuling) -> None:
        case = self._new_case(
            charged,
            ruling.verdict,
            Tally(),
            sdk.Holding(holding=ruling.holding, sentence=ruling.sentence),
            cites=[ruling.cited.number],
        )
        self._set(
            phase="ruling", instructions=ruling.speech, path=ruling.path, decided_by="precedent"
        )
        self._file(case, charged, {})

    def _rule_on_vote(self) -> None:
        with self._lock:
            tally, charged = self._trial.tally.model_copy(), self._charge
            prosecution, defense = self._trial.prosecution, self._trial.defense
        verdict = "GUILTY" if tally.guilty > tally.not_guilty else "NOT GUILTY"
        try:
            holding = sdk.write_holding(charged, verdict, tally.guilty, tally.not_guilty)
        except ModelUnavailable:
            # The room has spoken. Its verdict is entered even when no one can phrase it.
            found = "broke" if verdict == "GUILTY" else "did not break"
            holding = sdk.Holding(
                holding=f"The room found that this commit {found} {charged.statute}.",
                sentence="Fix the commit." if verdict == "GUILTY" else "None.",
            )
        case = self._new_case(charged, verdict, tally, holding, cites=[])
        self._set(decided_by="room")
        self._file(case, charged, sdk.notes_for(case, prosecution, defense))

    def _new_case(self, charged, verdict, tally, holding, cites) -> Case:
        commit = self._trial.commit
        return Case(
            number=cases.next_number(),
            name=cases.case_name(commit),
            title=commit.subject,
            statute=charged.statute,
            guilty=tally.guilty,
            not_guilty=tally.not_guilty,
            verdict=verdict,
            holding=holding.holding,
            sentence=holding.sentence,
            source="room",
            status="entering",
            decided_by="precedent" if cites else "room",
            cites=cites,
        )

    def _file(self, case: Case, charged: Charge, notes: dict[str, str]) -> None:
        """Show the ruling as "entering", write it, and only then call it entered."""
        with self._lock:
            self._filing[case.number] = case
            commit = self._trial.commit
            self._set(ruling=case, seconds=round(time.monotonic() - self._started, 1))
        try:
            cases.file_verdict(case, commit, charged.facts, notes)
            cases.get(case.number)  # read it back before saying it is there
        except Exception:
            failed = case.model_copy(update={"status": "failed"})
            with self._lock:
                self._filing[case.number] = failed
                self._set(ruling=failed)
            raise
        entered = case.model_copy(update={"status": "entered"})
        with self._lock:
            del self._filing[case.number]
            self._set(ruling=entered, phase="closed")
        if entered.verdict == "GUILTY":
            self._set(issue=carry_out_sentence(self.trial()))

    def finish_pending(self) -> None:
        """Enter what an earlier run was still writing. Until then it shows as entering."""
        waiting = cases.pending()
        with self._lock:
            self._filing.update({case.number: case for case in waiting})
        try:
            cases.finish_pending()
        except CourtError:
            with self._lock:
                for case in waiting:
                    self._filing[case.number] = case.model_copy(update={"status": "failed"})
            raise
        with self._lock:
            for case in waiting:
                self._filing.pop(case.number, None)

    # --- After the trial ---

    def _check_settled(self, number: int) -> None:
        with self._lock:
            if number in self._filing:
                raise Conflict("That verdict is still being entered.")

    def appeal(self, number: int, reason: str) -> Case:
        self._check_settled(number)
        case = sdk.appeal(number, reason)
        with self._lock:
            if self._trial and self._trial.ruling and self._trial.ruling.number == number:
                self._trial.ruling = case
        return case

    def expunge(self, number: int) -> int:
        self._check_settled(number)
        return sdk.expunge(number)
