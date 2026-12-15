// Hollowbrook in 3D: a low-poly village at dusk, drawn with Three.js (loaded
// through the import map in index.html, no build step).
//
// Like the rest of the UI this only draws what it is handed. The cast (names,
// emoji, moods, prices) comes from /api/state, and the gossip arcs (who told
// whom, and the tie between them) are worked out in app.js from /api/graph.
// Houses are varied by a hash of the character's name, never by who they are.
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";

const MOOD = { calm: "#8fc27a", wary: "#e8bd4a", hostile: "#e5483b", banned: "#9b958c" };
const NEUTRAL = "#c9b28f";
const GOLD = "#ffd27a";
const HORIZON = "#c9774f";
const TAU = Math.PI * 2;
const EMOJI_FONT = '"Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif';

const WALLS = ["#d9c2a0", "#c8a988", "#e2d2b4", "#b99672", "#cdb692", "#bfa27e"];
const ROOFS = ["#8a3b2e", "#6e4a35", "#7a3040", "#4f5d6e", "#5d6b3f", "#8a5a2b"];
const AWNINGS = ["#b5473a", "#3f7f78", "#c58b2e", "#6a4f8f", "#4f7a3f", "#a8553f"];

const BADGE_PX = 256;
const SPRITE_SIZE = 3.3;
const MAX_STALL_LIGHTS = 8;
const FLY_MS = 1500;
const PITCH = 4.5; // distance between neighbouring stalls
const SWAY = 0.3; // how far (radians) the idle camera drifts either side of the front view

const key = (name) => String(name == null ? "" : name).toLowerCase();
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

