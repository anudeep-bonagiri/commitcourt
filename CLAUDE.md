# CLAUDE.md: Commit Court (read this first)

## What we're building
Commit Court puts a commit on trial. A prosecutor agent and a defense agent argue over the commit, using its **Entire checkpoint** (the prompt and the agent session behind it) and its diff as evidence. The room (the audience) votes guilty or not guilty. Every verdict is entered into a **Cognee knowledge graph** as precedent, so it survives a restart.
Demo moment: the room convicts a commit, we restart the app, and at the next trial the judge cites the case the room decided earlier, by its number and its vote.
Pitch: code review where every finding comes with the rule and the precedent behind it.
Hackathon: Agentic AI Hackathon 2.0 SF, Track 4 (AI Code Review and Governance). **Submission deadline: 4:30 PM PT, Dec 15, 2026.**

## Cognee operation = court procedure
- `remember` = a verdict is entered as precedent (and evidence is entered at arraignment)
- `recall` = counsel argue and the judge cites
- `improve` = an appeal: the room overturns a precedent (negative session feedback, then `cognee.improve`)
- `forget` = a record is expunged

## Hard rules (break any and we're disqualified)
1. At least 2 distinct sources loaded into Cognee: `data/court_rules.md` and `data/case_law.md` (the checkpoints are a third).
2. Every argument, citation and instruction comes from a runtime Cognee recall. **No statute text, verdict, precedent, case number or checkpoint ID in code or prompts.** Prompts describe roles and output format only.
3. Memory survives a fresh start (kill the server, restart, the judge still cites the room's case).
4. Built with Entire: commit small and often so each commit gets its own checkpoint.
5. Memory is load-bearing: with recall switched off, counsel and the judge have nothing to cite (`tests/test_cognee_off.py`).

The model never decides guilt. The verdict is the room's tally; a tie acquits.

## Judging rubric
Full scorecard, bonus list and submission checklist: `judge.md`. Official statement: `docs/official-problem-statement.pdf`.

| Criterion | Weight | What judges look for |
|---|---|---|
| Depth of Cognee integration | 25% | Load-bearing graph memory, recalled at runtime, persistent across sessions |
| Technical execution | 25% | Working demo, clean architecture, sensible error handling |
| Real-world impact | 20% | A real bottleneck, a clear user, measurable time saved |
| Use of Entire | 15% | A decision story from a real checkpoint (tried, learned, changed); extra for giving it to the app or using a Trail |
| Demo and storytelling | 10% | Clear before-and-after, visible memory, tight live demo |
| Security | 5% | No vulnerabilities (Snyk) |

## Architecture
- Python 3.12, Cognee 1.6.13. The venv is `../.venv`. Cognee reads the LLM key from an env file outside the repo (`COURT_ENV_FILE`, else `../.env`, else `../../.env`). Never read, print or commit keys.
- `court/memory.py`: thin wrapper over Cognee. One event loop thread owns every Cognee call. One dataset `court`, one graph, scoped by node set.
- `court/sdk.py`: the public SDK: `arraign`, `argue`, `instruct`, `enter_verdict`, `expunge`, `appeal`, and the Pydantic models (`Argument`, `Instructions`, `Ruling`).
- `court/ontology.py` + `data/court_ontology.owl`: the ontology grounds every cognify and is rendered into the extraction prompt.
- `court/docket.py`: this repo's commits and their Entire checkpoints. Plain `git` and `entire` CLI, no LLM.
- `court/clerk.py`: the court explains its own development from checkpoints in Cognee.
- `court/actions.py`: the sentence: a real GitHub issue on a guilty verdict (only when `COURT_ACTIONS=1`).
- `court/mcp_server.py`: MCP server over the court's memory.
- `server.py`: FastAPI app implementing `../api-contract.md` on port 8100, serving `web/` at `/` when the folder exists.
- The store is `COURT_STORE` or `.cognee_store/`. It is single-writer: one process at a time.

## Node sets (dataset `court`)
| Node set | Holds | Who recalls over it |
|---|---|---|
| `law` | `data/court_rules.md` | prosecution, defense, judge |
| `precedent` | `data/case_law.md` and every verdict of the room | prosecution, defense, judge |
| `evidence` | checkpoint excerpt and diff summary per arraigned commit, `data/checkpoint_*.md` | prosecution, defense, judge, clerk |
| `notes_prosecution` | the prosecution's private notes on what won or lost the room | prosecution only |
| `notes_defense` | the defense's private notes | defense only |
| `room_verdicts` | marker on everything the room wrote at runtime; no recall is scoped to it | nobody (expunge and reset forget by it) |

## A trial
evidence (docket builds it, Cognee stores it) → arguments (one scoped recall and one structured call per counsel) → instructions (the judge recalls the closest cases and cites them) → voting → ruling (the tally decides; one structured call writes the holding and sentence; the record goes into Cognee in the background).

## Don'ts
- Don't hard-code statutes, verdicts, precedents, case numbers or checkpoint IDs in code or prompts.
- No `shell=True`, no `eval`, no string-built commands. Validate every request body.
- Every Cognee load, cognify, recall and LLM call is metered. Ask before running one.
- Don't touch `web/`: it is built in another worktree.
