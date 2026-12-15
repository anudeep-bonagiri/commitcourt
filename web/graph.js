// Gossip graph: a small force-directed graph drawn on a canvas, no libraries.
// It renders whatever GET /api/graph returns and glows along the `highlight`
// path (the memories the last reaction recalled). It knows nothing about who
// is related to whom.
(function () {
  "use strict";

  const Grudge = (window.Grudge = window.Grudge || {});

  const COLOR = {
    bg: "#1d150f",
    nodeFill: "#2c2118",
    ink: "#f3e6cc",
    inkDim: "#c2ab88",
    edge: "rgba(196, 164, 120, 0.45)",
    glow: "#ffd27a",
    gold: "#f0b048",
    mood: { calm: "#8fc27a", wary: "#e8bd4a", hostile: "#e5483b", banned: "#9b958c" },
    kind: { event: "#d9b77a", grudge: "#d8372c", family: "#7fb3a6", other: "#8f7a5d" },
  };

  const FONT = '"Iowan Old Style", "Palatino Linotype", Palatino, "Book Antiqua", Georgia, serif';
  const LABEL_MAX = 28;
  const LEAF_REST = 58;

  function kindOf(type) {
    const t = String(type || "").toLowerCase();
    if (t.includes("character") || t.includes("person")) return "character";
    if (t.includes("event")) return "event";
    if (t.includes("grudge")) return "grudge";
    if (t.includes("family")) return "family";
    return "other";
  }

  function prettify(label) {
    return String(label == null ? "" : label).replace(/_/g, " ").trim();
  }

  function truncate(text, max) {
    return text.length > max ? text.slice(0, max - 1).trimEnd() + "…" : text;
  }

  // Shared with app.js, which reads the same graph to label the gossip arcs in the 3D town.
  Grudge.kindOfNode = kindOf;
  Grudge.prettifyLabel = prettify;

  Grudge.createGraph = function createGraph(canvas, tip) {
    const ctx = canvas.getContext("2d");
    const stage = canvas.parentElement;

    let W = 0;
    let H = 0;
    let dpr = 1;
    let u = 1; // 1 unit = 1/16 rem, so the drawing scales with the page
    let nodes = [];
    let edges = [];
    let byId = new Map();
    let highlight = new Map(); // node id -> position in the recalled path
    let edgeSig = "";
    let alpha = 0;
    let hover = null;
    let drag = null;
    let needsLayout = false; // data arrived while the panel was closed

    function radius(n) {
      return (n.kind === "character" ? 23 : 8) * u;
    }

    function resize() {
      const w = stage.clientWidth;
      const h = stage.clientHeight;
      if (!w || !h) return;
      dpr = window.devicePixelRatio || 1;
      u = (parseFloat(getComputedStyle(document.documentElement).fontSize) || 16) / 16;
      if (W && H) {
        for (const n of nodes) {
          n.x = (n.x / W) * w;
          n.y = (n.y / H) * h;
        }
      }
      W = w;
      H = h;
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
      alpha = Math.max(alpha, 0.3);
      if (needsLayout) {
        needsLayout = false;
        settle();
      }
    }

    // First layout: place everything, then run the simulation ahead so it opens already settled.
    function settle() {
      place();
      alpha = 1;
      for (let i = 0; i < 260; i++) tick();
      alpha = 0.1;
    }

    // New nodes start near something they are linked to, so they drift in from a neighbour.
    function place() {
      const fresh = nodes.filter((n) => Number.isNaN(n.x));
      if (!fresh.length) return;
      const cast = nodes.filter((n) => n.kind === "character");
      for (const n of fresh) {
        if (n.kind !== "character") continue;
        const angle = -Math.PI / 2 + (cast.indexOf(n) / Math.max(cast.length, 1)) * Math.PI * 2;
        n.x = W / 2 + Math.cos(angle) * W * 0.32;
        n.y = H / 2 + Math.sin(angle) * H * 0.3;
      }
      for (const n of fresh) {
        if (n.kind === "character") continue;
        const link = edges.find((e) => (e.s === n && !Number.isNaN(e.t.x)) || (e.t === n && !Number.isNaN(e.s.x)));
        const anchor = link ? (link.s === n ? link.t : link.s) : { x: W / 2, y: H / 2 };
        const angle = Math.random() * Math.PI * 2;
        n.x = anchor.x + Math.cos(angle) * 46 * u;
        n.y = anchor.y + Math.sin(angle) * 46 * u;
      }
    }

    function setData(data, cast) {
      const people = new Map((cast || []).map((c) => [String(c.name).toLowerCase(), c]));
      const rawNodes = data && Array.isArray(data.nodes) ? data.nodes : [];
      const rawEdges = data && Array.isArray(data.edges) ? data.edges : [];
      const rawHighlight = data && Array.isArray(data.highlight) ? data.highlight : [];

      const wasEmpty = nodes.length === 0;
      let changed = false;
      const next = new Map();
      for (const raw of rawNodes) {
        const id = String(raw.id);
        let n = byId.get(id);
        if (!n) {
          n = { id, x: NaN, y: NaN, vx: 0, vy: 0 };
          changed = true;
        }
        n.label = String(raw.label == null ? raw.id : raw.label);
        n.person = people.get(n.label.toLowerCase()) || people.get(id.toLowerCase()) || null;
        n.kind = n.person ? "character" : kindOf(raw.type);
        next.set(id, n);
      }
      if (next.size !== byId.size) changed = true;
      byId = next;
      nodes = [...next.values()];

      edges = rawEdges
        .map((e) => ({ s: byId.get(String(e.source)), t: byId.get(String(e.target)), label: prettify(e.label) }))
        .filter((e) => e.s && e.t && e.s !== e.t);
      for (const n of nodes) n.links = [];
      for (const e of edges) {
        e.s.links.push(e.t);
        e.t.links.push(e.s);
      }
      const sig = edges.map((e) => `${e.s.id}>${e.t.id}`).join("|");
      if (sig !== edgeSig) changed = true;
      edgeSig = sig;

      highlight = new Map();
      rawHighlight.forEach((id) => {
        const key = String(id);
        if (byId.has(key) && !highlight.has(key)) highlight.set(key, highlight.size);
      });

      if (!W || !H) resize();
      if (!W || !H) {
        // The panel is closed, so there is no size to lay out in yet. resize() does it on open.
        needsLayout = true;
        return;
      }
      if (wasEmpty && changed) {
        settle();
        return;
      }
      place();
      if (changed) alpha = Math.max(alpha, 0.7);
    }

    function tick() {
      if (alpha < 0.005) return;
      const k = alpha;
      for (let i = 0; i < nodes.length; i++) {
        const a = nodes[i];
        for (let j = i + 1; j < nodes.length; j++) {
          const b = nodes[j];
          let dx = b.x - a.x;
          let dy = b.y - a.y;
          let d2 = dx * dx + dy * dy;
          if (d2 < 1) {
            dx = Math.random() - 0.5;
            dy = Math.random() - 0.5;
            d2 = 1;
          }
          const d = Math.sqrt(d2);
          const weight = (a.kind === "character" ? 1.7 : 1) * (b.kind === "character" ? 1.7 : 1);
          const f = ((2600 * u * u * weight) / d2) * k;
          const fx = (dx / d) * f;
          const fy = (dy / d) * f;
          a.vx -= fx;
          a.vy -= fy;
          b.vx += fx;
          b.vy += fy;
        }
      }
      for (const e of edges) {
        const both = e.s.kind === "character" && e.t.kind === "character";
        const rest = (both ? 185 : LEAF_REST) * u;
        const dx = e.t.x - e.s.x;
        const dy = e.t.y - e.s.y;
        const d = Math.sqrt(dx * dx + dy * dy) || 1;
        const f = (d - rest) * 0.035 * k;
        const fx = (dx / d) * f;
        const fy = (dy / d) * f;
        e.s.vx += fx;
        e.s.vy += fy;
        e.t.vx -= fx;
        e.t.vy -= fy;
      }
      // A node with a single link (an event and its witness) is nudged to the side of its
      // anchor that faces away from the anchor's other ties, so it does not sit on their edges.
      for (const n of nodes) {
        if (n.kind === "character" || n.links.length !== 1) continue;
        const anchor = n.links[0];
        const others = anchor.links.filter((o) => o.kind === "character");
        let cx = W / 2;
        let cy = H / 2;
        if (others.length) {
          cx = others.reduce((sum, o) => sum + o.x, 0) / others.length;
          cy = others.reduce((sum, o) => sum + o.y, 0) / others.length;
        }
        const dx = anchor.x - cx;
        const dy = anchor.y - cy;
        const d = Math.sqrt(dx * dx + dy * dy);
        if (d < 1) continue;
        n.vx += (anchor.x + (dx / d) * LEAF_REST * u - n.x) * 0.03 * k;
        n.vy += (anchor.y + (dy / d) * LEAF_REST * u - n.y) * 0.03 * k;
      }
      const padX = 34 * u;
      const padTop = 30 * u;
      const padBottom = 48 * u;
      for (const n of nodes) {
        n.vx += (W / 2 - n.x) * 0.004 * k;
        n.vy += (H / 2 - n.y) * 0.004 * (W / H) * k;
        if (n === drag) {
          n.vx = 0;
          n.vy = 0;
          continue;
        }
        n.vx *= 0.8;
        n.vy *= 0.8;
        n.x = Math.min(W - padX, Math.max(padX, n.x + n.vx));
        n.y = Math.min(H - padBottom, Math.max(padTop, n.y + n.vy));
      }
      alpha *= 0.985;
    }

    function label(text, x, y, size, color, weight) {
      ctx.font = `${weight || 400} ${size}px ${FONT}`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.lineJoin = "round";
      ctx.lineWidth = 4 * u;
      ctx.strokeStyle = COLOR.bg;
      ctx.strokeText(text, x, y);
      ctx.fillStyle = color;
      ctx.fillText(text, x, y);
    }

    // A tie label runs along its edge (never upside down), `at` of the way from a to b.
    function edgeLabel(text, a, b, at, lift, size, color, weight) {
      let angle = Math.atan2(b.y - a.y, b.x - a.x);
      if (angle > Math.PI / 2) angle -= Math.PI;
      if (angle < -Math.PI / 2) angle += Math.PI;
      ctx.save();
      ctx.translate(a.x + (b.x - a.x) * at, a.y + (b.y - a.y) * at);
      ctx.rotate(angle);
      label(text, 0, -lift, size, color, weight);
      ctx.restore();
    }

    // Labels a small node at whichever spot around it covers the fewest other nodes
    // (and their name labels), kept inside the canvas.
    function sideLabel(n, text, r) {
      const size = 12.5 * u;
      ctx.font = `700 ${size}px ${FONT}`;
      const w = ctx.measureText(text).width;
      const h = size * 1.3;
      const gap = r + 11 * u;
      const side = r + 7 * u + w / 2;
      const spots = [
        [n.x, n.y + gap],
        [n.x, n.y - gap],
        [n.x + side, n.y],
        [n.x - side, n.y],
        [n.x + w / 2 - r, n.y + gap],
        [n.x - w / 2 + r, n.y + gap],
        [n.x + w / 2 - r, n.y - gap],
        [n.x - w / 2 + r, n.y - gap],
      ];
      let best = null;
      for (const [sx, sy] of spots) {
        const x = Math.min(W - w / 2 - 6 * u, Math.max(w / 2 + 6 * u, sx));
        const y = Math.min(H - h, Math.max(h, sy));
        let cost = 0;
        for (const o of nodes) {
          const person = o.kind === "character";
          const halfW = person ? 36 * u : radius(o);
          const top = o.y - radius(o);
          const bottom = o.y + radius(o) + (person ? 22 * u : 0);
          const hit = x - w / 2 < o.x + halfW && x + w / 2 > o.x - halfW && y - h / 2 < bottom && y + h / 2 > top;
          if (hit) cost += person || o === n ? 3 : 1;
        }
        if (!best || cost < best.cost) best = { x, y, cost };
      }
      label(text, best.x, best.y, size, COLOR.glow, 700);
    }

    function isLit(e) {
      return highlight.has(e.s.id) && highlight.has(e.t.id);
    }

    function drawEdges(now) {
      const active = highlight.size > 0;

      ctx.lineCap = "round";
      edges.forEach((e, i) => {
        if (active && isLit(e)) return;
        ctx.globalAlpha = active ? 0.4 : 1;
        ctx.strokeStyle = COLOR.edge;
        ctx.lineWidth = 1.3 * u;
        ctx.beginPath();
        ctx.moveTo(e.s.x, e.s.y);
        ctx.lineTo(e.t.x, e.t.y);
        ctx.stroke();
        const betweenPeople = e.s.kind === "character" && e.t.kind === "character";
        if (e.label && betweenPeople) {
          edgeLabel(e.label, e.s, e.t, i % 2 ? 0.42 : 0.58, 0, 11.5 * u, COLOR.inkDim);
        }
      });
      ctx.globalAlpha = 1;
      if (!active) return;

      // The recalled path: a glowing dashed line with a spark that walks it in order.
      const lit = edges.filter(isLit);
      const steps = Math.max(highlight.size - 1, 1);
      const phase = (now / 850) % (steps + 0.8);
      for (const e of lit) {
        const si = highlight.get(e.s.id);
        const ti = highlight.get(e.t.id);
        const from = si <= ti ? e.s : e.t;
        const to = si <= ti ? e.t : e.s;

        ctx.save();
        ctx.shadowColor = COLOR.glow;
        ctx.shadowBlur = (14 + 6 * Math.sin(now / 320)) * u;
        ctx.strokeStyle = COLOR.glow;
        ctx.lineWidth = 3.2 * u;
        ctx.setLineDash([11 * u, 8 * u]);
        ctx.lineDashOffset = -(now / 28) * u;
        ctx.beginPath();
        ctx.moveTo(from.x, from.y);
        ctx.lineTo(to.x, to.y);
        ctx.stroke();
        ctx.restore();

        const step = Math.min(si, ti);
        if (Math.abs(si - ti) === 1 && phase >= step && phase < step + 1) {
          const p = phase - step;
          ctx.save();
          ctx.shadowColor = "#fff2c9";
          ctx.shadowBlur = 18 * u;
          ctx.fillStyle = "#fff6dc";
          ctx.beginPath();
          ctx.arc(from.x + (to.x - from.x) * p, from.y + (to.y - from.y) * p, 5 * u, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
        // Short event-to-witness edges have no room for a label; the tie between people is the story.
        const betweenPeople = from.kind === "character" && to.kind === "character";
        const length = Math.hypot(to.x - from.x, to.y - from.y);
        if (e.label && (betweenPeople || length > 120 * u)) {
          edgeLabel(e.label, from, to, 0.5, 12 * u, 13.5 * u, COLOR.glow, 700);
        }
      }
    }

    function drawNodes(now) {
      const active = highlight.size > 0;
      for (const n of nodes) {
        const lit = highlight.has(n.id);
        const r = radius(n);
        ctx.globalAlpha = active && !lit ? 0.5 : 1;

        if (lit) {
          const pulse = 0.5 + 0.5 * Math.sin(now / 300 - highlight.get(n.id) * 0.9);
          ctx.save();
          ctx.shadowColor = COLOR.glow;
          ctx.shadowBlur = (16 + 14 * pulse) * u;
          ctx.strokeStyle = COLOR.glow;
          ctx.lineWidth = (2 + 2 * pulse) * u;
          ctx.beginPath();
          ctx.arc(n.x, n.y, r + (5 + 3 * pulse) * u, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        }

        if (n.kind === "character") {
          const mood = n.person ? String(n.person.mood || "").toLowerCase() : "";
          ctx.fillStyle = COLOR.nodeFill;
          ctx.strokeStyle = COLOR.mood[mood] || COLOR.inkDim;
          ctx.lineWidth = 2.6 * u;
          ctx.beginPath();
          ctx.arc(n.x, n.y, r, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          if (n.person && n.person.emoji) {
            ctx.font = `${r * 1.05}px ${FONT}`;
            ctx.textAlign = "center";
            ctx.textBaseline = "middle";
            ctx.fillStyle = COLOR.ink;
            ctx.fillText(n.person.emoji, n.x, n.y + r * 0.08);
          }
          label(n.label, n.x, n.y + r + 11 * u, 14.5 * u, lit ? COLOR.glow : COLOR.ink, 700);
        } else {
          ctx.fillStyle = lit ? COLOR.glow : COLOR.kind[n.kind] || COLOR.kind.other;
          ctx.strokeStyle = COLOR.bg;
          ctx.lineWidth = 1.5 * u;
          ctx.beginPath();
          if (n.kind === "event") {
            ctx.moveTo(n.x, n.y - r);
            ctx.lineTo(n.x + r, n.y);
            ctx.lineTo(n.x, n.y + r);
            ctx.lineTo(n.x - r, n.y);
            ctx.closePath();
          } else {
            ctx.arc(n.x, n.y, r * 0.85, 0, Math.PI * 2);
          }
          ctx.fill();
          ctx.stroke();
          if (lit) sideLabel(n, truncate(n.label, LABEL_MAX), r);
        }
      }
      ctx.globalAlpha = 1;
    }

    function frame(now) {
      requestAnimationFrame(frame);
      if (!stage.clientWidth) return; // panel closed: leave the frame budget to the 3D town
      tick();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);
      drawEdges(now);
      drawNodes(now);
    }

    function nodeAt(x, y) {
      for (let i = nodes.length - 1; i >= 0; i--) {
        const n = nodes[i];
        const r = radius(n) + 6 * u;
        if ((n.x - x) * (n.x - x) + (n.y - y) * (n.y - y) <= r * r) return n;
      }
      return null;
    }

    function showTip(n) {
      if (!tip) return;
      if (!n || n.kind === "character") {
        tip.hidden = true;
        return;
      }
      tip.textContent = n.label;
      tip.hidden = false;
      tip.style.left = `${Math.min(Math.max(n.x, 90 * u), W - 90 * u)}px`;
      tip.style.top = `${n.y - radius(n) - 8 * u}px`;
    }

    canvas.addEventListener("pointerdown", (ev) => {
      drag = nodeAt(ev.offsetX, ev.offsetY);
      if (drag) canvas.setPointerCapture(ev.pointerId);
    });
    canvas.addEventListener("pointermove", (ev) => {
      if (drag) {
        drag.x = ev.offsetX;
        drag.y = ev.offsetY;
        alpha = Math.max(alpha, 0.35);
        showTip(null);
        return;
      }
      hover = nodeAt(ev.offsetX, ev.offsetY);
      canvas.classList.toggle("is-grabbable", Boolean(hover));
      showTip(hover);
    });
    const release = () => {
      drag = null;
    };
    canvas.addEventListener("pointerup", release);
    canvas.addEventListener("pointercancel", release);
    canvas.addEventListener("pointerleave", () => {
      hover = null;
      showTip(null);
    });

    new ResizeObserver(resize).observe(stage);
    resize();
    requestAnimationFrame(frame);

    return { setData };
  };
})();
