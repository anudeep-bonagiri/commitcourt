// The room and everyone in it, drawn in code. Coordinates are stage pixels on a
// 1440 x 900 stage; the wall, floor and pews run past it so wider screens fill.
(function () {
  "use strict";

  const Court = (window.Court = window.Court || {});
  const NS = "http://www.w3.org/2000/svg";
  const INK = "#17110d";

  function svg(tag, attrs, parent) {
    const n = document.createElementNS(NS, tag);
    for (const k in attrs) n.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(n);
    return n;
  }
  const rect = (p, x, y, w, h, fill, rx) => svg("rect", { x, y, width: w, height: h, fill, rx: rx || 0 }, p);
  const line = (p, d, stroke, width) =>
    svg("path", { d, fill: "none", stroke, "stroke-width": width, "stroke-linecap": "round", "stroke-linejoin": "round" }, p);

  // Shared light: one gradient that brightens the window side of a body and darkens
  // underneath, one soft shadow for the floor, and the daylight of the room.
  function ensureLight() {
    if (document.getElementById("lit")) return;
    const s = svg("svg", { width: 0, height: 0, class: "defs", "aria-hidden": "true" }, document.body);
    const defs = svg("defs", {}, s);
    const grad = (type, id, box, stops) => {
      const g = svg(type, { id, ...box }, defs);
      for (const [offset, color, opacity] of stops) svg("stop", { offset, "stop-color": color, "stop-opacity": opacity }, g);
    };
    grad("linearGradient", "lit", { x1: 0.1, y1: 0, x2: 0.5, y2: 1 }, [[0, "#fff", 0.42], [0.4, "#fff", 0], [0.58, "#2a1200", 0], [1, "#2a1200", 0.3]]);
    grad("radialGradient", "floor-shadow", {}, [[0, "#3a1d08", 0.5], [0.55, "#3a1d08", 0.28], [1, "#3a1d08", 0]]);
    grad("linearGradient", "ray", { x1: 0, y1: 0, x2: 0, y2: 1 }, [[0, "#fff1cf", 0.2], [1, "#fff1cf", 0]]);
    grad("linearGradient", "pool", { x1: 0, y1: 0, x2: 0, y2: 1 }, [[0, "#fff0c8", 0.3], [1, "#fff0c8", 0.1]]);
    grad("linearGradient", "dusk", { x1: 0, y1: 0, x2: 0, y2: 1 }, [[0, "#1d0d04", 0], [1, "#1d0d04", 0.5]]);
    grad("linearGradient", "wall-top", { x1: 0, y1: 0, x2: 0, y2: 1 }, [[0, "#1d0d04", 0.26], [1, "#1d0d04", 0]]);
    grad("linearGradient", "sheen", { x1: 0, y1: 0, x2: 0, y2: 1 }, [[0, "#ffd9a0", 0.12], [0.5, "#ffd9a0", 0], [1, "#2a1000", 0.2]]);
  }

  // One creature on a 96 x 84 grid: a soft, slightly tapered body, two stubby arms,
  // four feet and rounded eyes. Feet stay planted while the body moves.
  const BODY = "M31 8H65Q78.6 8 79.2 22L80.6 42Q81 56 66.5 56H29.5Q15 56 15.4 42L16.8 22Q17.4 8 31 8Z";
  const LOWER = "M15.8 36H80.2L80.6 42Q81 56 66.5 56H29.5Q15 56 15.4 42Z";
  Court.creature = function creature(kind, color) {
    const root = svg("svg", { viewBox: "0 0 96 84", class: `creature ${kind}`, "aria-hidden": "true" });
    const suit = { prosecutor: "#1a1a1a", defense: "#0b6b55" }[kind] || color;
    const fill = (d, color) => svg("path", { d, fill: color }, body);
    ensureLight();
    if (!/^(back|juror)$/.test(kind)) svg("ellipse", { cx: 48, cy: 72, rx: 42, ry: 7.5, fill: "url(#floor-shadow)", class: "shadow" }, root);
    const legs = svg("g", { class: "legs" }, root);
    for (const x of [20, 33, 54, 67]) {
      rect(legs, x, 44, 9, 28, suit, 4.5);
      rect(legs, x, 44, 9, 28, "#1d0d04", 4.5).setAttribute("opacity", 0.16);
    }
    const body = svg("g", { class: "body" }, root);
    for (const [side, x] of [["l", 3], ["r", 75]]) {
      const arm = svg("g", { class: `arm arm-${side}` }, body);
      rect(arm, x, 27.5, 18, 13, suit, 6.5);
      rect(arm, x, 27.5, 18, 13, "url(#lit)", 6.5);
    }
    fill(BODY, color);

    if (kind === "prosecutor" || kind === "defense") fill(LOWER, suit);
    if (kind === "vest") {
      fill("M16.1 32H40V56H29.5Q15 56 15.4 42Z", "#5c7486");
      fill("M56 32H79.9L80.6 42Q81 56 66.5 56H56Z", "#5c7486");
    }
    if (kind === "hoodie") {
      fill("M10 33V20Q10 2 28 2H68Q86 2 86 20V33Q82 37 78 33V24Q78 14 66 14H30Q18 14 18 24V33Q14 37 10 33Z", "#4d5a52");
      fill(LOWER, "#4d5a52");
    }
    if (kind === "dog") {
      rect(body, 9, 5, 15, 28, "#7a5230", 7.5);
      rect(body, 72, 5, 15, 28, "#7a5230", 7.5);
      fill("M15.4 42H80.6Q81 56 66.5 56H29.5Q15 56 15.4 42Z", "#f5f2ec");
    }
    fill(BODY, "url(#lit)");

    if (kind === "prosecutor") {
      svg("circle", { cx: 48, cy: 46, r: 6.5, fill: "none", stroke: "#fff", "stroke-width": 2.6 }, body);
      line(body, "M41.5 53 L54.5 39", "#fff", 2.6);
    }
    if (kind === "defense") {
      // A six-sided knot: one hooked strand, turned six times.
      for (let turn = 0; turn < 360; turn += 60)
        line(body, "M-2.7 1.5V-4.6L2.2-7.4A3.2 3.2 0 0 1 6.6-3.4", "#fff", 1.6).setAttribute("transform", `translate(48 46) rotate(${turn}) scale(.92)`);
    }
    if (kind === "clerk") {
      rect(body, 27, 0, 42, 12, "#33423a", 6);
      rect(body, 17, 8, 62, 5, "#33423a", 2.5);
    }
    if (kind === "dog") {
      rect(body, 37, 27, 22, 14, "#f6e7cd", 7);
      rect(body, 43, 27.5, 10, 6.5, INK, 3.2);
      svg("text", { x: 48, y: 53, "font-size": 10, "font-weight": 800, "text-anchor": "middle", fill: INK }, body).textContent = "SHIP IT";
    }
    if (kind !== "back") {
      // The gaze moves the pair, the blink closes it.
      const eyes = svg("g", { class: "eyes" }, svg("g", { class: "gaze" }, body));
      for (const x of [29.5, 58.5]) {
        rect(eyes, x, 18.5, 8, 13, INK, 4);
        svg("circle", { cx: x + 2.9, cy: 22.2, r: 1.5, fill: "#fff", opacity: 0.85 }, eyes);
      }
    }
    if (kind === "matcha") {
      rect(root, 80, 20, 14, 20, "#f3f7ec", 4);
      rect(root, 80, 26, 14, 11, "#8fb35a", 2);
    }
    if (kind === "hoodie") {
      rect(root, 22, 40, 52, 30, "#c9d1d4", 6);
      svg("circle", { cx: 48, cy: 55, r: 3.2, fill: "#8b979c" }, root);
    }
    if (kind === "defendant") {
      const sweat = svg("g", { class: "sweat" }, root);
      [[24, 8], [70, 6], [14, 18], [80, 20], [40, 4], [56, 4]].forEach(([x, y]) =>
        svg("path", { d: `M${x} ${y}l4 7a4.4 4.4 0 1 1-8 0z`, fill: "#7cc7ea", class: "drop" }, sweat));
    }
    return root;
  };

  // The judge is a cartoon of a person, not a creature: silver hair, glasses and
  // a black leather jacket. It is cut off by the bench, so nothing is drawn below.
  Court.justice = function justice() {
    const root = svg("svg", { viewBox: "0 0 220 200", class: "creature judge", "aria-hidden": "true" });
    const shape = (p, d, fill) => svg("path", { d, fill }, p);
    const SKIN = "#e2ae88", SHADE = "#c98d66", LEATHER = "#17171b", EDGE = "#2d2e35", SHINE = "#737b88";

    // A raised forearm and open hand, drawn once and mirrored.
    const arm = (side, flip) => {
      const g = svg("g", { class: `arm arm-${side}` }, root);
      const a = flip ? svg("g", { transform: "translate(220 0) scale(-1 1)", class: "mirror" }, g) : g;
      shape(a, "M14 200L8 156Q8 149 15 148L30 147Q37 147 38 154L46 200z", LEATHER);
      line(a, "M15 158L20 192", SHINE, 2.4);
      shape(a, "M7 149L38 146L39 154L8 157z", EDGE);
      shape(a, "M13 149C9 139 9 132 13 127C18 121 30 121 34 128C37 134 36 141 33 147z", SKIN);
      line(a, "M15 130L11 117M21 127L19 112M27 127L28 113M33 132L38 121", SKIN, 6);
    };
    arm("l", false);
    arm("r", true);

    const body = svg("g", { class: "body" }, root);
    shape(body, "M22 202C22 166 42 152 82 142H138C178 152 198 166 198 202z", LEATHER);
    shape(body, "M84 138H136L128 202H92z", "#060607"); // a black T-shirt
    shape(body, "M91 112H129V142Q110 158 91 142z", SHADE);
    shape(body, "M83 136L60 150L70 166L62 172L92 202H101z", EDGE); // lapels
    shape(body, "M137 136L160 150L150 166L158 172L128 202H119z", EDGE);
    line(body, "M83 138L101 201M137 138L119 201", "#9aa2ae", 1.8);
    const shine = svg("g", { class: "shine" }, body);
    line(shine, "M36 172Q44 160 58 157M184 172Q176 160 162 157", SHINE, 3);
    line(shine, "M34 186L37 180M186 186L183 180M67 153L77 147M153 153L143 147", "#545b66", 2.4);

    shape(body, "M62 79a8 12 0 0 1 12-9v26a9 12 0 0 1-12-17zM158 79a8 12 0 0 0-12-9v26a9 12 0 0 0 12-17z", SHADE);
    shape(body, "M69 60C68 98 78 132 110 133C142 132 152 98 151 60C150 36 132 30 110 30C88 30 70 36 69 60z", SKIN);
    shape(body, "M63 74C54 40 70 12 108 9C150 5 168 36 157 74C155 64 152 56 147 50C138 41 122 40 110 43C96 47 82 45 75 54C70 60 68 66 67 75z", "#d5d9de");
    line(body, "M76 44C84 28 98 20 116 19M92 40C102 29 118 26 134 31M68 58C67 48 70 38 76 31M152 58C153 46 149 36 142 29", "#aeb5bd", 2);
    line(body, "M86 24Q98 15 114 15", "#f4f6f8", 3);

    line(body, "M78 65Q90 58 103 63M142 65Q130 58 117 63", "#7f868d", 4);
    const eyes = svg("g", { class: "eyes" }, svg("g", { class: "gaze" }, body));
    for (const x of [91, 129]) {
      svg("ellipse", { cx: x, cy: 79, rx: 4, ry: 4.8, fill: INK }, eyes);
      svg("circle", { cx: x + 1.5, cy: 77, r: 1.3, fill: "#fff" }, eyes);
    }
    for (const x of [76, 114]) svg("rect", { x, y: 69, width: 30, height: 21, rx: 6, fill: "#fff", "fill-opacity": .16, stroke: INK, "stroke-width": 2.8 }, body);
    line(body, "M106 77Q110 74 114 77M76 76L68 74M144 76L152 74", INK, 2.8);
    line(body, "M110 84C109 92 104 96 107 99Q111 102 116 99", SHADE, 2.6);
    line(body, "M84 98Q79 105 83 112M136 98Q141 105 137 112M100 41", SHADE, 2.2);

    const mouth = svg("g", { class: "mouth" }, body);
    shape(mouth, "M89 107Q110 112 131 107Q127 125 110 125Q93 125 89 107z", "#6d2823");
    shape(mouth, "M91 108Q110 113 129 108Q128 113 125 115Q110 119 95 115Q92 113 91 108z", "#fff");

    const sparks = svg("g", { class: "sparks" }, root);
    [[30, 60], [190, 66], [52, 24], [170, 22], [110, -2]].forEach(([x, y]) =>
      svg("path", { d: `M${x} ${y - 11}l3 8 8 3-8 3-3 8-3-8-8-3 8-3z`, fill: "#fff3c4", class: "spark" }, sparks));
    return root;
  };

  const WOOD = {
    wall: "#a6713f", panel: "#95622f", panelEdge: "#7c4f25", pilaster: "#ba8450", trim: "#6a421f",
    bench: "#7a4b24", benchTop: "#96602f", benchPanel: "#69401d", floor: "#cfa671", board: "#bd9460",
    rail: "#83522a", pew: "#3c2413", pewTop: "#553519", brass: "#e3b34c",
  };

  // An svg layer placed on the stage, with its shapes in stage coordinates.
  function layer(stage, x, y, w, h, cls) {
    const s = svg("svg", { viewBox: `${x} ${y} ${w} ${h}`, class: `piece ${cls || ""}`, "aria-hidden": "true" });
    Object.assign(s.style, { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h}px` });
    stage.appendChild(s);
    return s;
  }

  // A rounded top board with a thin catch of light along its edge.
  function board(p, x, y, w, h) {
    rect(p, x, y, w, h, WOOD.benchTop, h / 2);
    rect(p, x + h / 2, y + 2, w - h, 2, "#fff", 1).setAttribute("opacity", 0.2);
  }
  const shade = (p, cx, cy, rx, ry) => svg("ellipse", { cx, cy, rx, ry, fill: "url(#floor-shadow)" }, p);

  function panelled(p, x, y, w, h, n, fill, inner) {
    rect(p, x, y, w, h, fill, 8);
    const step = w / n;
    for (let i = 0; i < n; i++) rect(p, x + i * step + 9, y + 13, step - 18, h - 25, inner, 7);
    rect(p, x, y, w, h, "url(#sheen)", 8);
  }

  function scales(p, cx, cy, color) {
    line(p, `M${cx} ${cy - 34}V${cy + 30}M${cx - 20} ${cy + 32}H${cx + 20}M${cx - 34} ${cy - 22}L${cx + 34} ${cy - 22}`, color, 5);
    for (const s of [-34, 34]) {
      line(p, `M${cx + s} ${cy - 22}l-14 26h28z`, color, 3);
      svg("path", { d: `M${cx + s - 16} ${cy + 4}h32a16 12 0 0 1-32 0z`, fill: color }, p);
    }
  }

  // A tall window on the bay: the bridge, fog in front of it, one empty car.
  function bayWindow(p, x, y, side) {
    const w = 162, h = 206;
    const v = svg("svg", { x, y, width: w, height: h, viewBox: `${side * w} 0 ${w} ${h}` }, p);
    rect(v, 0, 0, w * 2, h, "#b9d3dc");
    svg("path", { d: "M0 128Q60 92 120 120T240 108T324 124V206H0z", fill: "#8fb0a4" }, v);
    rect(v, 0, 160, w * 2, 46, "#7ba3b5");
    const red = "#c8472f";
    line(v, "M-40 30Q10 150 62 34Q162 190 262 34Q312 150 360 30", red, 4);
    for (let i = 72; i < 256; i += 15) line(v, `M${i} ${34 + 78 * (1 - ((i - 162) / 100) ** 2)}V146`, red, 1.4);
    for (const t of [56, 256]) {
      rect(v, t, 26, 5, 152, red);
      rect(v, t + 9, 26, 5, 152, red);
      for (const b of [40, 70, 100]) rect(v, t, b, 14, 5, red);
    }
    rect(v, 0, 145, w * 2, 8, red);
    const car = svg("g", { class: "car" }, v);
    rect(car, 0, 133, 30, 10, "#fff", 3);
    rect(car, 6, 126, 17, 9, "#fff", 2);
    rect(car, 8, 128, 13, 5, "#2d3a40");
    rect(car, 12, 121, 6, 5, "#2d3a40", 1);
    for (const c of [7, 23]) svg("circle", { cx: c, cy: 143, r: 3.4, fill: INK }, car);
    const fog = svg("g", { class: "fog" }, v);
    for (const [fx, fy, r] of [[20, 180, 34], [80, 188, 40], [150, 178, 36], [215, 188, 42], [290, 180, 38], [350, 190, 36], [-40, 188, 36]])
      svg("ellipse", { cx: fx, cy: fy, rx: r * 1.7, ry: r * 0.8, fill: "#eef3f3", opacity: 0.9 }, fog);
    rect(p, x + w / 2 - 3, y, 6, h, WOOD.trim);
    rect(p, x, y + 92, w, 6, WOOD.trim);
    svg("rect", { x: x - 2, y: y - 2, width: w + 4, height: h + 4, rx: 12, fill: "none", stroke: WOOD.trim, "stroke-width": 11 }, p);
  }

  // Daylight from the two windows: a pale shaft down the wall and the window's
  // four panes, stretched, on the floor.
  function daylight(p) {
    for (const [x, lean] of [[304, 1], [984, -1]]) {
      const l = x + 4, r = x + 158, s = 92 * lean;
      svg("path", { d: `M${l} 312H${r}L${r + s} 472H${l + s}Z`, fill: "url(#ray)" }, p);
      for (const [a, b] of [[0, 0.46], [0.54, 1]]) for (const [t, u] of [[0, 0.44], [0.54, 1]]) {
        const at = (f, d) => `${(l + s + (r - l) * f + d * (s * 1.5 + (f - 0.5) * 70)).toFixed(0)} ${(490 + d * 118).toFixed(0)}`;
        svg("path", { d: `M${at(a, t)}L${at(b, t)}L${at(b, u)}L${at(a, u)}Z`, fill: "url(#pool)", stroke: "#fff0c8", "stroke-opacity": 0.07, "stroke-width": 12, "stroke-linejoin": "round" }, p);
      }
    }
  }

  function place(stage, node, x, y, w, cls) {
    const box = document.createElement("div");
    box.className = `actor ${cls || ""}`;
    Object.assign(box.style, { left: `${x}px`, top: `${y}px`, width: `${w}px` });
    // Offsets the idle loops so the room does not breathe in step.
    box.style.setProperty("--d", `${-((x * 37 + y * 11) % 4000)}ms`);
    box.appendChild(node);
    stage.appendChild(box);
    return box;
  }

  const CROWD = ["#e9b44c", "#5fa8a0", "#b98ad0", "#d96c75", "#7fae5b", "#6d94cf", "#ead9b8", "#d58a4e", "#8e9aa6"];

  // Most of the way from a coat colour to the colour of the pews.
  function muted(hex) {
    const to = [0x5e, 0x41, 0x2a];
    return "#" + [1, 3, 5].map((at, i) => Math.round(parseInt(hex.slice(at, at + 2), 16) * 0.2 + to[i] * 0.8).toString(16).padStart(2, "0")).join("");
  }

  function paddle(guilty) {
    const s = svg("svg", { viewBox: "0 0 78 62", class: "paddle", "aria-hidden": "true" });
    rect(s, 35, 36, 8, 26, "#d9b98a", 3);
    rect(s, 1, 1, 76, 40, "#fff", guilty ? 10 : 20);
    rect(s, 3, 3, 72, 36, guilty ? "#b3261e" : "#17674a", guilty ? 8 : 18);
    const words = guilty ? [["GUILTY", 26, 17]] : [["NOT", 18, 14], ["GUILTY", 33, 14]];
    for (const [t, y, size] of words) {
      const n = svg("text", { x: 39, y, fill: "#fff", "font-size": size, "font-weight": 800, "text-anchor": "middle" }, s);
      n.textContent = t;
    }
    return s;
  }

  Court.buildRoom = function buildRoom(stage, shelf) {
    const X = -480, W = 2400;
    ensureLight();

    const back = layer(stage, X, -200, W, 1300, "back");
    rect(back, X, -200, W, 672, WOOD.wall);
    for (let i = -4; i < 10; i++) {
      const x = 40 + i * 230 - (i > 2 ? 10 : 0);
      rect(back, x + 34, 104, 162, 206, WOOD.panelEdge, 12);
      rect(back, x + 40, 111, 150, 194, WOOD.panel, 8);
      rect(back, x + 34, 330, 162, 116, WOOD.panelEdge, 12);
      rect(back, x + 40, 337, 150, 104, WOOD.panel, 8);
      rect(back, x - 18, 88, 36, 384, WOOD.pilaster);
      rect(back, x - 6, 112, 3, 330, WOOD.panel);
      rect(back, x + 4, 112, 3, 330, WOOD.panel);
      rect(back, x - 26, 88, 52, 14, WOOD.trim, 6);
      rect(back, x - 26, 452, 52, 20, WOOD.trim, 6);
    }
    rect(back, X, 72, W, 18, WOOD.trim);
    rect(back, X, 460, W, 12, WOOD.trim);
    rect(back, X, 90, W, 130, "url(#wall-top)");
    for (const [x, side] of [[304, 0], [984, 1]]) bayWindow(back, x, 104, side);
    rect(back, 590, 90, 260, 370, WOOD.pilaster);
    rect(back, 602, 98, 236, 364, WOOD.panel, 10);
    svg("circle", { cx: 720, cy: 176, r: 76, fill: WOOD.trim }, back);
    svg("circle", { cx: 720, cy: 176, r: 70, fill: WOOD.brass }, back);
    svg("circle", { cx: 720, cy: 176, r: 60, fill: "#70451f" }, back);
    scales(back, 720, 176, "#f4d58b");
    rect(back, X, 472, W, 628, WOOD.floor);
    for (let i = -14; i <= 14; i++) line(back, `M${720 + i * 62} 472L${720 + i * 112} 700`, WOOD.board, 2);
    svg("path", { d: "M610 472H830L900 700H540z", fill: "#8d3b34" }, back);
    svg("path", { d: "M622 472H818L884 700H556z", fill: "#9d473d" }, back);

    daylight(back);
    rect(back, X, 472, W, 10, "#3a1d08").setAttribute("opacity", 0.12);
    for (const [cx, cy, rx, ry] of [[720, 486, 260, 16], [60, 621, 310, 13], [1145, 621, 96, 11], [720, 628, 128, 12], [1330, 625, 130, 11]]) shade(back, cx, cy, rx, ry);

    const judge = place(stage, Court.justice(), 610, 180, 220, "judge");
    const bench = layer(stage, 510, 366, 420, 120, "bench");
    rect(bench, 516, 470, 408, 14, WOOD.trim, 6);
    panelled(bench, 540, 378, 360, 94, 4, WOOD.bench, WOOD.benchPanel);
    board(bench, 526, 366, 388, 15);

    // The gavel: a graphics card, two fans and a glowing edge.
    const cardArt = svg("svg", { viewBox: "0 0 84 48", "aria-hidden": "true" });
    rect(cardArt, 0, 4, 5, 40, "#c9d1d4", 1);
    rect(cardArt, 5, 8, 78, 32, "#23272c", 3);
    rect(cardArt, 5, 8, 78, 5, "#9dff57", 2);
    for (const c of [26, 60]) {
      svg("circle", { cx: c, cy: 26, r: 11.5, fill: "#3d444b" }, cardArt);
      const fan = svg("g", { class: "fan" }, cardArt);
      line(fan, `M${c - 8} 26H${c + 8}M${c} 18V34`, "#9aa4ad", 3);
    }
    rect(cardArt, 16, 40, 40, 5, "#e3b34c");
    const card = place(stage, cardArt, 777, 324, 74, "card");

    [["#8e9aa6", 4], ["#b98ad0", 76], ["#7fae5b", 148], ["#d58a4e", 220], ["#5fa8a0", -70], ["#ead9b8", -145]].forEach(([c, x]) =>
      place(stage, Court.creature("juror", c), x, 470, 66, "juror"));
    const jury = layer(stage, -220, 512, 530, 112, "jury");
    panelled(jury, -220, 520, 522, 100, 8, WOOD.bench, WOOD.benchPanel);
    board(jury, -220, 512, 530, 13);

    const clerk = place(stage, Court.creature("clerk", "#c9b6e4"), 1104, 470, 82, "clerk");
    const desk = layer(stage, 1072, 528, 146, 94, "desk");
    panelled(desk, 1080, 538, 130, 82, 2, WOOD.bench, WOOD.benchPanel);
    board(desk, 1072, 528, 146, 12);
    rect(desk, 1150, 521, 40, 8, "#fff8ea", 2);

    stage.appendChild(shelf);

    const defendant = place(stage, Court.creature("defendant", "#ec7d5d"), 658, 484, 124, "defendant");
    const dock = layer(stage, 628, 562, 184, 66, "dock");
    panelled(dock, 636, 572, 168, 54, 3, WOOD.rail, WOOD.benchPanel);
    board(dock, 628, 562, 184, 12);

    const prosecution = place(stage, Court.creature("prosecutor", "#f5f2ec"), 356, 494, 138, "counsel prosecution");
    const defense = place(stage, Court.creature("defense", "#17a583"), 914, 494, 138, "counsel defense");

    const rail = layer(stage, X, 626, W, 56, "rail");
    for (let x = X; x < X + W; x += 26) if (x < 636 || x > 792) rect(rail, x, 634, 8, 46, WOOD.rail, 4);
    board(rail, X, 628, 480 + 640, 11);
    board(rail, 800, 628, 1120, 11);
    for (const x of [632, 796]) rect(rail, x, 624, 12, 58, WOOD.trim, 6);
    for (const x of [648, 722]) {
      rect(rail, x, 634, 70, 40, WOOD.rail, 10);
      rect(rail, x + 8, 641, 54, 26, WOOD.benchPanel, 6);
    }

    // Three rows of pews. Row by row, so each pew hides the laps of its own row.
    // Half the seats are taken. The others stay empty until there are more votes
    // than people sitting, so the room fills up as it votes.
    const REGULARS = { "0:2": "vest", "1:5": "hoodie", "1:11": "matcha", "2:4": "dog", "2:14": "vest" };
    const seats = [];
    for (let r = 0; r < 3; r++) {
      const top = 722 + r * 70;
      const size = 70 + r * 5;
      for (let i = -3; i < 19; i++) {
        const x = 8 + i * 82 + (r % 2) * 30;
        const gap = r === 0 ? x > 400 && x < 966 : x > 640 && x < 768;
        if (gap) continue;
        const color = CROWD[(i * 5 + r * 4 + 45) % CROWD.length];
        const regular = REGULARS[`${r}:${i}`];
        const coat = regular === "dog" ? "#c08a55" : color;
        const taken = Boolean(regular) || (i + r) % 2 === 0;
        const seat = place(stage, Court.creature("back", muted(coat)), x, top - 44, size, "seat");
        // Regulars look round at us; everyone else faces the bench until they vote.
        if (regular) {
          seat.classList.add("regular");
          const calm = Court.creature(regular, muted(coat));
          calm.classList.add("calm");
          seat.append(calm);
        }
        if (!taken) seat.classList.add("spare");
        const awake = Court.creature(regular || "face", coat);
        awake.classList.add("awake");
        seat.append(awake);
        if (x >= 20 && x < 1370) seats.push(seat); // a sign at the very edge would be cut off when the room leans
      }
      const pew = layer(stage, X, top, W, r === 2 ? 240 : 72, "pew");
      rect(pew, X, top + 6, W, 240, WOOD.pew);
      rect(pew, X, top, W, 12, WOOD.pewTop);
      rect(pew, X, top + 1.5, W, 2, "#fff").setAttribute("opacity", 0.1);
      for (let x = X; x < X + W; x += 164) rect(pew, x, top + 23, 148, 36, "#331d0f", 9);
      if (r > 0) rect(pew, 690, top, 70, 240, "#8d3b34");
    }
    // The light falls off toward the back row, nearest to us.
    rect(layer(stage, X, 690, W, 410, "dusk"), X, 690, W, 410, "url(#dusk)");

    // A fixed scatter, so votes pop up all over the room. Taken seats go first.
    const order = seats.map((s, i) => [((i * 29) % 97) + (s.classList.contains("spare") ? 100 : 0), s])
      .sort((a, b) => a[0] - b[0]).map((p) => p[1]);

    // Stands one creature per reported vote and sits them down if a vote moves.
    function setVotes(guilty, notGuilty) {
      const want = { g: guilty, n: notGuilty };
      for (const k of ["g", "n"]) {
        const up = order.filter((s) => s.dataset.vote === k);
        while (up.length > want[k]) {
          const s = up.pop();
          delete s.dataset.vote;
          s.classList.remove("up");
          s.querySelectorAll(".paddle").forEach((p) => p.remove());
        }
      }
      for (const k of ["g", "n"]) {
        let have = order.filter((s) => s.dataset.vote === k).length;
        for (const s of order) {
          if (have >= want[k]) break;
          if (s.dataset.vote) continue;
          s.dataset.vote = k;
          s.prepend(paddle(k === "g"));
          s.classList.add("up");
          have++;
        }
      }
    }

    return { judge, card, clerk, defendant, prosecution, defense, setVotes };
  };
})();
