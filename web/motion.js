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
})();
