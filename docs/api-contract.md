# Commit Court API contract

JSON everywhere. Errors are `{"detail": "..."}` with a 4xx or 5xx status. One trial at a time.

## Shapes

```
Citation = {"kind": "statute"|"case"|"evidence", "label": str, "quote": str, "node_id": str|null}
Speech   = {"text": str, "citations": [Citation], "model": str|null}
Commit   = {"sha": str, "subject": str, "author": str, "date": str, "checkpoint_id": str|null}
Case     = {"number": int, "name": str, "title": str, "statute": str, "guilty": int, "not_guilty": int,
            "verdict": "GUILTY"|"NOT GUILTY", "holding": str, "sentence": str,
            "source": "sample"|"room", "status": "entering"|"entered"|"overruled"|"failed",
            "decided_by": "room"|"precedent", "cites": [case number],
            "issue": Issue|null}
Issue    = {"opened": bool, "url": str|null, "reason": str}
Trial    = {"id": str,
            "phase": "evidence"|"precedent_check"|"arguments"|"instructions"|"voting"|"ruling"|"closed"|"failed",
            "commit": Commit, "prosecution": Speech|null, "defense": Speech|null, "instructions": Speech|null,
            "tally": {"guilty": int, "not_guilty": int}, "ruling": Case|null,
            "decided_by": "room"|"precedent"|null, "path": [{"id": str, "label": str, "type": str}],
            "seconds": number|null,
            "issue": Issue|null, "error": str|null}
Item     = {"id": str, "label": str, "type": str, "x": number, "y": number, "z": number, "words": int, "text": str}
```

- `name` is "People v. checkpoint XXXX", where XXXX is the last four characters of the checkpoint id, or "People v. commit" and the short sha when there is no checkpoint. `title` is the commit's subject.
- `model` names the model that wrote that speech, also when a fallback wrote it. It is null on a ruling by precedent, where it is not recorded.
- `seconds` is the measured time from arraignment to ruling.
- `issue` is what became of a guilty sentence: the GitHub issue, or the reason there is none. It is null at first and arrives a little after `closed`, because GitHub never delays a ruling. `url` is also set when the case already had an issue. No issue is opened unless `COURT_ACTIONS=1` and `COURT_REPO` is set to owner/name.
- `path` is read from the graph on a ruling by precedent: the new commit, the statute, the earlier case.
- A full trial goes evidence, precedent_check, arguments, instructions, voting, ruling, closed.
- A ruling by precedent goes evidence, precedent_check, ruling, closed. The judge's speech is in `instructions`.
- `x`, `y`, `z` are in -1..1 and come from meaning: the item's remembered text, embedded by the local model and reduced with PCA. Items about similar things sit near each other.
- `words` counts the words remembered for the item and `text` is the first 240 characters, with anything shaped like a secret removed. An item with no text of its own, or whose text is a counsel's private note, shows its name instead.
- `similar` holds the closest pairs by cosine similarity that no edge links: at most 12, each scoring 0.6 or more. They are inferred. `edges` are facts.

## Endpoints

```
GET  /api/state    -> {"officers": [{"role","name","emoji"}], "trial": Trial|null, "cases": [Case], "started_at": str}
GET  /api/docket   -> {"commits": [Commit]}
POST /api/arraign  {"sha"}                         -> Trial (202; the phases then run in the background, poll /api/state every 2 s)
POST /api/vote     {"voter": uuid, "guilty": bool} -> {"tally"}   (one vote per voter, changeable until closed)
POST /api/close    {}                              -> Trial (the tally decides, a tie acquits; 409 when nobody voted)
GET  /api/graph    -> {"nodes": [Item], "edges": [{"source","target","label"}], "similar": [{"source","target","score"}], "highlight": [node id]}  (no LLM call)
POST /api/appeal   {"number", "reason"}            -> Case
POST /api/expunge  {"number"}                      -> {"expunged": int}
POST /api/clerk    {"question"}                    -> {"answer", "checkpoint_id", "sources": [str]}
```

- The docket reads the repo in `COURT_DOCKET_REPO`, or this repo when it is not set.
