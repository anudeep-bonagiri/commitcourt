# Write-up: Commit Court

For the project page. The text to paste into the form is `docs/SUBMISSION.md`. This is the longer version. The lines marked **Question for the team** are for us to answer or delete before we paste.

## Name line

**Commit Court**, by Anudeep Bonagiri and Shrithik (GitHub: shrithik2007). Agentic AI Hackathon 2.0, San Francisco, December 15, 2026. Track 4, AI Code Review and Governance.

Justice Jensen is a parody. The lines are written by AI. Not affiliated with or endorsed by anyone.

## Tagline options

1. Vote once on a commit. Next time the judge cites you.
2. Code review arguments, settled once and kept as case law.
3. A courtroom for commits, where the room's verdict becomes precedent.

## Main text

Commit Court puts a commit on trial. Two AI lawyers argue over it and the people in the room vote. Cognee keeps the verdict as a case. The next commit that breaks the same rule gets no vote: an AI judge may rule on the spot and has to cite the room's case.

### Inspiration

AI agents write more commits than a team can read closely. The reviewer often can't see why the code was written. And when a team does settle something, like "we don't skip failing tests", the decision stays in one old review. The next reviewer starts the argument again.

Courts write the decision down and make the next judge cite it.

> **Question for the team:** which review argument have the two of us actually had more than once? One real sentence here beats the general one above.

### What it does

The court reads the commit's diff and the prompt behind it. It recalls its rules from Cognee, picks the one the commit most clearly breaks, and looks in the graph for a case this room already decided under it.

If there isn't one, the lawyers argue and the room votes. A tie acquits. If there is one, the judge may rule right away and must name the case.

A guilty verdict opens a GitHub issue with the rule and the vote. That is off by default and on in the live court. A coding agent can also ask the court's memory before it commits, through an MCP server that only reads.

The room decides. The judge only applies what the room decided. Sample cases don't count, and neither do the judge's own earlier rulings. An acquittal can never be used to convict. The graph remembers, even after we kill the server.

### How we built it

Everything is in one Cognee dataset, `court`, stored on disk. We write with `cognee.add` and our own pipeline, which stores typed nodes and exact links such as case, charged under, rule. An ontology refuses anything else. Reads go through `cognee.recall`. Each lawyer keeps private notes in the same graph, and the other lawyer's recall can't see them. If a case turns out to be wrong, the presenter appeals it with a reason. That runs `cognee.improve` and adds a link that marks the case overruled. Expunging calls `cognee.forget`.

The part we'd show a skeptic is `court/precedent.py`. Before a ruling by precedent takes effect, code reads the graph again and checks that the case is real, was voted on by the room, is under the same rule and is still in force. We don't ask the model to be careful.

Entire has two jobs. For each commit on trial the court runs `entire checkpoint explain` and stores the author's prompt next to the diff, so the lawyers can compare what was asked with what was changed. We also built this with Claude Code in sessions Entire tracked. One of our own decisions is loaded into Cognee, and "Ask the clerk" names its checkpoint.

The seven rules and three past cases are invented sample data. The two commits in the demo are from a sample shop repo.

### Challenges we ran into

Here's what we got wrong. Our plan was to let a language model read each verdict and work out which rule it belonged to. Then the model account had no balance. We tried a run without a model and found Cognee can store exact nodes and links with none. So the court writes the link from a case to its rule itself. The judge convicts on that link, and a guess isn't good enough. It's all in checkpoint `01M9XX81DC00DHPSRD626BM9GR`.

Appeals are half right too. `improve` stores a lower weight for an overturned case, but our recall doesn't sort by it yet.

> **Question for the team:** what else broke today, and when? Two sentences on it go here.

### Accomplishments that we're proud of

The restart. In one run through the public site with the real model, the vote opened after 10.9 seconds and the room convicted the first commit 4 to 1. We killed the server with `kill -9`, and it was back in 5.1 seconds with the case on record. The next commit was found guilty by precedent in 7.6 seconds, with no vote. That's one run, not an average. The others are in `docs/measurements.md`.

Switch recall off and there's no trial. The court stops with "memory returned no evidence", and `tests/test_cognee_off.py` checks it.

Every paid model call is counted against a spending limit, and a restart doesn't reset the count. No command goes through a shell. We scanned with Snyk and fixed three findings in our code. Some packages still have findings with no fix available, and `docs/SECURITY.md` lists what is open.

### What we learned

For three cases we could've pasted the old verdicts into the prompt. But whether a case still counts is a question about links, and code can check links. Also, an empty model account turned out to be a decent design review.

### What's next for Commit Court

It doesn't block a merge or comment on a pull request. The MCP server can't read while the court's own server is running, because the store takes one process at a time. A large commit is judged on its first 5,000 characters. And we haven't measured time saved with a real team, so we won't give a number.

## Built with

Python 3.12, Cognee, Entire, Claude Code, FastAPI, MCP, plain JavaScript and CSS, Vercel, uv, git and an OWL ontology.

## Five pictures to take, in order

Take all five from a real run. `/?mock=1` shows invented data and says so on screen. If one of these has to come from it, the caption must say "example trial with invented data".

1. **The ruling by precedent.** The court screen as the judge rules on "Unblock the warehouse release", with the cited case and the parody line in view. Caption: "Guilty, with no vote. The judge names the case this room decided earlier."
2. **The vote.** The first trial, "Get the cart suite green", with the vote open and the QR code showing. Caption: "No case under this rule yet, so the judge isn't allowed to decide. The room is."
3. **The restart.** The terminal after the restart command, beside **Past cases** with the room's case still there. Caption: "We kill the server and start it again. The room's case is still there."
4. **The memory graph.** The commit, the rule and the room's case lit up. Caption: "The path the judge followed. Our code checked it before the ruling."
5. **The checkpoint.** The second terminal after `entire checkpoint explain --checkpoint 01M9XX81DC00DHPSRD626BM9GR --full`. Caption: "The decision behind the design, from our own Entire checkpoint."

A video is not on this list, but every winning page we studied had one. `docs/DEMO.md` mentions a backup recording "if we made one". We should make one.
