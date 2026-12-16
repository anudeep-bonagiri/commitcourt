// The court screen. Polls /api/state and turns what changed into stage action.
// It decides nothing: text, citations, votes, cases and timings all come from
// the API, and everything is inserted as text.
(function () {
  "use strict";

  const Court = window.Court;
  const { api, el, caseName } = Court;
  const $ = (id) => document.getElementById(id);
  const stage = $("stage");
  const params = new URLSearchParams(window.location.search);
  const still = window.matchMedia("(prefers-reduced-motion: reduce)");
  const POLL_MS = 2000;
  // The example keeps its own note, so coming back from it is not taken for a restart.
  const STARTED = Court.isMock ? "court.started.mock" : "court.started";
  const EXAMPLE = "?mock=1&example=1";
  function watchLink() {
    const a = el("a", "watch visitor-only", "Watch an example trial");
    a.href = EXAMPLE;
    return a;
  }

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
  // Space or a click on the stage: first finishes the speech, then moves to the next.
  document.addEventListener("click", (ev) => { if (!ev.target.closest("dialog, nav, #tally, .tabs, .chip, .shelf, a, button")) skip(); });
  document.addEventListener("keydown", (ev) => {
    if (ev.key === "Tab") byMouse = false;
    if (ev.code !== "Space" || ev.ctrlKey || ev.metaKey || ev.altKey) return;
    if (document.querySelector("dialog[open]") || ev.target.closest("button, a, input, textarea")) return;
    ev.preventDefault();
    if (!ev.repeat) skip();
  });
  // After a mouse click the button would keep the focus and swallow Space. People
  // who use the keyboard to move around keep their place.
  let byMouse = false;
  document.addEventListener("pointerdown", () => { byMouse = true; });
  function freeSpace() {
    const on = document.activeElement;
    if (byMouse && on && on !== document.body && !on.closest("dialog[open]")) on.blur();
  }
  document.addEventListener("click", () => setTimeout(freeSpace));

  // ---------- state ----------
  let state = null;
  let down = null; // { since, seconds, message } once the court has been silent for long enough to say so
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
    checkLine();
  }, 1000);

  // ---------- text ----------
  // Largest text that fits. Panels end above the floor line, so nobody is covered.
  // Past the smallest size the words scroll, and follow the typing.
  function fit(box) {
    const t = box.querySelector(".words");
    if (!t || !box.offsetHeight) return;
    t.style.maxHeight = "";
    for (let s = 24; s >= 17; s--) {
      t.style.fontSize = `${s}px`;
      if (t.scrollHeight <= t.clientHeight + 1) return;
    }
    // Still too long: end on a whole line, never on half letters.
    const line = parseFloat(getComputedStyle(t).lineHeight);
    t.style.maxHeight = `${Math.floor(t.clientHeight / line) * line}px`;
  }

  // `name` in a speech is shown as code, without the backticks. Text nodes only.
  // Each part has its said and unsaid half, so typing never moves a word.
  function prose(node, text) {
    const parts = [];
    let at = 0;
    String(text).split(/`([^`\n]+)`/).forEach((t, i) => {
      if (!t) return;
      const part = { t, at, on: el("span", "", t), off: el("span", "unsaid") };
      const box = el(i % 2 ? "code" : "span");
      box.append(part.on, part.off);
      parts.push(part);
      at += t.length;
    });
    node.replaceChildren(...parts.map((x) => x.on.parentNode));
    return { parts, length: at };
  }
  const plain = (text) => String(text).replace(/`([^`\n]+)`/g, "$1");

  // Types into a box already sized for the whole text, so nothing jumps.
  async function type(node, text, g) {
    const { parts, length } = prose(node, text);
    if (still.matches) return;
    let skipped = false;
    const end = () => { skipped = true; };
    skips.add(end);
    const upTo = (n) => {
      let last = parts[0];
      for (const x of parts) {
        const k = Math.max(0, Math.min(x.t.length, n - x.at));
        if (k) last = x;
        if (x.k === k) continue;
        x.k = k;
        x.on.textContent = x.t.slice(0, k);
        x.off.textContent = x.t.slice(k);
      }
      return last;
    };
    const t0 = performance.now();
    const speed = Math.max(80, length / 4); // at most four seconds
    while (!skipped && g === gen) {
      const n = Math.floor(((performance.now() - t0) / 1000) * speed);
      if (n >= length) break;
      const last = upTo(n);
      if (node.scrollHeight > node.clientHeight + 1) node.scrollTop = last.on.offsetTop + last.on.offsetHeight - node.offsetTop - node.clientHeight;
      await new Promise(requestAnimationFrame);
    }
    skips.delete(end);
    upTo(length);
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
    const x = c.kind === "evidence" ? 1060 : 1236;
    const anim = card.animate([
      { transform: `translate(${x}px, 398px) scale(.6)`, opacity: 0 },
      { transform: `translate(${x}px, 388px) rotate(-3deg)`, opacity: 1, offset: 0.25 },
      { transform: `translate(${(x + toX) / 2 - 80}px, 384px) rotate(3deg)`, opacity: 1, offset: 0.6 },
      { transform: `translate(${toX - 90}px, 396px) scale(.6)`, opacity: 0 },
    ], { duration: 950, easing: "ease-in-out" });
    anim.onfinish = anim.oncancel = () => card.remove();
  }

  const TABS = [["prosecution", "Prosecution"], ["defense", "Defense"], ["instructions", "The judge"]];
  // Three tabs on every speech panel, the one on show underlined.
  function panelHead(who, current) {
    const o = officer(who.match);
    const h = el("header");
    if (current) {
      const tabs = el("div", "tabs");
      for (const [key, text] of TABS) {
        const b = el("button", "tab", text);
        b.type = "button";
        b.dataset.tab = key;
        if (key === current) b.setAttribute("aria-current", "true");
        b.addEventListener("click", () => pickTab(key));
        tabs.append(b);
      }
      h.append(tabs);
    } else h.append(el("h2", "", who.role));
    if (o && o.name) h.append(el("span", "name", o.name));
    return h;
  }
  function pickTab(key) {
    const open = stage.dataset.open;
    // After the verdict the judge's tab is the ruling. During the vote it turns
    // the short version into the whole speech and back.
    if (key === "instructions" && stage.dataset.view === "ruling") show.picked = "ruling";
    else if (key === "instructions" && open === "instructions" && state.trial.phase === "voting" && show.done.instructions) show.picked = "brief";
    else show.picked = key;
    layout();
    const tab = document.querySelector(`.speech.open [data-tab="${key}"]`);
    if (tab) tab.focus();
  }

  function paintSpeech(key) {
    const who = SPEAKERS[key];
    const box = $(who.box);
    const t = state.trial;
    if (t[key]) {
      if (box.dataset.state !== "said") renderSpeech(key, t[key]); // opened before its turn to speak
      return;
    }
    const early = key === "instructions" && !/^(instructions|voting)$/.test(t.phase);
    const wait = `${t.id} ${early}`;
    if (box.dataset.wait === wait) return;
    box.dataset.wait = wait;
    const w = el("p", "waiting", early ? "The judge goes last." : key === "instructions" ? "The judge is looking up earlier cases. " : "Still writing. ");
    if (!early) w.append(clock(`${t.id}.${key === "instructions" ? "instructions" : "arguments"}`));
    box.replaceChildren(panelHead(who, key), w);
  }

  function renderSpeech(key, speech) {
    const who = SPEAKERS[key];
    const box = $(who.box);
    box.dataset.state = "said";
    const words = el("div", "words");
    prose(words, speech.text);
    const chips = el("div", "chips");
    const cites = distinct(speech.citations);
    cites.forEach((c) => chips.append(chip(c)));
    if (!cites.length) chips.append(el("span", "none", "No rule or case cited"));
    box.replaceChildren(panelHead(who, key), words, chips);
    fit(box);
    return { words, chips, cites };
  }

  async function speak(key, speech, instant, g) {
    const who = SPEAKERS[key];
    const box = $(who.box);
    const { words, chips, cites } = renderSpeech(key, speech);
    show.current = key;
    show.picked = null;
    layout();
    fit(box);
    if (instant) return;
    $("sr").textContent = `${who.role}: ${plain(speech.text)}`;
    const actor = cast[who.actor];
    actor.classList.add("speaking");
    [...chips.children].forEach((c) => c.classList.add("wait"));
    let finished = false;
    (async () => {
      for (let i = 0; i < cites.length; i++) {
        if (g !== gen || finished) break;
        fly(cites[i], who.x);
        await pause(800);
        chips.children[i].classList.remove("wait");
      }
      [...chips.children].forEach((c) => c.classList.remove("wait"));
    })();
    await type(words, speech.text, g);
    finished = true;
    [...chips.children].forEach((c) => c.classList.remove("wait"));
    actor.classList.remove("speaking");
    await pause(Math.min(4000, 1200 + speech.text.length * 7)); // time to read before the next speaker
  }

  // While the room votes the judge gets one short paragraph: whole sentences
  // from the start of the speech. The judge's tab opens the whole speech.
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
    const words = el("div", "words");
    prose(words, text.trim());
    box.replaceChildren(panelHead(SPEAKERS.instructions, "instructions"), words, chips);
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
      card.append(el("small", "", isCase ? "What this room decided before" : isLaw ? "Charged under" : "New commit"));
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
      facts.append(el("p", "", "Ruled on this room's earlier case. No new vote."));
      if (typeof t.seconds === "number") {
        const p = el("p", "secs");
        p.append(el("b", "", t.seconds.toFixed(1)), " seconds from arraignment to ruling");
        facts.append(p);
      }
    } else {
      facts.append(el("p", "", `The room voted ${r.guilty} guilty to ${r.not_guilty} not guilty.${r.guilty === r.not_guilty ? " A tie acquits." : ""}`));
    }
    if (r.status === "entering") facts.append(el("p", "dim", "Saving it to the court's memory."));
    if (r.status === "entered") facts.append(el("p", "dim", `On the record as case ${r.number}.`));
    if (r.status === "failed") facts.append(el("p", "bad", "This ruling wasn't saved. Restart the server and it will try again."));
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
    const head = panelHead({ role: "The ruling", match: /judge/i }, t.prosecution || t.defense ? "instructions" : null);
    const chips = el("div", "chips");
    distinct(t.instructions && t.instructions.citations).forEach((c) => chips.append(chip(c)));
    if (t.issue) {
      let url = null;
      try { url = new URL(t.issue.url); } catch (err) { /* no link */ }
      if (url && url.protocol === "https:") { // also when an earlier trial opened it
        const a = el("a", "chip issue", "Open the GitHub issue");
        a.href = url.href;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        if (chips.firstChild) chips.firstChild.after(a); // the case is short: the link shares its line
        else chips.append(a);
      } else if (t.issue.reason) chips.append(el("span", "none", `No GitHub issue: ${t.issue.reason}`));
    }
    const words = el("div", "words");
    prose(words, rulingWords(t));
    box.replaceChildren(head, words, chips);
    layout();
    fit(box);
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
    // Phones poll on their own clock, so they give the big screen a head start.
    if (!instant && window.innerWidth <= 700) await new Promise((r) => setTimeout(r, 3000));
    if (g !== gen) return;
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
    paintMini();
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
      await type(words, rulingWords(latest()), g);
      cast.judge.classList.remove("speaking");
    }
    if (g !== gen) return;
    show.done.ruling = JSON.stringify([latest().ruling, latest().issue, latest().seconds, latest().phase]);
    if (byPrecedent && t.ruling.verdict === "GUILTY") {
      cast.judge.classList.add("relieved");
      $("relief").hidden = false;
    }
    layout();
  }

  // ---------- layout ----------
  const WAITING = {
    evidence: ["Reading the evidence", "The clerk is pulling the diff, and whatever the author told the agent to do."],
    precedent_check: ["Checking the record", "The judge is working out which rule applies and whether this room has been here before."],
    ruling: ["The verdict is in", "The judge is reaching for the gavel."],
    closed: ["Trial over", "Pick another commit from the docket."],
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
      note.replaceChildren(el("h2", "", "The trial stopped"), el("p", "bad", t.error ? Court.sentence(t.error) : "The server didn't say why. Open the docket and try the commit again."), docketButton("Open the docket"));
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
    arrange(view, t);
    paintMini();
    cast.clerk.classList.toggle("speaking", Boolean(t) && t.phase === "evidence");
    cast.judge.classList.toggle("searching", Boolean(t) && /precedent_check|instructions/.test(t.phase) && !show.queued.instructions);
    shelf.classList.toggle("searched", Boolean(t) && /precedent_check|arguments|instructions/.test(t.phase));
  }

  // Opens one panel. It sits on the left, or on the defense's side when the vote
  // board does not need that column.
  function arrange(view, t) {
    const speaking = /args|judge|ruling/.test(view);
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
    else if (SPEAKERS[open]) paintSpeech(open);
    const right = view === "ruling" || view === "precedent" || (view === "args" && open === "defense" && !voting);
    const before = `${stage.dataset.open} ${stage.dataset.side}`;
    stage.dataset.open = open || "";
    stage.dataset.side = right ? "right" : "left";
    // The tail shows only where it can reach the one whose words these are.
    stage.dataset.tail = { prosecution: right ? "" : "prosecution", defense: right ? "defense" : "", instructions: "judge", brief: "judge", ruling: "judge" }[open] || "";
    for (const k in BOXES) $(BOXES[k]).classList.toggle("open", k === open);
    if (open && before !== `${open} ${stage.dataset.side}`) fit($(BOXES[open]));
  }

  // ---------- the small screen ----------
  const MINI = {
    evidence: "The clerk is reading the evidence.",
    precedent_check: "The judge is checking earlier cases.",
    arguments: "Both sides are preparing their arguments.",
    instructions: "The judge is about to speak. The vote opens next.",
    voting: "The vote is open.",
    failed: "This trial stopped.",
  };
  function paintMini() {
    const t = state && state.trial;
    const box = $("mini-case");
    const voting = Boolean(t) && t.phase === "voting";
    const ruled = Boolean(t && t.ruling && show.gavel);
    const byVote = ruled && (t.decided_by || t.ruling.decided_by) !== "precedent";
    let lines;
    if (!state) lines = [["strong", "", "Opening the court"]];
    else if (!t) {
      const last = roomCases().filter((c) => c.status !== "failed").pop();
      lines = [["strong", "", "No commit is on trial right now"]];
      if (last) lines.push(["p", "", `Last decided: ${caseName(last)}, ${last.verdict}.`]);
    } else {
      lines = [["small", "", ruled ? "Decided" : "On trial now"], ["strong", "", (t.ruling && t.ruling.name) || Court.trialName(t.commit)], ["p", "", t.commit.subject]];
      if (ruled) lines.push(["b", t.ruling.verdict === "GUILTY" ? "result g" : "result n", t.ruling.verdict], ["p", "", byVote ? "The room decided." : "The judge followed this room's earlier case."]);
      else lines.push(["p", "", t.phase === "failed" && t.error ? Court.sentence(t.error) : MINI[t.phase] || "The judge is reaching for the gavel."]);
    }
    const key = JSON.stringify(lines);
    if (box.dataset.key !== key) {
      box.dataset.key = key;
      box.replaceChildren(...lines.map(([tag, cls, text]) => el(tag, cls, text)));
    }
    $("mini-count").hidden = !(voting || byVote);
    const n = byVote ? t.ruling : (t && t.tally) || { guilty: 0, not_guilty: 0 };
    $("mini-g").textContent = n.guilty;
    $("mini-n").textContent = n.not_guilty;
    $("mini-vote").textContent = voting ? "Vote now" : "Go to the voting page";
    $("mini-down").hidden = !(down || back);
    const news = down ? `${down.message} ${down.seconds} s` : back ? Court.backText({ cases: visibleCases() }) : "";
    if ($("mini-down").textContent !== news) $("mini-down").textContent = news;
    const idle = Boolean(state) && !down && (!t || t.phase === "closed" || t.phase === "failed");
    $("mini-watch").hidden = Court.isMock || !(idle || (down && !$("notice").querySelector(".watch").hidden));
  }

  function docketButton(text) {
    const b = el("button", "primary to-run", text);
    b.type = "button";
    b.addEventListener("click", openDocket);
    return b;
  }

  function idleNote() {
    if (!state) return [el("h2", "", "Opening the court"), el("p", "waiting", "Waiting for the server to answer.")];
    const out = [el("h2", "", "Nobody's on trial")];
    const last = roomCases().filter((c) => c.status !== "failed").pop();
    out.push(el("p", "", last
      ? `This room last decided ${caseName(last)}: ${last.verdict}${last.decided_by === "precedent" ? ", by precedent" : `, ${last.guilty} to ${last.not_guilty}`}.`
      : "This room hasn't decided a case yet."));
    out.push(docketButton("Put a commit on trial"));
    if (!Court.isMock) out.push(watchLink());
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

  // ---------- server up, down, back ----------
  let hideNotice = null;
  let back = false; // the notice says the court is back; its count follows the state
  // A page that never reached a court offers the example after 10 seconds. One that
  // had a court waits 25, so a planned restart passes without it.
  const everConnected = () => Boolean(state) || Boolean(sessionStorage.getItem(STARTED));
  function paintNotice(text, bad) {
    const n = $("notice");
    n.querySelector(".watch").hidden = Court.isMock || !down || down.seconds < (everConnected() ? 25 : 10);
    if (down) { text = down.message; back = false; }
    const secs = down ? `${down.seconds} s` : "";
    n.className = bad && !down ? "bad" : "";
    if ($("notice-text").dataset.text !== text) {
      $("notice-text").dataset.text = text;
      // The seconds tick for the eye only: a screen reader hears the sentence once.
      const clock = el("span", "secs");
      clock.setAttribute("aria-hidden", "true");
      $("notice-text").replaceChildren(text, clock);
    }
    $("notice-text").lastChild.textContent = secs;
    n.hidden = false;
  }
  function say(text, ms, bad) {
    paintNotice(text, bad);
    clearTimeout(hideNotice);
    hideNotice = setTimeout(dropNotice, ms);
  }
  function dropNotice() {
    if (down) return;
    back = false;
    $("notice").hidden = true;
    paintMini();
  }
  function complain(err) {
    if (!err.unreachable) { back = false; say(err.message, 9000, true); return; }
    Court.line.tell(err);
    checkLine();
  }

  function reset(id) {
    gen++;
    skip();
    show = blank();
    show.id = id;
    queue = Promise.resolve();
    $("relief").hidden = true;
    if (id && back) dropNotice(); // old news once a new trial opens
    for (const a of Object.values(cast)) if (a.classList) a.classList.remove("speaking", "relieved", "searching");
    for (const i of ["pros", "def", "judge", "brief", "holding", "verdict", "path"]) {
      $(i).replaceChildren();
      $(i).classList.remove("wait");
      delete $(i).dataset.state;
      delete $(i).dataset.trial;
      delete $(i).dataset.wait;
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
    sessionStorage.setItem(STARTED, String(next.started_at));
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
        const key = JSON.stringify([t.ruling, t.issue, t.seconds, t.phase]);
        if (key !== show.done.ruling) { show.done.ruling = key; paintVerdict(t); paintHolding(t); }
      }
    }
    paintHead();
    paintShelf();
    paintTally();
    layout();
    fresh = false;
  }

  // The last state stays on screen; only a long silence is worth a notice.
  function checkLine() {
    const was = down;
    down = Court.line.silence();
    if (down) paintNotice();
    else if (was) {
      back = true;
      say(Court.backText({ cases: visibleCases() }), 14000);
      retrigger(shelf, "proud", 6000);
    } else if (back) paintNotice(Court.backText({ cases: visibleCases() }));
    else return;
    paintMini();
  }

  let polling = false;
  let asked = 0;
  async function poll() {
    if (polling) return;
    polling = true;
    asked = Date.now();
    Court.line.asking();
    let next = null;
    try {
      next = await api.state();
      Court.line.heard();
    } catch (err) {
      Court.line.failed(err);
    }
    polling = false;
    if (document.body.classList.contains("running") !== Court.runsCourt()) paintPresenter();
    if (next) apply(next);
    checkLine();
  }
  // While nobody answers, ask more often, so the court is back on screen at once.
  // The presenter's screen always does, to notice within 1.5 seconds that it stopped.
  setInterval(() => {
    if (Date.now() - asked >= (Court.line.waiting() || Court.runsCourt() ? 500 : POLL_MS)) poll();
    checkLine();
  }, 250);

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
  sheet.addEventListener("close", () => { setTimeout(freeSpace); if (graph) graph.stop(); graph = null; sheetKind = null; });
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
    openSheet("docket", Court.runsCourt() ? "The docket: who's first?" : "The docket", status, list);
    const data = await attempt([], status, "Fetching the commits.", api.docket);
    if (!data) return;
    const commits = data.commits || [];
    if (!commits.length) { status.replaceChildren(el("p", "", "No commits here. Make one in the repo, then open the docket again.")); return; }
    const buttons = [];
    for (const c of commits) {
      const li = el("li");
      const what = el("div");
      const when = new Date(c.date);
      what.append(el("strong", "", c.subject), el("span", "dim", [c.sha.slice(0, 7), c.author,
        Number.isNaN(when.getTime()) ? c.date : when.toLocaleString([], { dateStyle: "medium", timeStyle: "short" }),
        c.checkpoint_id ? `checkpoint ${c.checkpoint_id}` : "no checkpoint"].join("  ·  ")));
      const b = el("button", "primary to-run", "Put on trial");
      b.type = "button";
      b.setAttribute("aria-label", `Put on trial: ${c.subject}`);
      buttons.push(b);
      b.addEventListener("click", async () => {
        $("sheet-body").scrollTop = 0;
        const trial = await attempt(buttons, status, "Calling the case.", () => api.arraign(c.sha));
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
  const STATUS = { entering: "Saving", overruled: "Overruled", failed: "Not saved", entered: "On the record" };

  function openCases() {
    const group = (title, cases, cls, empty) => {
      const s = el("section", `group ${cls}`);
      const ul = el("ul", "rows");
      cases.forEach((c) => ul.append(caseRow(c)));
      s.append(el("h3", "", title), cases.length ? ul : el("p", "dim", empty));
      return s;
    };
    openSheet("cases", "Past cases",
      group("Decided by this room", roomCases().reverse(), "room", "Nothing yet. Put a commit on trial and vote."),
      group("Sample cases, written for the demo", sampleCases(), "sample", "No sample cases are loaded."));
  }

  function openCase(number) {
    const c = visibleCases().find((x) => x.number === number);
    if (!c) return openCases();
    const facts = el("dl", "facts");
    const fact = (k, v) => { if (v) facts.append(el("dt", "", k), el("dd", "", v)); };
    fact("Verdict", c.verdict);
    fact("Decided", c.decided_by === "precedent" ? "By the judge, following an earlier case" : `${c.guilty} guilty to ${c.not_guilty} not guilty`);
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
    const label = el("label", "needs-key", "What did the room get wrong?");
    label.htmlFor = "reason";
    const appeal = el("button", "primary needs-key", "Appeal");
    const expunge = el("button", "danger needs-key", "Expunge");
    const back = el("button", "", "All cases");
    for (const b of [appeal, expunge, back]) b.type = "button";
    back.addEventListener("click", openCases);
    appeal.addEventListener("click", async () => {
      if (!reason.value.trim()) { status.replaceChildren(el("p", "bad", "Write a reason first, then press Appeal.")); reason.focus(); return; }
      const out = await attempt([appeal, expunge], status, "Hearing the appeal.", () => api.appeal(number, reason.value.trim()));
      if (!out) return;
      await poll();
      if (sheetKind === "case") openCase(number);
    });
    let sure = false;
    expunge.addEventListener("click", async () => {
      if (!sure) { sure = true; expunge.textContent = "Press again to delete it for good"; return; }
      sure = false;
      expunge.textContent = "Expunge";
      const out = await attempt([appeal, expunge], status, "Deleting the case.", () => api.expunge(number));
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
      el("blockquote", "", c.quote || "This citation came without a quote."));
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
    const data = await attempt([], status, "Loading the graph.", api.graph);
    if (!data || sheetKind !== "graph") return;
    const secret = hiddenCases().map(caseName);
    if (secret.length) data.nodes = (data.nodes || []).filter((n) => !secret.some((s) => String(n.label).includes(s)));
    if (!(data.nodes || []).length) { status.replaceChildren(el("p", "", "Nothing in memory yet. Load the court's rules, then open this again.")); return; }
    const t = state && state.trial;
    const cited = [...(data.highlight || [])];
    if (t) for (const s of [t.prosecution, t.defense, t.instructions]) ((s && s.citations) || []).forEach((c) => { if (c.node_id) cited.push(c.node_id); });
    graph = Court.drawGraph(canvas, data, cited, (t && t.path) || []);
    canvas.setAttribute("role", "img");
    canvas.setAttribute("aria-label", `Graph of ${data.nodes.length} remembered items, ${graph.litCount} of them cited in this trial`);
    legend.prepend(el("b", "", graph.litCount ? `Lit up: ${graph.litCount} cited in this trial` : "Nothing has been cited in this trial"));
  }

  let clerkNodes = null; // kept, so an answer survives closing the dialog
  function openClerk() {
    if (!clerkNodes) {
      const form = el("form", "ask");
      const input = el("input");
      input.maxLength = 500;
      input.required = true;
      input.placeholder = "What did you try that didn't work?";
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
        const out = await attempt([ask], status, "The clerk is checking the files.", () => api.clerk(q));
        if (!out) return;
        answer.append(el("p", "long", out.answer || "The clerk found nothing on that. Try asking about one part of the app."));
        if (out.checkpoint_id) answer.append(el("p", "", `Checkpoint ${out.checkpoint_id}`));
        if ((out.sources || []).length) answer.append(el("p", "dim", `Sources: ${out.sources.join(", ")}`));
      });
      clerkNodes = [form, status, answer];
    }
    openSheet("clerk", "Ask the clerk", ...clerkNodes);
    clerkNodes[0].querySelector("input").focus();
  }

  // ---------- presenter ----------
  function paintPresenter() { document.body.classList.toggle("presenting", Court.presenter.has()); document.body.classList.toggle("running", Court.runsCourt()); layout(); }
  function openPresenter(problem) {
    paintPresenter();
    if (Court.isMock) { openSheet("presenter", "Presenter", el("p", "", "The example trial doesn't need a key.")); return; }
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
      if (!Court.presenter.valid(k)) { status.replaceChildren(el("p", "bad", "That doesn't look like a key. Check for spaces and paste it again.")); return; }
      Court.presenter.set(k);
      input.value = "";
      paintPresenter();
      sheet.close();
    });
    const body = [el("p", "", "With the key you can start trials, close the vote, and appeal or expunge a case. It's kept in this tab only, until you close it."), form, status];
    if (Court.presenter.has()) {
      const out = el("button", "", "Forget the key");
      out.type = "button";
      out.addEventListener("click", () => { Court.presenter.forget(); paintPresenter(); sheet.close(); });
      body.push(out);
    }
    openSheet("presenter", "Presenter", ...body);
    input.focus();
  }
  // The presenter's door has no button on the screen: press P, or open the page with #key=...
  document.addEventListener("keydown", (ev) => {
    if (ev.key.toLowerCase() !== "p" || ev.repeat || ev.ctrlKey || ev.metaKey || ev.altKey) return;
    if (document.querySelector("dialog[open]") || ev.target.closest("input, textarea")) return;
    ev.preventDefault();
    openPresenter();
  });
  // What follows # never leaves the browser. It is taken out of the address at once.
  function keyFromAddress() {
    if (!location.hash.startsWith("#key=")) return;
    const k = decodeURIComponent(location.hash.slice(5));
    history.replaceState(null, "", location.pathname + location.search);
    if (Court.presenter.valid(k)) Court.presenter.set(k);
  }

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

  const vote = new URL("/vote.html", window.location.origin);
  if (Court.isMock) vote.search = "?mock=1";
  $("mini-vote").href = $("vote-here").href = vote.href;
  function paintVoteAddress() {
    if (["localhost", "127.0.0.1", "[::1]"].includes(vote.hostname)) {
      $("vote-url").textContent = "Phones can't open localhost. Reload this page from the computer's network address.";
      return;
    }
    $("vote-url").textContent = "Scan to vote";
    const host = el("span");
    const page = el("span");
    host.textContent = vote.host;
    page.textContent = vote.pathname;
    $("vote-address").append(host, el("wbr"), page);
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
    ["Justice Jensen would rather be building something.", 2600],
    ["Everyone wants a piece of the Justice, usually approved by morning. Last night at 3 AM that was forty agent commits, none of them read. Somebody noticed.", 5200],
    ["So tonight you're helping. The court keeps the record, and there's already a commit waiting.", 3800],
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
    } else keyFromAddress();
    document.querySelectorAll(".watch").forEach((n) => { n.href = EXAMPLE; });
    paintPresenter();
    await poll();
    if (Court.isMock && params.get("example") === "1") {
      // Asked for from the live page: start at once, on the first mock commit.
      const d = await api.docket();
      await api.arraign(d.commits[0].sha);
      await poll();
    }
    // No story over an outage or a running trial.
    if (state && !down && !state.trial) intro();
  }
  start();
})();
