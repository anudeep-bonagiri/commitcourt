# judge.md: how Commit Court gets judged

Everything the hackathon asks for, in one place, with what Commit Court has to show for each item.
Source of truth: [`docs/official-problem-statement.pdf`](docs/official-problem-statement.pdf). If this file and the PDF disagree, the PDF wins.

**How to use it.** Walk it top to bottom before submitting. Section 1 is pass/fail, so one miss means no judging at all. Section 2 is where the points are. A coding agent can be asked to "judge the repo against judge.md": the procedure is in section 8. Tick a box only after the proof in its row has actually been run.

## 0. Event facts

- **Event:** Agentic AI Hackathon 2.0, Tuesday Dec 15, 2026, AWS Builder Loft, 525 Market St, San Francisco.
- **Theme:** Agents With Memory, Powered by Cognee and Entire.
- **Our track:** 4, AI Code Review and Governance. Bottleneck: "reviewers can't see why AI-written code was written, so risky changes slip through." Build: "a graph of past incidents, review comments, standards and decisions the reviewer agent checks against." Entire: "use `entire checkpoint explain`, Trails and review agents as the input the reviewer reasons over."
- **Problem statement in one line:** pick one task that gets easier when the agent remembers something from last time, give it two small sources, recall with Cognee, and in the demo start fresh and show one answer or action that depends on what it learned earlier.

## 1. Mandatory requirements (all five, or no judging)

| # | Requirement (from the PDF) | What Commit Court shows | Proof to run | Done |
|---|---|---|---|---|
| 1 | **Two small sources in Cognee.** At least two distinct sources, small, sample data. | `data/court_rules.md` (the statutes) and `data/case_law.md` (sample past rulings), in the node sets `law` and `precedent`. Each trial's Entire checkpoint is a third. | `make load` prints both file names; `/api/graph` has statute and case nodes. | [ ] |
| 2 | **Runtime recall.** The agent calls Cognee while it runs. Pre-computed, hard-coded answers do not count. | Every charge, argument, instruction and precedent ruling is a scoped `cognee.recall` followed by one structured call whose only law is what was recalled. | Grep `court/`, `server.py` and `scripts/` for a statute, a verdict, a case number or a checkpoint ID: there must be none. | [ ] |
| 3 | **Memory across a fresh start.** Restart the app and show an answer or action that depends on earlier learning. | The room convicts a commit, the server is killed and restarted, and the judge convicts the next commit that breaks the same rule without a new vote, citing the room's case by its name and its vote. | `tests/test_precedent.py` and `tests/test_persistence.py`, then the same thing live. | [ ] |
| 4 | **Built with Entire, with one decision checkpoint.** `entire enable` before the first coding-agent change, checkpoints pushed with the code. | Every commit carries an `Entire-Checkpoint` trailer; the docket lists them. One real decision with its checkpoint ID written down in the handoff. | `entire status`, `entire checkpoint list`, `entire checkpoint explain <id>`. | [ ] |
| 5 | **Load-bearing integration.** If the app works the same with Cognee removed, it is disqualified. | With recall off, the court has no evidence, statute or case, and the trial cannot be held. | `tests/test_cognee_off.py`. | [ ] |

## 2. Judging criteria (the score)

| Criterion | Weight | What judges look for | Commit Court's evidence | Where we are weak |
|---|---|---|---|---|
| Depth of Cognee integration | 25% | Graph memory that is load-bearing, recalled at runtime, persistent across sessions. | All four operations are court procedure: remember (a verdict is entered), recall (counsel argue, the judge cites), improve (an appeal), forget (expungement). Each counsel has a private notes node set on the shared graph. | Cases, statutes and their links are written as typed nodes by our own Cognee pipeline, not extracted by a model. Be ready to explain why: the judge rules on those links, so they must be exact. |
| Technical execution | 25% | A working demo, clean architecture, sensible error handling. | Small SDK (`court/sdk.py`), FastAPI backend to a written contract, structured outputs, cognify in the background, a failed phase is a clear `detail`. | A full trial is four or five metered calls in a row. |
| Real-world impact | 20% | A real bottleneck solved, a clear user, **measurable time saved**. | User: a team reviewing AI-written commits. One human decision is reused on every later commit that breaks the same rule, with the rule, the case and the checkpoint shown. | `seconds` on each trial measures arraignment to ruling, so a room trial and a precedent ruling can be compared. No live figure is recorded yet. |
| Use of Entire | 15% | A clear decision story from a real checkpoint. Extra credit for giving the checkpoint to the app or using a Trail. | The checkpoint is the evidence in every trial (`entire checkpoint explain`), and the clerk answers how the court was built from a checkpoint in Cognee. | Needs a decision worth telling. Note the checkpoint ID the moment a real decision happens. |
| Demo and storytelling | 10% | A clear before-and-after, visible memory, a tight live demo. | Before: no room case, so the room must vote. After a restart: the judge follows the room's case alone. | Slow calls on stage. Pre-load the store and arraign a commit whose evidence is already stored. |
| Security | 5% | Code free of vulnerabilities (Snyk). | Subprocess calls are argument lists with a timeout, request bodies are validated, evidence is fenced in prompts. | Scan not run yet. |

