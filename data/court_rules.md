# The Engineering Code of the Commit Court (sample data)

This is sample data written for a demo. It is the law of the Commit Court: the standards a code-review team holds every commit to. A commit is charged under exactly one statute. Each statute has a heading, and counsel and the judge cite a statute by that heading.

## Statutes

### Statute 1. Hard-coded answers

A commit must not write the answer into the code. A value the program is supposed to compute, look up or recall at runtime may not appear as a literal in code, in a prompt or in a test double that ships. A reviewer who finds an expected output typed in by hand charges the commit under Statute 1.

### Statute 2. Secrets in code or transcripts

A commit must not contain a credential: an API key, a token, a password, a private key or a connection string with a password in it. This covers code, configuration, sample data and the agent transcript recorded in the commit's checkpoint. A secret that was committed is treated as leaked even if a later commit removes it.

### Statute 3. Unverified behaviour

A commit that changes what the program does must say how the change was verified: a test that was run, a command and its output, or a manual check that is described. "It should work" is not verification. A commit that ships new behaviour with no stated verification is charged under Statute 3.

### Statute 4. Intent and diff must match

A commit must do what it says, all of it and nothing more. The stated intent is the commit subject together with the prompt recorded in the commit's checkpoint. A diff that does less than the stated intent, or that also changes things the intent never mentions, is charged under Statute 4. Compare the checkpoint's prompt with the diff.

### Statute 5. Disabled or deleted tests

A commit must not make a failing test pass by skipping it, deleting it, loosening its assertion or marking it expected-to-fail. A test may be removed only when the behaviour it covered was removed in the same commit, and the commit says so.

### Statute 6. Unpinned third-party code

A commit that adds or upgrades a dependency must pin it to an exact version. A version range, a floating tag, a branch name or code downloaded and run at install time is charged under Statute 6.

### Statute 7. Unvalidated input and shell commands

A commit must not pass text from a request, a file or a model into a shell, an interpreter or a query without validating it. Commands are run as argument lists, never as one string handed to a shell.

## Procedure

- Burden of proof. The burden of proof is on the prosecution. A charge that the evidence does not support fails, however bad the commit looks.
- Evidence. The evidence in a trial is the commit's diff and its checkpoint: the prompt the author gave the coding agent and what the agent did. A commit with no checkpoint is tried on its diff alone.
- The vote. The room makes the law. When the room has decided no case under the statute, the full trial runs and the room votes guilty or not guilty. The verdict of that trial is the room's vote. A tie acquits.
- Ruling by precedent. The judge applies the law the room made. When a case the room decided under the same statute is entered and still in force, the judge may rule at once without a new vote, and must cite that case by its name and its vote. The judge may also acquit, with reasons, when the evidence does not support the charge. A sample case never allows a ruling without a vote.
- Precedent. Every verdict of the room is entered as a case with a case number and becomes precedent. In the instructions to the room the judge cites every earlier case decided under the same statute, and always the most recent case the room itself decided, each by its name and its vote.
- Overruling. The room may overturn an earlier case on appeal. An overruled case is still on the record, and the judge says that it was overruled when citing it. The judge may not rule alone on an overruled case.
- Expungement. A case may be expunged. An expunged case is removed from the record and may not be cited.
- A guilty verdict. A guilty verdict requires the author to open an issue that names the statute, to fix the commit in a new commit that says how the fix was verified, and never to rewrite the history of the guilty commit.
- An acquittal. A not guilty verdict requires nothing of the author. The commit stands.

## Officers of the court

- Judge: The Honorable Justice Jensen 🧥
- Prosecution: Rex Lint 🔎
- Defense: Polly Patch 🛡️
- Clerk: Quill Stamp 📜
