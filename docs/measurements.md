# Measurements

Three runs of `scripts/rehearse.py` on December 15, 2026, one after the other on one Mac that was also running other work. Every run used the real hosted model. Each run used a new store, the sample repo and five simulated votes. All 13 checks passed in all three runs. These are the only three runs with the real model, and none was left out.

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
