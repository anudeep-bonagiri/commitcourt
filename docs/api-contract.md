# Commit Court API contract

JSON everywhere. Errors are `{"detail": "..."}` with a 4xx or 5xx status. One trial at a time.

## Shapes

```
Citation = {"kind": "statute"|"case"|"evidence", "label": str, "quote": str, "node_id": str|null}
Speech   = {"text": str, "citations": [Citation]}
Commit   = {"sha": str, "subject": str, "author": str, "date": str, "checkpoint_id": str|null}
Case     = {"number": int, "name": str, "title": str, "statute": str, "guilty": int, "not_guilty": int,
            "verdict": "GUILTY"|"NOT GUILTY", "holding": str, "sentence": str,
            "source": "sample"|"room", "status": "entering"|"entered"|"overruled"|"failed",
            "decided_by": "room"|"precedent", "cites": [case number]}
Trial    = {"id": str,
            "phase": "evidence"|"precedent_check"|"arguments"|"instructions"|"voting"|"ruling"|"closed"|"failed",
            "commit": Commit, "prosecution": Speech|null, "defense": Speech|null, "instructions": Speech|null,
            "tally": {"guilty": int, "not_guilty": int}, "ruling": Case|null,
            "decided_by": "room"|"precedent"|null, "path": [{"id": str, "label": str, "type": str}],
            "seconds": number|null,
            "issue": {"opened": bool, "url": str|null, "reason": str}|null, "error": str|null}
```

- `name` is "People v. checkpoint XXXX", where XXXX is the last four characters of the checkpoint id, or "People v. commit" and the short sha when there is no checkpoint. `title` is the commit's subject.
- `seconds` is the measured time from arraignment to ruling.
- `path` is read from the graph on a ruling by precedent: the new commit, the statute, the earlier case.
- A full trial goes evidence, precedent_check, arguments, instructions, voting, ruling, closed.
- A ruling by precedent goes evidence, precedent_check, ruling, closed. The judge's speech is in `instructions`.

## Endpoints

```
GET  /api/state    -> {"officers": [{"role","name","emoji"}], "trial": Trial|null, "cases": [Case], "started_at": str}
GET  /api/docket   -> {"commits": [Commit]}
POST /api/arraign  {"sha"}                         -> Trial (202; the phases then run in the background, poll /api/state every 2 s)
POST /api/vote     {"voter": uuid, "guilty": bool} -> {"tally"}   (one vote per voter, changeable until closed)
POST /api/close    {}                              -> Trial (the tally decides, a tie acquits)
GET  /api/graph    -> {"nodes": [{"id","label","type"}], "edges": [{"source","target","label"}], "highlight": [node id]}  (no LLM call)
POST /api/appeal   {"number", "reason"}            -> Case
POST /api/expunge  {"number"}                      -> {"expunged": int}
POST /api/clerk    {"question"}                    -> {"answer", "checkpoint_id", "sources": [str]}
```

- The docket reads the repo in `COURT_DOCKET_REPO`, or this repo when it is not set.
