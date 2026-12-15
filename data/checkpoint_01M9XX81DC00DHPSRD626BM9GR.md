Checkpoint 01M9XX81DC00DHPSRD626BM9GR: how the court's memory was built (2026-12-15)

What the author asked the coding agent, quoted from the checkpoint: "The link must come from the graph (case, charged under, statute), not only from similar wording." And: "Server code must check that the cited case is real, is a room case, is under the same statute and is still in force. If any check fails, hold the full trial."

What was planned: a language model would read each verdict and extract the case, the statute and the link between them.

What was learned: the model account had no balance, and a trial run showed that Cognee can store typed nodes and links through a custom pipeline without any model, and that its forget removes them again with the text they came from.

What changed: the court writes the link from a case to its statute itself, checked against the ontology. The judge rules on that link, so it must be exact. Entering a verdict no longer needs a model. The work is in commit e78ecf5.
