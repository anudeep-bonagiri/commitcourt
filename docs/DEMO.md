# Demo: three minutes, two people, one laptop

**Driver** has the laptop. **Talker** faces the judges.

Justice Jensen is a labelled parody. Never use a surname or a company name for him, and never say "as he once said".

## Before the judges arrive

1. Start the server with the demo repo and the demo store. Use the same terminal and the same settings for the restart later.

   ```
   export COURT_DOCKET_REPO=<folder of the sample shop repo>
   export COURT_STORE=<folder for the demo store>
   make load
   make run
   ```

2. Open the court screen and let the intro play, or press **Skip**. Then click **Presenter** at the bottom right and enter the key. Without it, the Arraign, Close, Appeal and Expunge buttons are hidden.
3. Click **Past cases**. "Decided by this room" must be empty. If it is not, expunge those cases or start with a fresh store.
4. Click **Docket**. Both commits must be there: "Get the cart suite green" skips a failing test. "Unblock the warehouse release" marks a failing test as expected to fail.
5. Run the whole demo once, then expunge the cases it made.
6. Open a second terminal in the repo folder, with this typed and ready:

   ```
   entire checkpoint explain --checkpoint 01M9XX81DC00DHPSRD626BM9GR --full
   ```

7. Open the backup recording in another tab, if we made one.

For phones to vote, they need an address they can reach, not `localhost`. If phones do not work, pass the laptop round: **Vote on this device** takes one vote per browser.

## The script

Waiting times are from one run: 20.5 seconds until the vote opens, 3.9 to restart, 6.5 for the second ruling. See [measurements.md](measurements.md).

| Time | Click | Say |
|---|---|---|
| 0:00 | Court screen, nothing running | "Teams keep having the same code review argument, because nobody remembers how the last one ended." |
| 0:08 | **Docket**, then **Arraign** on "Get the cart suite green" | "This commit got the tests passing. It did that by skipping the one that failed. In San Francisco we call that a growth mindset." |
| 0:18 | Wait. The evidence and the charge appear | "The court is reading the diff, and the prompt behind it, which Entire saved. Cognee finds the rule it may have broken." |
| 0:30 | The lawyers' speeches appear. Click one citation | "Two AI lawyers. They can only cite what Cognee recalls. Click a citation and you see the source." |
| 0:45 | The vote opens. Show the QR code | "This room has never ruled on this, so the judge is not allowed to decide. You are. Guilty or not guilty?" |
| 1:05 | **Close the vote** | "Guilty. You just made the law. Still faster than a city permit." |
| 1:15 | **Wait until the verdict panel says "Entered as case" and a number.** Then **Past cases** | "That is your case, with your vote, saved in Cognee." |
| 1:22 | Only after "Entered as case". Terminal: Ctrl+C. Pause. Then `make run` | "Now we kill the server. Everything it was thinking is gone." |
| 1:32 | The screen says the server restarted and your case is still on record | "It is back, and it still has your case." |
| 1:38 | **Docket**, then **Arraign** on "Unblock the warehouse release" | "A different commit, in a different file. This one does not skip the test. It marks it as expected to fail. Very honest. Same problem." |
| 1:50 | The judge rules | "Guilty, with no vote. And he names your case. That is Justice Jensen, our parody judge. The jacket is leather. The lines are AI." |
| 2:05 | **Memory graph** | "Here is why. This commit broke this rule. The judge follows the link in the graph from the rule to your case, and our code checks that link before he may rule." |
| 2:20 | **Past cases**, your case, point at **Appeal** and **Expunge** | "Changed your mind? Appeal it with a reason and the judge stops following it. Expunge it and Cognee forgets it." |
| 2:30 | Second terminal, run the Entire command | "We built this with Entire too. Our plan was to let a model guess which rule a case belongs to. We ran out of model credit, tried it without one, and found we could store the exact link. The judge convicts on that link, so we kept it exact." |
| 2:52 | Back to the court screen | "You decided once. The court remembered. That is Commit Court." |

