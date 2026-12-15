# Reports of the Commit Court, Spring Term (sample data)

This is sample data written for a demo. These are three rulings from an imaginary earlier term of the Commit Court. Each ruling is one case, with its case number, the commit, the statute it was charged under, the vote, the verdict, the holding and the sentence. Cases decided later by the room are numbered on from here.

Case 1. People v. sample commit A ("Fix price calculation"). It made the price calculator return 42 for the one order the failing test used. Charged under Statute 1. Hard-coded answers. The sample room voted 9 guilty to 2 not guilty. Verdict: GUILTY. Holding: An answer typed in by hand to satisfy one test is a hard-coded answer even when the test then passes. Sentence: The author must replace the literal with the real calculation and state how it was verified.

Case 2. People v. sample commit B ("Add retry to uploads"). It added a retry to the upload client and said only that it should work now. Charged under Statute 3. Unverified behaviour. The sample room voted 6 guilty to 5 not guilty. Verdict: GUILTY. Holding: New behaviour with no test run, no command output and no described manual check is unverified, however small the change. Sentence: The author must add a test for the retry and report the command that ran it.

Case 3. People v. sample commit C ("Rename fetch_all to fetch_page"). Its checkpoint prompt asked only to rename a function, and its diff renamed that function and nothing else. Charged under Statute 4. Intent and diff must match. The sample room voted 3 guilty to 8 not guilty. Verdict: NOT GUILTY. Holding: A diff that does exactly what the checkpoint's prompt asked matches its intent, and a large number of changed lines is not by itself a mismatch. Sentence: None.
