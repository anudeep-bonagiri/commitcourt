# Demo: three minutes, two people, one laptop

**Driver** has the laptop and a terminal. **Talker** faces the judges.

Justice Jensen is a labelled parody. Never use a surname or a company name for him, and never say "as he once said".

## Before the judges arrive

1. Open https://commit-court.vercel.app. Press **Skip** if the intro plays. Trials start and votes close without a key there. An appeal or expunging needs one: press **P** and enter it.
2. Click **Past cases**. "Decided by this room" must be empty. If it is not, start the court on a clean store, or open each case and press **Expunge**.
3. Click **Docket**. Both commits must be there: "Get the cart suite green" skips a failing test. "Unblock the warehouse release" marks a failing test as expected to fail.
4. In the terminal, have the restart command typed and ready. Do not press Enter.
5. In a second terminal in this repo, have this typed and ready:

   ```
   entire checkpoint explain --checkpoint 01M9XX81DC00DHPSRD626BM9GR --full
   ```

6. Open the backup recording in another tab, if we made one.

The live court opens a real GitHub issue after each guilty verdict, in rehearsals too.

## The script

The waits are from one run through the public site: 10.9 seconds until the vote opens, 6.1 for the ruling, 5.1 for the restart, 7.6 for the second commit. Others were slower. See [measurements.md](measurements.md).

| Time | Click | Say |
|---|---|---|
| | **1. The problem** | |
| 0:00 | Court screen, nothing running | "AI writes more commits than we can read. And every team has the same review argument again, because nobody remembers how the last one ended." |
| | **2. The idea** | |
| 0:12 | Point at the judge | "So we built a court. You vote once on a bad commit. After that, the judge has to follow your case. This is Justice Jensen, our parody judge. The jacket is leather. The lines are AI." |
| | **3. The live demo** | |
| 0:25 | **Docket**, then **Put on trial** next to "Get the cart suite green" | "This commit got the tests passing. It did that by skipping the one that failed. In San Francisco we call that a growth mindset." |
| 0:38 | The lawyers speak. Space finishes a speech | "Two AI lawyers. They can only cite what Cognee recalls." |
| 0:48 | The vote opens. Show the QR code | "This room has never ruled on this, so the judge may not decide. You do. Guilty or not guilty?" |
| 1:05 | **Close the vote** | "Guilty. You just made the law. Still faster than a city permit." |
| 1:13 | **Wait until the case is entered: the verdict panel says "On the record as case" and a number** | "Now it is on the record, with your vote." |
| 1:18 | Only then: run the restart command | "So let's kill the server. No goodbye, just dead." |
| 1:26 | Screen is back. **Past cases** | "It is back, and it still has your case." |
| 1:31 | **Docket**, then **Put on trial** next to "Unblock the warehouse release" | "Another commit, another file. Nobody votes this time." |
| 1:42 | The judge rules | "Guilty. No vote. And he names your case." |
| | **4. Meaning over words** | |
| 1:50 | **Memory graph** | "The first commit said skip. This one said expected to fail. Cognee finds the rule by meaning, not by matching words. Then the judge follows the link in the graph from that rule to your case, and our code checks the link." |
| | **5. Memory that grows** | |
| 2:08 | **Past cases**, open your case, point at **Appeal** and **Expunge** | "Every verdict adds a case. The lawyers keep notes on what won you over. If a case was wrong, appeal it and the judge stops following it. Expunge it and Cognee forgets it." |
| | **6. Why Cognee and Entire** | |
| 2:22 | Second terminal, run the Entire command | "Without Cognee there is no trial: no rules, no evidence, no cases. Entire gives us the prompt behind each commit. It also kept our own decisions. We planned to let a model guess which rule a case belongs to. We ran out of credit, tried it without one, and got an exact link. So we kept it." |
| | **7. The close** | |
| 2:50 | Back to the court screen | "Your team decides once, and it holds for every commit after that." |

If the room votes **not guilty**, do not argue. Say: "Fair. The court never convicts anyone on the strength of an acquittal." The second commit may then go to a vote too. Show the restart and the saved case anyway. Do not vote again to get the result we wanted.

Closing needs at least one vote. If no phone works, use **Vote from this screen**.

If there is time, click **Ask the clerk** and ask: "Why does the court write the links itself?" The answer names the checkpoint. You can also click **Open the GitHub issue** on the verdict.

## When something goes wrong

**Somebody kills the server too early.**
- Killed during the vote, or while the judge is still ruling: the vote is lost. Say "We stopped the court before it wrote that down, so we have to vote again." Put the same commit on trial again.
- Killed while the case says "Saving": the court should finish writing it when it starts again. Look in **Past cases**. If the case is not there, vote again.
- Killed after "On the record": nothing is lost.

**The public site or the network is down.**
The page says the court cannot be reached.
1. Say it: "We have lost the connection to the court."
2. If we have a recording, play it and say it is a recording.
3. Otherwise click **Watch an example trial**. It is labelled "Example". Say that its data is invented.
4. A laptop with its own store can still answer `make ask Q="a test was skipped"`. That shows what Cognee recalls, with no model call.

**The model is slow.**
Keep talking: explain the rule, or ask the judges what their team does with skipped tests. If the trial stops with an error, put the commit on trial again. The evidence is already stored.

**The trial fails twice.**
Read the message on the screen out loud. Then go to the recording.

**The second commit goes to a vote.**
Look at the rule on screen. If it is another rule, say so: "It picked another rule, and this room has not decided that one." Then take the vote.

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

**8. How fast is it?**
In our run through the public site, the vote opened after 10.9 seconds and the second commit got its ruling in 7.6. Other runs were slower, and they are all in `docs/measurements.md`. We have not tried it with a real team yet.
