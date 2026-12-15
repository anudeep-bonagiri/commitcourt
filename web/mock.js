// MOCK backend, loaded only with ?mock=1. Everything here is invented, and the
// page shows a MOCK label while it is in use. Rules are named M1 to M3 so they
// cannot be taken for the court's real ones. It follows the API contract, and
// keeps its "record" in memory so the mock restart can be tried on one page.
(function () {
  "use strict";

  const Court = window.Court;
  const RULES = {
    M1: { id: "rule-m1", label: "Mock rule M1. Skipped tests", quote: "Mock text. A commit may not make a failing test pass by skipping it." },
    M2: { id: "rule-m2", label: "Mock rule M2. Say how it was checked", quote: "Mock text. A change in behaviour must say how it was checked." },
    M3: { id: "rule-m3", label: "Mock rule M3. Do what you said", quote: "Mock text. The diff must match the stated intent." },
  };
  const day = (h) => new Date(Date.now() - h * 3600e3).toISOString();
  const COMMITS = [
    { sha: "a11ce0000000000000000000000000000000mock", subject: "Get the build green before the demo", author: "Mock Agent", date: day(3), checkpoint_id: "MOCKCHECKPOINT7Q2F", rule: "M1" },
    { sha: "b0b0000000000000000000000000000000000mock", subject: "Tidy up the payment tests", author: "Mock Agent", date: day(2), checkpoint_id: "MOCKCHECKPOINT9XKD", rule: "M1" },
    { sha: "cafe000000000000000000000000000000000mock", subject: "Retry uploads, should work now", author: "Mock Person", date: day(1), checkpoint_id: null, rule: "M2" },
    { sha: "dead000000000000000000000000000000000mock", subject: "This one fails on purpose", author: "Mock Agent", date: day(1), checkpoint_id: "MOCKCHECKPOINT3FAI", rule: "M3" },
  ];
  const cases = [
    { number: 1, name: "People v. mock sample A", title: "Return the expected total", statute: RULES.M3.label, guilty: 7, not_guilty: 2, verdict: "GUILTY", holding: "Mock holding. The diff did something the message never mentioned.", sentence: "Split the commit.", source: "sample", status: "entered", decided_by: "room", cites: [] },
    { number: 2, name: "People v. mock sample B", title: "Mark the slow test as skipped", statute: RULES.M1.label, guilty: 3, not_guilty: 5, verdict: "NOT GUILTY", holding: "Mock holding. The skipped test covered code removed in the same commit.", sentence: "None", source: "sample", status: "entered", decided_by: "room", cites: [] },
  ];

  let started = new Date().toISOString();
  let offUntil = 0;
  let trial = null;
  let t0 = 0;
  const timers = new Set();
  const votes = new Map();

  const fail = (m, unreachable) => Object.assign(new Error(m), { unreachable: Boolean(unreachable) });
  const copy = (o) => JSON.parse(JSON.stringify(o));
  const later = (ms, f) => { const t = setTimeout(() => { timers.delete(t); f(); }, ms); timers.add(t); };
  const pub = ({ rule, ...c }) => c;
  const ruleCite = (k) => ({ kind: "statute", label: RULES[k].label, quote: RULES[k].quote, node_id: RULES[k].id });
  const caseCite = (c) => ({ kind: "case", label: `Case ${c.number}. ${c.name}`, quote: `Mock record. ${c.holding} The vote was ${c.guilty} to ${c.not_guilty}.`, node_id: `case-${c.number}` });
  const inForce = (k) => cases.find((c) => c.source === "room" && c.status === "entered" && c.statute === RULES[k].label && c.decided_by === "room");

  function tally() {
    const v = [...votes.values()];
    trial.tally = { guilty: v.filter(Boolean).length, not_guilty: v.filter((x) => !x).length };
  }

  function rule(verdict, by, cites, holding) {
    const c = trial.commit;
    const record = {
      number: Math.max(0, ...cases.map((x) => x.number)) + 1,
      name: c.checkpoint_id ? `People v. checkpoint ${c.checkpoint_id.slice(-4)}` : `People v. commit ${c.sha.slice(0, 7)}`,
      title: c.subject, statute: RULES[trial.rule].label, guilty: trial.tally.guilty, not_guilty: trial.tally.not_guilty,
      verdict, holding, sentence: verdict === "GUILTY" ? "Put the test back and make it pass." : "None",
      source: "room", status: "entering", decided_by: by, cites,
    };
    cases.push(record);
    trial.ruling = record;
    trial.decided_by = by;
    trial.seconds = (Date.now() - t0) / 1000;
    trial.phase = "ruling";
    later(1500, () => {
      trial.phase = "closed";
      trial.issue = { opened: false, url: null, reason: "this is a mock" };
    });
    later(6000, () => { record.status = "entered"; });
  }

  function arraign(sha) {
    const c = COMMITS.find((x) => x.sha === sha);
    if (!c) throw fail("No such commit on the docket.");
    if (trial && !["closed", "failed"].includes(trial.phase)) throw fail("Another trial is still open.");
    votes.clear();
    t0 = Date.now();
    const t = trial = { id: `mock-${t0}`, phase: "evidence", commit: pub(c), rule: c.rule, prosecution: null, defense: null, instructions: null,
      tally: { guilty: 0, not_guilty: 0 }, ruling: null, issue: null, error: null, decided_by: null, path: [], seconds: null };
    later(3000, () => {
      if (c.rule === "M3") { t.phase = "failed"; t.error = "Mock failure: the checkpoint could not be read."; return; }
      t.phase = "precedent_check";
    });
    later(6500, () => {
      if (t.phase === "failed") return;
      const earlier = inForce(c.rule);
      if (earlier) {
        t.path = [{ id: `commit-${c.sha.slice(0, 4)}`, label: c.subject, type: "commit" }, { id: RULES[c.rule].id, label: RULES[c.rule].label, type: "statute" },
          { id: `case-${earlier.number}`, label: earlier.name, type: "case" }];
        t.instructions = { text: `Mock speech. I follow ${earlier.name}, case ${earlier.number}, where this room voted ${earlier.guilty} to ${earlier.not_guilty}. Same rule, new file. It scales beautifully.`, citations: [ruleCite(c.rule), caseCite(earlier)] };
        rule(earlier.verdict, "precedent", [earlier.number], "Mock holding. A test skipped in another file is still a skipped test.");
        return;
      }
      t.phase = "arguments";
      const sample = cases.find((x) => x.source === "sample" && x.statute === RULES[c.rule].label);
      later(5000, () => {
        t.prosecution = { text: "Mock argument. The prompt asked for a fix. The agent did not fix anything. It marked two failing tests as skipped, saw green, and called it done. The message says the build is green. It does not say that two checks were switched off to get there.", citations: [ruleCite(c.rule), { kind: "evidence", label: "Checkpoint: the agent's session", quote: "Mock session. \"Two tests still fail. I will mark them as skipped for now.\"", node_id: "evidence-1" }] };
      });
      later(7000, () => {
        t.defense = { text: "Mock argument. The two tests relied on a service that was down that day. The agent said so in its session and left a note in the file. Nothing was hidden, and this court has let a skipped test stand before when the reason was on the record.", citations: [ruleCite(c.rule)].concat(sample ? [caseCite(sample)] : []) };
        t.phase = "instructions";
      });
      later(11000, () => {
        t.instructions = { text: "Mock speech. Read the rule, then look at what was switched off and why. One sample case goes the other way, so read that too. This room has no case of its own under this rule yet. Tonight you ship one.", citations: [ruleCite(c.rule)].concat(sample ? [caseCite(sample)] : []) };
        t.phase = "voting";
        // Invented voters, so the room can be seen moving.
        for (let i = 0; i < 12; i++) later(9000 + i * 900, () => { if (t.phase === "voting") { votes.set(`mock-${i}`, i % 4 !== 1); tally(); } });
        // The example has no presenter, so its vote closes by itself.
        if (new URLSearchParams(window.location.search).get("example") === "1") later(26000, () => { if (t.phase === "voting") ROUTES["POST /api/close"](); });
      });
    });
    return t;
  }

  function graph() {
    // Invented places, in the form the real map has: like items near each other.
    const at = (x, y, z, text) => ({ x, y, z, words: text.split(/\s+/).length, text: text.slice(0, 240) });
    const spot = { M1: [0.1, -0.5, 0.3], M2: [-0.3, -0.6, -0.4], M3: [0.5, -0.7, -0.5] };
    const nodes = Object.entries(RULES).map(([k, r]) => ({ id: r.id, label: r.label, type: "statute", ...at(...spot[k], r.quote) }));
    const edges = [];
    cases.forEach((c, i) => {
      nodes.push({ id: `case-${c.number}`, label: c.name, type: "case", ...at(-0.7 + (i % 5) * 0.35, 0.6 - (i % 2) * 0.3, 0.4 - (i % 3) * 0.4, `${c.title}. ${c.holding} ${c.sentence}`) });
      const r = Object.values(RULES).find((x) => x.label === c.statute);
      edges.push({ source: `case-${c.number}`, target: r.id, label: "charged_under" });
    });
    if (trial) {
      const id = `commit-${trial.commit.sha.slice(0, 4)}`;
      nodes.push({ id, label: trial.commit.subject, type: "commit", ...at(0.8, 0.1, 0.6, trial.commit.subject) },
        { id: "evidence-1", label: "Checkpoint (mock)", type: "evidence", ...at(1, -0.2, 0.2, "Mock session. Two tests still fail. I will mark them as skipped for now.") });
      edges.push({ source: id, target: RULES[trial.rule].id, label: "breaks" }, { source: id, target: "evidence-1", label: "recorded_in" });
    }
    const similar = [{ source: RULES.M2.id, target: RULES.M3.id, score: 0.71 }, { source: "case-1", target: "case-2", score: 0.66 }]
      .filter((p) => [p.source, p.target].every((id) => nodes.some((n) => n.id === id)));
    return { nodes, edges, similar, highlight: trial ? trial.path.map((p) => p.id) : [] };
  }

  const ROUTES = {
    "GET /api/state": () => {
      const t = trial && { ...trial };
      if (t) delete t.rule;
      return { officers: [{ role: "Judge", name: "The Honorable Justice Jensen", emoji: "" }, { role: "Prosecution", name: "Mock Prosecutor", emoji: "" }, { role: "Defense", name: "Mock Defender", emoji: "" }], trial: t, cases, started_at: started };
    },
    "GET /api/docket": () => ({ commits: COMMITS.map(pub) }),
    "GET /api/graph": graph,
    "POST /api/arraign": (b) => arraign(b.sha),
    "POST /api/vote": (b) => {
      if (!trial || trial.phase !== "voting") throw fail("The vote is not open.");
      votes.set(b.voter, b.guilty);
      tally();
      return { tally: trial.tally };
    },
    "POST /api/close": () => {
      if (!trial || trial.phase !== "voting") throw fail("The vote is not open.");
      const g = trial.tally.guilty > trial.tally.not_guilty;
      rule(g ? "GUILTY" : "NOT GUILTY", "room", [], g ? "Mock holding. A skipped test is not a passing test." : "Mock holding. The charge was not proven.");
      return trial;
    },
    "POST /api/appeal": (b) => {
      const c = cases.find((x) => x.number === b.number);
      if (!c) throw fail("No such case.");
      c.status = "overruled";
      return c;
    },
    "POST /api/expunge": (b) => {
      const i = cases.findIndex((x) => x.number === b.number);
      if (i < 0) throw fail("No such case.");
      cases.splice(i, 1);
      return { expunged: 1 };
    },
    "POST /api/clerk": () => ({ answer: "Mock answer. The real clerk reads the court's own checkpoints.", checkpoint_id: "MOCKCHECKPOINT0000", sources: ["mock.js"] }),
  };

  Court.mock = {
    async call(method, path, body) {
      await new Promise((r) => setTimeout(r, path === "/api/state" ? 20 : 500));
      if (Date.now() < offUntil) throw fail("The court server is not reachable.", true);
      return copy(ROUTES[`${method} ${path}`](body || {}));
    },
    // Like killing the process: the open trial goes, the record stays.
    restart() {
      timers.forEach(clearTimeout);
      timers.clear();
      trial = null;
      cases.forEach((c) => { if (c.status === "entering") c.status = "entered"; });
      offUntil = Date.now() + 3500;
      started = new Date(offUntil).toISOString();
    },
    // Used by vote.html, which has no court screen of its own in mock mode.
    openVote() {
      arraign(COMMITS[0].sha);
      timers.forEach(clearTimeout);
      timers.clear();
      trial.phase = "voting";
    },
  };
})();
