# The court screen

Two pages in plain JS and CSS, with no build step and no dependencies. Everything on screen is drawn in code.

Justice Jensen is a parody. The lines are written by AI. Not affiliated with or endorsed by anyone.

| Page | For |
|---|---|
| `index.html` | The projector: docket, trial, citations, vote, ruling, past cases, memory graph, clerk |
| `index.html` on a phone | What this is, the current case, the count, and a way to vote |
| `vote.html` | Phones: the commit, two buttons, your current choice |

## Open it

The FastAPI app serves this folder at `/` on port 8100. Without a backend:

```bash
python3 -m http.server 8000 -d web
# then open http://localhost:8000/?mock=1
```

| URL | What happens |
|---|---|
<<<<<<< HEAD
| `/` | Uses the live API. If it is unreachable the lights go out and the page says so. It never switches to mock data by itself. It offers a button to an example trial after 10 seconds, or after 25 if a court was connected before. |
| `/?mock=1` | Invented data from `mock.js`, labelled "Example trial with invented data". The label has a button that mimics a server restart. |
| `/?mock=1&example=1` | The same, but the first trial starts at once. "Watch an example trial" opens this. |
=======
| `/` | Uses the live API. After 6 seconds of silence it says the court is switched off, or after 1.5 seconds on a screen that holds the presenter key. The last state stays on screen. It never switches to mock data by itself. It offers a button to an example trial after 10 seconds, or after 25 if a court was connected before. |
| `/?mock=1` | Invented data from `mock.js`, labelled "Example trial with invented data". The label has a button to try a restart, and a link to the real court while one answers on this address. |
>>>>>>> c7a5333 (Offer the real court only where there is one)
| `/?api=http://localhost:9000` | A backend on another local port. Only localhost and 127.0.0.1 are accepted, and that backend needs CORS. |

Phones cannot open `localhost`. Run the server on `0.0.0.0`, then open the court screen by the computer's network address. During a vote the screen then shows a QR code and the address.

**Presenter key.** Arraign, close, appeal and expunge send an `X-Court-Key` header. Click "Presenter" at the bottom right and enter the key. It stays in `sessionStorage` for that tab. Without a key those controls are hidden. A 401 or 403 on one of those calls forgets the key and asks again. Mock mode needs no key.

The intro plays once per browser tab, when no trial is running. Open a new tab to see it again. Its 40 commits are part of the story, not a measurement.

## Files

| File | Role |
|---|---|
| `api.js` | Calls the API, turns failures into plain messages, loads mock mode only when asked |
| `cast.js` | The room and the creatures, as SVG |
| `app.js` | Polls `/api/state` every 2 seconds and turns changes into stage action |
| `motion.js` | Watches the page and moves it: breathing, glances, panels, the vote blocks, the lean toward the speaker, the gavel's dust |
| `qr.js` | Draws the QR code for `vote.html`, our own encoder |
| `graph.js` | The memory graph: a 3D map where near means close in meaning, on a canvas |
| `vote.js`, `vote.css` | The phone page |
| `mock.js` | The mock backend, and the only file with invented cases |

## What drives what

- **Votes:** one creature stands for each vote in `tally`. Empty seats fill when there are more votes than creatures sitting. If there are more votes than seats, the number is still right.
- **Panels:** one speech at a time, with tabs for the prosecution, the defense and the judge. Space, or a click on the panel, finishes the current speech. Press again for the next one. During the vote the judge's panel shows the opening sentences; click "The judge" again for the whole speech.
- **Verdict:** closing the vote stops every speech. The new case stays off the shelf, the lists, the graph and phones until the gavel lands.
- **Citations:** each `citation` opens its `quote`. Only a citation of one of this room's own cases is coloured.
- **Ruling by precedent:** shown when `decided_by` is `precedent`. The cards come from `trial.path`, the time from `trial.seconds`, and the earlier vote from the case listed in `ruling.cites`. If `seconds` is null, no time is shown.
- **Restart:** when the court answers again after a notice, the page says how many cases are on record, counted from the new `cases`. Shorter gaps are not mentioned.
- **A vote that fails:** the phone says so at once and sends it again for up to 10 seconds, while the same trial is still taking votes.
- **Graph:** lights `highlight`, the `node_id` of each citation in the trial, and `trial.path`. Those ids must match the ids in `nodes`.
- **Waiting times:** measured by the browser from when it first saw the phase.
- **Text:** API text is inserted as text, never as HTML. The Content-Security-Policy allows only this origin and local ports.
- **Motion:** clicking skips any animation. With reduced motion on, nothing types, flies or shakes.
