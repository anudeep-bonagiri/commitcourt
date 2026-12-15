# Handoff — Commit Court backend build

**Status:** Step 1 of 11 complete · **Last updated:** 2026-12-15
**Repo / branch:** `commit-court/commit-court` · `main` (not pushed)
**Next up:** Step 2 — `court/memory.py`, `court/docket.py`, `court/sdk.py`

## Phases
| # | Phase | Status |
|---|-------|--------|
| 1 | Project docs, Makefile, the two data sources, the ontology | ✅ done |
| 2 | Memory wrapper, ontology module, docket, SDK | 🔜 next |
| 3 | `server.py` to the contract, `scripts/demo_cli.py` | pending |
| 4 | Test harness, persistence test, the approved billed run | pending |
| 5 | Cognee-off, isolation and server tests | pending |
| 6 | Expunge (`forget`) and reset | pending |
| 7 | The clerk and `/api/clerk` | pending |
| 8 | Actions (GitHub issue on a guilty verdict) | pending |
| 9 | Appeal (`improve`) | pending |
| 10 | MCP server | pending |
| 11 | README | pending |

## Step 1 — Docs, data, ontology (2026-12-15)
**Done:** `CLAUDE.md`, `judge.md` (Track 4, boxes unticked), `Makefile` (port 8100), `requirements.txt`, `data/court_rules.md` (seven statutes, procedure, officers), `data/case_law.md` (sample cases 1 to 3), `data/court_ontology.owl`.
**Files touched:** those seven files.
**Verified by:** nothing run yet; the ontology is parsed in step 2.
**Decisions:**
- Sample cases are written in the same sentence shape as a room verdict ("Case N. The Court v. ... Charged under ... The room voted X guilty to Y not guilty. Verdict: ... Holding: ... Sentence: ..."), so one parser reads sample and room cases back out of Cognee's stored records.
- The rule that the judge must cite the room's most recent case, by number and vote, is a procedure rule in `data/court_rules.md`. It reaches the judge through recall, not through the prompt.
- The cast (name and emoji) is the "Officers of the court" section of `data/court_rules.md`.
**Gotchas:** The ontology's `rdfs:comment` texts are prompt text: editing one changes extraction.
**Open / blocked:** nothing.
