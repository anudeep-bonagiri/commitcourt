// The phone page: the commit, two buttons, and the choice the court accepted.
(function () {
  "use strict";

  const Court = window.Court;
  const { api } = Court;
  const $ = (id) => document.getElementById(id);
  let trial = null;
  let sending = false;
  let problem = "";
  let mine = null; // { trial, guilty }, only what the server accepted

  function read(key) { try { return localStorage.getItem(key); } catch (err) { return null; } }
  function write(key, v) { try { localStorage.setItem(key, v); } catch (err) { /* private mode: kept for this page only */ } }

  // crypto.randomUUID needs https; phones reach the court over plain http.
  function uuid() {
    const b = crypto.getRandomValues(new Uint8Array(16));
    b[6] = (b[6] & 15) | 64;
    b[8] = (b[8] & 63) | 128;
    const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
    return [h.slice(0, 8), h.slice(8, 12), h.slice(12, 16), h.slice(16, 20), h.slice(20)].join("-");
  }
  const voter = read("court.voter") || uuid();
  write("court.voter", voter);
  try { mine = JSON.parse(read("court.choice")); } catch (err) { mine = null; }

  // A ruling that arrives while this page is open waits for the gavel on the big
  // screen, so a phone does not give the result away.
  const GAVEL_MS = 8000;
  let before = null; // the trial this phone saw without a ruling
  let ruledAt = 0;
  function ruling() {
    if (!trial || !trial.ruling) { before = trial ? trial.id : null; ruledAt = 0; return null; }
    if (before !== trial.id) return trial.ruling;
    ruledAt = ruledAt || Date.now();
    return Date.now() - ruledAt >= GAVEL_MS ? trial.ruling : null;
  }

  const set = (id, text) => { if ($(id).textContent !== text) $(id).textContent = text; };

  function paint() {
    const open = Boolean(trial) && trial.phase === "voting";
    const ruled = ruling();
    const choice = trial && mine && mine.trial === trial.id ? mine.guilty : null;
    $("buttons").hidden = !open;
    for (const [id, v] of [["guilty", true], ["not-guilty", false]]) {
      $(id).setAttribute("aria-pressed", String(choice === v));
      $(id).disabled = sending;
    }
    $("who").className = choice === true ? "guilty" : choice === false ? "not-guilty" : "";
    if (trial) {
      const c = trial.commit;
      set("label", "On trial");
      set("subject", c.subject);
      set("meta", `${c.sha.slice(0, 7)} by ${c.author}`);
    }
    let text = "";
    if (problem) text = problem;
    else if (!trial) text = "Keep this open. The next commit shows up here.";
    else if (sending) text = "Sending your vote.";
    else if (open) text = choice === null ? "You've approved worse. How do you vote?" : `You voted ${choice ? "guilty" : "not guilty"}. You can change it until the vote closes.`;
    else if (trial.phase === "failed") text = "This trial stopped early. The next one shows up here.";
    else if (ruled) text = `${ruled.verdict}. ${trial.decided_by === "precedent" ? "The judge went by a case this room already decided." : `The room voted ${trial.ruling.guilty} to ${trial.ruling.not_guilty}.`}`;
    else if (trial.phase === "ruling" || trial.phase === "closed") text = "Voting's closed. Look up, the judge has the gavel.";
    else text = "Listen to both sides first. The buttons come after.";
    set("status", text);
    $("status").className = problem ? "bad" : "";
  }

  async function poll() {
    if (sending) return;
    try {
      const s = await api.state();
      if (sending) return;
      trial = s.trial;
      problem = "";
      if (!trial) { set("label", "Commit Court"); set("subject", "Nobody's on trial"); set("meta", ""); }
    } catch (err) {
      problem = `${err.message} Trying again.`;
    }
    paint();
  }

  async function cast(guilty) {
    if (!trial || sending) return;
    if (navigator.vibrate) navigator.vibrate(15);
    const id = trial.id;
    sending = true;
    problem = "";
    paint();
    let failed = "";
    try {
      await api.vote(voter, guilty);
      mine = { trial: id, guilty };
      write("court.choice", JSON.stringify(mine));
    } catch (err) {
      failed = `Your vote didn't go through. ${err.message} Press the button again.`;
    }
    sending = false;
    problem = failed;
    paint();
  }

  async function start() {
    $("who").append(Court.creature("defendant", "#ec7d5d"));
    $("guilty").addEventListener("click", () => cast(true));
    $("not-guilty").addEventListener("click", () => cast(false));
    if (Court.isMock) {
      await new Promise((ok, bad) => {
        const s = document.createElement("script");
        s.src = "mock.js";
        s.onload = ok;
        s.onerror = bad;
        document.head.append(s);
      });
      $("mock").hidden = false;
      Court.mock.openVote();
    }
    await poll();
    setInterval(poll, 2000);
  }
  start();
})();
