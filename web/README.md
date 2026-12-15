# Grudge web UI

One page for the town of Hollowbrook. The town itself is a 3D low-poly village at dusk (Three.js); the chat box, the reaction card, the memories used and the memory log are plain HTML panels floating over it. Vanilla JS and one CSS file, **no build step**. The only dependency is Three.js, loaded from a CDN through an import map.

## Open it

**Standalone, with mock data** (no backend needed):

```bash
cd web
python3 -m http.server 8000
# then open http://localhost:8000/?mock=1
```

**Against the real backend:** have the FastAPI app serve this folder at `/` next to its `/api/*` routes, then open the page with no query string. If the backend runs on another local port instead, open `http://localhost:8000/?api=http://localhost:<port>` (the backend then needs CORS for this origin).

| URL | What happens |
|---|---|
| `/` | Uses the live API. If it is unreachable at page load, falls back to mock mode and says so. |
| `/?mock=1` | Always mock mode. |
| `/?mock=0` | Never mock. Shows the API error instead. **Use this for the judged demo**, so fake data can never appear by accident. |
| `/?api=http://localhost:9000` | Calls a backend on another local port. Only `http://localhost` and `http://127.0.0.1` are accepted. |

Mock mode is loud on purpose: a MOCK banner in the header, a MOCK tag over the 3D town, MOCK tags on the reaction and graph panels, and every mock line, memory and event starts with `MOCK`. Mock memory lives in the page, so it resets on reload. Only the real backend persists.

**The page needs the internet once**, to fetch Three.js from jsDelivr (the browser caches it afterwards, so load the page before going on stage). If the CDN or WebGL is unavailable, the page says so and keeps working in 2D: the roster, the chat, the reaction card, the memory log and the gossip graph do not depend on the 3D scene. It must be served over `http://`, not opened as a `file://`.

## The 3D town

- One stall per character in `/api/state`, in that order, standing in a crescent that faces you. Above each: the character's emoji in a **mood ring** (calm green, wary amber, hostile red, banned grey with an X), a name plate, and a **price tag** with the current multiplier.
- **Camera:** it sways slowly on its own. Drag to orbit, scroll to zoom. Click a stall (or a roster chip) and it flies to that character. "Whole town", or a double-click on the ground, flies back out.
- **Gossip:** when a reaction comes back, glowing particles travel along an arc from the character the memory came from to the character who reacted, and the arc is labelled with the tie between them, for example `cousin of`. The arc stays, with a slow stream along it, until the next action. A reaction that used only its own memories gets a spiral around that character instead.
- **Gossip graph** (top bar) opens the full 2D graph in a panel over the town. The town reframes itself into the space that is left.
- **📜 Ask Aldous** (top bar) opens the Town Historian's panel in the same space, so it closes the graph and the graph closes it. Ask how the town was built (the question box comes prefilled) and he answers from the build's own chronicle: the answer, with the Entire checkpoint ID lit up wherever it appears, the sources the entry names, and a link to the checkpoints on Entire.
- Built for a projector: one screen, no scrolling, at 1440x900 and at 16:9. It renders at up to 2x pixel ratio and drops the ratio by itself if the machine cannot hold 60fps.

## Files

| File | Role |
|---|---|
| `index.html` | Page skeleton, the import map for Three.js, and a strict Content-Security-Policy. |
| `styles.css` | The only stylesheet. Sized in `rem`; the root font size follows the viewport, so 1440x900 is the reference and other projector resolutions scale without scrolling. |
| `api.js` | API client, plus the live-or-mock decision. |
| `app.js` | Rendering and interaction. Holds no character, price or reaction data. Works out the gossip hops from `/api/graph`. |
| `scene.js` | The 3D town (ES module, imports Three.js). Draws the cast and the hops it is handed. Houses vary by a hash of the character's name, not by who they are. |
| `graph.js` | Force-directed gossip graph on a 2D canvas. Draws whatever `/api/graph` returns. |
| `mock.js` | Fake backend. Fetched only in mock mode. All mock data stays in this file. |

## API contract the UI expects

```
POST /api/act    {character, action}
              -> {decision: {price_multiplier, refuse, line, memories_used: [str]}, event_id}
GET  /api/state -> {characters: [{name, role, emoji, price_multiplier, mood}],
                    events: [{id, text, status}]}
GET  /api/graph -> {nodes: [{id, label, type}], edges: [{source, target, label}],
                    highlight: [node ids]}
POST /api/reset
POST /api/aldous {question}
              -> {answer, checkpoint_id, sources: [str]}
```

Notes for whoever implements the backend:

- **The cast comes from `/api/state`.** The UI renders the characters it is given, in that order. Nothing about who exists or who is related is in the frontend.
- `mood` is one of `calm`, `wary`, `hostile`, `banned`. Event `status` is one of `pending`, `cognifying`, `stored`. Other values are shown as plain text.
- `highlight` is the path the last reaction recalled, **in order**, ending at the character who reacted, for example `[<event id>, <Mara's node id>, <Bram's node id>]`. In the 2D graph every edge whose two ends are both in the list glows, and a spark walks the list in order. An event id in `highlight` also marks that entry as "recalled" in the memory log.
- **The 3D gossip arcs come from the same `highlight`.** The characters in it, in order, are the hops: `[event, Mara, Bram]` draws one arc, Mara to Bram. A `highlight` that does not end at the character who just reacted is treated as stale and ignored. Without at least two characters in it there is no arc, only the spiral for "used its own memories" (when `memories_used` is not empty).
- **The label on an arc is read from `edges`, never from the frontend.** A direct edge between the two characters gives its `label` (`cousin_of` is shown as `cousin of`). With no direct edge, the UI looks for the shortest route of up to 3 edges through nodes that are neither characters nor events, such as a shared Family node, and shows the edge labels and that node's label (`member of · Thornwood family`). If the graph holds no tie, the arc has no relationship label.
- A graph node counts as a character when its `label` or `id` matches a character `name` from `/api/state` (case-insensitive), or its `type` contains `character`. Types containing `event`, `grudge` and `family` get their own styling. Underscores in edge labels are shown as spaces.
- Optional: a character may carry `wares: [{item, base_price}]`. The price box then shows `base × multiplier = total` per item. Without it the box shows `base ×2.0`.
- `/api/act` may take up to 90 s before the UI gives up. A "thinking…" beat with a running clock covers the wait, and the character's badge pulses in the town. Errors are shown as errors. The UI never substitutes a made-up reaction.
- After an action the UI polls `/api/state` every 3 s **only while** an event is `pending` or `cognifying`, then stops. `/api/graph` is fetched after each action, on Refresh, and when the event list changes. Keep both cheap (no LLM calls).
- `/api/aldous` may take up to 120 s before the UI gives up (it usually answers within a minute), with the same "thinking…" beat. An error, such as `503` when the store holds no chronicle, is shown as an error with its `detail`. In mock mode the answer is a canned one from `mock.js`, tagged MOCK, with a checkpoint ID that is plainly not real.
- All text from the API is inserted as text, never as HTML.

## Quick buttons

The quick buttons send a fixed player line through the same `POST /api/act`:

| Button | `character` | `action` |
|---|---|---|
| Insult | selected | `I insult you to your face: your work is worthless garbage.` |
| Buy | selected | `I'd like to buy something. What will it cost me?` |
| Apologize | selected | `I'm truly sorry for how I behaved. I apologize.` |
| Do a favor | selected | `I do you a favor: I spend the morning helping in your shop, free of charge.` |
| Drink amnesia potion | `Wenna` | `I buy the amnesia potion from Wenna and drink it.` |

"Reset town" needs two presses and calls `POST /api/reset`.

## Three.js without a build step

**Decision:** Three.js comes straight from jsDelivr through an `<script type="importmap">` in `index.html`, and `scene.js` is a plain ES module that does `import * as THREE from "three"`. There is no bundler, no `package.json` and no `node_modules`.

**Why:** this is a hackathon page that has to ship today and be served as static files by the FastAPI app. A bundler would add an install step, a build step and a second thing that can break on demo day, for one dependency. The import map gives the same bare `three` imports a bundler would, so moving to one later means deleting the map and nothing else.

**What it costs, and what covers it:**

- The page depends on a CDN at load time. Covered by the 2D fallback described above, and by pinning an exact version (`three@0.187.0`), so the code cannot change under us.
- Third-party script. Covered by Subresource Integrity: the import map's `integrity` block carries a `sha384` for each of the three files that are fetched (`three.module.js`, `three.core.js`, `OrbitControls.js`), and the CSP allows scripts only from this origin and from that one versioned path on jsDelivr. The import map is inline, so the CSP also carries its `sha256`.

**To change the Three.js version**, update the URLs in the import map, then both sets of hashes:

```bash
# 1. sha384 for each URL listed under "integrity"
curl -s https://cdn.jsdelivr.net/npm/three@<version>/build/three.module.js | openssl dgst -sha384 -binary | openssl base64 -A

# 2. sha256 of the import map itself, for script-src in the CSP meta tag
#    (the exact text between <script type="importmap"> and </script>)
python3 -c "import re,hashlib,base64;h=open('index.html',encoding='utf-8').read();print(base64.b64encode(hashlib.sha256(re.search(r'<script type=\"importmap\">(.*?)</script>',h,re.S).group(1).encode()).digest()).decode())"
```

A wrong hash fails closed: the browser refuses the script, the console says which hash it expected, and the page falls back to 2D. Checked in Chrome 159.