## 3. Bonus criteria (extra points)

| Bonus | What it asks | Commit Court | Done |
|---|---|---|---|
| App explains its own development | Checkpoint excerpt plus its ID loaded into Cognee, so the app answers a question about how it was built. | The clerk (`court/clerk.py`, `POST /api/clerk`). | [ ] |
| Memory that learns | `improve` or a feedback loop makes the graph better during the demo. | An appeal: the room overturns a precedent (`POST /api/appeal`). | [ ] |
| Cognee MCP server | The agent reads and writes memory through an MCP server. | `court/mcp_server.py`, our own MCP server over the court's Cognee graph, registered in `.mcp.json`. | [ ] |
| Ontology grounding | A domain ontology so the graph uses our entities and relations. | `data/court_ontology.owl` checks every node kind and link before it is written. | [ ] |
| Multi-agent shared memory | Two or more agents on one graph, isolated where it matters. | Prosecutor, defense and judge share one graph; each counsel's notes are private (`tests/test_isolation.py`). | [ ] |
| Agent actions, not just answers | The agent takes real actions based on what it recalls. | A guilty verdict opens a GitHub issue citing the statute, the precedents and the checkpoint (`court/actions.py`, `COURT_ACTIONS=1`). | [ ] |
| Entire Trails and review agents | Open a Trail with review agents configured and act on at least one finding. | Not planned. | [ ] |
| Visible memory | The UI shows the graph or the memory behind an answer. | `/api/graph` with the cited nodes highlighted, and citations under every argument. | [ ] |
| Secure the app | Scan with Snyk and fix what it finds. | Planned. | [ ] |

## 4. What to submit by 4:30 PM PST

- [ ] **Working prototype:** a live URL or a local demo ready to present.
- [ ] **Source code:** public GitHub repo, mirrored on Entire, checkpoints pushed, sample data only.
- [ ] **Project summary:** the problem solved, the track, the data sources and Cognee datasets, how the agent uses memory at runtime, how we used Entire, and which bonus criteria we implemented.
- [ ] **Checkpoint highlight:** the ID of the decision checkpoint from the demo.
- [ ] **Pitch deck or demo video:** optional.

## 5. The demo, checked against what judges want to see

1. **Before.** Arraign a commit that skips a test. No room case exists under the rule, so the judge may not rule alone.
2. **The trial.** Prosecution and defense argue from the checkpoint and the statutes. The room votes on their phones.
3. **The verdict.** The tally decides. The ruling is entered into Cognee as a new case.
4. **Fresh start.** Kill the server on screen and restart it.
5. **After.** Arraign a commit that skips a test in another file. Justice Jensen rules without a vote and cites the room's case. The graph lights up the path: commit, statute, case.
6. **Entire.** Open the decision checkpoint, then ask the clerk how the court was built.

## 6. Schedule (PST)

| Time | What happens |
|---|---|
| **4:30 PM** | **Submission deadline** |
| 4:45 PM | Judging rounds at team tables |
| 6:00 PM | Top 5 finalist demos on stage |

## 7. Rules that are easy to forget

- **Checkpoint into Cognee:** save the excerpt as `data/checkpoint_<id>.md` with the checkpoint ID on the first line, then rerun the load step.
- **Commit small and often.** Each commit of tracked agent work gets its own checkpoint.
- **The repo is public and checkpoints include prompts and transcripts.** Sample data only. Never commit `.env`.

## 8. Procedure for an agent asked to judge this repo

1. Read this file and the PDF. Do not score from memory.
2. For each row in section 1, run the proof and record pass or fail with the command output. Any fail means "not eligible".
3. For each row in section 2, give a score from 0 to 10 with one sentence of evidence, then multiply by the weight.
4. List each bonus in section 3 as shown, partly shown or absent.
5. Check off section 4.
6. Finish with the three changes that would add the most points in the time left.

Score only what was observed running. Planned work counts as zero.