If the room votes **not guilty**, do not argue. Say: "Fair. The court respects that, and it will not convict anyone on the strength of an acquittal." Then explain that the second commit may go to a vote too, and show the restart and the saved case. Do not vote again to get the result we wanted.

If there is time, click **Ask the clerk** and ask: "Why does the court write the links itself?" The answer names the checkpoint. This is one more model call.

The speeches type themselves out. Press Space, or click the panel, to finish the current one.

## When something goes wrong

**Somebody kills the server too early.**
The votes are only in the server's memory until the verdict is written.
- Killed before the verdict appears: the vote is lost. Say "We stopped the court before it wrote that down, so we have to vote again." Arraign the same commit and hold the vote again.
- Killed while the screen says "Being entered": the court should finish writing when it starts again. Open **Past cases** and wait until the case no longer says "Being entered". If the case is not there, hold the vote again.

**The network dies.**
The model needs the network. The saved cases, citations and graph are on the laptop and do not.
1. Say it: "We have lost the network, so no new trials. The memory is on this laptop."
2. Show **Past cases** and **Memory graph**, kill the server, start it, and show them again.
3. With the server stopped, run `.venv/bin/python scripts/demo_cli.py ask "a test was skipped"`. It shows what Cognee recalls, with no model call.
4. If we have a recording, play it and say it is a recording.
5. `/?mock=1` shows the screen with invented data. The label says "Example trial with invented data". Only use it to show the design, and say so.

**The model is slow.**
The screen shows what it is waiting for. Keep talking: explain the rule, or ask the judges what their team does with skipped tests. After 45 seconds a call is given up and tried once more. If the trial says it failed, arraign the commit again. The evidence is already stored.

**The trial fails twice.**
Read the message on the screen out loud. If it is about the budget, stop. Go to the network steps above.

**The second commit goes to a vote.**
The court may have charged it under a different rule. Look at the rule on screen and say so: "It picked another rule, and this room has not decided that one." Then take the vote. That is the court working as designed.

## Eight hard questions

**1. Does this work without Cognee?**
No. With recall switched off, a trial stops at the first step, because there is no evidence and no rule to charge under. There is a test for it: `tests/test_cognee_off.py`.

**2. Why not just put the old verdicts in the prompt?**
For three cases you could. But the judge may only use a case that the room voted on, under the same rule, that nobody has overturned. Those are links in a graph, so our code can check them. We do not ask the model to be careful.

**3. What stops the model from inventing a case?**
It picks from a list of recalled sources by ID, and the quotes on screen are the stored text, not the model's copy. For a ruling by precedent, our code reads the graph and checks the case. The model still writes the speech, so a sentence in it can be wrong. The citations are there so you can check.

**4. What did the AI build and what did you decide?**
Claude Code wrote the code, and the sessions are in Entire for you to read. We chose the problem and the rules of the court: people make the law, the judge only applies it, sample cases never count, and an acquittal can never convict. Then we tested it and changed what did not work.

**5. Isn't a room vote a bad way to review code?**
For every commit, yes. The point is to vote once on a kind of problem, then stop voting on it. In a real team the room would be the people who own the code.

**6. What if the room gets it wrong?**
Somebody with the presenter key appeals the case with a reason, and the judge stops following it. That is one request today, not a second vote. The case stays on record as overruled. Or expunge it, and it is gone.

**7. Can a commit trick the court with text in its diff or prompt?**
We treat that text as evidence, not as instructions, and it is marked that way for the model. Commands never go through a shell. The check on precedent is code, so text cannot talk its way past it. We would not promise that a model can never be fooled.

**8. How much time does it save?**
We have not measured that with a real team, so we will not give you a number. We measured our own steps, and they are in `docs/measurements.md`. What we can show is that the second commit needed no meeting and no vote.
