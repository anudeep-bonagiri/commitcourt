Checkpoint 01M9XX81DC00DHPSRD626BM9GR: how the court's memory was built (2026-12-15)

What the author asked the coding agent, quoted from the checkpoint: "The link must come from the graph (case, charged under, statute), not only from similar wording." And: "Server code must check that the cited case is real, is a room case, is under the same statute and is still in force. If any check fails, hold the full trial."

What was planned: a language model would read each verdict and extract the case, the statute and the link between them.

What was tried and learned: the model account had no balance. A small trial script stored a statute, a case and the link between them through a custom Cognee pipeline that needs no model, searched for them, and then forgot the case again.

What changed: the court writes the link from a case to its statute itself, checked against the ontology. The judge rules on that link, so it must be exact. Entering a verdict no longer needs a model.

Where to find it: the code is in commit 706de66, "Store statutes, cases and evidence as typed nodes in Cognee". The checkpoint is attached to commit 5407bf5, made 8 seconds earlier in the same session. Its full transcript holds the whole decision, including the trial script and the command that made commit 706de66. To read it, run: entire checkpoint explain --checkpoint 01M9XX81DC00DHPSRD626BM9GR --full
