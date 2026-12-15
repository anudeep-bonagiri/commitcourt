# CLAUDE.md: Commit Court (read this first)

## What we're building
Commit Court puts a commit on trial. A prosecutor agent and a defense agent argue over the commit, using its **Entire checkpoint** (the prompt and the agent session behind it) and its diff as evidence. The room (the audience) votes guilty or not guilty when a rule has no case yet. Once the room has decided, the judge applies that case to later commits without a new vote, and must cite it. Every verdict is entered into a **Cognee knowledge graph** as precedent, so it survives a restart.
Demo moment: the room convicts a commit that skips a test, we kill and restart the app, and a new commit in another file marks a failing test as expected to fail. The judge finds the rule, follows the link in the graph to the room's case, and rules guilty without a new vote, citing "People v. checkpoint XXXX".
Pitch: one human decision, reused on every later commit that breaks the same rule.
Hackathon: Agentic AI Hackathon 2.0 SF, Track 4 (AI Code Review and Governance). **Submission deadline: 4:30 PM PT, Dec 15, 2026.**

## Cognee operation = court procedure
- `remember` = a verdict is entered as precedent (and evidence is entered at arraignment), with `cognee.add` and our own pipeline
- `recall` = counsel argue and the judge cites
- `improve` = an appeal overturns a precedent. It is one request with a reason, not a vote: negative session feedback, then `cognee.improve`, then an `overrules` link. The judge obeys the link. Recall does not sort by the lowered weight
- `forget` = a record is expunged

## Hard rules (break any and we're disqualified)
1. At least 2 distinct sources loaded into Cognee: `data/court_rules.md` and `data/case_law.md` (the checkpoints are a third).
2. Every argument, citation and instruction comes from a runtime Cognee recall. **No statute text, verdict, precedent, case number or checkpoint ID in code or prompts.** The exceptions are invented: `web/mock.js` for the example trial, and the tests. Prompts describe roles and output format only.
3. Memory survives a fresh start (kill the server, restart, the judge still cites the room's case).
4. Built with Entire: commit small and often so each commit gets its own checkpoint.
5. Memory is load-bearing: with recall switched off there is no evidence and no statute, so a trial stops (`tests/test_cognee_off.py`).

The room makes the law, the judge applies it:
- With no room case in force under the rule, the full trial runs and the tally decides. A tie acquits.
- With one, the judge rules at once and must cite it, or acquits with reasons. Only a case the room itself voted on counts: never a sample, an overruled or expunged case, or the judge's own earlier ruling. `court/precedent.py` checks this in the graph, not the model.
- An acquittal is no authority for a conviction: then the full trial runs.

## The judge
The Honorable Justice Jensen, an affectionate parody of a chip-company chief executive: leather jacket over the robe, a glowing graphics card as the gavel. Warm, confident, keynote cadence, at most one joke per speech; the rule, the case and the vote always stated plainly. First name only: no surname, company, logo or real quote, nothing presented as fact about a real person, no jokes about ethnicity, accent, health or crime. The name comes from `data/court_rules.md`, the manner from the role prompt in `court/prompts.py`. The court screen and the README say: "Justice Jensen is a parody. The lines are written by AI. Not affiliated with or endorsed by anyone."

## Judging rubric
Official statement: `docs/official-problem-statement.pdf`.

| Criterion | Weight | What judges look for |
|---|---|---|
| Depth of Cognee integration | 25% | Load-bearing graph memory, recalled at runtime, persistent across sessions |
| Technical execution | 25% | Working demo, clean architecture, sensible error handling |
| Real-world impact | 20% | A real bottleneck, a clear user, measurable time saved |
| Use of Entire | 15% | A decision story from a real checkpoint (tried, learned, changed); extra for giving it to the app or using a Trail |
| Demo and storytelling | 10% | Clear before-and-after, visible memory, tight live demo |
| Security | 5% | No vulnerabilities (Snyk) |

## Architecture
- Python 3.12, Cognee 1.6.13. The venv is `.venv`. Cognee reads the LLM key from an env file outside the repo (`COURT_ENV_FILE`, else `../.env`, else `../../.env`). Never read, print or commit keys.
- `court/config.py`: settings; must run before cognee is imported.
- `court/memory.py`: thin wrapper over Cognee. One event loop thread owns every Cognee call. One dataset `court`, one graph, scoped by node set. An entry is a text plus the typed nodes and links it states, written by a Cognee pipeline without an LLM.
- `court/ontology.py` + `data/court_ontology.owl`: every node kind and link is checked against the ontology before it is written.
- `court/cases.py`: loads the two sources and the checkpoint files, writes and reads cases, and keeps `register.json` in the store: the last case number, and verdicts still being written, so a crash during the write cannot lose one.
- `court/sdk.py`: one function per step: `arraign`, `charge`, `argue`, `instruct`, `write_holding`, `appeal`, `expunge`.
- `court/precedent.py`: the ruling by precedent and its checks.
- `court/trial.py`: the trial's phases and votes, and the one call site for `court/actions.py` (`carry_out_sentence`).
- `court/model.py`, `court/prompts.py`: one structured LLM call; the role prompts.
- `court/budget.py`: the ledger of paid calls and the spending limits.
- `court/meaning.py`: where each item sits on the memory map, from the local embedding model. No paid call.
- `court/docket.py`: the commits of `COURT_DOCKET_REPO`, or of this repo, and their Entire checkpoints. Plain `git` and `entire` CLI, no LLM.
- `court/clerk.py`: the court explains its own development from checkpoints in Cognee.
- `court/actions.py`: opens a GitHub issue after a guilty verdict was entered, when `COURT_ACTIONS=1` and `COURT_REPO` are set.
- `court/guard.py`: who may do what, and how often. A middleware in front of the API.
- `court/mcp_server.py`: a read-only MCP server over the court's memory (`docs/MCP.md`).
- `server.py`: FastAPI app implementing `docs/api-contract.md` on port 8100, serving `web/` at `/` when the folder exists.
- The store is `COURT_STORE` or `.cognee_store/`. It is single-writer: one process at a time.

## Node sets (dataset `court`)
| Node set | Holds | Who recalls over it |
|---|---|---|
| `law` | `data/court_rules.md` | prosecution, defense, judge |
| `precedent` | `data/case_law.md`, every verdict and every appeal | prosecution, defense, judge |
| `evidence` | checkpoint prompt and diff per arraigned commit (also in its own `evidence_<sha>` set) | prosecution, defense, judge |
| `development` | `data/checkpoint_*.md` | clerk |
| `officers` | the cast | nobody (read from the graph) |
| `notes_prosecution` | the prosecution's private notes on what won or lost the room | prosecution only |
| `notes_defense` | the defense's private notes | defense only |
| `room_verdicts` | marker on everything the room wrote at runtime; no recall is scoped to it | nobody |

## A trial
evidence (docket builds it, Cognee stores it) → precedent_check (one call picks the statute; the graph is searched for a room case under it; if one is in force, one call applies it and the trial goes straight to ruling) → arguments (one scoped recall and one structured call per counsel, in parallel) → instructions (the judge recalls the cases under the statute and cites them) → voting → ruling (the tally decides; one structured call writes the holding and sentence) → closed, once the record is read back from Cognee.

## Don'ts
- Don't hard-code statutes, verdicts, precedents, case numbers or checkpoint IDs in code or prompts.
- No `shell=True`, no `eval`, no string-built commands. Validate every request body.
- LLM calls are metered: keep live ones few. Loading, recall and the tests make none; the tests use a stub model and say so.
