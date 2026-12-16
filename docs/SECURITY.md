# Security

Scanned on December 15, 2026 with the Snyk command line 1.1309.1. "First" and "last" are the first and the last scan that day.

## Results

| Scan | | Critical | High | Medium | Low |
|---|---|---|---|---|---|
| Packages (`requirements.txt`, 173 dependencies) | first | 2 | 5 | 9 | 1 |
| | last | 2 | 5 | 9 | 1 |
| Code, the court as it was at 3:05 PM | first | 0 | 1 | 2 | 1 |
| Code, whole repository | last, 3:54 PM | 0 | 0 | 0 | 1 |

The first scan found four problems in our code. We fixed three of them. A later scan found two more, in the Vercel function and in a test, and we fixed those too. One low finding is left.

To scan again: `make scan`.

Package counts are distinct issues. No Snyk finding is suppressed, and there is no `.snyk` file.

## Packages: nothing could be upgraded

None of the seven critical and high findings has a fixed release, so no pin was changed.

| Package | Findings | Can our code reach it? |
|---|---|---|
| orjson 3.13.0 | 2 critical, 1 high: memory errors when writing JSON, mixed-up keys when reading it | Cognee needs it through dlt, and it is loaded. During the full test run we counted its calls and saw none. The count covers the 75 processes that ended normally. |
| litellm 1.113.5 | 3 high: sign-in and team rights | No. All three are in litellm's proxy server. We call the library, and the proxy module is not loaded. |
| httpx 0.29.0 | 1 high: a small compressed answer can fill the memory | Only from a server the court itself calls, such as the model provider. The fix is in their repository but not released. |

One medium finding has a fix: gunicorn 27.0.0. Cognee 1.6.13 requires a version below 24, and we run uvicorn, so gunicorn is never started.

## Code: fixed

| Finding | What changed |
|---|---|
| Command injection, `court/docket.py` (2 medium) | Only a full commit id or a checkpoint id of a known form reaches a command, and the docket folder must be a git repository. Arguments go as a list and no shell is used. |
| Voting address, `web/app.js` (1 high) | The address is built from the page's own origin and written as text. |
| Request forgery, `deploy/vercel/api` (1 high) | The path sent to the court is now our own text from a list of nine, never the visitor's. The host comes from a server setting, and redirects are not followed. |
| Hard-coded secret, `tests/test_vercel_proxy.py` (1 low) | The test makes up a new value on every run. |

## Code: still reported

| Finding | Why we left it |
|---|---|
| Path traversal, `court/config.py` (1 low) | The value is the store folder the operator picks. No request can change it. |

## Review by hand: what Snyk did not find

We read the guard, the budget and the Vercel function as an attacker would and found seven weaknesses. The fixes for all seven are in the code now. Number 2 is only closed for the presenter.

| # | Risk | What we saw | What the code does now |
|---|---|---|---|
| 1 | Medium | Visitors could spend the whole budget through the clerk by dropping their cookie. | **Closed.** All clerk questions together have a daily limit, and part of the budget is kept for trials. `court/guard.py`, `court/budget.py` |
| 2 | Medium | 300 new devices from one address in an hour locked out every new device there, the presenter's included. | **Closed for the presenter,** who is no longer counted. **Open for the audience:** new phones at that address are still locked out until the hour passes. `court/guard.py` |
| 3 | Medium | Two slow clerk questions could keep the presenter from closing the vote. | **Closed.** There are three slots, and one is kept for the presenter. `court/guard.py` |
| 4 | Medium | A commit message or diff could close the block of sources and pose as something else. | **Closed.** Every label and text loses its angle brackets and source ids first. `clean` in `court/sdk.py` |
| 5 | Medium | A commit message with control characters could put a false commit on the docket. | **Closed.** Fields are separated with NUL, which a commit message cannot hold. `court/docket.py` |
| 6 | Low | The machine's own address served the page, `/docs` and `/openapi.json` without the secret. | **Closed.** The secret is checked on every path. `court/guard.py` |
| 7 | Low | A failed `git` command showed its error text, which can name a local folder. | **Closed.** The text goes to the log and the screen gets a plain sentence. `court/docket.py` |

## Attacks that failed

- Appeal and expunge need the presenter key. So do arraign and close, unless the site is opened with `COURT_OPEN_KEY`, as the live one is for the demo: then anyone can start a trial or close the vote, within the total spending limit. When the proxy secret is set, every request without it is refused.
- Commit text goes into the page as text, never as HTML, and the page's content policy blocks inline scripts.
- We found no request that returns a key, a setting or a file outside `web/` and the docket repository.

## Limits we accept

- A better prompt fence lowers the risk of prompt injection but does not end it. Code checks that a conviction by precedent rests on a real case of the room. An acquittal by precedent has no such check, so a commit could still talk the judge into acquitting it.
- One cookie is one vote. Somebody who clears cookies can vote again, up to the limit for their address.
- With neither `COURT_PROXY_SECRET` nor `COURT_PRESENTER_KEY` set, the API is open. That is for local use only.
