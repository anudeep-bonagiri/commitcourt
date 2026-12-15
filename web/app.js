// Grudge UI. Renders what the API returns: the cast, moods, prices, reactions,
// remembered events and the gossip graph all come from the backend (or from
// mock.js in mock mode). The only text authored here is what the PLAYER says
// through the quick buttons. Aldous's answer, its checkpoint ID and its sources
// come from /api/aldous the same way.
//
// The town itself is drawn in 3D by scene.js (Three.js). This file hands it the
// same data the 2D panels show and nothing more.
(function () {
  "use strict";

  const Grudge = window.Grudge;
  const $ = (id) => document.getElementById(id);

  const KNOWN_MOODS = ["calm", "wary", "hostile", "banned"];
  const KNOWN_STATUSES = ["pending", "cognifying", "stored"];
  const POLL_MS = 3000;
  const POLL_LIMIT = 60; // stop waiting on a stuck event after ~3 minutes
  const ENTIRE_URL = "https://entire.com/gh/Jynx-hub/grudge"; // where the build's checkpoints can be read

  // Player-side shortcuts. `target` pins the action to one character.
  const QUICK = [
    { id: "insult", icon: "🗯️", label: "Insult", say: "I insult you to your face: your work is worthless garbage." },
    { id: "buy", icon: "🪙", label: "Buy", say: "I'd like to buy something. What will it cost me?" },
    { id: "apologize", icon: "🙏", label: "Apologize", say: "I'm truly sorry for how I behaved. I apologize." },
    { id: "favor", icon: "🤝", label: "Do a favor", say: "I do you a favor: I spend the morning helping in your shop, free of charge." },
    { id: "potion", icon: "🧪", label: "Drink amnesia potion", target: "Wenna", say: "I buy the amnesia potion from Wenna and drink it." },
  ];

  const S = {
    client: null,
    mode: "connecting", // "live" | "mock"
    bootError: null,
    characters: [],
    events: [],
    graph: { nodes: [], edges: [], highlight: [] },
    selected: null,
    busy: false,
    turn: null, // {character, action, status: "thinking"|"done"|"error", decision, error, startedAt}
    freshEventId: null,
    awaitingEventId: null,
    aldous: null, // {status: "thinking"|"done"|"error", reply, error, startedAt}
  };

  let graphView = null;
  let town3d = null; // the 3D town, once scene.js has loaded
  let gossipSig = "";
  let pollTimer = null;
  let pollCount = 0;
  let thinkingTimer = null;
  let aldousTimer = null;
  let resetArmTimer = null;
  let stateSig = "";
  let eventSig = "";

  // ---------- helpers ----------

  function el(tag, attrs, ...kids) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(attrs || {})) {
      if (value == null || value === false) continue;
      if (key === "class") node.className = value;
      else if (key === "text") node.textContent = value;
      else if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
      else if (key in node) node[key] = value;
      else node.setAttribute(key, value === true ? "" : value);
    }
    for (const kid of kids.flat()) {
      if (kid != null && kid !== false) node.append(kid);
    }
    return node;
  }

  const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();

  function findCharacter(name) {
    return S.characters.find((c) => same(c.name, name)) || null;
  }

  function multiplierOf(value) {
    const m = Number(value);
    return Number.isFinite(m) && m >= 0 ? m : 1;
  }

  function trimNumber(n) {
    return String(Math.round(n * 100) / 100);
  }

  function formatMultiplier(m) {
    const text = trimNumber(m);
    return `×${text.includes(".") ? text : text + ".0"}`;
  }

  function describeMultiplier(m) {
    if (m === 1) return "the fair price";
    if (m === 2) return "double";
    if (m === 3) return "triple";
    if (m > 1) return `${Math.round((m - 1) * 100)}% extra`;
    return `${Math.round((1 - m) * 100)}% off`;
  }

  function moodChip(mood) {
    const text = String(mood || "unknown").toLowerCase();
    const cls = KNOWN_MOODS.includes(text) ? text : "unknown";
    return el("span", { class: `mood mood-${cls}`, text });
  }

  function priceClass(m) {
    if (m > 1) return "is-up";
    if (m < 1) return "is-down";
    return "";
  }

  // ---------- town ----------

  // The roster strip under the 3D town: the same cast, as buttons. It is also the whole
  // town view when the 3D scene cannot load.
  function renderTown() {
    const root = $("town");
    root.replaceChildren();
    if (!S.characters.length) {
      root.append(
        el("p", {
          class: "town-empty",
          text: S.bootError ? `The town is out of reach. ${S.bootError.message}` : "Waking the town…",
        })
      );
    }
    for (const c of S.characters) {
      const m = multiplierOf(c.price_multiplier);
      const mood = String(c.mood || "").toLowerCase();
      const thinking = S.turn && S.turn.status === "thinking" && same(S.turn.character, c.name);
      root.append(
        el(
          "button",
          {
            type: "button",
            class: [
              "chip",
              KNOWN_MOODS.includes(mood) ? `chip-${mood}` : "",
              same(c.name, S.selected) ? "is-selected" : "",
              thinking ? "is-thinking" : "",
            ].join(" "),
            ariaPressed: String(same(c.name, S.selected)),
            title: c.role ? `${c.name}, ${c.role}` : c.name,
            onclick: () => selectCharacter(c.name),
          },
          el(
            "span",
            { class: "chip-who" },
            el("span", { class: "chip-emoji", text: c.emoji || "❔" }),
            el("span", { class: "chip-name", text: c.name })
          ),
          el(
            "span",
            { class: "chip-foot" },
            el("span", { class: `chip-price ${priceClass(m)}`, text: formatMultiplier(m), title: "current price multiplier" }),
            moodChip(c.mood)
          )
        )
      );
    }
    syncScene();
  }

  // The 3D town gets exactly what the roster shows: the cast as /api/state returned it.
  function syncScene() {
    if (!town3d) return;
    const rebuilt = town3d.setCast(
      S.characters.map((c) => {
        const m = multiplierOf(c.price_multiplier);
        return { name: c.name, role: c.role, emoji: c.emoji, mood: c.mood, priceText: formatMultiplier(m), priceTone: priceClass(m) };
      })
    );
    town3d.setSelected(S.selected);
    town3d.setThinking(S.turn && S.turn.status === "thinking" ? S.turn.character : null);
    if (rebuilt) {
      gossipSig = ""; // new stalls: the arcs have to be drawn again
      updateGossip();
    }
  }

  function selectCharacter(name) {
    S.selected = name;
    renderTown();
    renderAction();
    $("action-text").focus();
    if (town3d) town3d.focus([name]);
  }

  // ---------- action box ----------

  function renderAction() {
    const who = S.selected ? findCharacter(S.selected) : null;
    $("action-target").textContent = who ? `facing ${who.emoji || ""} ${who.name}` : "pick a townsperson first";
    const blocked = S.busy || !who;
    $("action-text").disabled = S.busy || !S.characters.length;
    $("btn-send").disabled = blocked;
    $("btn-reset").disabled = S.busy; // a reset mid-turn would race the reply still on its way
    $("btn-send").textContent = S.busy ? "Waiting…" : "Say it";

    const quick = $("quick");
    quick.replaceChildren();
    for (const q of QUICK) {
      const target = q.target ? findCharacter(q.target) : who;
      quick.append(
        el(
          "button",
          {
            type: "button",
            class: `btn btn-quick quick-${q.id}`,
            disabled: S.busy || !target,
            title: target ? `${target.name}: “${q.say}”` : "",
            onclick: () => act(target.name, q.say),
          },
          el("span", { class: "quick-icon", text: q.icon }),
          el("span", { text: q.label }),
          q.target ? el("span", { class: "quick-target", text: q.target }) : null
        )
      );
    }
  }

  // ---------- response ----------

  function renderEmptyResponse() {
    return el(
      "div",
      { class: "resp-empty" },
      el("span", { class: "resp-empty-mark", text: "🕯️" }),
      el("p", { class: "resp-empty-title", text: "Nobody has reacted yet." }),
      el("p", {
        class: "resp-empty-sub",
        text: "Pick a townsperson, then say or do something. Each reaction is recalled from the town's memory graph at that moment, and the memories it used show up here.",
      })
    );
  }

  // The waiting beat: flames, who is busy, and a clock running from startedAt.
  // Returns the node and the clock's timer, which the caller clears on its next render.
  function thinkingBeat(startedAt, title, sub) {
    const seconds = () => `${Math.round((Date.now() - startedAt) / 1000)}s`;
    const elapsed = el("span", { class: "thinking-clock", text: seconds() });
    const timer = setInterval(() => {
      elapsed.textContent = seconds();
    }, 250);
    const node = el(
      "div",
      { class: "thinking" },
      el("div", { class: "thinking-flames", ariaHidden: "true" }, el("i"), el("i"), el("i")),
      el("p", { class: "thinking-title" }, title),
      el("p", { class: "thinking-sub" }, sub, " · ", elapsed)
    );
    return { node, timer };
  }

  function renderThinking(turn, who) {
    clearInterval(thinkingTimer);
    const beat = thinkingBeat(
      turn.startedAt,
      [el("strong", { text: who.name }), " is thinking…"],
      S.mode === "mock" ? "MOCK · pretending to search memory" : `recalling what ${who.name} saw or was told`
    );
    thinkingTimer = beat.timer;
    return beat.node;
  }

  function renderPrice(decision, who) {
    const m = multiplierOf(decision.price_multiplier);
    const refused = Boolean(decision.refuse);
    const wares = Array.isArray(who.wares) ? who.wares.filter((w) => w && Number.isFinite(Number(w.base_price))) : [];

    const box = el("div", { class: `price ${refused ? "is-refused" : priceClass(m)}` });
    box.append(el("span", { class: "box-label", text: "Price" }));
    if (refused) {
      box.append(
        el("span", { class: "stamp", text: "Refused" }),
        el("p", { class: "price-note", text: `${who.name} will not serve you.` })
      );
      return box;
    }
    box.append(
      el("p", { class: "price-formula" }, el("span", { class: "price-base", text: "base" }), " ", el("strong", { text: formatMultiplier(m) })),
      el("p", { class: "price-note", text: describeMultiplier(m) })
    );
    if (wares.length) {
      const list = el("ul", { class: "price-wares" });
      for (const w of wares.slice(0, 2)) {
        const base = Number(w.base_price);
        list.append(
          el(
            "li",
            null,
            el("span", { class: "ware-name", text: String(w.item || "item") }),
            el("span", { class: "ware-math", text: `${trimNumber(base)} ${formatMultiplier(m)} = ` }),
            el("strong", { text: `${trimNumber(base * m)}c` })
          )
        );
      }
      box.append(list);
    }
    return box;
  }

  function renderMemories(turn, who) {
    const used = turn.decision.memories_used;
    const memories = Array.isArray(used) ? used.map(String) : [];
    const open = turn.memoriesOpen == null ? memories.length > 0 : turn.memoriesOpen;
    const details = el("details", { class: "memories", open });
    details.addEventListener("toggle", () => {
      turn.memoriesOpen = details.open;
    });
    details.append(
      el(
        "summary",
        null,
        el("span", { class: "box-label", text: "Memories used" }),
        el("span", { class: "memories-count", text: String(memories.length) })
      )
    );
    if (!memories.length) {
      details.append(el("p", { class: "memories-none", text: `${who.name} recalled nothing about you.` }));
      return details;
    }
    details.append(el("ul", { class: "memories-list" }, memories.map((m) => el("li", { text: m }))));
    return details;
  }

  function renderResponse() {
    const root = $("response");
    clearInterval(thinkingTimer);
    root.replaceChildren();
    const turn = S.turn;
    root.className = `panel response${turn ? ` is-${turn.status}` : ""}`;
    if (!turn) {
      root.append(renderEmptyResponse());
      return;
    }

    const who = findCharacter(turn.character) || { name: turn.character, role: "", emoji: "❔" };
    root.append(
      el(
        "div",
        { class: "resp-head" },
        el("span", { class: "resp-emoji", text: who.emoji || "❔" }),
        el("div", { class: "resp-who" }, el("strong", { text: who.name }), el("span", { text: who.role || "" })),
        turn.status === "done" ? moodChip(who.mood) : null
      ),
      el("p", { class: "resp-you" }, el("span", { class: "resp-you-label", text: "You" }), `“${turn.action}”`)
    );

    if (turn.status === "thinking") {
      root.append(renderThinking(turn, who));
      return;
    }
    if (turn.status === "error") {
      root.append(
        el(
          "div",
          { class: "resp-error" },
          el("p", { class: "resp-error-title", text: `${who.name} did not answer.` }),
          el("p", { class: "resp-error-sub", text: turn.error }),
          el("p", { class: "resp-error-sub", text: "Nothing is made up when the backend fails. Try again once it is back." })
        )
      );
      return;
    }

    const decision = turn.decision;
    root.append(
      el("blockquote", { class: "resp-line", text: String(decision.line || "…") }),
      el("div", { class: "resp-foot" }, renderPrice(decision, who), renderMemories(turn, who))
    );
  }

  // ---------- memory log ----------

  function renderLog() {
    const list = $("log");
    list.replaceChildren();
    const recalled = new Set((S.graph.highlight || []).map(String));
    const counts = { pending: 0, cognifying: 0, stored: 0 };

    for (const ev of S.events.slice().reverse()) {
      const raw = String(ev.status || "unknown").toLowerCase();
      const status = KNOWN_STATUSES.includes(raw) ? raw : "unknown";
      if (status in counts) counts[status] += 1;
      const isRecalled = recalled.has(String(ev.id));
      list.append(
        el(
          "li",
          {
            class: ["log-item", `log-${status}`, isRecalled ? "is-recalled" : "", same(ev.id, S.freshEventId) ? "is-fresh" : ""].join(" "),
          },
          el(
            "div",
            { class: "log-meta" },
            el("span", { class: `badge badge-${status}`, text: raw }),
            isRecalled ? el("span", { class: "badge badge-recalled", text: "recalled" }) : null
          ),
          el("p", { class: "log-text", text: String(ev.text || "") })
        )
      );
    }
    if (!S.events.length) {
      list.append(el("li", { class: "log-empty", text: "Nothing remembered yet." }));
    }

    const waiting = counts.pending + counts.cognifying;
    $("log-count").textContent = S.events.length ? `${counts.stored} stored${waiting ? ` · ${waiting} settling` : ""}` : "";
  }

  // ---------- graph ----------

  function renderGraph() {
    graphView.setData(S.graph, S.characters);
    const lit = (S.graph.highlight || []).length;
    $("graph-note").textContent = lit ? "glowing: what the last reaction recalled" : "who knows whom, and what they saw";
    updateGossip();
  }

  // The graph and Aldous open in the same space over the town, so one closes the other.
  function setGraphOpen(open) {
    $("graph-panel").hidden = !open;
    $("btn-graph").setAttribute("aria-pressed", String(open));
    if (open) setAldousOpen(false);
    measureStage();
  }

  // ---------- Aldous, the Town Historian ----------

  function setAldousOpen(open) {
    $("aldous-panel").hidden = !open;
    $("btn-aldous").setAttribute("aria-pressed", String(open));
    if (open) {
      setGraphOpen(false);
      $("aldous-question").focus();
    }
    measureStage();
  }

  // Text with every mention of the checkpoint ID lit up.
  function citing(text, checkpointId) {
    if (!checkpointId) return [text];
    return text
      .split(checkpointId)
      .flatMap((part, i) => (i ? [el("mark", { class: "checkpoint", text: checkpointId }), part] : [part]));
  }

  function renderAldousReply(reply) {
    const checkpointId = String(reply.checkpoint_id || "").trim();
    const sources = Array.isArray(reply.sources) ? reply.sources.map(String) : [];
    return [
      el("blockquote", { class: "aldous-line" }, citing(String(reply.answer || "…"), checkpointId)),
      el(
        "div",
        { class: "aldous-cite" },
        el(
          "p",
          { class: "aldous-cite-row" },
          el("span", { class: "box-label", text: "Entire checkpoint" }),
          checkpointId
            ? el("mark", { class: "checkpoint", text: checkpointId })
            : el("span", { class: "aldous-none", text: "Aldous cited none." }),
          el("a", { class: "aldous-link", href: ENTIRE_URL, target: "_blank", rel: "noopener", text: "Read the checkpoints on Entire ↗" })
        ),
        el("span", { class: "box-label", text: "Sources" }),
        sources.length
          ? el("ul", { class: "memories-list aldous-sources" }, sources.map((source) => el("li", { text: source })))
          : el("p", { class: "aldous-none", text: "Aldous named no sources." })
      ),
    ];
  }

  function renderAldous() {
    const root = $("aldous-answer");
    const ask = S.aldous;
    const waiting = Boolean(ask && ask.status === "thinking");
    clearInterval(aldousTimer);
    root.replaceChildren();
    $("aldous-question").disabled = waiting;
    $("btn-ask").disabled = waiting || !S.client;
    $("btn-ask").textContent = waiting ? "Waiting…" : "Ask";

    if (!ask) {
      root.append(
        el(
          "div",
          { class: "resp-empty" },
          el("p", {
            class: "resp-empty-sub",
            text: "Aldous keeps the chronicle of how this town was built: an Entire checkpoint from the build, loaded into the town's memory. Ask, and he reads his answer out of it.",
          })
        )
      );
    } else if (waiting) {
      const beat = thinkingBeat(
        ask.startedAt,
        [el("strong", { text: "Aldous" }), " is leafing through the chronicle…"],
        S.mode === "mock" ? "MOCK · pretending to read the chronicle" : "recalling the build's checkpoint · this can take a minute"
      );
      aldousTimer = beat.timer;
      root.append(beat.node);
    } else if (ask.status === "error") {
      root.append(
        el(
          "div",
          { class: "resp-error", role: "alert" },
          el("p", { class: "resp-error-title", text: "Aldous did not answer." }),
          el("p", { class: "resp-error-sub", text: ask.error }),
          el("p", { class: "resp-error-sub", text: "Nothing is made up when the chronicle cannot be read. Try again once it is back." })
        )
      );
    } else {
      root.append(...renderAldousReply(ask.reply));
    }
  }

  async function askAldous() {
    const box = $("aldous-question");
    if (!S.client || (S.aldous && S.aldous.status === "thinking")) return;
    const question = box.value.trim() || box.defaultValue;
    box.value = question;

    S.aldous = { status: "thinking", startedAt: Date.now() };
    renderAldous();
    try {
      const reply = await S.client.aldous(question);
      if (!reply || typeof reply.answer !== "string") throw new Error("The reply had no answer in it.");
      S.aldous = { ...S.aldous, status: "done", reply };
    } catch (err) {
      S.aldous = { ...S.aldous, status: "error", error: err && err.message ? err.message : String(err) };
    }
    renderAldous();
  }

  // ---------- gossip in the 3D town ----------

  // Works out, from /api/graph alone, the hops the last reaction's memory travelled between
  // characters: [{from, to, label}] in order. `highlight` gives the path and the edges give
  // the tie. Nothing about who is related to whom lives in this file.
  function gossipHops() {
    const castNames = new Map(S.characters.map((c) => [String(c.name).toLowerCase(), c.name]));
    const nameOf = new Map(); // node id -> character name
    const idsOf = new Map(); // character name -> node ids
    const labelOf = new Map();
    const kindOf = new Map();
    for (const n of S.graph.nodes) {
      const id = String(n.id);
      const label = String(n.label == null ? n.id : n.label);
      const name = castNames.get(label.toLowerCase()) || castNames.get(id.toLowerCase());
      labelOf.set(id, Grudge.prettifyLabel(label));
      kindOf.set(id, Grudge.kindOfNode(n.type));
      if (!name) continue;
      nameOf.set(id, name);
      idsOf.set(name, [...(idsOf.get(name) || []), id]);
    }
    const links = new Map(); // node id -> [{to, label}], both directions
    for (const e of S.graph.edges) {
      const a = String(e.source);
      const b = String(e.target);
      const label = Grudge.prettifyLabel(e.label);
      links.set(a, [...(links.get(a) || []), { to: b, label }]);
      links.set(b, [...(links.get(b) || []), { to: a, label }]);
    }

    // The tie between two characters, read off the graph: a direct edge if there is one,
    // otherwise the shortest route through shared nodes such as a family.
    function tie(from, to) {
      const goals = new Set(idsOf.get(to) || []);
      let trails = (idsOf.get(from) || []).map((id) => ({ id, parts: [] }));
      const seen = new Set(trails.map((t) => t.id));
      for (let depth = 0; depth < 3 && trails.length; depth++) {
        const found = [];
        const next = [];
        for (const trail of trails) {
          for (const link of links.get(trail.id) || []) {
            if (goals.has(link.to)) {
              found.push([...trail.parts, link.label]);
            } else if (!seen.has(link.to) && !nameOf.has(link.to) && kindOf.get(link.to) !== "event") {
              seen.add(link.to);
              next.push({ id: link.to, parts: [...trail.parts, link.label, labelOf.get(link.to)] });
            }
          }
        }
        if (found.length) {
          const parts = depth === 0 ? found.flat() : found[0];
          return [...new Set(parts.filter(Boolean))].slice(0, 3).join(" · ");
        }
        trails = next;
      }
      return "";
    }

    const done = S.turn && S.turn.status === "done" ? S.turn : null;
    let chain = [];
    for (const id of S.graph.highlight || []) {
      const name = nameOf.get(String(id));
      if (name && name !== chain[chain.length - 1]) chain.push(name);
    }
    // A path that does not end at whoever just spoke belongs to an older reaction.
    if (done && chain.length && !same(chain[chain.length - 1], done.character)) chain = [];
    if (chain.length > 1) {
      return chain.slice(1).map((to, i) => ({ from: chain[i], to, label: tie(chain[i], to) }));
    }

    // No hop between characters: if the reaction still cited memories, they were its own.
    const who = done ? findCharacter(done.character) : null;
    const cited = done && Array.isArray(done.decision.memories_used) ? done.decision.memories_used.length : 0;
    return who && cited ? [{ from: who.name, to: who.name, label: "" }] : [];
  }

  // Plays the arcs for the last reaction, once per reaction, and frames whoever is on the path.
  function updateGossip() {
    if (!town3d) return;
    const waiting = S.turn && S.turn.status !== "done";
    const hops = waiting ? [] : gossipHops();
    const sig = JSON.stringify(hops) + (S.turn ? S.turn.startedAt : "");
    if (sig === gossipSig) return;
    gossipSig = sig;
    town3d.setGossip(hops);
    const onPath = [...new Set(hops.flatMap((hop) => [hop.from, hop.to]))];
    if (onPath.length > 1) town3d.focus(onPath);
  }

  // Tells the 3D town which part of the window the panels leave uncovered, so it frames itself there.
  function measureStage() {
    if (!town3d) return;
    const stage = $("stage").getBoundingClientRect();
    const open = [$("graph-panel"), $("aldous-panel")].find((panel) => !panel.hidden);
    const top = $("btn-overview").getBoundingClientRect().bottom; // below the row of stage buttons
    const floor = (open || $("town")).getBoundingClientRect().top;
    town3d.setFreeRect({ x: stage.left, y: top, w: stage.width, h: floor - top });
  }

  // Three.js comes from a CDN through the import map in index.html. If it cannot load (offline,
  // blocked, no WebGL) the roster, the chat and the 2D graph still run the whole town.
  async function loadScene() {
    const note = $("scene-note");
    const slow = setTimeout(() => {
      note.textContent = "Still fetching the 3D town from the CDN… everything else already works.";
      note.hidden = false;
    }, 8000);
    try {
      const { createTownScene } = await import("./scene.js");
      town3d = createTownScene($("scene"), $("scene-labels"), { onSelect: selectCharacter });
      document.body.classList.add("has-3d");
      note.hidden = true;
      measureStage();
      syncScene();
      updateGossip();
    } catch (err) {
      console.error(err);
      note.textContent =
        "The 3D town could not load (Three.js comes from a CDN and needs WebGL). Everything else still works: pick a townsperson below.";
      note.hidden = false;
      setGraphOpen(true);
    } finally {
      clearTimeout(slow);
    }
  }

  // ---------- data ----------

  function applyState(data) {
    S.characters = Array.isArray(data.characters) ? data.characters : [];
    S.events = Array.isArray(data.events) ? data.events : [];
    if (!S.selected || !findCharacter(S.selected)) {
      S.selected = S.characters.length ? S.characters[0].name : null;
    }
    if (S.awaitingEventId != null && S.events.some((ev) => same(ev.id, S.awaitingEventId))) {
      S.awaitingEventId = null;
    }

    const nextEventSig = JSON.stringify(S.events.map((ev) => [ev.id, ev.status]));
    const eventsChanged = nextEventSig !== eventSig;
    eventSig = nextEventSig;

    const nextStateSig = JSON.stringify(S.characters) + nextEventSig + S.selected;
    if (nextStateSig !== stateSig) {
      stateSig = nextStateSig;
      renderTown();
      renderAction();
      renderLog();
      if (S.turn && S.turn.status === "done") renderResponse();
      if (graphView) graphView.setData(S.graph, S.characters);
    }
    return eventsChanged;
  }

  function applyGraph(data) {
    S.graph = {
      nodes: Array.isArray(data && data.nodes) ? data.nodes : [],
      edges: Array.isArray(data && data.edges) ? data.edges : [],
      highlight: Array.isArray(data && data.highlight) ? data.highlight : [],
    };
    renderGraph();
    renderLog();
  }

  function setConnection(kind, text) {
    const pill = $("conn");
    pill.className = `conn conn-${kind}`;
    pill.textContent = text;
  }

  // Pulls state, and the graph too when asked or when the remembered events changed.
  async function refresh(opts) {
    const wantGraph = Boolean(opts && opts.graph);
    try {
      const eventsChanged = applyState(await S.client.state());
      if (S.bootError) {
        S.bootError = null;
        stateSig = "";
        renderTown();
      }
      if (wantGraph || eventsChanged) applyGraph(await S.client.graph());
      setConnection(S.mode === "mock" ? "mock" : "live", S.mode === "mock" ? "mock data" : "live · Cognee memory");
    } catch (err) {
      S.bootError = S.characters.length ? null : err;
      setConnection("error", "API error");
      console.error(err);
      if (!S.characters.length) renderTown();
    }
  }

  function settling() {
    return S.awaitingEventId != null || S.events.some((ev) => String(ev.status).toLowerCase() !== "stored");
  }

  // Polls only while an event is still pending or cognifying, so an idle page makes no requests.
  function schedulePoll() {
    clearTimeout(pollTimer);
    if (!settling() || pollCount >= POLL_LIMIT) return;
    pollTimer = setTimeout(async () => {
      pollCount += 1;
      await refresh();
      schedulePoll();
    }, POLL_MS);
  }

  async function act(character, action) {
    const text = String(action || "").trim();
    if (S.busy || !character || !text) return;

    S.busy = true;
    S.selected = character;
    S.turn = { character, action: text, status: "thinking", startedAt: Date.now() };
    renderTown();
    renderAction();
    renderResponse();
    updateGossip(); // clears the arcs of the previous reaction
    if (town3d) town3d.focus([character]);

    try {
      const result = await S.client.act(character, text);
      const decision = result && result.decision;
      if (!decision || typeof decision !== "object") throw new Error("The reply had no decision in it.");
      S.turn = { ...S.turn, status: "done", decision };
      if (result.event_id != null) {
        S.freshEventId = result.event_id;
        S.awaitingEventId = result.event_id;
      }
      $("action-text").value = "";
    } catch (err) {
      S.turn = { ...S.turn, status: "error", error: err && err.message ? err.message : String(err) };
    }

    S.busy = false;
    stateSig = "";
    renderTown();
    renderAction();
    renderResponse();
    $("action-text").focus();
    await refresh({ graph: true });
    pollCount = 0;
    schedulePoll();
  }

  async function resetTown() {
    const button = $("btn-reset");
    if (S.busy || !S.client) return;
    if (!button.classList.contains("is-armed")) {
      button.classList.add("is-armed");
      button.textContent = "Press again to wipe";
      resetArmTimer = setTimeout(disarmReset, 3500);
      return;
    }
    clearTimeout(resetArmTimer);
    button.disabled = true;
    button.textContent = "Resetting…";
    S.busy = true;
    renderAction();
    try {
      await S.client.reset();
      S.turn = null;
      S.freshEventId = null;
      S.awaitingEventId = null;
      renderResponse();
      if (town3d) town3d.focus([]);
    } catch (err) {
      S.turn = { character: S.selected || "The town", action: "Reset town", status: "error", error: err.message };
      renderResponse();
    }
    S.busy = false;
    disarmReset();
    stateSig = "";
    await refresh({ graph: true });
    renderAction();
    pollCount = 0;
    schedulePoll();
  }

  function disarmReset() {
    const button = $("btn-reset");
    button.classList.remove("is-armed");
    button.textContent = "Reset town";
  }

  // ---------- boot ----------

  function wire() {
    $("action-form").addEventListener("submit", (ev) => {
      ev.preventDefault();
      act(S.selected, $("action-text").value);
    });
    $("action-text").addEventListener("keydown", (ev) => {
      if (ev.key === "Enter" && !ev.shiftKey && !ev.isComposing) {
        ev.preventDefault();
        act(S.selected, $("action-text").value);
      }
    });
    $("btn-refresh").addEventListener("click", () => {
      if (!S.client) return;
      pollCount = 0;
      refresh({ graph: true }).then(schedulePoll);
    });
    $("btn-reset").addEventListener("click", resetTown);
    $("btn-graph").addEventListener("click", () => setGraphOpen($("graph-panel").hidden));
    $("btn-aldous").addEventListener("click", () => setAldousOpen($("aldous-panel").hidden));
    $("aldous-form").addEventListener("submit", (ev) => {
      ev.preventDefault();
      askAldous();
    });
    $("aldous-question").addEventListener("keydown", (ev) => {
      if (ev.key === "Enter" && !ev.shiftKey && !ev.isComposing) {
        ev.preventDefault();
        askAldous();
      }
    });
    $("btn-overview").addEventListener("click", () => town3d && town3d.focus([]));
    const watcher = new ResizeObserver(measureStage);
    watcher.observe($("stage"));
    watcher.observe($("town"));
  }

  async function boot() {
    wire();
    graphView = Grudge.createGraph($("graph"), $("graph-tip"));
    loadScene(); // not awaited: the panels work while Three.js is still on its way
    renderTown();
    renderAction();
    renderResponse();
    renderLog();
    renderAldous();

    let conn;
    try {
      conn = await Grudge.connect();
    } catch (err) {
      S.bootError = err;
      setConnection("error", "failed to start");
      renderTown();
      return;
    }

    S.client = conn.client;
    S.mode = conn.mode;
    renderAldous(); // the Ask button waits for a client
    if (conn.mode === "mock") {
      document.body.classList.add("is-mock");
      $("mock-banner").hidden = false;
      $("scene-mock").hidden = false;
      $("mock-reason").textContent = `${conn.reason} · fake responses from mock.js, not Cognee`;
    }
    if (conn.error) {
      S.bootError = conn.error;
      setConnection("error", "API error");
      renderTown();
      return;
    }
    if (conn.state) applyState(conn.state);
    await refresh({ graph: true });
    schedulePoll();
  }

  boot();
})();