function hashOf(text) {
  let h = 2166136261;
  for (const ch of String(text)) {
    h ^= ch.codePointAt(0);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Faceted normals, so cones and cylinders read as low-poly under plain Lambert shading.
function faceted(geometry) {
  const flat = geometry.toNonIndexed();
  flat.computeVertexNormals();
  return flat;
}

function glowTexture() {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const ctx = c.getContext("2d");
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, "rgba(255,255,255,1)");
  g.addColorStop(0.25, "rgba(255,255,255,0.55)");
  g.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// A memory that never left its owner: a spiral settling onto the character.
class Swirl extends THREE.Curve {
  constructor(center, radius, height, turns) {
    super();
    this.center = center.clone();
    this.radius = radius;
    this.height = height;
    this.turns = turns;
  }

  getPoint(t, target = new THREE.Vector3()) {
    const angle = t * this.turns * TAU;
    const r = this.radius * (1 - 0.35 * t);
    return target.set(
      this.center.x + Math.cos(angle) * r,
      this.center.y + this.height * (0.6 - t),
      this.center.z + Math.sin(angle) * r
    );
  }
}

function h(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

// handlers: {onSelect(name)}. Throws if WebGL is unavailable; app.js falls back to the 2D roster.
export function createTownScene(canvas, labelLayer, handlers = {}) {
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.2;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false; // the village is static: bake shadows once per rebuild
  let pixelRatio = Math.min(window.devicePixelRatio || 1, 2);

  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(HORIZON, 62, 175);

  const camera = new THREE.PerspectiveCamera(50, 1, 0.5, 700);
  camera.position.set(0, 26, 40);

  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.enablePan = false;
  controls.minDistance = 9;
  controls.maxDistance = 85;
  controls.minPolarAngle = 0.45;
  controls.maxPolarAngle = 1.42;
  // Orbit stays in front of the shopfronts: from the side, the badges and tags pile up and nothing reads.
  controls.minAzimuthAngle = -0.62;
  controls.maxAzimuthAngle = 0.62;
  controls.rotateSpeed = 0.55;
  controls.autoRotateSpeed = 0.4;
  controls.target.set(0, 3, 0);

  let W = 1;
  let H = 1;
  let free = null; // the part of the window not covered by panels, in CSS px
  let half = 12; // half the width of the crescent the stalls stand on
  let depth = 5; // how far back the middle of the crescent sits

  // ---------- shared pieces ----------

  const box = new THREE.BoxGeometry(1, 1, 1);
  const pyramid = faceted(new THREE.ConeGeometry(1, 1, 4).rotateY(Math.PI / 4));
  const haloGeo = new THREE.RingGeometry(1.95, 2.17, 56).rotateX(-Math.PI / 2);
  const squareGeo = new THREE.CircleGeometry(1, 32).rotateX(-Math.PI / 2);
  const glow = glowTexture();
  const windowMat = new THREE.MeshBasicMaterial({ color: "#ffcf7d", toneMapped: false });
  const hitMat = new THREE.MeshBasicMaterial({ visible: false });
  const lamberts = new Map();
  const lambert = (color) => {
    if (!lamberts.has(color)) lamberts.set(color, new THREE.MeshLambertMaterial({ color }));
    return lamberts.get(color);
  };

  function part(parent, geometry, material, sx, sy, sz, x, y, z, castShadow = true) {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.scale.set(sx, sy, sz);
    mesh.position.set(x, y, z);
    mesh.castShadow = castShadow;
    parent.add(mesh);
    return mesh;
  }

  function glowSprite(parent, color, size, opacity, x, y, z) {
    const sprite = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: glow,
        color,
        opacity,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
        toneMapped: false,
      })
    );
    sprite.scale.setScalar(size);
    sprite.position.set(x, y, z);
    parent.add(sprite);
    return sprite;
  }

  // ---------- the land, sky and light (built once) ----------

  const sun = new THREE.DirectionalLight("#ffa868", 5);
  let fireflies = null;

  function buildWorld() {
    const rand = seeded(hashOf("hollowbrook"));

    const skyGeo = new THREE.SphereGeometry(420, 32, 18);
    const stops = [
      [-1, HORIZON],
      [0, HORIZON],
      [0.08, "#b9626a"],
      [0.22, "#6a4880"],
      [0.48, "#2a2356"],
      [1, "#0e0d26"],
    ].map(([at, color]) => [at, new THREE.Color(color)]);
    const skyPos = skyGeo.attributes.position;
    const skyColors = new Float32Array(skyPos.count * 3);
    const tint = new THREE.Color();
    for (let i = 0; i < skyPos.count; i++) {
      const up = skyPos.getY(i) / 420;
      let k = 1;
      while (k < stops.length - 1 && stops[k][0] < up) k += 1;
      const [a, ca] = stops[k - 1];
      const [b, cb] = stops[k];
      tint.lerpColors(ca, cb, clamp((up - a) / (b - a), 0, 1));
      tint.toArray(skyColors, i * 3);
    }
    skyGeo.setAttribute("color", new THREE.BufferAttribute(skyColors, 3));
    scene.add(
      new THREE.Mesh(skyGeo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false }))
    );

    const starPos = new Float32Array(260 * 3);
    for (let i = 0; i < 260; i++) {
      const up = 0.24 + rand() * 0.76;
      const around = rand() * TAU;
      const flat = Math.sqrt(1 - up * up);
      starPos.set([Math.cos(around) * flat * 400, up * 400, Math.sin(around) * flat * 400], i * 3);
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute("position", new THREE.BufferAttribute(starPos, 3));
    scene.add(
      new THREE.Points(
        starGeo,
        new THREE.PointsMaterial({ color: "#fff3d6", size: 1.7, sizeAttenuation: false, transparent: true, opacity: 0.8, fog: false, depthWrite: false })
      )
    );

    // The last of the sun, low on the horizon behind the key light.
    glowSprite(scene, "#ffb66e", 300, 0.85, -160, 14, -350);
    glowSprite(scene, "#fff0c8", 70, 0.9, -160, 10, -350);

    scene.add(new THREE.HemisphereLight("#8f86d8", "#4a372b", 3));
    sun.position.set(-13, 15, -28); // setting behind the stalls, so shadows reach toward the viewer
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.left = -26;
    sun.shadow.camera.right = 26;
    sun.shadow.camera.top = 26;
    sun.shadow.camera.bottom = -26;
    sun.shadow.camera.near = 1;
    sun.shadow.camera.far = 110;
    sun.shadow.bias = -0.0006;
    sun.shadow.normalBias = 0.03;
    scene.add(sun);

    const ground = new THREE.Mesh(new THREE.CircleGeometry(430, 64).rotateX(-Math.PI / 2), lambert("#4b6638"));
    ground.receiveShadow = true;
    scene.add(ground);

    // Hills on the skyline; the fog turns them into silhouettes.
    const hillGeo = faceted(new THREE.ConeGeometry(1, 1, 7));
    for (let i = 0; i < 11; i++) {
      const around = (i / 11) * TAU + rand() * 0.4;
      const far = 105 + rand() * 45;
      const wide = 26 + rand() * 22;
      const tall = 9 + rand() * 11;
      part(scene, hillGeo, lambert("#3a4630"), wide, tall, wide, Math.cos(around) * far, tall / 2 - 0.5, Math.sin(around) * far, false);
    }

    // Pines scattered outside the village.
    const count = 54;
    const trunks = new THREE.InstancedMesh(faceted(new THREE.CylinderGeometry(0.16, 0.24, 1, 5)), lambert("#4a3424"), count);
    const boughs = new THREE.InstancedMesh(faceted(new THREE.ConeGeometry(1, 1, 6)), new THREE.MeshLambertMaterial({ color: "#ffffff" }), count * 2);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const green = new THREE.Color();
    for (let i = 0; i < count; i++) {
      let x = 0;
      let z = 0;
      do {
        const around = rand() * TAU;
        const far = 21 + Math.pow(rand(), 1.6) * 52;
        x = Math.cos(around) * far;
        z = Math.sin(around) * far;
      } while (z > -2 && Math.abs(x) < 17 + z * 0.75); // keep the wedge the camera orbits in clear
      const size = 0.8 + rand() * 0.9;
      m.compose(new THREE.Vector3(x, 0.6 * size, z), q, new THREE.Vector3(size, 1.2 * size, size));
      trunks.setMatrixAt(i, m);
      green.setHSL(0.3 + rand() * 0.06, 0.34, 0.2 + rand() * 0.08);
      m.compose(new THREE.Vector3(x, 2.1 * size, z), q, new THREE.Vector3(1.25 * size, 2.4 * size, 1.25 * size));
      boughs.setMatrixAt(i * 2, m);
      boughs.setColorAt(i * 2, green);
      m.compose(new THREE.Vector3(x, 3.3 * size, z), q, new THREE.Vector3(0.9 * size, 1.9 * size, 0.9 * size));
      boughs.setMatrixAt(i * 2 + 1, m);
      boughs.setColorAt(i * 2 + 1, green);
    }
    trunks.castShadow = true;
    boughs.castShadow = true;
    scene.add(trunks, boughs);

    // The well in the middle of the square, with a lantern under its roof.
    const well = new THREE.Group();
    const stone = lambert("#8d8478");
    const wood = lambert("#5a4130");
    const wall = new THREE.Mesh(faceted(new THREE.CylinderGeometry(1.05, 1.15, 0.85, 8)), stone);
    wall.position.y = 0.42;
    wall.castShadow = true;
    well.add(wall);
    const water = new THREE.Mesh(new THREE.CircleGeometry(0.85, 8).rotateX(-Math.PI / 2), lambert("#1c2a3a"));
    water.position.y = 0.86;
    well.add(water);
    part(well, box, wood, 0.14, 1.9, 0.14, -0.95, 1.35, 0);
    part(well, box, wood, 0.14, 1.9, 0.14, 0.95, 1.35, 0);
    part(well, pyramid, lambert("#6e4a35"), 1.9, 0.9, 1.5, 0, 2.7, 0);
    part(well, box, windowMat, 0.22, 0.28, 0.22, 0, 2.0, 0, false);
    glowSprite(well, "#ffb057", 2.6, 0.6, 0, 2.0, 0);
    const lantern = new THREE.PointLight("#ffb057", 16, 17, 2);
    lantern.position.set(0, 2.3, 0);
    well.add(lantern);
    well.position.set(0, 0, 4.4);
    scene.add(well);

    const flyGeo = new THREE.BufferGeometry();
    const flyCount = 44;
    const base = new Float32Array(flyCount * 3);
    for (let i = 0; i < flyCount; i++) {
      base.set([(rand() - 0.5) * 44, 0.6 + rand() * 3.4, -12 + rand() * 26], i * 3);
    }
    flyGeo.setAttribute("position", new THREE.BufferAttribute(base.slice(), 3).setUsage(THREE.DynamicDrawUsage));
    const flies = new THREE.Points(
      flyGeo,
      new THREE.PointsMaterial({
        map: glow,
        color: "#ffe9a0",
        size: 0.5,
        transparent: true,
        opacity: 0.9,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
      })
    );
    flies.frustumCulled = false;
    scene.add(flies);
    fireflies = { base, attr: flyGeo.attributes.position, count: flyCount };
  }

  // ---------- the stalls (rebuilt whenever the cast changes) ----------

  const town = new THREE.Group();
  scene.add(town);
  const stalls = new Map(); // lower-case name -> stall
  let stallList = [];
  let hitMeshes = [];
  let castSig = null;
  let selected = "";
  let thinking = "";

  const selRing = new THREE.Mesh(
    new THREE.RingGeometry(2.3, 2.48, 64).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: GOLD, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false })
  );
  selRing.visible = false;
  scene.add(selRing);

  function buildStall(character, index, total) {
    const rand = seeded(hashOf(key(character.name)));
    const pick = (list) => list[Math.floor(rand() * list.length)];
    const wide = 2.5 + rand() * 0.6;
    const deep = 2.3 + rand() * 0.4;
    const tall = 1.8 + rand() * 0.5;
    const roofTall = 1.5 + rand() * 0.6;
    const base = 0.25;
    const eaves = base + tall;
    const side = rand() < 0.5 ? -1 : 1; // which side of the front the shop counter sits on

    // A crescent open toward the viewer: the middle stalls stand furthest back.
    const group = new THREE.Group();
    const across = total > 1 ? (index / (total - 1)) * 2 - 1 : 0;
    group.position.set(across * half, 0, -depth * (1 - across * across));
    group.lookAt(0, 0, depth + 9); // local +Z faces the square

    const timber = lambert("#4a3526");
    part(group, box, lambert("#857c70"), wide + 0.3, base, deep + 0.3, 0, base / 2, 0);
    part(group, box, lambert(pick(WALLS)), wide, tall, deep, 0, base + tall / 2, 0);
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        part(group, box, timber, 0.16, tall, 0.16, (sx * wide) / 2, base + tall / 2, (sz * deep) / 2, false);
      }
    }
    part(group, box, timber, wide + 0.16, 0.14, 0.1, 0, eaves - 0.07, deep / 2 + 0.03, false);
    part(group, pyramid, lambert(pick(ROOFS)), (wide / 2 + 0.38) / Math.SQRT1_2, roofTall, (deep / 2 + 0.38) / Math.SQRT1_2, 0, eaves + roofTall / 2, 0);
    part(group, box, lambert("#7a7166"), 0.36, 0.95, 0.36, -side * wide * 0.24, eaves + roofTall * 0.5, -deep * 0.16);

    // Door, and windows lit from inside.
    part(group, box, lambert("#3a281c"), 0.62, 1.15, 0.08, -side * wide * 0.24, base + 0.575, deep / 2 + 0.03, false);
    part(group, box, windowMat, 0.62, 0.58, 0.06, side * wide * 0.2, base + tall * 0.62, deep / 2 + 0.03, false);
    part(group, box, windowMat, 0.06, 0.5, 0.56, wide / 2 + 0.03, base + tall * 0.6, 0, false);
    part(group, box, windowMat, 0.06, 0.5, 0.56, -wide / 2 - 0.03, base + tall * 0.6, 0, false);
    glowSprite(group, "#ffb057", 2.5, 0.5, side * wide * 0.2, base + tall * 0.62, deep / 2 + 0.25);
    glowSprite(group, "#ffb057", 1.9, 0.38, wide / 2 + 0.25, base + tall * 0.6, 0);
    glowSprite(group, "#ffb057", 1.9, 0.38, -wide / 2 - 0.25, base + tall * 0.6, 0);

    // The stall out front: counter, two posts and an awning.
    const cx = side * wide * 0.2;
    const front = deep / 2 + 0.85;
    part(group, box, lambert("#6b4c34"), 1.6, 0.7, 0.55, cx, 0.35, front);
    part(group, box, timber, 0.1, 1.55, 0.1, cx - 0.78, 0.78, front + 0.3, false);
    part(group, box, timber, 0.1, 1.55, 0.1, cx + 0.78, 0.78, front + 0.3, false);
    const awning = part(group, box, lambert(pick(AWNINGS)), 1.9, 0.08, 1.35, cx, 1.72, front - 0.22);
    awning.rotation.x = 0.3;

    let light = null;
    if (index < MAX_STALL_LIGHTS) {
      light = new THREE.PointLight("#ffb45e", 11, 11, 2);
      light.position.set(cx, 1.25, front + 0.55);
      group.add(light);
    }

    const top = eaves + roofTall;
    const sprite = new THREE.Sprite(
      new THREE.SpriteMaterial({ transparent: true, depthWrite: false, fog: false, toneMapped: false })
    );
    sprite.scale.setScalar(SPRITE_SIZE);
    sprite.position.set(0, top + 2.1, 0);
    group.add(sprite);
    part(group, box, timber, 0.07, 0.8, 0.07, 0, top + 0.3, 0, false); // the pole the badge floats on

    const haloMat = new THREE.MeshBasicMaterial({ color: NEUTRAL, transparent: true, opacity: 0.7, depthWrite: false, toneMapped: false });
    const halo = new THREE.Mesh(haloGeo, haloMat);
    halo.position.set(0, 0.05, 0.45);
    group.add(halo);

    const hit = new THREE.Mesh(box, hitMat);
    hit.scale.set(wide + 1.2, top + 3.6, deep + 2.4);
    hit.position.set(0, (top + 3.6) / 2, 0.5);
    group.add(hit);

    town.add(group);
    group.updateMatrixWorld(true);

    const badge = document.createElement("canvas");
    badge.width = badge.height = BADGE_PX;
    const texture = new THREE.CanvasTexture(badge);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 4;
    sprite.material.map = texture;

    const name = h("span", "tag-name");
    const role = h("span", "tag-role");
    const price = h("span", "tag-price");
    const dots = h("span", "tag-dots");
    dots.append(h("i"), h("i"), h("i"));
    const plate = h("span", "tag-plate");
    plate.append(name, role);
    const tag = h("div", "tag");
    tag.append(dots, plate, price);
    labelLayer.append(tag);

    const anchor = sprite.getWorldPosition(new THREE.Vector3());
    const stall = {
      name: character.name,
      group,
      sprite,
      spriteY: sprite.position.y,
      badge,
      texture,
      halo,
      haloMat,
      light,
      anchor, // where gossip arcs start and end
      labelAt: anchor.clone().setY(anchor.y + SPRITE_SIZE * 0.56),
      focus: new THREE.Vector3(group.position.x, 4.4, group.position.z),
      tag,
      els: { name, role, price },
      phase: rand() * TAU,
      pulse: 0,
      lit: false,
      mood: null,
      emoji: null,
      fontSize: 0,
    };
    hit.userData.stall = stall;
    hitMeshes.push(hit);
    return stall;
  }

  // The emoji inside a mood-coloured ring. Banned goes grey with an X struck through it.
  function drawBadge(stall) {
    const ctx = stall.badge.getContext("2d");
    const mid = BADGE_PX / 2;
    const banned = stall.mood === "banned";
    const color = MOOD[stall.mood] || NEUTRAL;
    ctx.clearRect(0, 0, BADGE_PX, BADGE_PX);

    ctx.beginPath();
    ctx.arc(mid, mid, 102, 0, TAU);
    ctx.fillStyle = "rgba(24, 16, 11, 0.84)";
    ctx.fill();
    ctx.save();
    ctx.shadowColor = color;
    ctx.shadowBlur = 16;
    ctx.lineWidth = 13;
    ctx.strokeStyle = color;
    ctx.stroke();
    ctx.restore();

    const face = document.createElement("canvas");
    face.width = face.height = BADGE_PX;
    const fctx = face.getContext("2d");
    fctx.font = `124px ${EMOJI_FONT}`;
    fctx.textAlign = "center";
    fctx.textBaseline = "middle";
    fctx.fillStyle = "#f3e6cc";
    fctx.fillText(stall.emoji || "❔", mid, mid + 8);
    if (banned) {
      const image = fctx.getImageData(0, 0, BADGE_PX, BADGE_PX);
      const px = image.data;
      for (let i = 0; i < px.length; i += 4) {
        const grey = 0.3 * px[i] + 0.59 * px[i + 1] + 0.11 * px[i + 2];
        px[i] = px[i + 1] = px[i + 2] = grey;
        px[i + 3] *= 0.7;
      }
      fctx.putImageData(image, 0, 0);
    }
    ctx.drawImage(face, 0, 0);

    if (banned) {
      ctx.lineCap = "round";
      for (const [width, stroke] of [[30, "#1a120c"], [17, "#cdc6bb"]]) {
        ctx.lineWidth = width;
        ctx.strokeStyle = stroke;
        ctx.beginPath();
        ctx.moveTo(66, 66);
        ctx.lineTo(190, 190);
        ctx.moveTo(190, 66);
        ctx.lineTo(66, 190);
        ctx.stroke();
      }
    }
    stall.texture.needsUpdate = true;
  }

  function applyCharacter(stall, c) {
    const mood = key(c.mood);
    const emoji = String(c.emoji || "❔");
    if (mood !== stall.mood || emoji !== stall.emoji) {
      stall.mood = mood;
      stall.emoji = emoji;
      stall.haloMat.color.set(MOOD[mood] || NEUTRAL);
      drawBadge(stall);
    }
    stall.els.name.textContent = c.name;
    stall.els.role.textContent = c.role || "";
    stall.els.price.textContent = c.priceText || "";
    stall.els.price.className = `tag-price ${c.priceTone || ""}`;
    stall.tag.className = `tag ${mood in MOOD ? `mood-${mood}` : ""}`;
    stall.tag.classList.toggle("is-selected", key(stall.name) === selected);
    stall.tag.classList.toggle("is-thinking", key(stall.name) === thinking);
    stall.tag.classList.toggle("is-lit", stall.lit);
    stall.tag.classList.toggle("is-hover", stall === hovered);
  }

  function clearTown() {
    clearHops();
    for (const stall of stallList) {
      stall.texture.dispose();
      stall.sprite.material.dispose();
      stall.haloMat.dispose();
      stall.tag.remove();
    }
    for (const child of [...town.children]) {
      child.traverse((node) => {
        if (node.isSprite && node.material.map === glow) node.material.dispose();
      });
      town.remove(child);
    }
    stalls.clear();
    stallList = [];
    hitMeshes = [];
  }

  function buildTown(cast) {
    clearTown();
    half = Math.max(1, ((cast.length - 1) / 2) * PITCH);
    depth = clamp(half * 0.45, 0, 6);

    const square = new THREE.Mesh(squareGeo, lambert("#7d6a56"));
    square.scale.set(Math.max(6, half * 0.72), 1, 5.2);
    square.position.set(0, 0.02, 3.6);
    square.receiveShadow = true;
    town.add(square);

    cast.forEach((character, index) => {
      const stall = buildStall(character, index, cast.length);
      stalls.set(key(character.name), stall);
      stallList.push(stall);
    });
    renderer.shadowMap.needsUpdate = true;
  }

  // ---------- camera ----------

  let focusNames = []; // empty = the whole town
  let fly = null;
  let dragging = false;
  let userMoved = false;
  let resumeAt = 0;

  // Distance at which a sphere of `radius` fits the free part of the screen.
  function fit(radius, tallness) {
    const tanV = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    const area = free || { w: W, h: H };
    return clamp(Math.max((radius * H) / (tanV * area.w), (tallness * radius * H) / (tanV * area.h)), 10, 82);
  }

  // Every pose looks at the shopfronts from the square. Empty `names` frames the whole town.
  function poseFor(names) {
    const points = names.map((n) => stalls.get(key(n))).filter(Boolean).map((s) => s.focus);
    const target = new THREE.Vector3(0, 3.5, -depth * 0.35);
    let radius = half + 3.3;
    let lift = 0.36;
    let tallness = 0.62;

    if (points.length) {
      target.set(0, 0, 0);
      for (const p of points) target.add(p);
      target.divideScalar(points.length);
      // Close enough to read a face, wide enough to keep the neighbours and the arc label in view.
      radius = Math.min(radius, (points.length > 1 ? 5.4 : 7.4) + Math.max(...points.map((p) => p.distanceTo(target))));
      lift = 0.32;
      tallness = 1.05;
    }
    const dir = new THREE.Vector3(-target.x * 0.02, 0, 1).normalize(); // turned a touch toward the middle

    const distance = fit(radius, tallness);
    const position = target.clone().addScaledVector(dir, distance * Math.cos(lift));
    position.y += distance * Math.sin(lift);
    return { target, position };
  }

  function flyTo(pose, ms) {
    if (reducedMotion || ms <= 0) {
      camera.position.copy(pose.position);
      controls.target.copy(pose.target);
      fly = null;
      return;
    }
    fly = {
      fromPos: camera.position.clone(),
      fromTarget: controls.target.clone(),
      toPos: pose.position,
      toTarget: pose.target,
      start: performance.now(),
      ms,
    };
  }

  function focus(names, ms = FLY_MS) {
    focusNames = (names || []).filter((n) => stalls.has(key(n)));
    userMoved = false;
    flyTo(poseFor(focusNames), ms);
  }

  function stepFly(now) {
    if (!fly) return;
    const t = clamp((now - fly.start) / fly.ms, 0, 1);
    const k = ease(t);
    camera.position.lerpVectors(fly.fromPos, fly.toPos, k);
    controls.target.lerpVectors(fly.fromTarget, fly.toTarget, k);
    if (t >= 1) {
      fly = null;
      resumeAt = now + 1200;
    }
  }

  controls.addEventListener("start", () => {
    dragging = true;
    userMoved = true;
    fly = null;
  });
  controls.addEventListener("end", () => {
    dragging = false;
    resumeAt = performance.now() + 3500;
  });

  function applyViewOffset() {
    const area = free || { x: 0, y: 0, w: W, h: H };
    camera.aspect = W / H;
    // Shift the picture so the orbit target sits in the middle of the free area, not of the window.
    // It sits a little below centre, which leaves room for the sky and the name tags above it.
    camera.setViewOffset(W, H, Math.round(W / 2 - (area.x + area.w / 2)), Math.round(H / 2 - (area.y + area.h * 0.58)), W, H);
  }

  function resize() {
    W = canvas.clientWidth || window.innerWidth;
    H = canvas.clientHeight || window.innerHeight;
    renderer.setPixelRatio(pixelRatio);
    renderer.setSize(W, H, false);
    applyViewOffset();
  }

  // ---------- picking ----------

  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  let press = null;
  let hoverEvent = null;
  let hovered = null;

  function stallAt(ev) {
    const rect = canvas.getBoundingClientRect();
    pointer.set(((ev.clientX - rect.left) / rect.width) * 2 - 1, -((ev.clientY - rect.top) / rect.height) * 2 + 1);
    raycaster.setFromCamera(pointer, camera);
    const hits = raycaster.intersectObjects(hitMeshes, false);
    return hits.length ? hits[0].object.userData.stall : null;
  }

  canvas.addEventListener("pointerdown", (ev) => {
    press = { x: ev.clientX, y: ev.clientY, at: performance.now() };
  });
  canvas.addEventListener("pointerup", (ev) => {
    const tap = press && Math.hypot(ev.clientX - press.x, ev.clientY - press.y) < 6 && performance.now() - press.at < 600;
    press = null;
    if (!tap) return;
    const stall = stallAt(ev);
    if (stall && handlers.onSelect) handlers.onSelect(stall.name);
  });
  canvas.addEventListener("pointermove", (ev) => {
    hoverEvent = ev;
  });
  canvas.addEventListener("pointerleave", () => {
    hoverEvent = null;
    setHover(null);
  });
  canvas.addEventListener("dblclick", (ev) => {
    if (!stallAt(ev)) focus([]);
  });

  function setHover(stall) {
    if (stall === hovered) return;
    if (hovered) hovered.tag.classList.remove("is-hover");
    hovered = stall;
    if (hovered) hovered.tag.classList.add("is-hover");
    canvas.style.cursor = hovered ? "pointer" : "grab";
  }

  // ---------- gossip arcs ----------

  let hops = [];
  const scratch = new THREE.Vector3();

  function clearHops() {
    for (const hop of hops) {
      scene.remove(hop.tube, hop.points, hop.head);
      hop.tube.geometry.dispose();
      hop.tube.material.dispose();
      hop.points.geometry.dispose();
      hop.points.material.dispose();
      hop.head.material.dispose();
      hop.label.remove();
    }
    hops = [];
    for (const stall of stallList) {
      stall.lit = false;
      stall.tag.classList.remove("is-lit");
    }
  }

  function buildHop(spec, index, start) {
    const a = stalls.get(key(spec.from));
    const b = stalls.get(key(spec.to));
    if (!a || !b) return null;
    const self = a === b;

    let curve;
    if (self) {
      curve = new Swirl(a.anchor, 2.3, 2.8, 1.75);
    } else {
      const mid = a.anchor.clone().lerp(b.anchor, 0.5);
      mid.y += 6 + a.anchor.distanceTo(b.anchor) * 0.25;
      curve = new THREE.QuadraticBezierCurve3(a.anchor.clone(), mid, b.anchor.clone());
    }

    const segments = 56;
    const radial = 6;
    const tube = new THREE.Mesh(
      new THREE.TubeGeometry(curve, segments, self ? 0.04 : 0.085, radial, false),
      // Not additive: the thread has to stay visible against the bright sunset too.
      new THREE.MeshBasicMaterial({ color: "#fff3cf", transparent: true, opacity: 0.8, depthWrite: false, fog: false, toneMapped: false })
    );

    const count = self ? 40 : 72;
    const rand = seeded(hashOf(`${spec.from}>${spec.to}`));
    const lag = new Float32Array(count);
    const spread = new Float32Array(count);
    const freq = new Float32Array(count);
    const phase = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      lag[i] = rand();
      spread[i] = 0.05 + rand() * 0.24;
      freq[i] = 0.6 + rand() * 1.2;
      phase[i] = rand() * TAU;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(count * 3), 3).setUsage(THREE.DynamicDrawUsage));
    const points = new THREE.Points(
      geo,
      new THREE.PointsMaterial({
        map: glow,
        color: "#ffdf9a",
        size: 0.8,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
        toneMapped: false,
      })
    );
    points.frustumCulled = false;
    const head = glowSprite(scene, "#fff2cc", 2, 1, 0, -50, 0);
    scene.add(tube, points);

    const label = h("div", "arc-label");
    if (spec.label) label.append(h("b", null, spec.label));
    label.append(h("span", null, self ? `${a.name} remembers` : `${a.name} → ${b.name}`));
    labelLayer.append(label);

    a.lit = b.lit = true;
    a.tag.classList.add("is-lit");
    b.tag.classList.add("is-lit");

    const mid = curve.getPoint(0.5, new THREE.Vector3());
    return {
      a,
      b,
      self,
      curve,
      tube,
      points,
      head,
      label,
      labelAt: self ? a.anchor.clone().setY(a.anchor.y - SPRITE_SIZE * 0.52) : mid.setY(mid.y + 0.5),
      below: self, // "remembers" hangs under the badge, clear of the name plate
      segments,
      perSegment: radial * 6,
      count,
      lag,
      spread,
      freq,
      phase,
      start: start + index * 1700,
      ms: self ? 1500 : 2300,
      flow: self ? 0.22 : 0.15,
      begun: false,
      landed: false,
      fontSize: 0,
    };
  }

  // specs: [{from, to, label}], in the order the story travelled. An empty list clears the arcs.
  function setGossip(specs) {
    clearHops();
    const start = reducedMotion ? -1e7 : performance.now() + 250;
    hops = (specs || []).map((spec, i) => buildHop(spec, i, start)).filter(Boolean);
  }

  function stepHops(now) {
    for (const hop of hops) {
      const elapsed = now - hop.start;
      const on = elapsed >= 0;
      hop.tube.visible = hop.points.visible = on;
      if (!on) {
        hop.head.visible = false;
        continue;
      }
      const travel = Math.min(elapsed / hop.ms, 1);
      const reach = ease(travel);
      if (!hop.begun) {
        hop.begun = true;
        hop.a.pulse = 1;
      }
      if (travel >= 1 && !hop.landed) {
        hop.landed = true;
        hop.b.pulse = 1;
      }

      hop.tube.geometry.setDrawRange(0, Math.floor(reach * hop.segments) * hop.perSegment);
      hop.tube.material.opacity = travel < 1 ? 0.9 : 0.62 + 0.14 * Math.sin(now / 420);

      // Travelling: a comet with a tail. Arrived: a steady stream along the arc.
      const pos = hop.points.geometry.attributes.position;
      const looped = ((elapsed - hop.ms) / 1000) * hop.flow;
      for (let i = 0; i < hop.count; i++) {
        const u = travel < 1 ? Math.max(0, reach - hop.lag[i] * 0.42) : (hop.lag[i] + looped) % 1;
        hop.curve.getPoint(u, scratch);
        const wave = now * 0.002 * hop.freq[i] + hop.phase[i];
        pos.setXYZ(
          i,
          scratch.x + Math.sin(wave) * hop.spread[i],
          scratch.y + Math.cos(wave * 0.83) * hop.spread[i],
          scratch.z + Math.sin(wave * 1.21 + 1.3) * hop.spread[i]
        );
      }
      pos.needsUpdate = true;

      hop.head.visible = travel < 1;
      if (hop.head.visible) {
        hop.curve.getPoint(reach, hop.head.position);
        hop.head.scale.setScalar(2 + 0.5 * Math.sin(now / 90));
      }
      hop.label.classList.toggle("is-on", reach > 0.42);
    }
  }

  // ---------- per-frame ----------

  function stepStalls(now, dt) {
    const t = now / 1000;
    for (const stall of stallList) {
      const isThinking = key(stall.name) === thinking;
      const bob = reducedMotion ? 0 : Math.sin(t * 1.4 + stall.phase) * 0.12;
      stall.sprite.position.y = stall.spriteY + bob;
      stall.pulse = Math.max(0, stall.pulse - dt * 1.1);
      const beat = isThinking ? 0.5 + 0.5 * Math.sin(t * 7) : 0;
      stall.sprite.scale.setScalar(SPRITE_SIZE * (1 + 0.07 * beat + 0.22 * stall.pulse));
      stall.halo.scale.setScalar(1 + 0.08 * beat + 0.5 * stall.pulse);
      stall.haloMat.opacity = clamp(0.55 + 0.15 * Math.sin(t * 2 + stall.phase) + 0.3 * beat + 0.4 * stall.pulse + (stall.lit ? 0.2 : 0), 0, 1);
      if (stall.light) {
        const flicker = reducedMotion ? 0 : 0.8 * Math.sin(t * 9 + stall.phase * 3) + 0.5 * Math.sin(t * 23 + stall.phase);
        stall.light.intensity = 11 + flicker + 8 * stall.pulse;
      }
    }
    const chosen = stalls.get(selected);
    selRing.visible = Boolean(chosen);
    if (chosen) {
      chosen.halo.getWorldPosition(selRing.position).setY(0.07);
      selRing.scale.setScalar(1 + 0.04 * Math.sin(t * 3));
    }

    if (fireflies && !reducedMotion) {
      const { base, attr, count } = fireflies;
      for (let i = 0; i < count; i++) {
        attr.setXYZ(
          i,
          base[i * 3] + Math.sin(t * 0.5 + i * 1.7) * 0.9,
          base[i * 3 + 1] + Math.sin(t * 0.8 + i * 2.3) * 0.45,
          base[i * 3 + 2] + Math.cos(t * 0.45 + i * 1.1) * 0.9
        );
      }
      attr.needsUpdate = true;
    }
  }

  // Puts an HTML label over a point in the world. Text stays crisp at any size because the
  // label is resized through font-size rather than scaled.
  function placeLabel(item, el, at) {
    scratch.copy(at).project(camera);
    if (scratch.z > 1 || Math.abs(scratch.x) > 1.3 || Math.abs(scratch.y) > 1.3) {
      el.style.visibility = "hidden";
      return;
    }
    const x = Math.round((scratch.x * 0.5 + 0.5) * W);
    const y = Math.round((-scratch.y * 0.5 + 0.5) * H);
    const far = camera.position.distanceTo(at);
    const size = Math.round(clamp(27 / far, 0.9, 1.3) * 25) / 25;
    if (size !== item.fontSize) {
      item.fontSize = size;
      el.style.fontSize = `${size}rem`;
    }
    el.style.visibility = "visible";
    el.style.zIndex = String(Math.max(1, 1000 - Math.round(far * 8)));
    el.style.transform = `translate3d(${x}px, ${y}px, 0) translate(-50%, ${item.below ? "0" : "-100%"})`;
  }

  let last = performance.now();
  let frames = 0;
  let slow = 0;

  // If the laptop cannot hold ~60fps at retina resolution, drop the pixel ratio a notch.
  function govern(ms) {
    if (ms > 100) return; // tab was in the background
    frames += 1;
    if (ms > 21) slow += 1;
    if (frames < 90) return;
    if (slow > 50 && pixelRatio > 1) {
      pixelRatio = Math.max(1, pixelRatio - 0.5);
      resize();
    }
    frames = 0;
    slow = 0;
  }

  function frame(now) {
    requestAnimationFrame(frame);
    const ms = now - last;
    last = now;
    govern(ms);
    const dt = Math.min(ms / 1000, 0.1);

    stepFly(now);
    // Idle: sway slowly either side of the front view, and drift back to it after a drag.
    const azimuth = controls.getAzimuthalAngle();
    const pace = Math.abs(azimuth) > SWAY * 2 ? 1.6 : 0.4; // hurry home from far out, then amble
    if (azimuth > SWAY) controls.autoRotateSpeed = pace;
    else if (azimuth < -SWAY) controls.autoRotateSpeed = -pace;
    else controls.autoRotateSpeed = Math.sign(controls.autoRotateSpeed) * 0.4;
    controls.autoRotate = !reducedMotion && !fly && !dragging && now > resumeAt;
    controls.update(dt);
    stepStalls(now, dt);
    stepHops(now);
    if (hoverEvent) {
      setHover(dragging ? null : stallAt(hoverEvent));
      hoverEvent = null;
    }

    renderer.render(scene, camera);
    for (const stall of stallList) placeLabel(stall, stall.tag, stall.labelAt);
    for (const hop of hops) placeLabel(hop, hop.label, hop.labelAt);
  }

  buildWorld();
  resize();
  window.addEventListener("resize", resize);
  canvas.style.cursor = "grab";
  requestAnimationFrame(frame);

  return {
    // cast: [{name, role, emoji, mood, priceText, priceTone}] straight from /api/state.
    setCast(cast) {
      const list = Array.isArray(cast) ? cast : [];
      const sig = list.map((c) => key(c.name)).join("|");
      const rebuilt = sig !== castSig;
      if (rebuilt) {
        const first = castSig === null || !stallList.length;
        castSig = sig;
        buildTown(list);
        focusNames = focusNames.filter((n) => stalls.has(key(n)));
        if (first && list.length) {
          // Establishing shot: start high and wide, then settle over the town.
          const pose = poseFor([]);
          camera.position.copy(pose.target).add(pose.position.clone().sub(pose.target).multiplyScalar(1.55));
          controls.target.copy(pose.target);
          flyTo(pose, 2600);
        } else if (!userMoved) {
          flyTo(poseFor(focusNames), 0);
        }
      }
      for (const c of list) {
        const stall = stalls.get(key(c.name));
        if (stall) applyCharacter(stall, c);
      }
      return rebuilt;
    },

    setSelected(name) {
      selected = key(name);
      for (const stall of stallList) stall.tag.classList.toggle("is-selected", key(stall.name) === selected);
    },

    setThinking(name) {
      thinking = key(name);
      for (const stall of stallList) stall.tag.classList.toggle("is-thinking", key(stall.name) === thinking);
    },

    setGossip,
    focus,

    // rect: {x, y, w, h} in CSS px, the part of the window the panels leave uncovered.
    setFreeRect(rect) {
      if (!rect || rect.w < 80 || rect.h < 80) return;
      const same = free && Math.abs(free.x - rect.x) + Math.abs(free.y - rect.y) + Math.abs(free.w - rect.w) + Math.abs(free.h - rect.h) < 2;
      if (same) return;
      free = rect;
      applyViewOffset();
      if (!stallList.length || userMoved) return;
      const pose = poseFor(focusNames);
      if (fly) {
        fly.toPos = pose.position; // already on the way: just correct where it lands
        fly.toTarget = pose.target;
      } else {
        flyTo(pose, 700);
      }
    },
  };
}
