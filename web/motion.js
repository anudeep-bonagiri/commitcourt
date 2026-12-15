// How the court moves. app.js decides what is true; this file only watches the
// page and eases from one state to the next. Transform and opacity only. With
// reduced motion every state still shows, and nothing here moves.
(function () {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const scene = $("scene");
  const still = window.matchMedia("(prefers-reduced-motion: reduce)");

  // ---------- the cast ----------
  const actors = [...scene.querySelectorAll(".actor:not(.card)")].map((box) => ({
    box,
    x: parseFloat(box.style.left) + parseFloat(box.style.width) / 2,
    y: parseFloat(box.style.top),
    sees: Boolean(box.querySelector(".gaze")),
  }));
  const NAMES = ["judge", "clerk", "defendant", "prosecution", "defense"];
  const leads = NAMES.map((name) => {
    const a = actors.find((x) => x.box.classList.contains(name));
    const find = (q) => a.box.querySelector(q);
    return { ...a, name, body: find(".body"), armL: find(".arm-l"), armR: find(".arm-r"), mouth: find(".mouth"), talk: 0, lag: 0, calm: 0, resting: true };
  });

  function look(a, dx, dy) {
    const unit = a.box.classList.contains("judge") ? 1.5 : 1;
    a.box.style.setProperty("--gx", `${(dx * unit).toFixed(1)}px`);
    a.box.style.setProperty("--gy", `${(dy * unit).toFixed(1)}px`);
  }
  // Everyone turns their eyes to the speaker, the nearest first.
  function watch(speaker) {
    for (const a of actors) {
      if (!a.sees) continue;
      if (!speaker || a.box === speaker.box) { look(a, 0, speaker ? 1 : 0); continue; }
      const dx = speaker.x - a.x, dy = speaker.y - a.y;
      const far = Math.hypot(dx, dy) || 1;
      a.box.style.setProperty("--late", `${Math.min(0.28, far / 4000).toFixed(2)}s`);
      look(a, (dx / far) * 4, (dy / far) * 2.5);
    }
  }

  // Talking has an envelope, so a speaker warms up and settles instead of switching
  // on and off. The arms run on a later copy of it and trail the body.
  function act(a, now, step) {
    const ease = (from, to, rate) => from + (to - from) * (1 - Math.exp(-step * rate));
    a.talk = ease(a.talk, a.box.classList.contains("speaking") ? 1 : 0, 9);
    a.lag = ease(a.lag, a.talk, 7);
    a.calm = ease(a.calm, a.box.classList.contains("relieved") ? 1 : 0, 5);
    const busy = a.talk + a.lag > 0.004 || (a.calm > 0.002 && a.calm < 0.998);
    if (!busy && a.resting) return;
    a.resting = !busy;
    const t = now / 1000;
    const isJudge = a.name === "judge";
    const beat = Math.sin(t * 8.2), slow = Math.sin(t * 3.1 + 0.6);
    const lift = isJudge ? 2.5 : 4.5;
    const y = -a.talk * lift * (0.55 + 0.45 * beat) + a.calm * 4;
    const tilt = a.talk * (slow * 1.6 + beat * 0.5);
    const squash = 1 + a.talk * 0.018 * beat;
    a.body.style.transform = `translateY(${y.toFixed(2)}px) rotate(${tilt.toFixed(2)}deg) scaleY(${squash.toFixed(4)})`;
    const swing = isJudge ? 8 : 26;
    const wave = (p) => a.lag * swing * (0.7 * Math.sin(t * 5.3 + p) + 0.3 * Math.sin(t * 8.9 + p));
    a.armL.style.transform = `translateY(${(a.calm * 5).toFixed(2)}px) rotate(${wave(1.9).toFixed(2)}deg)`;
    a.armR.style.transform = `translateY(${(a.calm * 5).toFixed(2)}px) rotate(${(-wave(0)).toFixed(2)}deg)`;
    if (a.mouth) a.mouth.style.transform = `scaleY(${(1 - a.talk * (0.32 + 0.3 * Math.sin(t * 17) * (0.6 + 0.4 * slow))).toFixed(3)})`;
  }

  let speaker = null;
  let idleGlance = 0;
  let last = 0;
  function frame(now) {
    requestAnimationFrame(frame);
    const step = Math.min(0.05, (now - last) / 1000);
    last = now;
    for (const a of leads) act(a, now, step);
    const talking = leads.find((a) => a.box.classList.contains("speaking")) || null;
    if (talking !== speaker) {
      speaker = talking;
      watch(speaker);
      lean();
      idleGlance = now + 2500;
    } else if (!speaker && now > idleGlance) {
      // Nobody speaks: now and then somebody looks around.
      idleGlance = now + 900 + Math.random() * 1600;
      const some = actors.filter((a) => a.sees);
      const a = some[Math.floor(Math.random() * some.length)];
      look(a, (Math.random() - 0.5) * 8, (Math.random() - 0.5) * 3);
      setTimeout(() => { if (!speaker) look(a, 0, 0); }, 1300);
    }
  }
  if (!still.matches) requestAnimationFrame(frame);

  // ---------- changes of state ----------
  const stage = $("stage");
  const main = stage.querySelector("main");
  const OUT = "cubic-bezier(.2, .8, .25, 1)";
  const go = (node, frames, ms, more) => node.animate(frames, { duration: ms, easing: OUT, fill: "backwards", ...more });
  const RISE = [{ opacity: 0, transform: "translateY(18px) scale(.985)" }, { opacity: 1, transform: "none" }];

  // The pieces that come and go. `seen` keeps where each one was while on show, so
  // a copy can fade out from there while the next one comes in.
  const pieces = ["note", "verdict", "tally", "relief", "pros", "def", "judge", "brief", "holding"].map($);
  const SPEECH = new Set(["pros", "def", "judge", "brief", "holding"]);
  const seen = new Map();
  const shown = (n) => n.offsetParent !== null && getComputedStyle(n).visibility !== "hidden";

  function leave(n, was) {
    if (!n.childElementCount) return;
    const ghost = n.cloneNode(true);
    ghost.hidden = false;
    ghost.inert = true;
    ghost.setAttribute("aria-hidden", "true");
    ghost.classList.add("ghost");
    ghost.classList.remove("wait");
    Object.assign(ghost.style, { display: was.display, left: `${was.left}px`, right: "auto", top: `${was.top}px`, width: `${was.width}px`, height: `${was.height}px` });
    main.append(ghost); // after the original, so ids still find the original first
    go(ghost, [{ opacity: 1, transform: "none" }, { opacity: 0, transform: "translateY(-10px) scale(.99)" }], 260, { fill: "forwards" }).onfinish = () => ghost.remove();
  }

  // Same paper, other words: the text changes hands and the underline slides.
  function turnPage(from, to) {
    for (const n of to.querySelectorAll(".name, .words, .chips, .waiting")) go(n, [{ opacity: 0, transform: "translateY(10px)" }, { opacity: 1, transform: "none" }], 320);
    const before = from.querySelector(".tab[aria-current]"), now = to.querySelector(".tab[aria-current]");
    const start = before && now && to.querySelector(`[data-tab="${before.dataset.tab}"]`);
    if (!start || start === now) return;
    const dx = start.offsetLeft - now.offsetLeft, grow = start.offsetWidth / now.offsetWidth;
    now.animate([{ transform: `translateX(${dx}px) scaleX(${grow})` }, { transform: "none" }], { duration: 340, easing: OUT, pseudoElement: "::after" });
  }

  let noteKey = "";
  function settle() {
    const came = [], went = [];
    for (const n of pieces) {
      const on = shown(n), was = seen.get(n);
      if (on) {
        const box = { left: n.offsetLeft, top: n.offsetTop, width: n.offsetWidth, height: n.offsetHeight, display: getComputedStyle(n).display };
        if (!was) came.push(n);
        seen.set(n, box);
      } else if (was) {
        went.push([n, was]);
        seen.delete(n);
      }
    }
    if (still.matches) return;
    for (const n of came) {
      const swap = SPEECH.has(n.id) && went.find(([o, was]) => SPEECH.has(o.id) && Math.abs(was.left - n.offsetLeft) < 4 && Math.abs(was.top - n.offsetTop) < 4);
      if (swap) {
        went.splice(went.indexOf(swap), 1);
        turnPage(swap[0], n);
      } else go(n, RISE, 380);
    }
    for (const [n, was] of went) leave(n, was);
    const key = `${stage.dataset.view} ${stage.dataset.phase}`;
    if (key !== noteKey && shown($("note")) && !came.includes($("note")))
      [...$("note").children].forEach((c, i) => go(c, RISE, 320, { delay: i * 40 }));
    noteKey = key;
  }

  // ---------- the vote ----------
  // Each block is as wide as its share, but never too thin for its number.
  const sides = [$("n-g"), $("n-n")];
  let counts = sides.map((n) => n.textContent);
  function votes() {
    const now = sides.map((n) => n.textContent);
    const [g, n] = now.map(Number);
    const share = g + n ? Math.min(0.7, Math.max(0.3, g / (g + n))) : 0.5;
    const old = sides.map((b) => { const p = b.parentNode; return { x: p.offsetLeft + p.offsetWidth / 2, w: p.offsetWidth }; });
    $("tally").style.gridTemplateColumns = `minmax(0, ${share}fr) minmax(0, ${1 - share}fr)`;
    if (!still.matches && shown($("tally"))) sides.forEach((b, i) => {
      const p = b.parentNode, dx = old[i].x - (p.offsetLeft + p.offsetWidth / 2);
      if (Math.abs(dx) > 0.5) {
        go(p, [{ transform: `translateX(${dx}px)` }, { transform: "none" }], 420);
        go(p, [{ transform: `scaleX(${old[i].w / p.offsetWidth})` }, { transform: "none" }], 420, { pseudoElement: "::before" });
      }
      if (counts[i] === now[i]) return;
      for (const o of p.querySelectorAll(".old")) o.remove();
      const was = document.createElement("i");
      was.className = "old";
      was.style.fontStyle = "normal";
      was.setAttribute("aria-hidden", "true");
      was.textContent = counts[i];
      p.append(was);
      go(was, [{ opacity: 1, transform: "none" }, { opacity: 0, transform: "translateY(-34px)" }], 260, { fill: "forwards" }).onfinish = () => was.remove();
      go(b, [{ opacity: 0, transform: "translateY(34px)" }, { opacity: 1, transform: "none" }], 360);
    });
    counts = now;
  }

  // ---------- the camera ----------
  function lean() {
    const a = speaker;
    scene.style.transform = a ? `translate(${((720 - a.x) * 0.022).toFixed(1)}px, ${((500 - a.y) * 0.02).toFixed(1)}px) scale(1.025)` : "";
  }

  // ---------- the gavel ----------
  function dust() {
    for (let i = 0; i < 9; i++) {
      const p = document.createElement("i");
      p.className = "dust";
      const size = 10 + (i * 7) % 15;
      Object.assign(p.style, { width: `${size}px`, height: `${size}px`, left: `${806 + (i - 4) * 7}px`, top: "360px" });
      scene.append(p);
      const dx = (i - 4) * 17, dy = -12 - ((i * 13) % 30);
      go(p, [{ opacity: 0.85, transform: "scale(.4)" }, { opacity: 0.5, transform: `translate(${dx * 0.8}px, ${dy}px) scale(1.3)`, offset: 0.45 }, { opacity: 0, transform: `translate(${dx}px, ${dy * 0.7}px) scale(1.7)` }], 620 + i * 25).onfinish = () => p.remove();
    }
  }

  // ---------- watching ----------
  let shaking = false;
  new MutationObserver(settle).observe(main, { attributes: true, subtree: true, attributeFilter: ["class", "hidden"] });
  new MutationObserver(settle).observe(stage, { attributes: true, attributeFilter: ["data-view", "data-open", "data-phase", "data-side"] });
  new MutationObserver(() => {
    const now = scene.classList.contains("shake");
    if (now && !shaking && !still.matches) dust();
    shaking = now;
  }).observe(scene, { attributes: true, attributeFilter: ["class"] });
  for (const n of sides) new MutationObserver(votes).observe(n, { childList: true, characterData: true, subtree: true });
  votes();
  settle();
})();
