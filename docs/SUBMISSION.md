# Submission: Commit Court

Each section is one field, ready to paste. The last two sections are for us, not for the form.

## Project name

Commit Court

## One line

A team votes once on a bad commit, and an AI judge applies that decision to the next one, citing the case.

## Team

Anudeep Bonagiri and Shrithik (GitHub: shrithik2007)

## Track

4, AI Code Review and Governance

## Problem

AI agents write more commits than a team can read closely. Reviewers often cannot see why the code was written, so risky changes slip through. And when a team does settle something, such as "we do not skip failing tests", the decision stays in one old review. The next reviewer starts the argument again.

Our user is a team that reviews commits written with coding agents.

## What we built

Commit Court puts a commit on trial. Two AI lawyers argue over it, using its diff and the prompt behind it. The room votes guilty or not guilty, and the verdict is saved in Cognee as a case.

When a later commit breaks the same rule, the AI judge finds the room's case in the graph and rules with no new vote. It must name the case. This works after the server has been killed and started again. If the room changes its mind, it can overturn the case on appeal or remove it.

In one run with the real model, a commit with no earlier case took 20.5 seconds to reach the vote. After a restart of 3.9 seconds, the next commit got its ruling by precedent in 6.5 seconds. More runs are in `docs/measurements.md`.

Justice Jensen is a parody. The lines are written by AI. Not affiliated with or endorsed by anyone.

## Data sources and Cognee datasets

All sources are sample data or come from our own build. They go into one Cognee dataset, `court`. Node sets inside it keep the sources apart.

| Source | What it is | Node set |
|---|---|---|
| `data/court_rules.md` | Seven review rules and the court's procedure | `law` |
| `data/case_law.md` | Three invented past cases | `precedent` |
| Entire checkpoints of the commits on trial, with the diff | The evidence, added when a trial starts | `evidence` |
| `data/checkpoint_01M9XX81DC00DHPSRD626BM9GR.md` | One decision from our own build | `development` |

## How the agent uses memory at runtime

Reads, all through `cognee.recall`:

- The charge: the evidence of this commit, then the rules closest to it (`charge` in `court/sdk.py`).
- The precedent check: the cases linked to that rule in the graph (`court/precedent.py`). Just before the ruling takes effect, the graph is read again to check that the case is still in force.
- The arguments: each lawyer recalls the rule, the evidence, past cases and their own private notes (`argue` in `court/sdk.py`).
- The judge's instructions and the written ruling (`instruct` and `write_holding` in `court/sdk.py`).
- The clerk's answers about how the court was built (`court/clerk.py`).

Writes:

- Evidence, when a commit is put on trial.
- The verdict and both lawyers' notes, after the ruling. The court reads the case back before it calls it entered.
- An appeal: feedback on the case, then `cognee.improve`, then a link that marks the case as overruled.
- An expungement: `cognee.forget` on the case, its appeal and the notes on it.

We write with `cognee.add` and our own Cognee pipeline, so the links between a case and its rule are exact and no model guesses them.

Without recall there is no trial. The court stops because it has no evidence and no rules. `tests/test_cognee_off.py` checks this.

## How we used Entire

- We built the project with Claude Code in sessions tracked by Entire.
- The court uses Entire as evidence. It runs `entire checkpoint explain` for the commit on trial and stores the author's prompt next to the diff.
- The court can explain one of its own design decisions, from a checkpoint loaded into Cognee.

## Checkpoint highlight

`01M9XX81DC00DHPSRD626BM9GR`

```
entire checkpoint explain 01M9XX81DC00DHPSRD626BM9GR
```

We planned to let a language model read each verdict and work out which rule it belonged to, but the model account had no balance, and a trial run showed that Cognee can store exact nodes and links without a model. So the court now writes the link from a case to its rule itself, because the judge convicts on that link and a guess is not good enough.

The code that came out of it is commit `706de66`. The write-up is `data/checkpoint_01M9XX81DC00DHPSRD626BM9GR.md`.

## Bonus criteria we claim

| Bonus | What we did | Proof |
|---|---|---|
| Your app explains its own development | The clerk answers from our decision checkpoint and names its ID | `court/clerk.py`, `data/checkpoint_01M9XX81DC00DHPSRD626BM9GR.md` |
| Memory that learns | An appeal sends feedback through `cognee.improve`. The judge stops following that case | `appeal` in `court/sdk.py`, `weaken` in `court/memory.py`, `tests/test_precedent.py` |
| Ontology grounding | Our own ontology of commits, rules, cases and appeals. Anything outside it is refused | `data/court_ontology.owl`, `court/ontology.py` |
| Multi-agent shared memory | Two lawyers and a judge share one graph. Each lawyer's recall covers only their own notes | `court/sdk.py`, `tests/test_isolation.py` |
| Visible memory | The screen draws the graph, lights what was cited, and opens the source text of each citation | `web/graph.js`, `web/app.js`, `/api/graph` in `server.py` |

## Working prototype

A local demo on our laptop. How to run it is in `README.md`.

## Source code

https://github.com/anudeep-bonagiri/commitcourt

## Not done

- **Agent actions.** The code that opens a GitHub issue is written and tested with a stand-in for `gh` (`court/actions.py`). Trials do not call it, so we do not claim it.
- **Cognee MCP server.** Not built.
- **Entire Trail with review agents.** Not opened.
- **Secure the app.** We have no Snyk result written down here yet.
- **Isolation** is by node set, for the lawyers' notes. There are no separate users or tenants.
- **The lower weight** that `improve` gives an overturned case is stored, but our recall does not sort by it. The judge stops following the case because of the link the appeal adds.

## Before we press submit

- [ ] The repo is public, and opens in a private browser window.
- [ ] It is mirrored on Entire, and the checkpoints are pushed.
- [ ] The highlight command above works from a fresh clone.
- [ ] `docs/measurements.md` is there.
- [ ] This file still matches the code. Move a "Not done" line up only when it has been seen working.
