# Submission: Commit Court

Each section is one field, ready to paste.

## Project name

Commit Court

## One line

Vote once on a commit. Next time, the judge cites you.

## Team

Anudeep Bonagiri and Shrithik (GitHub: shrithik2007)

## Track

4, AI Code Review and Governance

## Links

- Live: https://commit-court.vercel.app
- Code: https://github.com/anudeep-bonagiri/commitcourt
- Decision checkpoint: `01M9XX81DC00DHPSRD626BM9GR`
- Video, 1:50: https://commit-court.vercel.app/demo.mp4
- Slides: `docs/Commit-Court-deck.pdf`

## Summary

Commit Court puts a commit on trial. Two AI lawyers argue over it and the people in the room vote. Cognee keeps the verdict as a case. The next commit that breaks the same rule needs no vote: an AI judge rules on it and has to cite the room's case.

**The problem.** AI agents write more commits than a team can read closely, and the reviewer often can't see why the code was written. When a team does settle something, like "we don't skip failing tests", the decision stays in one old review. The next reviewer starts the argument again. Courts write the decision down and make the next judge cite it. We did the same for code review.

**How it works.** The court reads the commit's diff and the prompt behind it, which Entire saved. It recalls its rules from Cognee, picks the one the commit most clearly breaks, and follows the links in the graph to any case this room already decided under that rule. If there is none, the lawyers argue and the room votes. If there is one, the judge may rule right away and must name the case.

The room makes the law. The judge only applies it. Before a conviction by precedent, code reads the graph again and checks that the case is real, was voted on by the room, is under the same rule and is still in force. We don't ask the model to be careful.

**What we saw.** In one full run through the public site with the real model, the room convicted a commit that skipped a failing test, 4 to 1. We killed the server with `kill -9`. It was back in 5.1 seconds with the case on record. A second commit, in another file, marked a failing test as expected to fail. The judge found it guilty in 7.6 seconds with no vote, and cited the room's case. All our runs are in `docs/measurements.md`.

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

It reads through `cognee.recall`:

- The charge: the evidence of this commit, then the rules closest to it in meaning.
- The precedent check: the links from that rule to the room's cases, and the procedure that lets the judge rule alone.
- The arguments: the rule, the evidence, past cases and each lawyer's own private notes.
- The judge's instructions and the written ruling.
- The clerk's answers about how the court was built.

It writes:

- The evidence, when a commit is put on trial.
- The verdict and both lawyers' notes, after the ruling. The court reads the case back before it calls it on the record.
- An appeal: feedback on the case, then `cognee.improve`, then a link that marks the case as overruled.
- An expungement: `cognee.forget` on the case, its appeal and the notes on it.

We write with `cognee.add` and our own Cognee pipeline, so the link between a case and its rule is exact and no model guesses it.

Without recall there is no trial. The court stops because it has no evidence and no rules. `tests/test_cognee_off.py` checks this.

## How we used Entire

- We built the project with Claude Code in sessions tracked by Entire.
- The court uses Entire as evidence. It runs `entire checkpoint explain` for the commit on trial and stores the author's prompt next to the diff.
- The court can explain one of its own design decisions, from a checkpoint loaded into Cognee.

## Checkpoint highlight

`01M9XX81DC00DHPSRD626BM9GR`

```
git fetch origin 'refs/entire/checkpoints/*:refs/entire/checkpoints/*'
entire checkpoint explain --checkpoint 01M9XX81DC00DHPSRD626BM9GR --full
```

We planned to let a language model read each verdict and work out which rule it belonged to, but the model account had no balance, and a trial run showed that Cognee can store exact nodes and links without a model. So the court writes the link from a case to its rule itself, because the judge convicts on that link and a guess is not good enough.

The code that came out of it is commit `706de66`. The checkpoint is attached to commit `5407bf5`, made 8 seconds earlier in the same session.

## Bonus criteria

| Bonus | What we did | Proof |
|---|---|---|
| Your app explains its own development | The clerk answers from our decision checkpoint and names its ID | `court/clerk.py`, `data/checkpoint_01M9XX81DC00DHPSRD626BM9GR.md` |
| Memory that learns | An appeal sends feedback through `cognee.improve`, and the judge stops following that case | `court/sdk.py`, `court/memory.py`, `tests/test_precedent.py` |
| Cognee MCP server | Our own MCP server lets a coding agent ask the court's memory before it commits. It only reads, and it is not Cognee's own server | `court/mcp_server.py`, `docs/MCP.md`, `tests/test_mcp.py` |
| Ontology grounding | Our own ontology of commits, rules, cases and appeals. Anything outside it is refused | `data/court_ontology.owl`, `court/ontology.py` |
| Multi-agent shared memory | Two lawyers and a judge share one graph. Each lawyer recalls only their own notes | `court/sdk.py`, `tests/test_isolation.py` |
| Agent actions, not just answers | A guilty verdict opens a GitHub issue with the rule, the vote and the case it follows. This is on in the live court | `court/actions.py`, `court/trial.py`, `tests/test_sentence.py` |
| Visible memory | The screen draws the graph as a 3D map where items with similar meaning sit close together, and lights what was cited | `web/graph.js`, `court/meaning.py` |
| Secure the app | We scanned with Snyk and fixed five code findings. One low one is left, and the open package findings are listed | `docs/SECURITY.md` |

## What it does not do

- It does not block a merge or comment on a pull request.
- We did not open an Entire Trail.
- Lawyers' notes are kept apart by node set. There are no separate users or tenants.
- `improve` stores a lower weight for an overturned case, but our recall does not sort by it. The judge stops following the case because of the link the appeal adds.
