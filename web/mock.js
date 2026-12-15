// MOCK backend. Loaded only when ?mock=1 is set or the real API is unreachable
// (see api.js). Everything here is fake and scripted so the UI can be demoed
// standalone: the cast, the family ties, the prices and the reactions below
// exist ONLY for mock mode. The real app gets all of it from Cognee through
// the API, and every line this file produces is tagged MOCK.
(function () {
  "use strict";

  const Grudge = (window.Grudge = window.Grudge || {});

  const TAG = "[MOCK]";
  const ACT_DELAY_MS = 1800; // stands in for the ~5 s Cognee recall
  const READ_DELAY_MS = 120;
  const PENDING_MS = 2500;
  const COGNIFYING_MS = 7000;

  const CAST = [
    { name: "Mara", role: "baker", emoji: "🍞", wares: [{ item: "loaf of bread", base_price: 2 }, { item: "honey bun", base_price: 1 }] },
    { name: "Bram", role: "blacksmith", emoji: "⚒️", wares: [{ item: "iron dagger", base_price: 10 }, { item: "steel sword", base_price: 25 }] },
    { name: "Oswin", role: "tavern keeper", emoji: "🍺", wares: [{ item: "ale", base_price: 1 }, { item: "room for the night", base_price: 5 }] },
    { name: "Hilda", role: "guard captain", emoji: "🛡️", wares: [] },
    { name: "Wenna", role: "herbalist", emoji: "🌿", wares: [{ item: "healing salve", base_price: 4 }, { item: "amnesia potion", base_price: 15 }] },
    { name: "Aldous", role: "town historian", emoji: "📜", wares: [] },
  ];

  // spread = how much of a grudge travels along the tie (0 = they do not talk).
  const TIES = [
    { a: "Bram", b: "Mara", label: "cousin of", bond: "cousin", spread: 1 },
    { a: "Oswin", b: "Mara", label: "close friend of", bond: "close friend", spread: 0.5 },
    { a: "Hilda", b: "Oswin", label: "shares news with", bond: "drinking companion", spread: 0.5 },
    { a: "Bram", b: "Hilda", label: "rival of", bond: "rival", spread: 0 },
    { a: "Wenna", b: "Aldous", label: "niece of", bond: "kin", spread: 0.5 },
  ];

  const SEED_EVENTS = [
    { text: "MOCK · Corvin stole a loaf of bread from Mara's Oven and ran.", witness: "Mara" },
    { text: "MOCK · Petra paid Bram fairly and praised his horseshoes.", witness: "Bram" },
    { text: "MOCK · Aldous asked Wenna to keep a spare amnesia potion for the chapel.", witness: "Wenna" },
  ];

  // Not a real Entire checkpoint. The real ID only ever comes from Cognee, through the API.
  const MOCK_CHECKPOINT = "MOCK0CHECKPOINT0NOT0REAL00";

  const nodeId = (name) => name.toLowerCase();
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const clip = (text, max) => (text.length > max ? text.slice(0, max - 1) + "…" : text);

  function classify(action) {
    const a = action.toLowerCase();
    if (/potion|amnesia/.test(a)) return "potion";
    if (/sorry|apolog|forgive/.test(a)) return "apologize";
    if (/insult|garbage|stale|trash|ugly|stupid|worthless|awful|terrible|hate|rotten|cheat|fool|steal|stole|spit/.test(a)) return "insult";
    if (/favor|favour|help|gift|repair|free of charge/.test(a)) return "favor";
    if (/buy|price|cost|purchase|how much|sell/.test(a)) return "buy";
    return "talk";
  }

  Grudge.createMockClient = function createMockClient() {
    let grudge;
    let events;
    let lastHighlight;
    let counter;

    function reset() {
      grudge = Object.fromEntries(CAST.map((c) => [c.name, 0]));
      counter = 0;
      lastHighlight = [];
      events = SEED_EVENTS.map((seed, i) => ({
        id: `seed-${i + 1}`,
        text: seed.text,
        witness: seed.witness,
        kind: "lore",
        at: 0,
        chain: { [seed.witness]: [seed.witness] },
      }));
    }

    function addEvent(kind, witness, text) {
      counter += 1;
      const ev = { id: `evt-${counter}`, kind, witness, text: `MOCK · ${text}`, at: Date.now(), chain: { [witness]: [witness] } };
      events.push(ev);
      return ev;
    }

    // Walks the fake ties breadth-first. Returns [{name, weight, chain}] for everyone word reaches.
    function gossip(from, strength) {
      const reached = [{ name: from, weight: strength, chain: [from] }];
      const seen = new Set([from]);
      for (let i = 0; i < reached.length; i++) {
        const here = reached[i];
        for (const tie of TIES) {
          if (tie.a !== here.name && tie.b !== here.name) continue;
          const other = tie.a === here.name ? tie.b : tie.a;
          const weight = here.weight * tie.spread;
          if (seen.has(other) || weight < 0.5) continue;
          seen.add(other);
          reached.push({ name: other, weight, chain: [...here.chain, other] });
        }
      }
      return reached;
    }

    function standing(name) {
      const g = grudge[name];
      if (g >= 4) return { mood: "banned", price_multiplier: 3, refuse: true };
      if (g >= 2) return { mood: "hostile", price_multiplier: 2, refuse: false };
      if (g >= 1) return { mood: "wary", price_multiplier: 1.5, refuse: false };
      if (g > 0) return { mood: "wary", price_multiplier: 1.25, refuse: false };
      if (g < 0) return { mood: "calm", price_multiplier: 0.9, refuse: false };
      return { mood: "calm", price_multiplier: 1, refuse: false };
    }

    function bondBetween(a, b) {
      return TIES.find((t) => (t.a === a && t.b === b) || (t.a === b && t.b === a)) || null;
    }

    function knownTo(name) {
      return events.filter((ev) => ev.kind !== "lore" && ev.chain[name]).reverse();
    }

    function applyAction(kind, character, action) {
      const quote = clip(action.trim(), 80);
      if (kind === "insult") {
        const ev = addEvent("insult", character, `The player insulted ${character}: "${quote}". ${character} felt humiliated.`);
        const reached = gossip(character, 2);
        for (const r of reached) {
          grudge[r.name] += r.weight;
          ev.chain[r.name] = r.chain;
        }
        const told = reached.slice(1).map((r) => r.name);
        if (told.length) ev.text += ` Word reached ${told.join(", ")}.`;
        return { ev };
      }
      if (kind === "apologize" || kind === "favor") {
        const relief = kind === "apologize" ? 1.5 : 1;
        const ev = addEvent(
          kind,
          character,
          kind === "apologize" ? `The player apologized to ${character}.` : `The player did ${character} a favor: "${quote}".`
        );
        for (const r of gossip(character, relief)) {
          const floor = r.name === character && kind === "favor" ? -1 : 0;
          grudge[r.name] = Math.max(floor, grudge[r.name] - r.weight);
          ev.chain[r.name] = r.chain;
        }
        return { ev };
      }
      if (kind === "potion" && character === "Wenna") {
        const worst = CAST.map((c) => c.name).sort((a, b) => grudge[b] - grudge[a])[0];
        if (grudge[worst] <= 0) {
          return { ev: addEvent("potion", character, "The player drank Wenna's amnesia potion. Nobody held a grudge to forget."), forgot: null };
        }
        grudge[worst] = 0;
        for (const ev of events) {
          if (ev.kind === "insult") delete ev.chain[worst];
        }
        return { ev: addEvent("potion", character, `The player drank Wenna's amnesia potion. ${worst} forgot their grudge.`), forgot: worst };
      }
      return { ev: addEvent(kind, character, `The player said to ${character}: "${quote}".`) };
    }

    function lineFor(kind, character, outcome, source) {
      const { mood } = standing(character);
      if (kind === "potion" && character === "Wenna") {
        return outcome.forgot
          ? `Drink deep. There. ${outcome.forgot} no longer remembers why they were cross with you.`
          : "Nothing to forget, dear. Nobody in Hollowbrook holds a grudge against you.";
      }
      if (kind === "insult") return "How dare you! I will remember this, and so will everyone I talk to.";
      if (mood === "banned") return "Out. I don't serve you, and I won't be asked twice.";
      if (kind === "apologize") {
        return mood === "calm" ? "All right. Water under the bridge." : "Hmph. Words are cheap, but it's a start.";
      }
      if (kind === "favor") return "Well. That was decent of you. I won't forget it.";
      if (mood === "hostile") {
        if (source && source.chain.length > 1) {
          const teller = source.chain[source.chain.length - 2];
          const bond = bondBetween(character, teller);
          return `Double for you. I heard what you did to ${source.witness}${bond ? `, and ${teller} is my ${bond.bond}` : ""}.`;
        }
        return "You've some nerve coming back here. It's double, take it or leave it.";
      }
      if (mood === "wary") return "I've heard talk about you. I'll serve you, but mind your tongue.";
      return kind === "buy" ? "Fair prices for a fair customer. What'll it be?" : "Good day to you, traveler.";
    }

    function memoriesFor(character, source) {
      const memories = knownTo(character)
        .slice(0, 3)
        .map((ev) => {
          const chain = ev.chain[character];
          const how = chain.length > 1 ? `heard via ${chain.slice(0, -1).join(" → ")}` : "witnessed";
          return `${TAG} ${character} ${how}: ${ev.text.replace(/^MOCK · /, "")}`;
        });
      if (source && source.chain.length > 1) {
        const teller = source.chain[source.chain.length - 2];
        const bond = bondBetween(character, teller);
        if (bond) memories.push(`${TAG} town lore: ${bond.a} is ${bond.label} ${bond.b}.`);
      }
      return memories;
    }

    function statusOf(ev) {
      const age = Date.now() - ev.at;
      if (age < PENDING_MS) return "pending";
      if (age < COGNIFYING_MS) return "cognifying";
      return "stored";
    }

    reset();

    return {
      async act(character, action) {
        await wait(ACT_DELAY_MS);
        if (!(character in grudge)) throw new Error(`${TAG} no such character: ${character}`);
        const kind = classify(action);
        const outcome = applyAction(kind, character, action);

        // What this character is going on: the latest insult they know about, else what just happened.
        const known = knownTo(character);
        const sourceEvent = (grudge[character] > 0 && known.find((ev) => ev.kind === "insult")) || outcome.ev;
        const chain = sourceEvent.chain[character] || [character];
        const source = { witness: sourceEvent.witness, chain };
        lastHighlight = [sourceEvent.id, ...chain.map(nodeId)];

        const { price_multiplier, refuse } = standing(character);
        return {
          decision: {
            price_multiplier,
            refuse,
            line: `${TAG} ${lineFor(kind, character, outcome, source)}`,
            memories_used: memoriesFor(character, source),
          },
          event_id: outcome.ev.id,
        };
      },

      async state() {
        await wait(READ_DELAY_MS);
        return {
          characters: CAST.map((c) => {
            const s = standing(c.name);
            return { name: c.name, role: c.role, emoji: c.emoji, price_multiplier: s.price_multiplier, mood: s.mood, wares: c.wares };
          }),
          events: events.map((ev) => ({ id: ev.id, text: ev.text, status: statusOf(ev) })),
        };
      },

      async graph() {
        await wait(READ_DELAY_MS);
        const nodes = CAST.map((c) => ({ id: nodeId(c.name), label: c.name, type: "Character" }));
        const edges = TIES.map((t) => ({ source: nodeId(t.a), target: nodeId(t.b), label: t.label }));
        for (const ev of events) {
          nodes.push({ id: ev.id, label: ev.text, type: "Event" });
          edges.push({ source: ev.id, target: nodeId(ev.witness), label: "witnessed by" });
        }
        return { nodes, edges, highlight: lastHighlight };
      },

      async reset() {
        await wait(READ_DELAY_MS);
        reset();
        return { ok: true };
      },

      // Canned, whatever the question. The real Aldous reads his answer out of an Entire
      // checkpoint that Cognee recalls.
      async aldous() {
        await wait(ACT_DELAY_MS);
        return {
          answer:
            `${TAG} This answer is scripted in mock.js, not read from the chronicle. The mock town was built so that ` +
            "every villager keeps a memory of their own, which is why each one only knows what they saw or were told. " +
            `A real answer would cite the Entire checkpoint it was recalled from, the way this one cites ${MOCK_CHECKPOINT}.`,
          checkpoint_id: MOCK_CHECKPOINT,
          sources: [`${TAG} File: mock.js (scripted)`, `${TAG} Commit: none`, `${TAG} Repository: none`],
        };
      },
    };
  };
})();
