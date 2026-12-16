# Measurements

## Three rehearsals on one Mac

Three runs of `scripts/rehearse.py` on December 15, 2026, one after the other on one Mac that was also running other work. Every run used the real hosted model. Each run used a new store, the sample repo and five simulated votes. All 13 checks passed in all three runs. None of the three was left out.

| Seconds | Run 1, 15:17 | Run 2, 15:18 | Run 3, 15:20 |
|---|---|---|---|
| Full trial, from arraignment to the open vote | 14.3 | 21.0 | 18.3 |
| From closing the vote to the verdict entered in the graph | 5.5 | 6.2 | 7.8 |
| Restart, from `kill -9` until the case is read back | 4.3 | 4.4 | 5.5 |
| Ruling by precedent, from arraignment to entered | 13.0 | 7.5 | 9.6 |
| Model cost of the run in dollars, from the court's ledger | 0.0049 | 0.0043 | 0.0034 |

- The script looks at the trial every quarter of a second, so each trial time can be that much too long.
- No time spent waiting for people is in these numbers. The votes were cast by the script at once.
- In all three runs the second commit that disables a test was found guilty by precedent, without a vote, citing the room's case.
- The harmless rename was never convicted by precedent. In runs 1 and 2 the court sent it to the room's vote, after 33.0 and 21.6 seconds. In run 3 the judge followed the room's case and found it not guilty, after 13.0 seconds. Expect either in a live demo.
- With recall off, the same second commit got no ruling in any run. The court said its memory returned no evidence.

To measure again: `make rehearse`. It calls the real model.

## Three runs through the public site

Three full demos at https://commit-court.vercel.app on December 15, 2026, at 3:43, 3:45 and 4:21 PM, with the real hosted model. The page was on Vercel. The court and its memory ran on a Mac mini, so every request went through the internet.

| Seconds | Run 1, 3:43 | Run 2, 3:45 | Run 3, 4:21 |
|---|---|---|---|
| From arraignment to the open vote | 10.9 | 16.4 | 9.9 |
| From closing the vote to the ruling | 6.1 | 5.2 | 4.5 |
| Restart, from `kill -9` until the server is back with the case on record | 5.1 | 5.3 | 4.4 |
| Second commit, from arraignment to the ruling by precedent | 7.6 | 5.8 | 6.7 |

- In every run five votes were counted, cast by the script: 4 guilty, 1 not guilty.
- In every run the second commit was found guilty without a vote, citing People v. checkpoint JF9R, the case the room had just decided.
- In run 2 both guilty verdicts opened a GitHub issue in this repo.
- These runs used another machine than the three above, so the two tables are not a before and after.

## An earlier run

One run on a Mac at 2:38 PM, before the three rehearsals: 20.5 seconds from arraignment to the open vote, 3.9 to restart, and 6.5 for the ruling by precedent.
