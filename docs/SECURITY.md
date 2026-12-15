# Security

Scanned on December 15, 2026 with the Snyk command line 1.1309.1. "Before" is the first scan and "after" is the last one that day.

## Results

| Scan | | Critical | High | Medium | Low |
|---|---|---|---|---|---|
| Packages (`requirements.txt`, 173 dependencies) | before | 2 | 5 | 9 | 1 |
| | after | 2 | 5 | 9 | 1 |
| Code (`court/`, `server.py`, `web/`, `tests/`) | before | 0 | 0 | 2 | 1 |
| | after | 0 | 0 | 2 | 1 |
| Code with the API guard and the Vercel function, not merged here yet | once | 0 | 1 | 2 | 2 |

Package counts are distinct issues. No Snyk finding is suppressed, and there is no `.snyk` file.

## Packages: nothing could be upgraded

None of the seven critical and high findings has a fixed release, so no pin was changed.

| Package | Findings | Can our code reach it? |
|---|---|---|
| orjson 3.13.0 | 2 critical, 1 high: memory errors when writing JSON, mixed-up keys when reading it | Cognee needs it through dlt, and it is loaded. During the full test run we counted its calls and saw none. The count covers the 75 processes that ended normally. |
| litellm 1.113.5 | 3 high: sign-in and team rights | No. All three are in litellm's proxy server. We call the library, and the proxy module is not loaded. |
| httpx 0.29.0 | 1 high: a small compressed answer can fill the memory | Only from a server the court itself calls, such as the model provider. The fix is in their repository but not released. |

One medium finding has a fix: gunicorn 27.0.0. Cognee 1.6.13 requires a version below 24, and we run uvicorn, so gunicorn is never started.

## Code: no finding is a real weakness

| Finding | Why not |
|---|---|
| Command injection, `court/sdk.py` (2 medium) | The value is `COURT_DOCKET_REPO`, set by the operator. It is the working folder of `git` and `entire`, not part of a command. Arguments go as a list and no shell is used. |
| Path traversal, `court/config.py` (1 low) | The value is `COURT_STORE`, set by the operator. No request can change it. |
| Request forgery, `deploy/vercel/api` (1 high) | The host comes from a server setting. The path must match one of nine fixed paths exactly, and redirects are not followed. |
| Hard-coded secret, `tests/test_vercel_proxy.py` (1 low) | An invented value for a stub server. |

## Review by hand: what Snyk did not find

We read the guard, the budget and the Vercel function as an attacker would, and tried numbers 1 to 6 against the real code with a stub court or a throwaway repository. Number 7 comes from reading the code. No model was called. All seven are **open** until the suggested changes are merged. With the changes in a separate copy, the attacks in 1 to 6 no longer worked and the copy's test suite passed (120 tests).

| # | Risk | What we saw | Suggested change |
|---|---|---|---|
| 1 | Medium | Visitors can spend the whole budget through the clerk by dropping their cookie. The presenter then gets a 402. | `court/guard.py`: one daily limit for all clerk questions together. |
| 2 | Medium | 300 new devices from one address in an hour lock out every new device there, the presenter's included. | `court/guard.py`: do not count the presenter. New phones at that address stay locked out. |
| 3 | Medium | Two slow clerk questions can keep the presenter from closing the vote. | `court/guard.py`: three slots, one kept for the presenter. |
| 4 | Medium | A commit message or diff can write its own `</sources>` and leave the block the judge is told not to obey. | `court/sdk.py`: a stricter `_fence`, used on the label too. |
| 5 | Medium | A commit message with control characters can put a false commit on the docket, or make the docket fail. | `court/docket.py`: separate fields with NUL, which a commit message cannot hold. |
| 6 | Low | The raw tunnel address serves the page, `/docs` and `/openapi.json` without the secret. | `court/guard.py`: check the secret on every path. |
| 7 | Low | A failed `git` command shows its error text, which can name a local folder. | `court/docket.py`: log it and answer with a plain sentence. |

## Attacks that failed

- Arraign, close, appeal and expunge need the presenter key. Without the proxy secret every API call is refused.
- Commit text goes into the page as text, never as HTML, and the page's content policy blocks inline scripts.
- We found no request that returns a key, a setting or a file outside `web/` and the docket repository.

## Limits we accept

- A better prompt fence lowers the risk of prompt injection but does not end it. Code checks that a conviction by precedent rests on a real case of the room. An acquittal by precedent has no such check, so a commit could still talk the judge into acquitting it.
- One cookie is one vote. Somebody who clears cookies can vote again, up to the limit for their address.
- With neither `COURT_PROXY_SECRET` nor `COURT_PRESENTER_KEY` set, the API is open. That is for local use only.
