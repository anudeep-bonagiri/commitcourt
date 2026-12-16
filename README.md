# Commit Court

Commit Court puts a commit on trial. Two AI lawyers argue over it, and the people in the room vote guilty or not guilty.
Cognee remembers the verdict. The next commit that breaks the same rule gets a ruling from the AI judge with no new vote, and the judge must cite the room's case.
Live: https://commit-court.vercel.app. It is for teams that review AI-written code and keep having the same argument: decide once, then reuse the decision.

Built by Anudeep Bonagiri and Shrithik ([shrithik2007](https://github.com/shrithik2007)) at the Agentic AI Hackathon 2.0 in San Francisco, December 15, 2026. Track 4, AI Code Review and Governance.

Justice Jensen is a parody. The lines are written by AI. Not affiliated with or endorsed by anyone.

![The court after a ruling by precedent: the new commit, the rule it broke, and the case this room decided earlier](docs/images/ruling-by-precedent.jpg)

## The problem

AI agents write more commits than a team can read closely. On teams that use AI heavily, code review time is 91% higher ([Faros AI](https://www.faros.ai/blog/ai-productivity-paradox-report-2025), 1,255 teams, 2025). The Register put it this way in January: "[Most devs don't trust AI-generated code, but fail to check it anyway](https://www.theregister.com/2026/01/09/devs_ai_code/)".

It gets worse when the same argument comes back. When a team does settle something, like "we don't skip failing tests", the decision stays in one old review. The next reviewer starts the same argument again.

Searching for words doesn't fix that. In our sample repo, one agent skipped a test and another marked one as expected to fail. The words are different, but it's the same bad habit. So the court finds the rule by meaning, and then follows an exact link to the case the room decided.

| The same second commit | What happened | Runs |
|---|---|---|
| Memory switched off | No evidence, no rule, no ruling | 3 of 3 |
| Memory on, after one verdict from the room | Guilty in 7.5 to 13 seconds, no new vote, citing the room's case | 3 of 3 |

Those are our three recorded rehearsals. Every run is in [docs/measurements.md](docs/measurements.md).

## For judges

| What to check | Where |
|---|---|
| Try it | https://commit-court.vercel.app, and `/vote.html` on a phone |
| Watch it, 1:50 | https://commit-court.vercel.app/demo.mp4 |
| Read the slides | [docs/Commit-Court-deck.pdf](docs/Commit-Court-deck.pdf) |
| Decision checkpoint on Entire | `01M9XX81DC00DHPSRD626BM9GR`, explained under [Built with Entire](#built-with-entire) |
| Two sources in memory | `data/court_rules.md` and `data/case_law.md` |
| Memory is recalled live, and the app stops without it | `court/memory.py`, `tests/test_cognee_off.py` |
| Memory survives a restart | `tests/test_persistence.py`, `tests/test_kill.py` |
| A model can't invent a precedent | `court/precedent.py`, `tests/test_precedent.py` |
| A guilty verdict opens a GitHub issue | `court/actions.py`, and this repo's issues |
| Agents can ask the court before they commit | [docs/MCP.md](docs/MCP.md) |
| Security, scanned with Snyk | [docs/SECURITY.md](docs/SECURITY.md). Run it again with `make scan` |
| Everything else, bonus criteria included | [docs/SUBMISSION.md](docs/SUBMISSION.md) |

## What happens in a trial

1. **Evidence.** The court reads the commit's diff and its Entire checkpoint, which holds the prompt the author gave the coding agent. Both go into Cognee.
2. **Charge.** The court recalls its rules and picks the one the commit most clearly breaks.
3. **Precedent check.** The court looks in the graph for a case the room decided under that rule.
   - If there is one in force, the judge may rule now and must cite it.
   - If there is none, both lawyers argue, the judge explains the rule, and the room votes. A tie acquits.
4. **Verdict.** The ruling is written to Cognee as a new case and read back before the screen says it is on the record. A guilty verdict can also open a GitHub issue.

The model does not get to decide what counts as precedent. `court/precedent.py` reads the graph again and checks that the case is real, was voted on by the room, is under the same rule, and is still in force. Sample cases never count. The judge's own earlier rulings never count. An earlier acquittal cannot be used to convict.

## How memory is used

Everything is in one Cognee dataset, `court`, stored on disk. There are two sample sources: `data/court_rules.md` (seven rules and the court's procedure) and `data/case_law.md` (three invented past cases). Entire checkpoints are a third source.

| Cognee operation | In the court | Without it |
|---|---|---|
| remember | Rules, evidence and every verdict are entered | The room's decision is gone after a restart, so people vote on the same thing again |
| recall | Lawyers and judge get the rules, evidence and past cases they may cite | No trial. The court stops with "memory returned no evidence" |
| improve | An appeal, which is one request with a reason and not a new vote, rates a case badly, lowers its weight and marks it overruled | The appeal fails and the case stays in force |
| forget | A case is expunged, with its appeal and both lawyers' notes on it | A case nobody wants keeps deciding later commits |

![The memory map in 3D, with x, y and z axes: each item floats at its place by meaning, with a line down to the floor](docs/images/memory-map.jpg)

Our first graph was flat and only showed who links to whom. This one places every remembered item by its meaning, so related things sit together. Solid lines are facts in the graph, and only those can convict. Dotted lines join items that are close in meaning and show what is related.

Some details, for people who know Cognee:

- **Writing.** We store each text with `cognee.add` and our own pipeline (`run_custom_pipeline`). It writes typed nodes and exact links, such as case, charged under, rule. No model guesses those links, because the judge rules on them. `cognee.remember` itself is called for the feedback in an appeal.
- **Reading.** `cognee.recall` finds texts by meaning inside chosen node sets, and also reads the graph's links.
- **Ontology.** `data/court_ontology.owl` lists the allowed kinds of node and link. Anything else is refused before it is written.
- **Private notes.** Each lawyer keeps notes on what won or lost the room. They are in the same graph, but each lawyer's recall only covers their own.

To see it fail without memory, start the server with `COURT_RECALL=off` and arraign a commit. `tests/test_cognee_off.py` checks the same thing.

## Built with Entire

We built the court with Claude Code, in sessions tracked by Entire. One decision shows how. Its checkpoint is `01M9XX81DC00DHPSRD626BM9GR`. From a clone of this repo, this opens it:

```
git fetch origin 'refs/entire/checkpoints/*:refs/entire/checkpoints/*'
entire checkpoint explain --checkpoint 01M9XX81DC00DHPSRD626BM9GR --full
```

Before uploading the checkpoints we took one person's email address out of 11 of them, this one included. Nothing else was changed.

The plan was to let a language model read each verdict and work out which rule it belonged to. The model account had no balance, so the agent tried a small script that stored a rule, a case and the link between them in Cognee without a model. It worked, and it gave us exact links instead of guesses. So the court now writes that link itself (commit `706de66`), because the judge convicts on it.

Entire is also part of the product:

- **As evidence.** For each commit on trial, the court runs `entire checkpoint explain` and stores the author's prompt next to the diff. The lawyers can compare what was asked with what was changed.
- **To explain itself.** The decision above is saved in `data/` and loaded into Cognee. "Ask the clerk" answers from it and names the checkpoint.

Some commits have no checkpoint, including the first import (`f4f99ba`).

## Run it

You need Python 3.12, `uv`, `git` and the `entire` command.

```
uv venv .venv --python 3.12
uv pip install --python .venv/bin/python -r requirements.txt
make load     # the rules, the sample cases and the checkpoint. No model calls
make run      # http://localhost:8100
make test     # throwaway stores and a stub model. No paid calls
```

A trial needs a model. Put `LLM_PROVIDER`, `LLM_MODEL`, `LLM_ENDPOINT`, `LLM_API_KEY` and the `EMBEDDING_*` settings in an env file outside the repo, and point `COURT_ENV_FILE` at it.

The prosecution can run on another model through AIsa: set `AISA_API_KEY`, and set `COURT_PROSECUTION_MODEL` to `grok-4.20-0309-non-reasoning` or `grok-4.3`. This is off by default, and it was off in every run we report here.

| Variable | Meaning |
|---|---|
| `COURT_DOCKET_REPO` | The repo whose commits are tried. Default: this one |
| `COURT_STORE` | Where Cognee keeps its data. Default: `.cognee_store/` |
| `COURT_HOST` | The address to listen on. Default: `127.0.0.1` |
| `COURT_ACTIONS=1` and `COURT_REPO` | Open a GitHub issue in that repo (`owner/name`) after a guilty verdict. Off by default, on in the live court |
| `COURT_RECALL=off` | Switches recall off, to show that nothing works without it |

Stop the server before `make load`. The store allows one process at a time.

To look at the screen without a server or a model, see `web/README.md`. The API is in `docs/api-contract.md`.

A coding agent can ask the court before it commits: [docs/MCP.md](docs/MCP.md) shows how to add the MCP server.

## Who can do what

The server listens only on your own computer unless you change `COURT_HOST`. Before you open it to anyone else, set `COURT_PRESENTER_KEY`.

| Who | Can do |
|---|---|
| Anyone who can reach the court | Watch, vote, and ask the clerk |
| Anyone on the live site | Start a trial and close the vote. The proxy adds the key on its side (`COURT_OPEN_KEY`), so it never reaches the browser |
| The presenter, with the key | Appeal and expunge. Without `COURT_OPEN_KEY`, also start a trial and close the vote |

- With neither `COURT_PRESENTER_KEY` nor `COURT_PROXY_SECRET` set, the court treats this as local development and blocks nobody. The spending limits still apply.
- If `COURT_PROXY_SECRET` is set, the server only answers requests that carry that secret, and the server refuses to start unless the presenter key has 16 characters or more.
- A vote belongs to a browser, through a signed cookie. Someone who clears their cookies can vote again.

The public page runs on Vercel and forwards requests to our own machine, which holds the memory and the model key. Vercel gets neither of those, and the machine refuses anyone who comes without the proxy's secret. The code is in `deploy/vercel/`, and `scripts/deploy_web.sh` prepares it.

The diff and the prompt of a commit on trial are sent to the model provider. Do not try a commit you may not share.

Scanned with Snyk. What we fixed and what is still open is in [docs/SECURITY.md](docs/SECURITY.md).

## Spending limits

Every paid model call is counted in `court/budget.py`. The court sets aside the most a call could cost before sending it, then replaces that with the real cost. When the limit is reached, the call is not made and the screen says so. The count is kept on disk, so a restart does not reset it.

| Variable | Default | Meaning |
|---|---|---|
| `COURT_BUDGET_TOTAL` | 10 | Dollars the whole court may spend |
| `COURT_BUDGET_DEVICE` | 5 | Dollars one device may spend |
| `COURT_BUDGET_TRIALS` | 4 | Dollars of the total kept for trials, which the clerk cannot spend |

If the price of the model is unknown, the court will not call it. Set `COURT_PRICE_IN` and `COURT_PRICE_OUT`, in dollars per million tokens. To see what was spent, run `python -m court.budget`.

## Timing

In three full demos through the public site, the vote opened after 9.9 to 16.4 seconds. The server was killed with `kill -9` and was back with the case in 4.4 to 5.3 seconds. The second commit got its ruling in 5.8 to 7.6 seconds, with no vote. The rehearsals before that were slower. All of them are in [docs/measurements.md](docs/measurements.md).

## What it does not do

- It does not block a merge or comment on a pull request. A person picks the commit to try.
- It opens a GitHub issue after a guilty verdict only when `COURT_ACTIONS=1` and `COURT_REPO` are set. By default it opens none.
- The MCP server only reads, and it cannot read while the court's web server is using the same store.
- It holds one trial at a time. A restart during a trial ends that trial and its votes. Once the screen says a ruling is on the record, it is kept.
- It reads the first 5,000 characters of a commit's change and the first 1,500 of its prompt. A large commit is judged on part of itself.
- An appeal stops the judge from following a case because of the link it adds to the graph. The lower weight from `improve` is stored, but our recall does not sort by it yet.
- The judge can be wrong. That is why a case can be appealed or expunged.
