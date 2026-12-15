// The memory graph: a small force layout on a canvas, no libraries. It draws
// what GET /api/graph returns and lights the cited nodes. `path` is the ordered
// route of a ruling by precedent; a spark walks it.
(function () {
  "use strict";

  const Court = (window.Court = window.Court || {});
  const FONT = '"Avenir Next", Avenir, "Segoe UI", system-ui, sans-serif';
  const KIND = {
    statute: { color: "#e3b34c", name: "Rule" },
    case: { color: "#ec7d5d", name: "Case" },
    commit: { color: "#8fc1ee", name: "Commit" },
    evidence: { color: "#9fca8a", name: "Evidence" },
    other: { color: "#a8927c", name: "Other" },
  };

  function kindOf(type) {
    const t = String(type || "").toLowerCase();
    if (/statute|rule|law/.test(t)) return "statute";
    if (/case|verdict|precedent|ruling/.test(t)) return "case";
    if (/commit/.test(t)) return "commit";
    if (/evidence|checkpoint|document|chunk/.test(t)) return "evidence";
    return "other";
  }
  const cut = (s, n) => (s.length > n ? s.slice(0, n - 1).trimEnd() + "…" : s);

  Court.graphKinds = KIND;

  // Returns { stop }. The caller stops it when the dialog closes.
  Court.drawGraph = function drawGraph(canvas, data, cited, path) {
    const ctx = canvas.getContext("2d");
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const W = canvas.clientWidth;
    const H = canvas.clientHeight;
    const dpr = window.devicePixelRatio || 1;
    const u = W / 1080;
    canvas.width = W * dpr;
    canvas.height = H * dpr;

    const byId = new Map();
    (data.nodes || []).forEach((raw, i) => {
      const a = i * 2.4; // golden-angle spiral: a repeatable start, no randomness
      const r = 18 * u * Math.sqrt(i + 1);
      const id = String(raw.id);
      byId.set(id, { id, label: String(raw.label || raw.id).replace(/_/g, " "), kind: kindOf(raw.type),
        x: W / 2 + Math.cos(a) * r * 1.5, y: H / 2 + Math.sin(a) * r, vx: 0, vy: 0, deg: 0 });
    });
    const nodes = [...byId.values()];
    const edges = (data.edges || [])
      .map((e) => ({ s: byId.get(String(e.source)), t: byId.get(String(e.target)), label: String(e.label || "").replace(/_/g, " ") }))
      .filter((e) => e.s && e.t && e.s !== e.t);
    for (const e of edges) { e.s.deg++; e.t.deg++; }
    const lit = new Set(cited.map(String).filter((id) => byId.has(id)));
    const route = path.map((p) => byId.get(String(p.id))).filter(Boolean);
    route.forEach((n) => lit.add(n.id));
    const radius = (n) => (lit.has(n.id) ? 13 : n.kind === "other" ? 5 : 8) * u;

    // A ruling's route is pinned across the middle, in the order it was followed.
    route.forEach((n, i) => {
      n.pin = true;
      n.x = route.length > 1 ? W * (0.17 + (0.66 * i) / (route.length - 1)) : W / 2;
      n.y = H * 0.48;
    });
    const L = Math.min(190 * u, 0.8 * Math.sqrt((W * H) / Math.max(nodes.length, 1)));
    function tick(k) {
      for (const n of nodes) { n.vx = (W / 2 - n.x) * 0.02; n.vy = (H / 2 - n.y) * 0.03; }
      for (let i = 0; i < nodes.length; i++) {
        for (let j = i + 1; j < nodes.length; j++) {
          const a = nodes[i], b = nodes[j];
          const dx = b.x - a.x || 0.1, dy = b.y - a.y || 0.1;
          const f = (L * L) / Math.max(dx * dx + dy * dy, 25);
          a.vx -= dx * f; a.vy -= dy * f; b.vx += dx * f; b.vy += dy * f;
        }
      }
      for (const e of edges) {
        const dx = e.t.x - e.s.x, dy = e.t.y - e.s.y;
        const f = Math.hypot(dx, dy) / L;
        e.s.vx += dx * f; e.s.vy += dy * f; e.t.vx -= dx * f; e.t.vy -= dy * f;
      }
      for (const n of nodes) {
        if (n.pin) continue;
        const v = Math.hypot(n.vx, n.vy) || 1;
        const step = Math.min(v, W * 0.06 * k) / v;
        n.x = Math.min(W - 110 * u, Math.max(110 * u, n.x + n.vx * step));
        n.y = Math.min(H - 40 * u, Math.max(24 * u, n.y + n.vy * step));
      }
    }
    const rounds = nodes.length > 250 ? 90 : 320;
    for (let i = 0; i < rounds; i++) tick(1 - i / rounds);

    function write(text, x, y, size, color) {
      ctx.font = `700 ${size * u}px ${FONT}`;
      ctx.textAlign = "center";
      ctx.lineJoin = "round";
      ctx.lineWidth = 5 * u;
      ctx.strokeStyle = "#241810";
      ctx.strokeText(text, x, y);
      ctx.fillStyle = color;
      ctx.fillText(text, x, y);
    }

    let hover = null;
    function paint(now) {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);
      for (const e of edges) {
        const on = lit.has(e.s.id) && lit.has(e.t.id);
        ctx.strokeStyle = on ? "#ffd97a" : "#6b5138";
        ctx.lineWidth = (on ? 4 : 1.3) * u;
        ctx.beginPath();
        ctx.moveTo(e.s.x, e.s.y);
        ctx.lineTo(e.t.x, e.t.y);
        ctx.stroke();
      }
      for (const n of nodes) {
        const r = radius(n);
        ctx.globalAlpha = lit.size && !lit.has(n.id) ? 0.55 : 1;
        if (lit.has(n.id)) {
          ctx.fillStyle = "#ffd97a";
          ctx.beginPath();
          ctx.arc(n.x, n.y, r + (5 + (still ? 0 : 2 * Math.sin(now / 350))) * u, 0, 7);
          ctx.fill();
        }
        ctx.fillStyle = KIND[n.kind].color;
        ctx.beginPath();
        ctx.arc(n.x, n.y, r, 0, 7);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
      // Cited labels first; any other label is drawn only where there is room.
      const boxes = [];
      const label = (text, x, y, size, color, must) => {
        const w = text.length * size * 0.3 * u, h = size * 0.7 * u;
        if (!must && boxes.some((b) => Math.abs(b.x - x) < b.w + w && Math.abs(b.y - y) < b.h + h)) return;
        boxes.push({ x, y, w, h });
        write(text, x, y, size, color);
      };
      const named = [...nodes].sort((a, b) => b.deg - a.deg);
      for (const n of named) if (lit.has(n.id) || n === hover) label(cut(n.label, 40), n.x, n.y + radius(n) + 24 * u, 19, "#fff4dc", true);
      for (const e of edges) {
        if (e.label && lit.has(e.s.id) && lit.has(e.t.id)) label(e.label, (e.s.x + e.t.x) / 2, (e.s.y + e.t.y) / 2 - 9 * u, 16, "#ffd97a", false);
      }
      for (const n of named) if (!lit.has(n.id) && n !== hover) label(cut(n.label, 26), n.x, n.y + radius(n) + 16 * u, 14, "#cdb699", false);
      if (route.length > 1 && !still) {
        const t = (now / 900) % (route.length - 1);
        const a = route[Math.floor(t)], b = route[Math.floor(t) + 1], p = t % 1;
        ctx.fillStyle = "#fff";
        ctx.beginPath();
        ctx.arc(a.x + (b.x - a.x) * p, a.y + (b.y - a.y) * p, 7 * u, 0, 7);
        ctx.fill();
      }
    }

    let raf = 0;
    const loop = (now) => { paint(now); raf = requestAnimationFrame(loop); };
    canvas.onpointermove = (ev) => {
      hover = nodes.find((n) => Math.hypot(n.x - ev.offsetX, n.y - ev.offsetY) < radius(n) + 8 * u) || null;
      if (still) paint(0);
    };
    if (still) paint(0);
    else raf = requestAnimationFrame(loop);
    return { stop: () => cancelAnimationFrame(raf), litCount: lit.size };
  };
})();
