// The court screen. Polls /api/state and turns what changed into stage action.
// It decides nothing: text, citations, votes, cases and timings all come from
// the API, and everything is inserted as text.
(function () {
  "use strict";

  const Court = window.Court;
  const { api, el, caseName } = Court;
  const $ = (id) => document.getElementById(id);
  const stage = $("stage");
  const still = window.matchMedia("(prefers-reduced-motion: reduce)");
  const POLL_MS = 2000;

  // ---------- stage ----------
  const shelf = el("div", "shelf");
  shelf.id = "shelf";
  const cast = Court.buildRoom($("scene"), shelf);

  // Contain the 1440 x 900 stage; the art runs past it. rem follows, for the dialog.
  function fitStage() {
    const k = Math.min(window.innerWidth / 1440, window.innerHeight / 900);
    stage.style.transform = `translate(${(window.innerWidth - 1440 * k) / 2}px, ${(window.innerHeight - 900 * k) / 2}px) scale(${k})`;
    document.documentElement.style.fontSize = `${Math.max(16 * k, 11)}px`;
  }
  window.addEventListener("resize", fitStage);
  fitStage();

  // ---------- skippable time ----------
  const skips = new Set();
  function pause(ms) {
    if (still.matches) return Promise.resolve();
    return new Promise((done) => {
      const end = () => { clearTimeout(t); skips.delete(end); done(); };
      const t = setTimeout(end, ms);
      skips.add(end);
    });
  }
  function skip() { [...skips].forEach((f) => f()); }
  document.addEventListener("click", (ev) => { if (!ev.target.closest("dialog, nav, #tally, #lines, #foot, .chip")) skip(); });

  // ---------- state ----------
  let state = null;
  let down = null; // { since, message } while the API is unreachable
  let fresh = true; // first answer: show what already happened without replaying it
  let gen = 0; // bumped on a new trial, so old animations stop
  let show = blank();
  let queue = Promise.resolve();
  const phaseStart = {};

  function blank() {
    return { id: null, queued: {}, done: {}, full: {}, pending: 0 };
  }

  const SPEAKERS = {
    prosecution: { box: "pros", role: "Prosecution", match: /prosecut/i, actor: "prosecution", x: 425 },
    defense: { box: "def", role: "Defense", match: /defen/i, actor: "defense", x: 983 },
    instructions: { box: "judge", role: "The judge", match: /judge/i, actor: "judge", x: 720 },
  };
  // Everything that can fill the one open panel. "brief" is the judge while the room votes.
  const BOXES = { prosecution: "pros", defense: "def", instructions: "judge", brief: "brief", ruling: "holding" };
  function officer(match) {
    return ((state && state.officers) || []).find((o) => match.test(o.role || "")) || null;
  }

  function elapsed(key) {
    if (!phaseStart[key]) {
      let t = Number(sessionStorage.getItem(`court.${key}`));
      if (!t) { t = Date.now(); sessionStorage.setItem(`court.${key}`, String(t)); }
      phaseStart[key] = t;
    }
    return Math.floor((Date.now() - phaseStart[key]) / 1000);
  }
  function clock(key) {
    const n = el("span", "clock", `${elapsed(key)} s`);
    n.dataset.clock = key;
    return n;
  }
  setInterval(() => {
    document.querySelectorAll("[data-clock]").forEach((n) => { n.textContent = `${elapsed(n.dataset.clock)} s`; });
    if (down) paintNotice();
  }, 1000);

  // ---------- text ----------
  // Largest text that keeps the panel above the cast. Past the smallest size the
  // panel grows instead, so a speech is never cut.
  function fit(box) {
    const t = box.querySelector(".words");
    if (!t || !box.offsetHeight) return;
    const room = stage.dataset.view === "precedent" ? 270 : 388;
    for (let s = 28; s >= 18; s--) {
      t.style.fontSize = `${s}px`;
      if (box.offsetHeight <= room) break;
    }
  }

  // Types into a box already sized for the whole text, so nothing jumps.
  async function type(node, text, g) {
    const on = el("span");
    const off = el("span", "unsaid");
    node.replaceChildren(on, off);
    on.textContent = text;
    if (still.matches) return;
    let skipped = false;
    const end = () => { skipped = true; };
    skips.add(end);
    const t0 = performance.now();
    const speed = Math.max(60, text.length / 6); // at most six seconds
    while (!skipped && g === gen) {
      const n = Math.floor(((performance.now() - t0) / 1000) * speed);
      if (n >= text.length) break;
      on.textContent = text.slice(0, n);
      off.textContent = text.slice(n);
      await new Promise(requestAnimationFrame);
    }
    skips.delete(end);
    on.textContent = text;
    off.textContent = "";
  }

  const KIND = { statute: "Rule", case: "Case", evidence: "Evidence" };
  // True only for a case this room decided. That link is the one worth a colour.
  function isRoomCase(c) {
    if (c.kind !== "case") return false;
    const label = String(c.label);
    return roomCases().some((x) => label.includes(caseName(x)) || new RegExp(`\\bcase ${Number(x.number)}\\b`, "i").test(label));
  }
  function chip(c) {
    const b = el("button", `chip${isRoomCase(c) ? " ours" : ""}`);
    b.type = "button";
    b.append(el("b", "", KIND[c.kind] || "Source"), " ", el("span", "", c.label));
    b.addEventListener("click", (ev) => { ev.stopPropagation(); openQuote(c); });
    return b;
  }

  // Rules and cases before evidence, each once: they are what the room must see.
  function distinct(list) {
    const seen = new Set();
    const rank = { case: 0, statute: 1 };
    return (list || [])
      .filter((c) => { const k = `${c.kind}|${c.label}`; return !seen.has(k) && seen.add(k); })
      .sort((a, b) => (rank[a.kind] ?? 2) - (rank[b.kind] ?? 2));
  }

  // A cited rule or case leaves the shelf; evidence leaves the clerk's desk.
  function fly(c, toX) {
    if (still.matches) return;
    const card = el("div", `flier${isRoomCase(c) ? " ours" : ""}`, c.label);
    stage.appendChild(card);
    const from = c.kind === "evidence" ? [1080, 500] : [1270, 480];
    const anim = card.animate([
      { transform: `translate(${from[0]}px, ${from[1]}px) scale(.5) rotate(0deg)`, opacity: 0 },
      { transform: `translate(${from[0] - 10}px, ${from[1] - 50}px) scale(1) rotate(-5deg)`, opacity: 1, offset: 0.25 },
      { transform: `translate(${(from[0] + toX) / 2 - 80}px, 400px) scale(1.1) rotate(4deg)`, opacity: 1, offset: 0.6 },
      { transform: `translate(${toX - 90}px, 490px) scale(.6) rotate(0deg)`, opacity: 0 },
    ], { duration: 950, easing: "ease-in-out" });
    anim.onfinish = anim.oncancel = () => card.remove();
  }

  function panelHead(who) {
    const o = officer(who.match);
    const h = el("header");
    h.append(el("h2", "", who.role));
    if (o && o.name) h.append(el("span", "name", o.name));
    return h;
  }

  function paintSpeech(key) {
    const who = SPEAKERS[key];
    const box = $(who.box);
    const t = state.trial;
    const speech = t && t[key];
    if (speech && (show.done[key] || show.queued[key])) return; // speak() owns it
    if (box.dataset.state === "waiting" && box.dataset.trial === t.id) return;
    box.dataset.state = "waiting";
    box.dataset.trial = t.id;
    const w = el("p", "waiting", key === "instructions" ? "Looking up earlier cases. " : "Preparing the argument. ");
    w.append(clock(`${t.id}.${key === "instructions" ? "instructions" : "arguments"}`));
    box.replaceChildren(panelHead(who), w);
  }

  async function speak(key, speech, instant, g) {
    const who = SPEAKERS[key];
    const box = $(who.box);
    box.dataset.state = "said";
    const words = el("div", "words");
    const chips = el("div", "chips");
    const cites = distinct(speech.citations);
    cites.forEach((c) => chips.append(chip(c)));
    if (!cites.length) chips.append(el("span", "none", "No rule or case cited"));
    words.textContent = speech.text;
    box.replaceChildren(panelHead(who), words, chips);
    show.current = key;
    show.picked = null;
    layout();
    fit(box);
    if (instant) return;
    $("sr").textContent = `${who.role}: ${speech.text}`;
    const actor = cast[who.actor];
    actor.classList.add("speaking");
    [...chips.children].forEach((c) => c.classList.add("wait"));
    (async () => {
      for (let i = 0; i < cites.length; i++) {
        if (g !== gen) return;
        fly(cites[i], who.x);
        await pause(800);
        chips.children[i].classList.remove("wait");
      }
      [...chips.children].forEach((c) => c.classList.remove("wait"));
    })();
    await type(words, speech.text, g);
    actor.classList.remove("speaking");
    await pause(Math.min(6000, 1500 + speech.text.length * 10)); // time to read before the next speaker
  }

  // One line per side that is not open: who, and the rule they rely on.
  function paintLines(view, open) {
    const t = state.trial;
    const keys = ["prosecution", "defense", "instructions"].filter((k) => t[k] || (k !== "instructions" && view === "args"));
    if (view === "judge" && t.phase === "voting" && show.picked) keys.push("brief");
    if (view === "ruling" && open !== "ruling") keys.push("ruling");
    const items = keys.filter((k) => k !== open).map((k) => {
      const said = t[k] && (show.done[k] || show.current === k);
      const rule = said && distinct(t[k].citations).find((c) => c.kind === "statute");
      const text = k === "brief" ? "in short" : k === "instructions" && open === "brief" ? "the whole speech" : k === "ruling" ? t.ruling.verdict : !said ? "preparing" : rule ? rule.label : "no rule cited";
      return [k, k === "ruling" ? "The ruling" : k === "brief" ? "The judge" : SPEAKERS[k].role, text];
    });
    const box = $("lines");
    const key = JSON.stringify(items);
    if (box.dataset.key === key) return;
    box.dataset.key = key;
    const had = box.contains(document.activeElement);
    box.replaceChildren(...items.map(([k, who, text]) => {
      const b = el("button", "line");
      b.type = "button";
      b.setAttribute("aria-expanded", "false");
      b.append(el("b", "", who), " ", el("span", "", text));
      b.addEventListener("click", () => { show.picked = k; layout(); });
      return b;
    }));
    if (had && box.firstChild) box.firstChild.focus();
  }

  // While the room votes the judge gets one short paragraph: whole sentences
  // from the start of the speech. The line below it opens the full speech.
  function paintBrief(t) {
    const box = $("brief");
    if (box.dataset.trial === t.id) return;
    box.dataset.trial = t.id;
    const sentences = t.instructions.text.match(/[^.!?]+[.!?]+(?=\s|$)["')]*|[^.!?]+$/g) || [t.instructions.text];
    let text = "";
    for (const x of sentences) {
      if (text && (text + x).length > 190) break;
      text += x;
    }
    const chips = el("div", "chips");
    distinct(t.instructions.citations).forEach((c) => chips.append(chip(c)));
    box.replaceChildren(panelHead(SPEAKERS.instructions), el("div", "words", text.trim()), chips);
  }

  // ---------- the ruling ----------
  function pathCards(t) {
    const cited = (t.ruling.cites || []).map((n) => (state.cases || []).find((c) => c.number === n)).filter(Boolean);
    const row = [];
    (t.path || []).forEach((p, i) => {
      const type = String(p.type || "").toLowerCase();
      const isCase = /case|verdict|precedent/.test(type);
      const isLaw = /statute|rule/.test(type);
      if (i) {
        const a = el("div", "arrow");
        a.append(el("i"), el("b"));
        row.push(a);
      }
      const card = el("div", `step ${isCase ? "case" : isLaw ? "statute" : "commit"}`);
      card.append(el("small", "", isCase ? "This room's earlier case" : isLaw ? "Charged under" : "New commit"));
      const c = isCase && (cited.find((x) => p.label && String(p.label).includes(caseName(x))) || cited[0]);
      card.append(el("strong", "", isLaw || !isCase ? p.label : c ? caseName(c) : p.label));
      if (c) card.append(el("em", "", `Case ${c.number}: ${c.verdict}, the room voted ${c.guilty} to ${c.not_guilty}`));
      row.push(card);
    });
    return row;
  }

  function paintVerdict(t) {
    const r = t.ruling;
    const box = $("verdict");
    const byPrecedent = (t.decided_by || r.decided_by) === "precedent";
    const guilty = r.verdict === "GUILTY";
    box.classList.toggle("is-guilty", guilty);
    const facts = el("div", "facts");
    if (byPrecedent) {
      facts.append(el("p", "", "Ruled by precedent. No new vote."));
      if (typeof t.seconds === "number") {
        const p = el("p", "secs");
        p.append(el("b", "", t.seconds.toFixed(1)), " seconds from arraignment to ruling");
        facts.append(p);
      }
    } else {
      facts.append(el("p", "", `The room voted ${r.guilty} guilty to ${r.not_guilty} not guilty.${r.guilty === r.not_guilty ? " A tie acquits." : ""}`));
    }
    if (r.status === "entering") facts.append(el("p", "dim", "Being entered into the court's memory."));
    if (r.status === "entered") facts.append(el("p", "dim", `Entered as case ${r.number}.`));
    if (r.status === "failed") facts.append(el("p", "bad", "This ruling could not be saved to memory."));
    box.replaceChildren(el("div", "stamp", r.verdict), el("h2", "", caseName(r)), facts);
  }

  function rulingWords(t) {
    const r = t.ruling;
    const byPrecedent = (t.decided_by || r.decided_by) === "precedent";
    // By precedent the judge's speech is the ruling; the holding is in the case record.
    if (byPrecedent && t.instructions) return t.instructions.text;
    const sentence = r.sentence && !/^none\.?$/i.test(r.sentence) ? `Sentence: ${r.sentence}` : "";
    return [r.holding, sentence].filter(Boolean).join("\n\n");
  }

  function paintHolding(t) {
    const box = $("holding");
    const head = panelHead({ role: "The ruling", match: /judge/i });
    const chips = el("div", "chips");
    distinct(t.instructions && t.instructions.citations).forEach((c) => chips.append(chip(c)));
    if (t.issue) {
      let url = null;
      try { url = new URL(t.issue.url); } catch (err) { /* no link */ }
      if (t.issue.opened && url && url.protocol === "https:") {
        const a = el("a", "chip issue", "Open the GitHub issue");
        a.href = url.href;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        chips.append(a);
      } else if (t.issue.reason) chips.append(el("span", "none", `No issue opened: ${t.issue.reason}`));
    }
    const words = el("div", "words", rulingWords(t));
    box.replaceChildren(head, words, chips);
    fit(box);
    layout();
    return words;
  }

  function retrigger(node, cls, ms) {
    node.classList.remove(cls);
    void node.getBoundingClientRect();
    node.classList.add(cls);
    setTimeout(() => node.classList.remove(cls), ms);
  }

  async function rule(instant, g) {
    const t = state.trial;
    if (!t || !t.ruling) return;
    const byPrecedent = (t.decided_by || t.ruling.decided_by) === "precedent";
    const cards = byPrecedent ? pathCards(t) : [];
    $("path").replaceChildren(...cards);
    $("verdict").replaceChildren();
    $("holding").replaceChildren();
    show.ruling = byPrecedent ? "precedent" : "ruling";
    show.picked = null;
    layout();
    if (!instant) {
      $("verdict").classList.add("wait");
      $("holding").classList.add("wait");
      cards.forEach((c) => c.classList.add("wait"));
      for (const c of cards) {
        if (g !== gen) return;
        c.classList.remove("wait");
        await pause(c.classList.contains("arrow") ? 650 : 750);
      }
      if (g !== gen) return;
      cast.card.classList.add("slam");
      setTimeout(() => cast.card.classList.remove("slam"), 900);
      await pause(430);
      if (g !== gen) return;
      retrigger($("scene"), "shake", 600);
    }
    const latest = () => (state.trial && state.trial.id === t.id && state.trial.ruling ? state.trial : t);
    $("verdict").classList.remove("wait");
    paintVerdict(latest());
    show.gavel = true;
    paintShelf();
    if (!instant) {
      $("verdict").querySelector(".stamp").classList.add("slammed");
      const count = $("verdict").querySelector(".facts");
      count.classList.add("wait");
      setTimeout(() => count.classList.remove("wait"), still.matches ? 0 : 450);
      $("sr").textContent = `${t.ruling.verdict}. ${caseName(t.ruling)}.`;
      await pause(900);
    }
    if (g !== gen) return;
    $("holding").classList.remove("wait");
    const words = paintHolding(latest());
    if (!instant) {
      cast.judge.classList.add("speaking");
      await type(words, words.textContent, g);
      cast.judge.classList.remove("speaking");
    }
    if (g !== gen) return;
    show.done.ruling = JSON.stringify([latest().ruling, latest().issue, latest().seconds]);
    if (byPrecedent && t.ruling.verdict === "GUILTY") {
      cast.judge.classList.add("relieved");
      $("relief").hidden = false;
    }
    layout();
  }

  // ---------- layout ----------
  const WAITING = {
    evidence: ["Reading the evidence", "The clerk is collecting the diff and the agent session behind this commit."],
    precedent_check: ["Checking the record", "Which rule did it break, and has this room already decided a case under that rule?"],
    ruling: ["The vote is in", "The judge is reaching for the gavel."],
    closed: ["Closed", "This trial is closed."],
  };

  function viewOf() {
    const t = state && state.trial;
    if (!t) return "idle";
    if (show.ruling) return show.ruling;
    if (t.phase === "failed") return "failed";
    const argued = t.prosecution || t.defense || t.phase === "arguments";
    if (!argued || show.decided) return "wait";
    const spoken = show.done.prosecution && show.done.defense;
    return spoken && t.phase !== "arguments" ? "judge" : "args";
  }

  function layout() {
    const view = viewOf();
    const t = state && state.trial;
    const changed = stage.dataset.view !== view;
    stage.dataset.view = view;
    stage.dataset.phase = t ? t.phase : "";
    const note = $("note");
    if (view === "idle") note.replaceChildren(...idleNote());
    if (view === "failed") {
      note.replaceChildren(el("h2", "", "The trial stopped"), el("p", "bad", t.error ? Court.sentence(t.error) : "The server gave no reason."), docketButton("Open the docket"));
    }
    if (view === "wait") {
      const phase = show.decided ? "ruling" : t.phase;
      const key = `${t.id}.${phase}`;
      if (note.dataset.key !== key || changed) {
        const [title, text] = WAITING[phase] || [phase, ""];
        const p = el("p", "waiting", "Working. ");
        p.append(clock(key));
        note.replaceChildren(el("h2", "", title), el("p", "", text), p);
        note.dataset.key = key;
      }
    }
    if (view === "args" || view === "judge") for (const k of ["prosecution", "defense"]) paintSpeech(k);
    if (view === "judge") paintSpeech("instructions");
    arrange(view, t);
    cast.clerk.classList.toggle("speaking", Boolean(t) && t.phase === "evidence");
    cast.judge.classList.toggle("searching", Boolean(t) && /precedent_check|instructions/.test(t.phase) && !show.queued.instructions);
    shelf.classList.toggle("searched", Boolean(t) && /precedent_check|arguments|instructions/.test(t.phase));
  }

  // Opens one panel and puts the collapsed lines in the free column.
  function arrange(view, t) {
    const speaking = /args|judge|ruling/.test(view);
    $("lines").hidden = !speaking;
    // The vote board takes the right column, whoever is still speaking.
    const voting = speaking && t.phase === "voting";
    let open = null;
    if (view === "precedent") open = "ruling";
    if (speaking) {
      const usual = view === "ruling" ? "ruling" : view === "args" ? show.current || "prosecution"
        : voting && show.done.instructions ? "brief" : "instructions";
      open = show.picked || usual;
      if (open === "brief" && !voting) open = "instructions";
    }
    if (open === "brief") paintBrief(t);
    const right = view === "ruling" || view === "precedent" || (view === "args" && open === "defense" && !voting);
    const before = stage.dataset.open;
    stage.dataset.open = open || "";
    stage.dataset.side = right ? "right" : "left";
    for (const k in BOXES) $(BOXES[k]).classList.toggle("open", k === open);
    if (!speaking) return;
    if (before !== stage.dataset.open) fit($(BOXES[open]));
    paintLines(view, open);
    const above = view === "ruling" ? $("verdict") : voting ? $(BOXES[open]) : null;
    $("lines").classList.toggle("left", Boolean(above) || right);
    $("lines").style.top = `${above ? above.offsetTop + above.offsetHeight + 12 : 88}px`;
  }

  function docketButton(text) {
    const b = el("button", "primary needs-key", text);
    b.type = "button";
    b.addEventListener("click", openDocket);
    return b;
  }

  function idleNote() {
    if (!state) return [el("h2", "", "Opening the court"), el("p", "waiting", "Waiting for the server.")];
    const out = [el("h2", "", "No commit is on trial")];
    const last = roomCases().filter((c) => c.status !== "failed").pop();
    out.push(el("p", "", last
      ? `This room last decided ${caseName(last)}: ${last.verdict}${last.decided_by === "precedent" ? ", by precedent" : `, ${last.guilty} to ${last.not_guilty}`}.`
      : "This room has not decided a case yet."));
    out.push(docketButton("Pick a commit"));
    return out;
  }

  function paintHead() {
    const t = state && state.trial;
    const head = $("trial-head");
    const name = t ? (t.ruling && t.ruling.name) || Court.trialName(t.commit) : "";
    const key = t ? `${t.id} ${name}` : "";
    if (head.dataset.key === key) return;
    head.dataset.key = key;
    head.replaceChildren(...(t ? [el("strong", "", name), el("span", "", t.commit.subject)] : []));
  }

  function paintTally() {
    const t = state && state.trial;
    const open = Boolean(t) && t.phase === "voting";
    $("tally").hidden = !open;
    const tally = (t && t.tally) || { guilty: 0, not_guilty: 0 };
    for (const [id, n] of [["n-g", tally.guilty], ["n-n", tally.not_guilty]]) {
      if ($(id).textContent !== String(n)) {
        $(id).textContent = n;
        if (open && !still.matches) retrigger($(id), "bump", 400);
      }
    }
    const byPrecedent = t && t.decided_by === "precedent";
    cast.setVotes(byPrecedent ? 0 : tally.guilty, byPrecedent ? 0 : tally.not_guilty);
    cast.defendant.dataset.sweat = t ? Math.min(6, tally.guilty) : 0;
  }

  // ---------- the record shelf ----------
  const roomCases = () => visibleCases().filter((c) => c.source === "room");
  const sampleCases = () => visibleCases().filter((c) => c.source !== "room");

  function paintShelf() {
    const key = JSON.stringify(visibleCases());
    if (shelf.dataset.key === key) return;
    const known = new Set([...shelf.querySelectorAll("[data-n]")].map((n) => n.dataset.n));
    const first = !shelf.dataset.key;
    shelf.dataset.key = key;
    const row = (title, cases, cls) => {
      const r = el("div", `plank ${cls}`);
      const books = el("div", "books");
      for (const c of cases) {
        const b = el("button", `book ${c.status}`, c.number);
        b.type = "button";
        b.dataset.n = c.number;
        b.title = `${caseName(c)}: ${c.verdict}`;
        b.setAttribute("aria-label", `Case ${c.number}, ${caseName(c)}, ${c.verdict}`);
        if (!first && !known.has(String(c.number))) b.classList.add("new");
        b.addEventListener("click", () => openCase(c.number));
        books.append(b);
      }
      if (!cases.length) books.append(el("span", "bare", "No cases yet"));
      r.append(el("small", "", title), books);
      return r;
    };
    shelf.replaceChildren(row("This room's cases", roomCases(), "room"), row("Sample cases", sampleCases(), "sample"));
    if ($("sheet").open && sheetKind === "cases") openCases();
  }

  // ---------- server up, down, restarted ----------
  let restarted = null;
  function paintNotice(message) {
    const n = $("notice");
    if (down) {
      n.className = "bad";
      n.textContent = `${down.message} Trying again. ${Math.floor((Date.now() - down.since) / 1000)} s`;
      n.hidden = false;
      return;
    }
    if (message) {
      n.className = message.bad ? "bad" : "good";
      n.textContent = message.text;
      n.hidden = false;
      clearTimeout(restarted);
      restarted = setTimeout(() => { if (!down) n.hidden = true; }, message.bad ? 9000 : 14000);
    } else if (n.className === "bad") n.hidden = true;
  }
  const complain = (err) => paintNotice({ bad: true, text: err.message });

  async function lightsBack() {
    stage.dataset.power = "off";
    await pause(1100);
    if (down) return;
    stage.dataset.power = "on";
    if (!still.matches) retrigger($("dark"), "flicker", 1300);
    const n = roomCases().filter((c) => c.status === "entered").length;
    paintNotice({ text: `The server restarted. ${n === 0 ? "This room has no cases on the record yet." : `${n} ${n === 1 ? "case" : "cases"} decided by this room ${n === 1 ? "is" : "are"} still on the record.`}` });
    retrigger(shelf, "proud", 6000);
  }

  function reset(id) {
    gen++;
    skip();
    show = blank();
    show.id = id;
    queue = Promise.resolve();
    $("relief").hidden = true;
    if (id && $("notice").className === "good") $("notice").hidden = true; // do not cover the new trial
    for (const a of Object.values(cast)) if (a.classList) a.classList.remove("speaking", "relieved", "searching");
    for (const i of ["pros", "def", "judge", "brief", "holding", "verdict", "path"]) {
      $(i).replaceChildren();
      $(i).classList.remove("wait");
      delete $(i).dataset.state;
      delete $(i).dataset.trial;
    }
  }

  // The vote is over or a ruling is in: whatever was still being said stops here.
  function cutSpeeches() {
    if (show.decided) return;
    show.decided = true;
    show.picked = null;
    gen++;
    skip();
    queue = Promise.resolve();
    for (const a of Object.values(cast)) if (a.classList) a.classList.remove("speaking");
    document.querySelectorAll(".flier").forEach((n) => n.remove());
  }

  // Cases that appeared during this trial stay off the shelf, the lists and the
  // graph until the gavel lands.
  function hiddenCases() {
    if (!state || !state.trial || show.gavel || !show.known) return [];
    return state.cases.filter((c) => !show.known.has(c.number));
  }
  function visibleCases() {
    const hidden = new Set(hiddenCases());
    return ((state && state.cases) || []).filter((c) => !hidden.has(c));
  }

  function enqueue(key, work) {
    if (show.queued[key] || (show.decided && key !== "ruling")) return;
    show.queued[key] = true;
    const g = gen;
    const instant = fresh;
    queue = queue.then(async () => {
      if (g !== gen) return;
      await work(instant, g);
      if (g === gen) { show.done[key] = show.done[key] || true; layout(); }
    }).catch((err) => console.error(err));
  }

  function apply(next) {
    const before = state;
    state = next;
    const t = next.trial;
    const seen = sessionStorage.getItem("court.started");
    const isRestart = Boolean(seen) && seen !== String(next.started_at);
    sessionStorage.setItem("court.started", String(next.started_at));
    if ((t ? t.id : null) !== show.id || !before) reset(t ? t.id : null);
    if (t) {
      if (!show.known) {
        const old = before && before.cases.length ? before.cases : next.cases.filter((c) => c.status !== "entering");
        show.known = new Set(old.map((c) => c.number));
      }
      if (t.ruling || /^(ruling|closed)$/.test(t.phase)) cutSpeeches();
      const byPrecedent = t.decided_by === "precedent" || (t.ruling && t.ruling.decided_by === "precedent");
      for (const k of ["prosecution", "defense", "instructions"]) {
        // With a precedent, the judge's words belong to the ruling itself.
        if (k === "instructions" && (byPrecedent || !(t.prosecution || t.defense))) continue;
        if (t[k]) {
          const speech = t[k];
          enqueue(k, async (instant, g) => { layout(); await speak(k, speech, instant, g); });
        }
      }
      if (t.ruling) enqueue("ruling", rule);
      if (show.done.ruling && t.ruling) {
        const key = JSON.stringify([t.ruling, t.issue, t.seconds]);
        if (key !== show.done.ruling) { show.done.ruling = key; paintVerdict(t); paintHolding(t); }
      }
    }
    paintHead();
    paintShelf();
    paintTally();
    layout();
    if (isRestart) lightsBack();
    else if (!down) stage.dataset.power = "on";
    fresh = false;
  }

  let polling = false;
  async function poll() {
    if (polling) return;
    polling = true;
    try {
      const next = await api.state();
      down = null;
      paintNotice();
      apply(next);
    } catch (err) {
      if (!down) down = { since: Date.now() };
      down.message = err.message;
      if (err.unreachable) stage.dataset.power = "off"; // the server is down, so the lights are too
      paintNotice();
    } finally {
      polling = false;
    }
  }
  setInterval(poll, POLL_MS);

  // ---------- the dialog ----------
  const sheet = $("sheet");
  let sheetKind = null;
  let graph = null;
  function openSheet(kind, title, ...body) {
    if (graph) { graph.stop(); graph = null; }
    sheetKind = kind;
    sheet.dataset.kind = kind;
    $("sheet-title").textContent = title;
    $("sheet-body").replaceChildren(...body);
    if (!sheet.open) sheet.showModal();
    $("sheet-body").scrollTop = 0;
  }
  sheet.addEventListener("close", () => { if (graph) graph.stop(); graph = null; sheetKind = null; });
  $("sheet-close").addEventListener("click", () => sheet.close());
  sheet.addEventListener("click", (ev) => { if (ev.target === sheet) sheet.close(); });

  function waitingLine(text) {
    const t0 = Date.now();
    const p = el("p", "waiting", `${text} 0 s`);
    const timer = setInterval(() => {
      if (!p.isConnected && Date.now() - t0 > 1500) clearInterval(timer);
      else p.textContent = `${text} ${Math.floor((Date.now() - t0) / 1000)} s`;
    }, 1000);
    return p;
  }

  // Runs one request against a button and a status line. Returns null on failure.
  async function attempt(buttons, status, text, work) {
    buttons.forEach((b) => { b.disabled = true; });
    status.replaceChildren(waitingLine(text));
    try {
      const out = await work();
      status.replaceChildren();
      return out;
    } catch (err) {
      if (err.badKey) openPresenter(err.message);
      else status.replaceChildren(el("p", "bad", err.message));
      return null;
    } finally {
      buttons.forEach((b) => { b.disabled = false; });
    }
  }

  async function openDocket() {
    const status = el("div");
    const list = el("ul", "rows");
    openSheet("docket", Court.presenter.has() ? "The docket: pick a commit to put on trial" : "The docket", status, list);
    const data = await attempt([], status, "Reading the commits.", api.docket);
    if (!data) return;
    const commits = data.commits || [];
    if (!commits.length) { status.replaceChildren(el("p", "", "There are no commits to try.")); return; }
    const buttons = [];
    for (const c of commits) {
      const li = el("li");
      const what = el("div");
      const when = new Date(c.date);
      what.append(el("strong", "", c.subject), el("span", "dim", [c.sha.slice(0, 7), c.author,
        Number.isNaN(when.getTime()) ? c.date : when.toLocaleString([], { dateStyle: "medium", timeStyle: "short" }),
        c.checkpoint_id ? `checkpoint ${c.checkpoint_id}` : "no checkpoint"].join("  ·  ")));
      const b = el("button", "primary needs-key", "Arraign");
      b.type = "button";
      b.setAttribute("aria-label", `Arraign ${c.subject}`);
      buttons.push(b);
      b.addEventListener("click", async () => {
        $("sheet-body").scrollTop = 0;
        const trial = await attempt(buttons, status, "Opening the trial.", () => api.arraign(c.sha));
        if (!trial) return;
        sheet.close();
        poll();
      });
      li.append(what, b);
      list.append(li);
    }
  }

  function caseRow(c) {
    const li = el("li");
    const b = el("button", "case-row");
    b.type = "button";
    const vote = c.decided_by === "precedent" ? "by precedent" : `${c.guilty} to ${c.not_guilty}`;
    const mid = el("span", "mid");
    mid.append(el("strong", "", caseName(c)), el("span", "dim", c.statute));
    const right = el("span", `result ${c.verdict === "GUILTY" ? "g" : "n"}`, `${c.verdict}, ${vote}`);
    b.append(el("span", "num", c.number), mid, right);
    if (c.status !== "entered") b.append(el("span", `status ${c.status}`, STATUS[c.status] || c.status));
    b.addEventListener("click", () => openCase(c.number));
    li.append(b);
    return li;
  }
  const STATUS = { entering: "Being entered", overruled: "Overruled", failed: "Not saved", entered: "On the record" };

  function openCases() {
    const group = (title, cases, cls, empty) => {
      const s = el("section", `group ${cls}`);
      const ul = el("ul", "rows");
      cases.forEach((c) => ul.append(caseRow(c)));
      s.append(el("h3", "", title), cases.length ? ul : el("p", "dim", empty));
      return s;
    };
    openSheet("cases", "Past cases",
      group("Decided by this room", roomCases().reverse(), "room", "This room has not decided a case yet."),
      group("Sample cases, loaded for the demo", sampleCases(), "sample", "No sample cases are loaded."));
  }

  function openCase(number) {
    const c = visibleCases().find((x) => x.number === number);
    if (!c) return openCases();
    const facts = el("dl", "facts");
    const fact = (k, v) => { if (v) facts.append(el("dt", "", k), el("dd", "", v)); };
    fact("Verdict", c.verdict);
    fact("Decided", c.decided_by === "precedent" ? "By the judge, following precedent" : `${c.guilty} guilty to ${c.not_guilty} not guilty`);
    if (c.cites && c.cites.length) fact("Follows", c.cites.map((n) => `Case ${n}`).join(", "));
    fact("Rule", c.statute);
    if (c.title && c.title !== caseName(c)) fact("Commit", c.title);
    fact("Holding", c.holding);
    fact("Sentence", c.sentence);
    fact("Source", c.source === "room" ? "Decided in this room" : "Sample case");
    fact("Status", STATUS[c.status] || c.status);

    // The case does not carry its commit, so find it on the docket by name.
    api.docket().then((d) => {
      const hits = (d.commits || []).filter((x) => Court.trialName(x) === caseName(c));
      if (hits.length !== 1) return;
      fact("Commit hash", hits[0].sha);
      fact("Checkpoint", hits[0].checkpoint_id);
    }).catch(() => { /* the case still reads without them */ });

    const status = el("div");
    const reason = el("textarea", "needs-key");
    reason.rows = 2;
    reason.maxLength = 500;
    reason.id = "reason";
    const label = el("label", "needs-key", "Why should this case be overturned?");
    label.htmlFor = "reason";
    const appeal = el("button", "primary needs-key", "Appeal");
    const expunge = el("button", "danger needs-key", "Expunge");
    const back = el("button", "", "All cases");
    for (const b of [appeal, expunge, back]) b.type = "button";
    back.addEventListener("click", openCases);
    appeal.addEventListener("click", async () => {
      if (!reason.value.trim()) { status.replaceChildren(el("p", "bad", "Give a reason first.")); reason.focus(); return; }
      const out = await attempt([appeal, expunge], status, "Hearing the appeal.", () => api.appeal(number, reason.value.trim()));
      if (!out) return;
      await poll();
      if (sheetKind === "case") openCase(number);
    });
    let sure = false;
    expunge.addEventListener("click", async () => {
      if (!sure) { sure = true; expunge.textContent = "Press again to erase it for good"; return; }
      sure = false;
      expunge.textContent = "Expunge";
      const out = await attempt([appeal, expunge], status, "Removing the record.", () => api.expunge(number));
      if (!out) return;
      await poll();
      if (sheetKind === "case") openCases();
    });
    const row = el("div", "actions");
    row.append(appeal, expunge, back);
    if (c.status === "overruled") appeal.hidden = label.hidden = reason.hidden = true;
    openSheet("case", `Case ${c.number}: ${caseName(c)}`, facts, label, reason, row, status);
  }

  function openQuote(c) {
    openSheet("quote", c.label, el("p", "dim", { statute: "From the court's rules", case: "From the record of past cases", evidence: "From the evidence" }[c.kind] || ""),
      el("blockquote", "", c.quote || "No quoted text came with this citation."));
  }

  async function openGraph() {
    const status = el("div");
    const canvas = el("canvas");
    const legend = el("p", "legend");
    for (const k of Object.values(Court.graphKinds)) {
      const s = el("span", "", k.name);
      const dot = el("i");
      dot.style.background = k.color;
      s.prepend(dot);
      legend.append(s);
    }
    openSheet("graph", "What the court remembers", status, canvas, legend);
    const data = await attempt([], status, "Reading the graph.", api.graph);
    if (!data || sheetKind !== "graph") return;
    const secret = hiddenCases().map(caseName);
    if (secret.length) data.nodes = (data.nodes || []).filter((n) => !secret.some((s) => String(n.label).includes(s)));
    if (!(data.nodes || []).length) { status.replaceChildren(el("p", "", "The memory graph is empty.")); return; }
    const t = state && state.trial;
    const cited = [...(data.highlight || [])];
    if (t) for (const s of [t.prosecution, t.defense, t.instructions]) ((s && s.citations) || []).forEach((c) => { if (c.node_id) cited.push(c.node_id); });
    graph = Court.drawGraph(canvas, data, cited, (t && t.path) || []);
    canvas.setAttribute("role", "img");
    canvas.setAttribute("aria-label", `Graph of ${data.nodes.length} remembered items, ${graph.litCount} of them cited in this trial`);
    legend.prepend(el("b", "", graph.litCount ? `Lit: the ${graph.litCount} items cited in this trial` : "Nothing cited yet"));
  }

  let clerkNodes = null; // kept, so an answer survives closing the dialog
  function openClerk() {
    if (!clerkNodes) {
      const form = el("form", "ask");
      const input = el("input");
      input.maxLength = 500;
      input.required = true;
      input.placeholder = "How was this court built?";
      input.setAttribute("aria-label", "Your question for the clerk");
      const ask = el("button", "primary", "Ask");
      const status = el("div");
      const answer = el("div");
      form.append(input, ask);
      form.addEventListener("submit", async (ev) => {
        ev.preventDefault();
        const q = input.value.trim();
        if (!q) return;
        answer.replaceChildren();
        const out = await attempt([ask], status, "The clerk is looking it up.", () => api.clerk(q));
        if (!out) return;
        answer.append(el("p", "long", out.answer || "The clerk found nothing on record."));
        if (out.checkpoint_id) answer.append(el("p", "", `Checkpoint ${out.checkpoint_id}`));
        if ((out.sources || []).length) answer.append(el("p", "dim", `Sources: ${out.sources.join(", ")}`));
      });
      clerkNodes = [form, status, answer];
    }
    openSheet("clerk", "Ask the clerk", ...clerkNodes);
    clerkNodes[0].querySelector("input").focus();
  }

  // ---------- presenter ----------
  function paintPresenter() { document.body.classList.toggle("presenting", Court.presenter.has()); layout(); }
  function openPresenter(problem) {
    paintPresenter();
    if (Court.isMock) { openSheet("presenter", "Presenter", el("p", "", "Mock mode needs no key.")); return; }
    const form = el("form", "ask");
    const input = el("input");
    input.type = "password";
    input.autocomplete = "off";
    input.required = true;
    input.setAttribute("aria-label", "Presenter key");
    const save = el("button", "primary", "Use this key");
    const status = el("div");
    status.setAttribute("role", "alert");
    if (typeof problem === "string") status.append(el("p", "bad", problem));
    form.append(input, save);
    form.addEventListener("submit", (ev) => {
      ev.preventDefault();
      const k = input.value.trim();
      if (!Court.presenter.valid(k)) { status.replaceChildren(el("p", "bad", "A key has plain letters, digits and symbols, with no spaces.")); return; }
      Court.presenter.set(k);
      input.value = "";
      paintPresenter();
      sheet.close();
    });
    const body = [el("p", "", "The key lets you put commits on trial, close the vote, and appeal or expunge a case. It stays in this tab until you close it."), form, status];
    if (Court.presenter.has()) {
      const out = el("button", "", "Forget the key");
      out.type = "button";
      out.addEventListener("click", () => { Court.presenter.forget(); paintPresenter(); sheet.close(); });
      body.push(out);
    }
    openSheet("presenter", "Presenter", ...body);
    input.focus();
  }
  $("open-presenter").addEventListener("click", openPresenter);

  $("open-docket").addEventListener("click", openDocket);
  $("open-cases").addEventListener("click", openCases);
  $("open-graph").addEventListener("click", openGraph);
  $("open-clerk").addEventListener("click", openClerk);
  $("close-vote").addEventListener("click", async (ev) => {
    ev.target.disabled = true;
    try {
      await api.close();
      cutSpeeches();
      layout();
      await poll();
    } catch (err) {
      if (err.badKey) openPresenter(err.message);
      else complain(err);
    } finally {
      ev.target.disabled = false;
    }
  });

  const vote = new URL("vote.html", window.location.href);
  if (Court.isMock) vote.search = "?mock=1";
  $("phone-link").href = $("vote-here").href = vote.href;
  function paintVoteAddress() {
    if (["localhost", "127.0.0.1", "[::1]"].includes(vote.hostname)) {
      $("vote-url").textContent = "Phones cannot open localhost. Use this computer's network address.";
      return;
    }
    $("vote-url").textContent = "Vote on your phone";
    $("vote-address").textContent = `${vote.host}${vote.pathname}`;
    const rows = Court.qr(vote.href);
    if (!rows) return; // too long for a code: the address above still works
    const NS = "http://www.w3.org/2000/svg";
    const n = rows.length + 8; // four quiet cells on every side
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", `0 0 ${n} ${n}`);
    svg.setAttribute("shape-rendering", "crispEdges");
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", `QR code for ${vote.host}${vote.pathname}`);
    const path = document.createElementNS(NS, "path");
    path.setAttribute("d", rows.map((row, r) => row.map((on, c) => (on ? `M${c + 4} ${r + 4}h1v1h-1z` : "")).join("")).join(""));
    svg.append(path);
    $("qr").append(svg);
    $("qr").hidden = false;
  }
  paintVoteAddress();

  // ---------- intro ----------
  const CAPTIONS = [
    ["Justice Jensen loves one thing: building.", 2600],
    ["But everyone wants something. Chips. Keynotes. Approvals. Last night at 3 AM, Justice Jensen got caught approving 40 agent commits without reading one.", 5200],
    ["So tonight the room judges too. The court remembers every verdict, so nobody has to carry it alone.", 3800],
  ];
  async function intro() {
    if (sessionStorage.getItem("court.intro")) return;
    sessionStorage.setItem("court.intro", "1");
    let over = false;
    const end = () => { over = true; $("intro").hidden = true; stage.classList.remove("in-intro"); skip(); };
    $("intro-skip").onclick = end;
    const esc = (ev) => { if (ev.key === "Escape") end(); };
    document.addEventListener("keydown", esc);
    $("intro").hidden = false;
    stage.classList.add("in-intro");
    for (const [text, ms] of CAPTIONS) {
      if (over) break;
      $("intro-text").textContent = text;
      if (!still.matches) retrigger($("intro-text"), "rise", 500);
      // Reading time applies with reduced motion too, so this does not use pause().
      await new Promise((done) => {
        const t = setTimeout(finish, ms);
        function finish() { clearTimeout(t); skips.delete(finish); done(); }
        skips.add(finish);
      });
    }
    document.removeEventListener("keydown", esc);
    if (!over) end();
  }

  // ---------- start ----------
  async function start() {
    if (Court.isMock) {
      await new Promise((ok, bad) => {
        const s = document.createElement("script");
        s.src = "mock.js";
        s.onload = ok;
        s.onerror = bad;
        document.head.append(s);
      });
      $("mock").hidden = false;
      $("mock-restart").addEventListener("click", () => { Court.mock.restart(); poll(); });
    }
    paintPresenter();
    await poll();
    // No story over an outage or a running trial.
    if (state && !down && !state.trial) intro();
  }
  start();
})();
