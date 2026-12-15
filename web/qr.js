// A small QR encoder: byte mode, error correction M, versions 1 to 6 (up to 106
// characters). Enough for an address, and no request to anybody else's server.
(function () {
  "use strict";

  const Court = (window.Court = window.Court || {});
  // version: [check bytes per block, blocks, data bytes per block]
  const SIZES = { 1: [10, 1, 16], 2: [16, 1, 28], 3: [26, 1, 44], 4: [18, 2, 32], 5: [24, 2, 43], 6: [16, 4, 27] };

  // Arithmetic in GF(256), polynomial 0x11d.
  const EXP = new Uint8Array(512);
  const LOG = new Uint8Array(256);
  for (let i = 0, x = 1; i < 255; i++) {
    EXP[i] = EXP[i + 255] = x;
    LOG[x] = i;
    x = (x << 1) ^ (x & 128 ? 0x11d : 0);
  }
  const mul = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);

  function checkBytes(data, n) {
    let gen = [1];
    for (let i = 0; i < n; i++) {
      const next = new Array(gen.length + 1).fill(0);
      gen.forEach((g, j) => { next[j] ^= g; next[j + 1] ^= mul(g, EXP[i]); });
      gen = next;
    }
    const rest = [...data, ...new Array(n).fill(0)];
    for (let i = 0; i < data.length; i++) {
      const k = rest[i];
      if (k) gen.forEach((g, j) => { rest[i + j] ^= mul(g, k); });
    }
    return rest.slice(data.length);
  }

  const MASKS = [
    (r, c) => (r + c) % 2 === 0, (r) => r % 2 === 0, (r, c) => c % 3 === 0, (r, c) => (r + c) % 3 === 0,
    (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0, (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
    (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0, (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
  ];

  // Long runs, solid squares and an uneven balance make a code harder to read.
  function penalty(m) {
    const n = m.length;
    let score = 0, dark = 0;
    for (let a = 0; a < n; a++) {
      for (const get of [(b) => m[a][b], (b) => m[b][a]]) {
        let run = 1;
        for (let b = 1; b <= n; b++) {
          if (b < n && get(b) === get(b - 1)) run++;
          else { if (run >= 5) score += run - 2; run = 1; }
        }
      }
      for (let b = 0; b < n; b++) {
        dark += m[a][b];
        if (a && b && m[a][b] === m[a - 1][b] && m[a][b] === m[a][b - 1] && m[a][b] === m[a - 1][b - 1]) score += 3;
      }
    }
    return score + Math.floor(Math.abs((dark * 20) / (n * n) - 10)) * 10;
  }

  // Returns rows of 0 and 1, or null when the text is too long.
  Court.qr = function qr(text) {
    const bytes = [...new TextEncoder().encode(text)];
    const version = [1, 2, 3, 4, 5, 6].find((v) => SIZES[v][1] * SIZES[v][2] >= bytes.length + 2);
    if (!version) return null;
    const [ecc, blocks, size] = SIZES[version];
    const total = blocks * size;

    let bits = "0100" + bytes.length.toString(2).padStart(8, "0") + bytes.map((b) => b.toString(2).padStart(8, "0")).join("") + "0000";
    bits = bits.slice(0, total * 8);
    bits = bits.padEnd(Math.ceil(bits.length / 8) * 8, "0");
    const data = bits.match(/.{8}/g).map((b) => parseInt(b, 2));
    for (let i = 0; data.length < total; i++) data.push(i % 2 ? 0x11 : 0xec);

    const parts = Array.from({ length: blocks }, (_, i) => data.slice(i * size, (i + 1) * size));
    const checks = parts.map((p) => checkBytes(p, ecc));
    const stream = [];
    for (let i = 0; i < size; i++) parts.forEach((p) => stream.push(p[i]));
    for (let i = 0; i < ecc; i++) checks.forEach((p) => stream.push(p[i]));

    const n = 17 + version * 4;
    const grid = Array.from({ length: n }, () => new Array(n).fill(null));
    const square = (r0, c0, reach, dark) => {
      for (let r = -reach; r <= reach; r++) for (let c = -reach; c <= reach; c++) {
        if (grid[r0 + r] && grid[r0 + r][c0 + c] !== undefined) grid[r0 + r][c0 + c] = dark(Math.max(Math.abs(r), Math.abs(c))) ? 1 : 0;
      }
    };
    for (const [r, c] of [[3, 3], [3, n - 4], [n - 4, 3]]) square(r, c, 4, (d) => d < 2 || d === 3);
    if (version > 1) square(n - 7, n - 7, 2, (d) => d !== 1);
    for (let i = 8; i < n - 8; i++) grid[6][i] = grid[i][6] = i % 2 ? 0 : 1;

    const format = (m, mask) => {
      let rest = mask; // level M is 00, so the five data bits are the mask number
      for (let i = 0; i < 10; i++) rest = (rest << 1) ^ ((rest >> 9) * 0x537);
      const f = ((mask << 10) | rest) ^ 0x5412;
      const bit = (i) => (f >> i) & 1;
      for (let i = 0; i < 15; i++) {
        const r = i < 6 ? i : i < 8 ? i + 1 : n - 15 + i;
        const c = i < 8 ? n - 1 - i : i < 9 ? 7 : 14 - i;
        m[r][8] = bit(i);
        m[8][c] = bit(i);
      }
      m[n - 8][8] = 1;
      return m;
    };
    format(grid, 0); // reserves the cells

    const free = [];
    for (let right = n - 1, up = true; right > 0; right -= 2, up = !up) {
      if (right === 6) right--;
      for (let i = 0; i < n; i++) {
        const r = up ? n - 1 - i : i;
        for (const c of [right, right - 1]) if (grid[r][c] === null) free.push([r, c]);
      }
    }
    let best = null;
    MASKS.forEach((flip, mask) => {
      const m = grid.map((row) => row.slice());
      free.forEach(([r, c], i) => {
        const byte = stream[i >> 3];
        const dark = byte === undefined ? 0 : (byte >> (7 - (i & 7))) & 1;
        m[r][c] = dark ^ (flip(r, c) ? 1 : 0);
      });
      format(m, mask);
      const score = penalty(m);
      if (!best || score < best.score) best = { score, m };
    });
    return best.m;
  };
})();
