// The memory graph as a 3D map of meaning, on a plain canvas with no libraries.
// GET /api/graph gives every remembered item a place that comes from what its text
// means, so near means alike. One dot is one remembered word. A solid arrow is a
// fact in the graph, a dotted one is inferred from meaning. `path` is the ordered
// route of a ruling by precedent: it is lifted to the front and lit in gold.
// Drag to turn, scroll to zoom, arrow keys when focused.
(function () {
  "use strict";

  const Court = (window.Court = window.Court || {});
  const FONT = '"Avenir Next", Avenir, "Segoe UI", system-ui, sans-serif';
  const SPACE = "#050b1c", CYAN = "#6ff3ff", GOLD = "#ffd97a", PALE = "#b9c4ea";
  const MOST_DOTS = 5000;
  const KIND = {
    statute: { color: "#a85cff", name: "Rule" },
    case: { color: "#ff4f9a", name: "Case" },
    commit: { color: "#5aa2ff", name: "Commit" },
    evidence: { color: "#4fe0b0", name: "Evidence" },
    other: { color: "#7d86b8", name: "Other" },
  };
  Court.graphKinds = KIND;

  function kindOf(type) {
    if (/statute|rule|law/.test(type)) return "statute";
    if (/case|verdict|precedent|ruling/.test(type)) return "case";
    if (/commit/.test(type)) return "commit";
    if (/evidence|checkpoint|document|chunk/.test(type)) return "evidence";
    return "other";
  }

  // The picture in each badge, drawn in a box from -1 to 1.
  const PICTURE = {
    statute(g) { // scales
      g.moveTo(0, -0.8); g.lineTo(0, 0.75); g.moveTo(-0.4, 0.75); g.lineTo(0.4, 0.75); g.moveTo(-0.7, -0.5); g.lineTo(0.7, -0.5);
      for (const x of [-0.7, 0.7]) { g.moveTo(x, -0.5); g.lineTo(x - 0.28, 0.15); g.arc(x, 0.15, 0.28, Math.PI, 0, true); g.lineTo(x, -0.5); }
    },
    case(g) { // gavel
      g.moveTo(-0.55, -0.2); g.lineTo(0.1, -0.8); g.lineTo(0.45, -0.4); g.lineTo(-0.2, 0.2); g.closePath();
      g.moveTo(0.1, -0.1); g.lineTo(0.75, 0.55); g.moveTo(-0.75, 0.75); g.lineTo(0.2, 0.75);
    },
    commit(g) { g.moveTo(-0.95, 0); g.lineTo(-0.4, 0); g.moveTo(0.4, 0); g.lineTo(0.95, 0); g.moveTo(0.4, 0); g.arc(0, 0, 0.4, 0, 7); },
    evidence(g) { // a page
      g.moveTo(-0.55, -0.8); g.lineTo(0.2, -0.8); g.lineTo(0.55, -0.45); g.lineTo(0.55, 0.8); g.lineTo(-0.55, 0.8); g.closePath();
      for (const y of [-0.2, 0.12, 0.44]) { g.moveTo(-0.28, y); g.lineTo(0.28, y); }
    },
    counsel(g) { g.moveTo(0.34, -0.35); g.arc(0, -0.35, 0.34, 0, 7); g.moveTo(-0.65, 0.75); g.arc(0, 0.75, 0.65, Math.PI, 0); g.closePath(); },
    argument(g) { g.moveTo(-0.75, -0.6); g.lineTo(0.75, -0.6); g.lineTo(0.75, 0.3); g.lineTo(0, 0.3); g.lineTo(-0.4, 0.75); g.lineTo(-0.4, 0.3); g.lineTo(-0.75, 0.3); g.closePath(); },
    other(g) { for (const y of [-0.5, 0, 0.5]) { g.moveTo(-0.7, y); g.lineTo(-0.55, y); g.moveTo(-0.25, y); g.lineTo(0.7, y); } },
  };

  function glow(color) {
    const c = document.createElement("canvas");
    c.width = c.height = 128;
    const g = c.getContext("2d");
    const light = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    light.addColorStop(0, color + "b0");
    light.addColorStop(0.45, color + "40");
    light.addColorStop(1, color + "00");
    g.fillStyle = light;
    g.fillRect(0, 0, 128, 128);
    return c;
  }

  // A repeatable stream of numbers from 0 to 1, so a cloud keeps its shape.
  function stream(text) {
    let h = 2166136261;
    for (const c of text) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
    return () => {
      h = (h + 0x6d2b79f5) | 0;
      let t = Math.imul(h ^ (h >>> 15), 1 | h);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // Three uneven lobes around the centre. Where a dot sits inside its cloud says nothing.
  function cloud(id, count, size) {
    const next = stream(id), around = () => next() + next() + next() - 1.5;
    const lobes = [0, 1, 2].map(() => [around() * 0.75, around() * 0.75, around() * 0.75, 0.3 + next() * 0.3]);
    const dots = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const [x, y, z, wide] = lobes[Math.floor(next() * 3)];
      const p = [x + around() * wide, y + around() * wide, z + around() * wide];
      const far = Math.max(1, Math.hypot(...p));
      for (let a = 0; a < 3; a++) dots[i * 3 + a] = (p[a] / far) * size;
    }
    return dots;
  }

  // Data without positions (the mock): spread over a ball, linked items drawn together.
  function arrange(nodes, edges) {
    nodes.forEach((n, i) => {
      const y = 1 - (2 * (i + 0.5)) / nodes.length, a = i * 2.39996, r = Math.sqrt(1 - y * y);
      n.x = Math.cos(a) * r; n.y = y; n.z = Math.sin(a) * r;
    });
    for (let i = 0; i < 12; i++) for (const e of edges) for (const a of ["x", "y", "z"]) {
      const d = (e.t[a] - e.s[a]) * 0.05;
      e.s[a] += d; e.t[a] -= d;
    }
  }

  // Returns { stop, litCount }. The caller stops it when the dialog closes.
  Court.drawGraph = function drawGraph(canvas, data, cited, path) {
    const ctx = canvas.getContext("2d");
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const W = canvas.clientWidth, H = canvas.clientHeight;
    const dpr = window.devicePixelRatio || 1;
    const u = Math.max(Math.min(W / 1080, H / 520), 0.5);
    canvas.width = W * dpr;
    canvas.height = H * dpr;

    const raws = data.nodes || [];
    const told = raws.reduce((sum, raw) => sum + (raw.words || 40), 0);
    const perDot = Math.max(1, told / MOST_DOTS);
    const byId = new Map();
    for (const raw of raws) {
      const type = String(raw.type || "").toLowerCase(), id = String(raw.id), words = raw.words || 40, kind = kindOf(type);
      const size = (9 + 4 * Math.sqrt(Math.min(words, 500))) * u;
      byId.set(id, { id, type, kind, words: raw.words, text: String(raw.text || ""), label: String(raw.label || raw.id).replace(/_/g, " "),
        picture: PICTURE[kind === "other" ? type : kind] || PICTURE.other, size, dots: cloud(id, Math.max(1, Math.round(words / perDot)), size),
        x: Number(raw.x), y: Number(raw.y), z: Number(raw.z), sx: 0, sy: 0, k: 1, near: 0.5 });
    }
    const nodes = [...byId.values()];
    const link = (e, label, dotted) => ({ s: byId.get(String(e.source)), t: byId.get(String(e.target)), label, dotted, score: e.score });
    const real = (e) => e.s && e.t && e.s !== e.t;
    const edges = (data.edges || []).map((e) => link(e, String(e.label || "").replace(/_/g, " "), false)).filter(real);
    const alike = (data.similar || []).map((e) => link(e, "close in meaning", true)).filter(real);
    const route = [...new Set(path.map((p) => byId.get(String(p.id))).filter(Boolean))];
    const lit = new Set(cited.map((id) => byId.get(String(id))).filter(Boolean).concat(route));

    // The step from one item of the route to the next. When no link joins them directly,
    // the relation is read from the case that links to both.
    const steps = route.slice(1).map((b, i) => {
      const a = route[i];
      const direct = edges.find((e) => (e.s === a && e.t === b) || (e.s === b && e.t === a));
      if (direct) return direct;
      const onward = edges.find((e) => e.t === b && edges.some((o) => o.s === e.s && o.t === a));
      return { s: a, t: b, label: onward ? onward.label : "", dotted: !onward };
    });

    // --- Places: meaning first, then just enough room that no two clouds overlap.
    if (nodes.some((n) => !Number.isFinite(n.x + n.y + n.z))) arrange(nodes, edges);
    const REACH = { x: W * 0.4, y: -H * 0.4, z: W * 0.3 };
    for (const n of nodes) for (const a in REACH) n[a] *= REACH[a];
    for (let round = 0; round < 80; round++) {
      let moved = false;
      for (let i = 0; i < nodes.length; i++) for (let j = i + 1; j < nodes.length; j++) {
        const a = nodes[i], b = nodes[j], dx = b.x - a.x || 0.1, dy = b.y - a.y || 0.1, dz = b.z - a.z || 0.1;
        const d = Math.hypot(dx, dy, dz), gap = (a.size + b.size) * 1.08 - d;
        if (gap <= 0) continue;
        moved = true;
        const s = gap / d / 2;
        a.x -= dx * s; a.y -= dy * s; a.z -= dz * s;
        b.x += dx * s; b.y += dy * s; b.z += dz * s;
      }
      if (!moved) break;
    }
    for (const a in REACH) {
      const all = nodes.map((n) => n[a]), middle = (Math.max(...all) + Math.min(...all)) / 2;
      for (const n of nodes) n[a] -= middle;
    }

    const CAMERA = W * (route.length ? 1.5 : 1.15), PITCH = 0.2, FRONT = W * 0.16;
    const spacing = route.length > 1 ? (W * 0.66) / (route.length - 1) : W * 0.5;
    const big = Math.min(1, spacing / (330 * u));
    route.forEach((n, i) => {
      n.home = { x: n.x, y: n.y, z: n.z };
      n.front = { x: ((i - (route.length - 1) / 2) * spacing) / (CAMERA / (CAMERA - FRONT)), y: FRONT * Math.tan(PITCH) - 14 * u, z: FRONT };
    });

    const art = { cyan: glow(CYAN), gold: glow(GOLD) };
    for (const k in KIND) art[k] = glow(KIND[k].color);

    let yaw = route.length ? 0 : 0.7 + Math.PI, pitch = route.length ? PITCH : -0.42, zoom = 1, spin = 0, drag = null, touched = false;
    let hover = null, picked = null, pointer = null, began = null, lift = 0, turned = 0;
    let cy = 1, sy = 0, cp = 1, sp = 0, sway = 0;

    function place(p) {
      const x = p.x * cy + p.z * sy, z0 = p.z * cy - p.x * sy;
      const y = p.y * cp - z0 * sp, z = p.y * sp + z0 * cp;
      const k = (CAMERA / Math.max(CAMERA - z, W * 0.2)) * zoom;
      return { x: W / 2 + x * k, y: H / 2 + y * k, k, near: Math.min(1, Math.max(0, z / (W * 0.8) + 0.5)) };
    }

    function project(now) {
      if (began === null) began = now;
      const t = still ? 1 : Math.min(1, (now - began) / 1400);
      lift = route.length ? 1 - Math.pow(1 - t, 3) : 0;
      turned = yaw + (route.length && !touched && !still ? Math.sin((now - began) / 3000) * 0.12 : 0);
      cy = Math.cos(turned); sy = Math.sin(turned); cp = Math.cos(pitch); sp = Math.sin(pitch);
      for (const n of route) for (const a of ["x", "y", "z"]) n[a] = n.home[a] + (n.front[a] - n.home[a]) * lift;
      for (const n of nodes) { const at = place(n); n.sx = at.x; n.sy = at.y; n.k = at.k; n.near = at.near; }
    }

    // --- Text. Every label asks for its box first, so no two can touch.
    let taken = [];
    const widths = new Map();
    function width(text, size, weight) {
      const key = `${weight} ${size} ${text}`;
      if (!widths.has(key)) { ctx.font = `${weight} ${size * u}px ${FONT}`; widths.set(key, ctx.measureText(text).width); }
      return widths.get(key);
    }
    function wrap(text, size, weight, room, lines) {
      const out = [""];
      for (const word of text.split(/\s+/)) {
        const longer = out[out.length - 1] ? `${out[out.length - 1]} ${word}` : word;
        if (width(longer, size, weight) <= room || !out[out.length - 1]) out[out.length - 1] = longer;
        else out.push(word);
      }
      const cut = out.length > lines;
      return out.slice(0, lines).map((line, i) => {
        const last = cut && i === lines - 1;
        let short = line;
        while (short.length > 1 && width(short + (last || short !== line ? "…" : ""), size, weight) > room) short = short.slice(0, -1);
        return last || short !== line ? `${short.trimEnd()}…` : line;
      });
    }
    const free = (b) => !taken.some((o) => b.x < o.x + o.w && o.x < b.x + b.w && b.y < o.y + o.h && o.y < b.y + b.h);
    const box = (x, y, w, h) => ({ x: x - w / 2, y: y - h / 2, w, h });
    function say(text, x, y, size, weight, color) {
      ctx.font = `${weight} ${size * u}px ${FONT}`;
      ctx.fillStyle = color;
      ctx.fillText(text, x, y);
    }

    // A cited name always gets a place: below, above, or further down. Others need room.
    function plate(n, gold, alpha) {
      const size = gold ? (route.length ? 26 * big : 16) : 14, weight = gold ? 700 : 600, high = size * 1.28 * u;
      const lines = wrap(n.label, size, weight, gold && route.length ? spacing * 0.88 - 24 * u : 200 * u, 2);
      const w = Math.max(...lines.map((l) => width(l, size, weight))) + (gold ? 24 : 14) * u, h = lines.length * high + (gold ? 14 : 7) * u;
      const x = Math.max(w / 2 + 4, Math.min(W - w / 2 - 4, n.sx));
      let b = box(x, n.sy + badge(n) + 8 * u + h / 2, w, h);
      if (gold && !free(b)) {
        const above = { ...b, y: n.sy - badge(n) - 8 * u - h };
        if (above.y > 0 && free(above)) b = above;
        else for (let i = 0; i < 40 && !free(b); i++) b = { ...b, y: b.y + 8 * u };
      }
      if (!free(b)) return false;
      taken.push(b);
      ctx.globalAlpha = alpha;
      ctx.beginPath();
      ctx.roundRect(b.x, b.y, b.w, b.h, 5 * u);
      ctx.fillStyle = gold ? GOLD : "#0d1738";
      ctx.fill();
      if (!gold) { ctx.strokeStyle = KIND[n.kind].color; ctx.lineWidth = 1.2 * u; ctx.stroke(); }
      lines.forEach((l, i) => say(l, b.x + b.w / 2, b.y + (b.h - lines.length * high) / 2 + (i + 0.5) * high, size, weight, gold ? "#1a1230" : "#eef2ff"));
      ctx.globalAlpha = 1;
      return true;
    }

    const badge = (n) => (route.includes(n) ? 12 + (48 * big - 12) * lift : lit.has(n) || n === hover || n === picked ? 17 : 9.5) * u * n.k;

    function drawBadge(n, alpha) {
      const gold = lit.has(n), r = badge(n), g = r * (gold ? 4.4 : 4);
      ctx.globalAlpha = alpha;
      ctx.drawImage(gold ? art.gold : art.cyan, n.sx - g / 2, n.sy - g / 2, g, g);
      ctx.beginPath();
      ctx.arc(n.sx, n.sy, r, 0, 7);
      ctx.fillStyle = gold ? "#101a3d" : CYAN;
      ctx.fill();
      if (gold) { ctx.strokeStyle = GOLD; ctx.lineWidth = r * 0.12; ctx.stroke(); }
      ctx.save();
      ctx.translate(n.sx, n.sy);
      ctx.scale(r * 0.56, r * 0.56);
      ctx.beginPath();
      n.picture(ctx);
      ctx.strokeStyle = gold ? "#fff4d6" : "#06203a";
      ctx.lineWidth = 0.2;
      ctx.stroke();
      ctx.restore();
      ctx.globalAlpha = 1;
    }

    function drawCloud(n, alpha) {
      const gold = route.includes(n) && lift > 0.3, color = gold ? GOLD : KIND[n.kind].color;
      const g = n.size * n.k * 3;
      ctx.globalCompositeOperation = "lighter";
      ctx.globalAlpha = alpha * 0.85;
      ctx.drawImage(gold ? art.gold : art[n.kind], n.sx - g / 2, n.sy - g / 2, g, g);
      ctx.globalCompositeOperation = "source-over";
      const d = n.dots, dot = Math.max(0.7, 1.35 * u * n.k);
      // Most dots in the colour of the kind, every fourth one lighter.
      for (const pale of [false, true]) {
        ctx.globalAlpha = alpha;
        ctx.fillStyle = pale ? "#f3dcff" : color;
        ctx.beginPath();
        for (let i = 0; i < d.length; i += 3) {
          if ((i % 12 === 0) !== pale) continue;
          const x = d[i] * cy + d[i + 2] * sy, z0 = d[i + 2] * cy - d[i] * sy, y = d[i + 1] * cp - z0 * sp;
          const px = n.sx + x * n.k, py = n.sy + y * n.k;
          ctx.moveTo(px + dot, py);
          ctx.arc(px, py, dot, 0, 7);
        }
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }

    function drawLink(e, alpha, gold) {
      const dx = e.t.sx - e.s.sx, dy = e.t.sy - e.s.sy, d = Math.hypot(dx, dy) || 1, ux = dx / d, uy = dy / d;
      const from = badge(e.s) + 4 * u, to = d - badge(e.t) - 5 * u;
      if (to - from < 8 * u) return;
      const at = (p) => [e.s.sx + ux * p, e.s.sy + uy * p];
      const strong = gold && route.length > 1, head = (strong ? 20 * big : gold ? 12 : 8) * u;
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = ctx.fillStyle = gold ? GOLD : PALE;
      ctx.lineWidth = (strong ? 5 * big : gold ? 2.6 : 1.2) * u;
      ctx.setLineDash(e.dotted ? [ctx.lineWidth * 1.2, ctx.lineWidth * 3] : []);
      ctx.beginPath();
      ctx.moveTo(...at(from));
      ctx.lineTo(...at(to - head * 0.8));
      ctx.stroke();
      ctx.setLineDash([]);
      // Likeness goes both ways, so it has a head at each end.
      for (const [p, way] of e.score === undefined ? [[to, 1]] : [[to, 1], [from, -1]]) {
        const [x, y] = at(p), bx = x - ux * head * way, by = y - uy * head * way;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(bx - uy * head * 0.45, by + ux * head * 0.45);
        ctx.lineTo(bx + uy * head * 0.45, by - ux * head * 0.45);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }

    const pointed = (e) => e === hover || e.s === hover || e.t === hover || (picked && (e.s === picked || e.t === picked));
    function relation(e, alpha, gold) {
      const text = e.score !== undefined && pointed(e) ? `${e.label}, ${e.score.toFixed(2)}` : e.label;
      const size = gold ? (route.length ? 25 * big : 14) : 12, weight = gold ? 700 : 500;
      const dx = e.t.sx - e.s.sx, dy = e.t.sy - e.s.sy, d = Math.hypot(dx, dy) || 1, w = width(text, size, weight), h = size * 1.3 * u;
      if (!text || (!pointed(e) && d - badge(e.s) - badge(e.t) < w + 14 * u)) return;
      let angle = Math.atan2(dy, dx);
      if (Math.abs(angle) > Math.PI / 2) angle += Math.PI;
      const off = -h * (gold ? 0.95 : 0.62);
      const x = (e.s.sx + e.t.sx) / 2 - Math.sin(angle) * off, y = (e.s.sy + e.t.sy) / 2 + Math.cos(angle) * off;
      const c = Math.abs(Math.cos(angle)), s = Math.abs(Math.sin(angle));
      const b = box(x, y, w * c + h * s, w * s + h * c);
      if (!free(b)) return;
      taken.push(b);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(x, y);
      ctx.rotate(angle);
      ctx.strokeStyle = SPACE;
      ctx.lineWidth = 4 * u;
      ctx.lineJoin = "round";
      ctx.font = `${weight} ${size * u}px ${FONT}`;
      ctx.strokeText(text, 0, 0);
      say(text, 0, 0, size, weight, gold ? GOLD : "#cfd8f7");
      ctx.restore();
    }

    // The whole map is a room seen from above: a floor, two far walls, and a line from
    // every item down to the floor, so that height and depth can be read.
    const most = (a, least) => Math.max(least, ...nodes.map((n) => Math.abs(n[a]))) + 34 * u;
    const ROOM = { x: most("x", W * 0.2), y: most("y", H * 0.2), z: most("z", W * 0.2) };
    function fit() {
      let over = 0;
      for (let i = 0; i < 24; i++) {
        cy = Math.cos(i * 0.262); sy = Math.sin(i * 0.262); cp = Math.cos(pitch); sp = Math.sin(pitch);
        for (const n of nodes) {
          const at = place(n);
          over = Math.max(over, (Math.abs(at.x - W / 2) + 44 * u) / (W / 2), (Math.abs(at.y - H / 2) + 46 * u) / (H / 2));
        }
      }
      return Math.min(1.1, 0.94 / over);
    }
    if (!route.length) zoom = fit();

    function line3(a, b, color, alpha, wide) {
      const p = place(a), q = place(b);
      ctx.globalAlpha = alpha * (0.35 + 0.65 * (p.near + q.near) / 2);
      ctx.strokeStyle = color;
      ctx.lineWidth = wide * u;
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(q.x, q.y);
      ctx.stroke();
    }
    let letters = [];
    function room() {
      const { x: X, y: Y, z: Z } = ROOM, CELLS = 8;
      // The two walls that are further away than their opposites.
      const farX = place({ x: X, y: 0, z: 0 }).k < place({ x: -X, y: 0, z: 0 }).k ? X : -X;
      const farZ = place({ x: 0, y: 0, z: Z }).k < place({ x: 0, y: 0, z: -Z }).k ? Z : -Z;
      const corners = [[-X, -Z], [X, -Z], [X, Z], [-X, Z]].map(([x, z]) => place({ x, y: Y, z }));
      ctx.globalAlpha = 1;
      ctx.beginPath();
      corners.forEach((c, i) => (i ? ctx.lineTo(c.x, c.y) : ctx.moveTo(c.x, c.y)));
      ctx.closePath();
      ctx.fillStyle = "#0a1433";
      ctx.fill();
      for (let i = 0; i <= CELLS; i++) {
        const x = -X + (2 * X * i) / CELLS, z = -Z + (2 * Z * i) / CELLS, edge = i === 0 || i === CELLS;
        line3({ x, y: Y, z: -Z }, { x, y: Y, z: Z }, "#4f63b8", edge ? 1 : 0.5, edge ? 1.6 : 1);
        line3({ x: -X, y: Y, z }, { x: X, y: Y, z }, "#4f63b8", edge ? 1 : 0.5, edge ? 1.6 : 1);
        line3({ x, y: Y, z: farZ }, { x, y: -Y, z: farZ }, "#34437f", 0.42, 1);
        line3({ x: farX, y: Y, z }, { x: farX, y: -Y, z }, "#34437f", 0.42, 1);
      }
      for (let i = 1; i <= 4; i++) {
        const y = Y - (2 * Y * i) / 4;
        line3({ x: -X, y, z: farZ }, { x: X, y, z: farZ }, "#34437f", 0.42, 1);
        line3({ x: farX, y, z: -Z }, { x: farX, y, z: Z }, "#34437f", 0.42, 1);
      }
      // The three axes, named. They start from one fixed corner, so they turn with the map.
      letters = [];
      const from = { x: -X, y: Y, z: -Z }, a = place(from);
      for (const [name, tip] of [["x", { x: X * 0.05, y: Y, z: -Z }], ["y", { x: -X, y: -Y * 1.08, z: -Z }], ["z", { x: -X, y: Y, z: Z * 0.45 }]]) {
        const b = place(tip), d = Math.hypot(b.x - a.x, b.y - a.y) || 1, ux = (b.x - a.x) / d, uy = (b.y - a.y) / d, h = 15 * u;
        ctx.globalAlpha = 1;
        ctx.strokeStyle = ctx.fillStyle = "#ffffff";
        ctx.lineWidth = 3 * u;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(b.x + ux * h, b.y + uy * h);
        ctx.lineTo(b.x - uy * h * 0.5, b.y + ux * h * 0.5);
        ctx.lineTo(b.x + uy * h * 0.5, b.y - ux * h * 0.5);
        ctx.fill();
        const x = b.x + ux * h * 2.3, y = b.y + uy * h * 2.3;
        taken.push(box(x, y, 30 * u, 30 * u));
        letters.push([name, x, y]);
      }
      const squash = Math.max(0.12, Math.abs(sp));
      for (const n of nodes) {
        const foot = place({ x: n.x, y: Y, z: n.z }), color = KIND[n.kind].color;
        ctx.globalAlpha = 0.3 + 0.5 * n.near;
        ctx.strokeStyle = ctx.fillStyle = color;
        ctx.lineWidth = 1.3 * u;
        ctx.beginPath();
        ctx.moveTo(n.sx, n.sy);
        ctx.lineTo(foot.x, foot.y);
        ctx.stroke();
        ctx.globalAlpha *= 0.55;
        ctx.beginPath();
        ctx.ellipse(foot.x, foot.y, 11 * u * foot.k, 11 * u * foot.k * squash, 0, 0, 7);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }

    function axes() {
      const X = W * 0.34, Y = H * 0.41, Z = W * 0.2, from = { x: -X, y: Y, z: -Z }, a = place(from);
      ctx.strokeStyle = ctx.fillStyle = "#5c6480";
      ctx.lineWidth = 1.4 * u;
      ctx.globalAlpha = route.length ? 1 - lift * 0.6 : 1;
      for (const tip of [{ x: X, y: Y, z: -Z }, { x: -X, y: -Y, z: -Z }, { x: -X, y: Y, z: Z }]) {
        const b = place(tip), d = Math.hypot(b.x - a.x, b.y - a.y) || 1, ux = (b.x - a.x) / d, uy = (b.y - a.y) / d, h = 11 * u;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(b.x + ux * h, b.y + uy * h);
        ctx.lineTo(b.x - uy * h * 0.45, b.y + ux * h * 0.45);
        ctx.lineTo(b.x + uy * h * 0.45, b.y - ux * h * 0.45);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }

    function panel(n) {
      const wide = 330 * u, pad = 14 * u, room = wide - pad * 2;
      const name = wrap(n.label, 17, 700, room, 2), text = n.text ? wrap(n.text.length < 240 ? n.text : `${n.text}…`, 14, 500, room, 7) : [];
      const kind = KIND[n.kind].name === "Other" ? n.type.charAt(0).toUpperCase() + n.type.slice(1) : KIND[n.kind].name;
      const facts = n.words ? `${kind}, ${n.words} ${n.words === 1 ? "word" : "words"} remembered` : kind;
      const h = pad * 2 + name.length * 22 * u + 24 * u + text.length * 19 * u;
      const x = n.sx > W / 2 ? 14 * u : W - wide - 14 * u;
      let y = 14 * u + pad;
      ctx.beginPath();
      ctx.roundRect(x, 14 * u, wide, h, 8 * u);
      ctx.fillStyle = "rgba(10,18,46,.96)";
      ctx.fill();
      ctx.strokeStyle = KIND[n.kind].color;
      ctx.lineWidth = 1.6 * u;
      ctx.stroke();
      ctx.textAlign = "left";
      for (const l of name) { say(l, x + pad, y + 11 * u, 17, 700, "#fff"); y += 22 * u; }
      say(facts, x + pad, y + 11 * u, 14, 600, KIND[n.kind].color);
      y += 24 * u;
      for (const l of text) { say(l, x + pad, y + 10 * u, 14, 500, "#d5dcf5"); y += 19 * u; }
      ctx.textAlign = "center";
    }

    // With more words than dots to spare, the line says how many words a dot stands for.
    const counted = raws.some((raw) => raw.words);
    const hint = counted
      ? `Near means close in meaning. One dot is ${perDot > 1 ? `about ${perDot.toFixed(1)} words` : "one word"}. Solid is a fact, dotted is inferred.`
      : "Solid is a fact, dotted is inferred.";

    function paint(now) {
      project(now);
      taken = [];
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.lineCap = "butt";
      ctx.fillStyle = SPACE;
      ctx.fillRect(0, 0, W, H);
      if (route.length) axes();
      else room();

      const focus = hover && hover.id ? hover : picked;
      const dim = 1 - lift * 0.84;
      const fade = (n) => (route.includes(n) || n === focus || (!route.length && lit.has(n)) ? 1 : (0.45 + n.near * 0.55) * dim);
      const order = [...nodes].sort((a, b) => a.near - b.near);
      for (const n of order) if (!route.includes(n)) drawCloud(n, fade(n));
      for (const e of [...alike, ...edges]) {
        if (steps.includes(e)) continue;
        const near = (e.s.near + e.t.near) / 2;
        const both = !route.length && !e.dotted && lit.has(e.s) && lit.has(e.t);
        drawLink(e, pointed(e) || both ? 1 : (e.dotted ? 0.45 : 0.35 + near * 0.5) * dim, both);
      }
      for (const n of [...order].sort((a, b) => lit.has(a) - lit.has(b))) if (!route.includes(n)) drawBadge(n, fade(n));
      for (const n of route) drawCloud(n, 0.75);
      for (const e of steps) drawLink(e, lift, true);
      for (const n of route) drawBadge(n, 1);

      // The route is named first, then what is pointed at, then whatever has room.
      for (const n of route) { const r = badge(n); taken.push(box(n.sx, n.sy, r * 2, r * 2)); }
      for (const n of route) plate(n, true, 1);
      for (const e of steps) relation(e, lift, true);
      if (focus && !route.includes(focus)) plate(focus, false, 1);
      for (const e of [...alike, ...edges]) if (!steps.includes(e) && pointed(e)) relation(e, 1, false);
      if (!route.length) {
        // Cited items first, then the nearest, with rules, cases and commits ahead of the rest.
        const rank = (n) => (lit.has(n) ? 9 : 0) + n.near + (n.kind === "other" ? 0 : 0.6);
        const named = [...nodes].sort((a, b) => rank(b) - rank(a));
        let room = Math.max(8, lit.size + 3);
        for (const n of nodes) taken.push(box(n.sx, n.sy, badge(n) * 1.6, badge(n) * 1.6));
        for (const n of named) if (room && n !== focus && plate(n, lit.has(n), lit.has(n) ? 1 : 0.6 + n.near * 0.4)) room--;
      }
      for (const e of [...edges, ...alike]) if (!route.length && !pointed(e)) relation(e, 0.8, false);

      if (steps.length && !still && lift > 0.95) {
        const t = (now / 900) % steps.length, i = Math.floor(t), a = route[i], b = route[i + 1], p = t % 1;
        const d = Math.hypot(b.sx - a.sx, b.sy - a.sy) || 1, from = badge(a) / d, x = from + (1 - from - badge(b) / d) * p;
        ctx.fillStyle = "#fff";
        ctx.beginPath();
        ctx.arc(a.sx + (b.sx - a.sx) * x, a.sy + (b.sy - a.sy) * x, 6 * u, 0, 7);
        ctx.fill();
      }
      if (focus) panel(focus);
      if (touched && route.length) return; // a turned path needs the room for its names
      ctx.fillStyle = "rgba(5,11,28,.8)";
      ctx.fillRect(0, H - 28 * u, W, 28 * u);
      for (const [name, x, y] of letters) {
        ctx.beginPath();
        ctx.arc(x, y, 17 * u, 0, 7);
        ctx.fillStyle = "#ffffff";
        ctx.fill();
        say(name, x, y - 1.5 * u, 24, 800, SPACE);
      }
      say(touched ? hint : `${hint} Drag to turn, scroll to zoom.`, W / 2, H - 14 * u, 14, 500, "#9aa6d0");
    }

    // --- Pointer, wheel, keys.
    let raf = 0, last = 0;
    const loop = (now) => {
      const dt = Math.min(now - last, 50);
      last = now;
      if (!drag) {
        yaw += spin * dt;
        spin *= 0.94;
        if (!route.length && !hover && !picked) { sway += dt; yaw += Math.cos(sway * 0.0005) * 0.0002 * dt; } // gently to and fro, so the axes stay in view
      }
      paint(now);
      raf = requestAnimationFrame(loop);
    };
    const redraw = () => { if (still) paint(0); };
    const turn = (dx, dy) => {
      touched = true;
      yaw += dx;
      pitch = Math.min(1.3, Math.max(-1.3, pitch + dy));
      redraw();
    };
    function under(x, y) {
      const hit = nodes.filter((n) => Math.hypot(n.sx - x, n.sy - y) < Math.max(badge(n) + 6 * u, n.size * n.k * 0.6));
      if (hit.length) return hit.sort((a, b) => route.includes(b) - route.includes(a) || b.near - a.near)[0];
      return [...edges, ...alike].find((e) => {
        const dx = e.t.sx - e.s.sx, dy = e.t.sy - e.s.sy, t = ((x - e.s.sx) * dx + (y - e.s.sy) * dy) / (dx * dx + dy * dy || 1);
        return t > 0 && t < 1 && Math.hypot(e.s.sx + dx * t - x, e.s.sy + dy * t - y) < 6 * u;
      }) || null;
    }

    canvas.style.touchAction = "none";
    canvas.style.cursor = "grab";
    canvas.tabIndex = 0;
    canvas.onpointerdown = (ev) => {
      drag = { x: ev.clientX, y: ev.clientY, at: ev.timeStamp };
      pointer = { x: ev.clientX, y: ev.clientY };
      canvas.setPointerCapture(ev.pointerId);
      canvas.style.cursor = "grabbing";
    };
    canvas.onpointermove = (ev) => {
      if (drag) {
        const dx = ev.clientX - drag.x, dy = ev.clientY - drag.y;
        spin = still ? 0 : (dx * 0.006) / Math.max(ev.timeStamp - drag.at, 8);
        drag = { x: ev.clientX, y: ev.clientY, at: ev.timeStamp };
        turn(dx * 0.006, -dy * 0.005);
        return;
      }
      hover = under(ev.offsetX, ev.offsetY);
      redraw();
    };
    canvas.onpointerup = (ev) => {
      // A tap, not a drag: keep that item's panel open until the next tap.
      if (pointer && Math.hypot(ev.clientX - pointer.x, ev.clientY - pointer.y) < 5) {
        const found = under(ev.offsetX, ev.offsetY);
        picked = found && found.id && found !== picked ? found : null;
        spin = 0;
      }
      drag = pointer = null;
      canvas.style.cursor = "grab";
      redraw();
    };
    canvas.onpointercancel = () => { drag = pointer = null; canvas.style.cursor = "grab"; };
    canvas.onpointerleave = () => { hover = null; redraw(); };
    canvas.onwheel = (ev) => {
      ev.preventDefault();
      touched = true;
      zoom = Math.min(2.6, Math.max(0.6, zoom * Math.exp(-ev.deltaY * 0.0012)));
      redraw();
    };
    canvas.onkeydown = (ev) => {
      const by = { ArrowLeft: [-0.15, 0], ArrowRight: [0.15, 0], ArrowUp: [0, 0.12], ArrowDown: [0, -0.12] }[ev.key];
      if (!by) return;
      ev.preventDefault();
      turn(...by);
    };
    if (still) paint(0);
    else raf = requestAnimationFrame((now) => { last = now; loop(now); });
    return { stop: () => cancelAnimationFrame(raf), litCount: lit.size };
  };
})();
