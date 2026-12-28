import { Wreckage } from './wreckage.js';
// Everything beside the road that is neither tree nor house: guard rails, delineator posts, signs, fences,
// straw bales, banners. Where it stands is decided offline (tools/course/roadside.py); this file builds the
// things from simple solids, sets them on the ground and joins them by map square, one near and one far
// version each. All share one material with an array of photographed and drawn surfaces (roadside_tex.py).
import * as THREE from 'three';
import { fetchPicture } from '../fetchbin.js';
import { courseLit } from './light.js';

const BASE = 'assets/course/roadside/';
const [STEEL, WOOD, BARK, CUT, STRAW, HAY, ROCK, PAINT, SIGNS, BOARDS, CLOTH] = Array(11).keys();
const TILE = [1.2, 0.7, 0.9, 1, 0.62, 1.2, 1.3, 1, 1, 1, 1];         // metres one tile of a surface covers
const white = [1, 1, 1], red = [0.62, 0.035, 0.03], black = [0.028, 0.028, 0.03], brown = [0.62, 0.42, 0.27];

// ---- a growing mesh: position, normal, uv, tint, surface ------------------------------------------------------
class Mesh {
  constructor() { this.n = 0; this.m = 0; this.room = 1024; this.f = new Float32Array(this.room * 5); this.b = new Int8Array(this.room * 4); this.c = new Uint8Array(this.room * 8); this.i = new Uint32Array(4096); }
  grow() {
    this.room *= 2;
    for (const k of ['f', 'b', 'c']) { const old = this[k]; this[k] = new old.constructor(old.length * 2); this[k].set(old); }
  }
  vertex(x, y, z, nx, ny, nz, u, v, w) {
    if (this.n === this.room) this.grow();
    const i = this.n++, a = i * 5, b = i * 4, c = i * 8, F = this.f, C = this.c, s = STATE;
    F[a] = x; F[a + 1] = y; F[a + 2] = z; F[a + 3] = u; F[a + 4] = v;
    this.b[b] = nx * 127; this.b[b + 1] = ny * 127; this.b[b + 2] = nz * 127;
    C[c] = s.r; C[c + 1] = s.g; C[c + 2] = s.b; C[c + 3] = 255; C[c + 4] = s.layer; C[c + 5] = s.rough; C[c + 6] = s.metal; C[c + 7] = w;
    return i;
  }
  // the stored normal decides which side is the front, so nobody has to think about the order of the corners
  tri(a, b, c) {
    const F = this.f, N = this.b, A = a * 5, B = b * 5, C = c * 5, ux = F[B] - F[A], uy = F[B + 1] - F[A + 1], uz = F[B + 2] - F[A + 2], vx = F[C] - F[A], vy = F[C + 1] - F[A + 1], vz = F[C + 2] - F[A + 2];
    if ((uy * vz - uz * vy) * N[a * 4] + (uz * vx - ux * vz) * N[a * 4 + 1] + (ux * vy - uy * vx) * N[a * 4 + 2] < 0) { const t = b; b = c; c = t; }
    if (this.m + 3 > this.i.length) { const old = this.i; this.i = new Uint32Array(old.length * 2); this.i.set(old); }
    this.i[this.m++] = a; this.i[this.m++] = b; this.i[this.m++] = c;
  }
  geometry() {
    const g = new THREE.BufferGeometry(), F = new THREE.InterleavedBuffer(this.f.slice(0, this.n * 5), 5), C = new THREE.InterleavedBuffer(this.c.slice(0, this.n * 8), 8);
    g.setAttribute('position', new THREE.InterleavedBufferAttribute(F, 3, 0)); g.setAttribute('aUv', new THREE.InterleavedBufferAttribute(F, 2, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(this.b.slice(0, this.n * 4), 4, true));
    g.setAttribute('aTint', new THREE.InterleavedBufferAttribute(C, 4, 0, true)); g.setAttribute('aSkin', new THREE.InterleavedBufferAttribute(C, 4, 4));
    g.setIndex(new THREE.BufferAttribute(this.n < 65536 ? new Uint16Array(this.i.subarray(0, this.m)) : this.i.slice(0, this.m), 1));
    g.computeBoundingSphere();
    const drop = function () { this.array = new this.array.constructor(0); };          // the graphics card has them now
    if (this.ranges) {
      for (const range of this.ranges) Object.assign(range, { positions: F, normals: g.attributes.normal, sphere: g.boundingSphere });
    } else { F.onUpload(drop); g.attributes.normal.onUpload(drop); }
    C.onUpload(drop); g.index.onUpload(drop);
    return g;
  }
}

// what is being drawn with, and where: a local frame with x = to the reader's right, y = up, z = towards the reader
const STATE = { r: 255, g: 255, b: 255, layer: 0, rough: 128, metal: 0 };
const enc = v => Math.round(Math.min(1, Math.max(0, v)) ** (1 / 2.2) * 255);
function skin(layer, tint = white, rough = 1, metal = 0) { const s = STATE; s.layer = layer; s.r = enc(tint[0]); s.g = enc(tint[1]); s.b = enc(tint[2]); s.rough = Math.min(255, rough * 128); s.metal = metal * 255; }
const F = { x: 0, y: 0, z: 0, c: 1, s: 0, tx: 0, tz: 0 };
function frame(x, y, z, a, tx = 0, tz = 0) { F.x = x; F.y = y; F.z = z; F.c = Math.cos(a); F.s = Math.sin(a); F.tx = tx; F.tz = tz; }
let M, seed = 1;
const rnd = (a = 0, b = 1) => { seed = (seed * 16807) % 2147483647; return a + (b - a) * seed / 2147483647; };
// local to world: x -> (s, -c), z -> (c, s); tx, tz lean the whole thing
const put = (x, y, z, nx, ny, nz, u, v, w = 0) => { x += y * F.tx; z += y * F.tz;
  return M.vertex(F.x + x * F.s + z * F.c, F.y + y, F.z - x * F.c + z * F.s, nx * F.s + nz * F.c, ny, -nx * F.c + nz * F.s, u, v, w); };

function quad(p, n, uv, w = 0) {                                       // p: four corners counter-clockwise as seen
  const i = p.map((q, k) => put(...q, ...n, uv[k][0], uv[k][1], Array.isArray(w) ? w[k] : w)); M.tri(i[0], i[1], i[2]); M.tri(i[0], i[2], i[3]);
}

// A box from corner to corner. The surface runs along the longest edge; skip: faces left out ('+y', '-y', ...).
function box(x0, y0, z0, x1, y1, z1, skip = '') {
  const L = [x1 - x0, y1 - y0, z1 - z0], long = L.indexOf(Math.max(...L)), t = TILE[STATE.layer], ox = rnd(), oy = rnd();
  const c = [[x0, x1], [y0, y1], [z0, z1]];
  for (let k = 0; k < 3; k++) for (const sg of [1, -1]) {
    if (skip.includes((sg > 0 ? '+' : '-') + 'xyz'[k])) continue;
    const a = (k + 1) % 3, b = (k + 2) % 3, n = [0, 0, 0]; n[k] = sg;
    const p = [[0, 0], [1, 0], [1, 1], [0, 1]].map(([i, j]) => { const q = [0, 0, 0]; q[k] = c[k][sg > 0 ? 1 : 0]; q[a] = c[a][i]; q[b] = c[b][j]; return q; });
    if (sg < 0) p.reverse();
    const along = a === long ? a : b === long ? b : b, across = along === a ? b : a;
    quad(p, n, p.map(q => [q[across] / t + ox + k * 0.3, q[along] / t + oy]));
  }
}

// A round bar between two points, r0 to r1 thick.
function bar(p, q, r0, r1 = r0, sides = 8, caps = true, w0 = 0, w1 = 0) {
  const d = [q[0] - p[0], q[1] - p[1], q[2] - p[2]], l = Math.hypot(...d) || 1; d.forEach((v, i) => { d[i] = v / l; });
  let e = Math.abs(d[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], unit = a => { const m = Math.hypot(...a); return a.map(v => v / m); };
  const u = unit(cross(d, e)), v = cross(u, d), t = TILE[STATE.layer], o = rnd(), around = Math.max(1, Math.round(2 * Math.PI * r0 / t * 2) / 2) * (r0 < 0.06 ? 0.4 : 1);
  let a0, b0;
  for (let i = 0; i <= sides; i++) {
    const a = i / sides * 2 * Math.PI, c = Math.cos(a), s = -Math.sin(a), n = [0, 1, 2].map(k => u[k] * c + v[k] * s);
    const a1 = put(p[0] + n[0] * r0, p[1] + n[1] * r0, p[2] + n[2] * r0, ...n, i / sides * around + o, o, w0), b1 = put(q[0] + n[0] * r1, q[1] + n[1] * r1, q[2] + n[2] * r1, ...n, i / sides * around + o, o + l / t, w1);
    if (i) { M.tri(a0, b0, a1); M.tri(a1, b0, b1); }
    a0 = a1; b0 = b1;
  }
  if (!caps) return;
  for (const [c, r, sg, w] of [[p, r0, -1, w0], [q, r1, 1, w1]]) {
    const n = d.map(k => k * sg), ring = [];
    for (let i = 0; i < sides; i++) { const a = i / sides * 2 * Math.PI * sg, x = Math.cos(a), y = -Math.sin(a); ring.push(put(c[0] + (u[0] * x + v[0] * y) * r, c[1] + (u[1] * x + v[1] * y) * r, c[2] + (u[2] * x + v[2] * y) * r, ...n, 0.5 + x * r / t, 0.5 + y * r / t, w)); }
    for (let i = 2; i < sides; i++) M.tri(ring[0], ring[i], ring[i - 1]);
  }
}

// A flat plate facing the reader: an outline (x right, y up, -0.5..0.5) of size w x h with a piece of a picture, grey behind.
const CIRCLE = n => Array.from({ length: n }, (_, i) => [Math.cos(i / n * 2 * Math.PI) / 2, Math.sin(i / n * 2 * Math.PI) / 2]);
const RECT = [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]], DIAMOND = [[0, -0.5], [0.5, 0], [0, 0.5], [-0.5, 0]];
const TRIANGLE = [[-0.46, -0.5], [0.46, -0.5], [0.497, -0.44], [0.035, 0.485], [-0.035, 0.485], [-0.497, -0.44]];
const POINTER = [[-0.5, -0.5], [0.385, -0.5], [0.482, 0], [0.385, 0.5], [-0.5, 0.5]];
function plate(shape, w, h, y, z, layer, [px, py, pw, ph], { flip = false, back = true, rough = 0.9, tint = white } = {}) {
  const face = (sg, u) => { const id = shape.map(([a, b]) => put(a * w, y + b * h, z + sg * 0.006, 0, 0, sg, ...u(a, b))); for (let i = 2; i < id.length; i++) sg > 0 ? M.tri(id[0], id[i - 1], id[i]) : M.tri(id[0], id[i], id[i - 1]); };
  skin(layer, tint, rough); face(1, (a, b) => [(px + (flip ? 0.5 - a : a + 0.5) * pw) / 1024, (py + (0.5 - b) * ph) / 1024]);
  if (back) { skin(STEEL, [0.62, 0.63, 0.64], 1.1, 0.4); face(-1, (a, b) => [a * w, b * h]); }
}

// Cloth hung from its top edge or from a staff at its left: (i, j) 0..1 -> place, and how freely it moves there.
function sheet(nx, ny, at, layer, front, behind = front) {
  skin(layer, white, 1);
  for (const sg of [1, -1]) {
    const id = [], [px, py, pw, ph] = sg > 0 ? front : behind;
    for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) {
      const u = i / nx, v = j / ny, [x, y, z, w] = at(u, v), e = 0.01, [x1, y1, z1] = at(u + e, v), [x2, y2, z2] = at(u, v + e);
      const a = [x1 - x, y1 - y, z1 - z], b = [x2 - x, y2 - y, z2 - z], n = [a[2] * b[1] - a[1] * b[2], a[0] * b[2] - a[2] * b[0], a[1] * b[0] - a[0] * b[1]], l = Math.hypot(...n) * sg || 1;
      id.push(put(x + n[0] / l * 0.004, y, z + n[2] / l * 0.004, n[0] / l, n[1] / l, n[2] / l, (px + (sg > 0 ? u : 1 - u) * pw) / 1024, (py + v * ph) / 1024, w * 255));
    }
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const a = j * (nx + 1) + i, b = a + 1, c = a + nx + 1, d = c + 1; if (sg > 0) { M.tri(id[a], id[c], id[b]); M.tri(id[b], id[c], id[d]); } else { M.tri(id[a], id[b], id[c]); M.tri(id[b], id[d], id[c]); } }
  }
}

// ---- the things. fine: the near version ------------------------------------------------------------------------
const tube = (h, x = 0, z = 0, r = 0.03, fine = true) => { skin(STEEL, [1.05, 1.06, 1.07], 1, 0.25); bar([x, -0.35, z], [x, h, z], r, r, fine ? 8 : 3, fine); };
const SIGN = [                                                          // shape, width, height, picture (layer, cell), height of the lower edge
  ...[[0, 0], [1, 0], [2, 0], [3, 0]].map(([i, j]) => ['c', 0.6, 0.6, SIGNS, [i * 256 + 1, j * 256 + 1, 254, 254], 2.0]),
  ...[[0, 1], [1, 1], [2, 1], [3, 1], [0, 2], [1, 2], [2, 2]].map(([i, j]) => ['t', 0.9, 0.78, SIGNS, [i * 256 + 2, j * 256 + 2, 252, 221], 2.0]),
  ['d', 0.75, 0.75, SIGNS, [769, 513, 254, 254], 2.0], ['r', 0.5, 0.25, SIGNS, [257, 769, 254, 126], 1.6], ['r', 0.42, 0.21, SIGNS, [257, 897, 254, 126], 1.0],
  ['village'], ['r', 1.5, 0.74, BOARDS, [1, 541, 510, 248], 1.5, 2], ['r', 1.55, 0.42, BOARDS, [513, 541, 510, 138], 1.7, 2],
  ...[0, 1, 2].map(k => ['board', 0.86, 0.80, BOARDS, [k * 256 + 2, 792, 252, 230], 0.75]), ['board', 0.86, 0.80, BOARDS, [770, 792, 252, 230], 0.75],
];

const THINGS = {
  sign([kind], fine) {
    const [shape, w, h, layer, cell, low, legs] = SIGN[kind];
    if (shape === 'village') {
      for (const x of [-0.5, 0.5]) tube(2.15, x, -0.04, 0.032, fine);
      plate(RECT, 1.3, 0.86, 1.72, 0, BOARDS, [1, 1, 510, 338], { back: false });
      F.c = -F.c; F.s = -F.s; plate(RECT, 1.3, 0.86, 1.72, 0.085, BOARDS, [513, 1, 510, 338], { back: false }); F.c = -F.c; F.s = -F.s;
    } else if (shape === 'board') {                                    // painted on wood for the race, on a stake
      skin(WOOD, [1.1, 1, 0.85]); box(-0.03, -0.3, -0.05, 0.03, low + h - 0.05, -0.01);
      plate(RECT, w, h, low + h / 2, 0, layer, cell, { rough: 1.6 });
      if (fine) { skin(WOOD, [1.1, 1, 0.85]); for (const y of [low + 0.14, low + h - 0.14]) box(-w / 2 + 0.03, y - 0.03, -0.03, w / 2 - 0.03, y + 0.03, -0.008); }
    } else {
      if (legs) for (const x of [-w * 0.32, w * 0.32]) tube(low + h, x, -0.045, 0.032, fine); else tube(low + h * (shape === 't' ? 0.8 : 0.96), 0, -0.045, 0.03, fine);
      plate({ c: CIRCLE(fine ? 28 : 10), t: TRIANGLE, d: DIAMOND, r: RECT }[shape], w, h, low + h / 2, 0, layer, cell);
      if (fine) { skin(STEEL, [0.8, 0.8, 0.8], 1, 0.5); for (const f of [0.28, 0.72]) box(-0.05, low + h * f - 0.02, -0.085, 0.05, low + h * f + 0.02, -0.008); }
    }
  },
  chevron([dir, a2], fine) {                                           // red and white curve board, back to back for both directions
    tube(1.52, 0, 0, 0.03, fine);
    plate(RECT, 0.5, 0.5, 1.24, 0.045, SIGNS, [1, 769, 254, 254], { flip: dir < 0 });
    const { c, s } = F; F.c = Math.cos(a2); F.s = Math.sin(a2); plate(RECT, 0.5, 0.5, 1.24, 0.045, SIGNS, [1, 769, 254, 254], { flip: dir > 0 }); F.c = c; F.s = s;
  },
  hike([k], fine) {
    tube(2.55, 0, 0, 0.032, fine);
    for (let i = 0; i < 3; i++) {
      const { c, s } = F, a = Math.atan2(F.s, F.c) + [0.35, -0.5, 2.6][(i + k) % 3], cell = [512 * ((i + k) % 2) + 1, 341 + 100 * ((i + k >> 1) % 2), 510, 98]; F.c = Math.cos(a); F.s = Math.sin(a);
      plate(POINTER, 0.72, 0.14, 2.42 - i * 0.17, 0.04, BOARDS, cell, { back: false }); skin(BOARDS, white, 0.9);
      const id = POINTER.map(([x, y]) => put(x * 0.72, 2.42 - i * 0.17 + y * 0.14, 0.03, 0, 0, -1, 0.02, 0.35)); for (let q = 2; q < id.length; q++) M.tri(id[0], id[q], id[q - 1]);
      F.c = c; F.s = s;
    }
  },
  post(q, fine) {                                                      // delineator: q = [right side?, on a rail?]
    const [side, rail] = q, hex = fine ? [[-0.045, 0.058], [0.045, 0.058], [0.062, 0], [0.045, -0.058], [-0.045, -0.058], [-0.062, 0]].reverse() : [[-0.055, 0.05], [0.055, 0.05], [0.055, -0.05], [-0.055, -0.05]].reverse();
    const y0 = rail ? 0.42 : -0.25, lean = x => x * side * 0.42, rows = [[y0, 0], [0.70, 1], [0.94, 1], [1.02, 1]], m = hex.length;
    // Closed injection-moulded foot and a dark mounting shoe. The buried
    // end becomes visible as soon as the delineator is knocked over.
    skin(PAINT, [0.24, 0.25, 0.26], 1);
    const base = hex.map(([x, z]) => put(x, y0, z, 0, -1, 0, x, z));
    for (let i = 2; i < m; i++) M.tri(base[0], base[i - 1], base[i]);
    if (fine) box(-0.068, y0 + 0.005, -0.064, 0.068, rail ? 0.52 : 0.065, 0.064);
    for (let r = 0; r < 3; r++) {
      skin(PAINT, r === 1 ? black : [0.93, 0.93, 0.91], 0.9);
      for (let i = 0; i < m; i++) { const [xa, za] = hex[i], [xb, zb] = hex[(i + 1) % m], l = Math.hypot(xb - xa, zb - za), n = [-(zb - za) / l, 0, (xb - xa) / l];
        const h = (k, x) => rows[k][0] + lean(x) * rows[k][1];
        quad([[xb, h(r, xb), zb], [xa, h(r, xa), za], [xa, h(r + 1, xa), za], [xb, h(r + 1, xb), zb]], [-n[0], 0, -n[2]], [[xb * 3, h(r, xb)], [xa * 3, h(r, xa)], [xa * 3, h(r + 1, xa)], [xb * 3, h(r + 1, xb)]]); }
    }
    skin(PAINT, [0.93, 0.93, 0.91], 0.9); const top = hex.map(([x, z]) => put(x, 1.02 + lean(x), z, 0, 1, 0, x, z)); for (let i = 2; i < m; i++) M.tri(top[0], top[i], top[i - 1]);
    if (!fine) return;
    skin(PAINT, [0.86, 0.88, 0.9], 0.35, 0.35);
    for (const sg of [1, -1]) {
      const z = sg * 0.0605;
      if (sg * side > 0) { const p = [[-0.022, 0.73], [0.022, 0.73], [0.022, 0.91], [-0.022, 0.91]].map(([x, y]) => [x * sg, y, z]); quad(p, [0, 0, sg], [[0, 0], [0.1, 0], [0.1, 0.4], [0, 0.4]]); }
      else for (const y of [0.765, 0.875]) { const id = CIRCLE(8).map(([a, b]) => put(a * 0.062 * sg, y + b * 0.062, z, 0, 0, sg, a, b)); for (let i = 2; i < 8; i++) M.tri(id[0], id[i - 1], id[i]); }
    }
  },
  snowpole(q, fine) {
    const s = fine ? 6 : 4; skin(WOOD, [1.1, 0.95, 0.75]); bar([0, -0.3, 0], [0, 1.25, 0], 0.024, 0.022, s);
    [red, white, red].forEach((c, i) => { skin(PAINT, c, 1.4); bar([0, 1.25 + i * 0.3, 0], [0, 1.55 + i * 0.3, 0], 0.0225, 0.021, s, i === 2); });
  },
  stone([k], fine) {
    skin(ROCK, [1.15, 1.13, 1.08]); const w = 0.11, d = 0.09; box(-w, -0.3, -d, w, 0.5, d, '-y+y');
    for (const sg of [1, -1]) quad(sg > 0 ? [[-w, 0.5, d], [w, 0.5, d], [w * 0.7, 0.58, 0], [-w * 0.7, 0.58, 0]] : [[w, 0.5, -d], [-w, 0.5, -d], [-w * 0.7, 0.58, 0], [w * 0.7, 0.58, 0]], [0, 0.75, sg * 0.66], [[0, 0], [0.2, 0], [0.2, 0.1], [0, 0.1]]);
    for (const sg of [1, -1]) { const p = [[-w, 0.5, d * sg], [-w, 0.5, -d * sg], [-w * 0.7, 0.58, 0]].map(([x, y, z]) => put(x * sg, y, z, -0.7 * sg, 0.7, 0, x, z)); M.tri(p[0], p[2], p[1]); }
    plate(RECT, 0.17, 0.30, 0.31, d + 0.001, CLOTH, [512 + (k - 1) * 85 + 1, 841, 83, 182], { back: false, rough: 1.8 });
  },
  bench(q, fine) {
    skin(WOOD, [1.15, 0.95, 0.72]);
    for (const z of [-0.14, 0, 0.14]) box(-0.9, 0.42, z - 0.06, 0.9, 0.465, z + 0.06);
    for (const y of [0.62, 0.78]) box(-0.9, y, -0.27 - (y - 0.6) * 0.2, 0.9, y + 0.11, -0.235 - (y - 0.6) * 0.2);
    skin(STEEL, [0.25, 0.26, 0.27], 1, 0.3); for (const x of [-0.68, 0.68]) { box(x - 0.03, -0.25, -0.2, x + 0.03, 0.42, -0.14); box(x - 0.03, -0.25, 0.12, x + 0.03, 0.42, 0.18); box(x - 0.03, 0.40, -0.29, x + 0.03, 0.92, -0.25); }
  },
  cross(q, fine) {
    skin(WOOD, [0.62, 0.44, 0.31]); box(-0.075, -0.4, -0.075, 0.075, 3.05, 0.075); box(-0.62, 2.12, -0.06, 0.62, 2.25, 0.06);
    for (const sg of [1, -1]) { const a = [0, 3.28, 0], b = [sg * 0.62, 2.72, 0]; for (const up of [1]) quad(sg > 0 ? [[a[0], a[1], 0.2], [b[0], b[1], 0.2], [b[0], b[1], -0.2], [a[0], a[1], -0.2]] : [[b[0], b[1], 0.2], [a[0], a[1], 0.2], [a[0], a[1], -0.2], [b[0], b[1], -0.2]], [sg * 0.67, 0.74, 0], [[0, 0], [0, 1], [0.5, 1], [0.5, 0]]);
      quad(sg > 0 ? [[b[0], b[1] - 0.03, 0.2], [a[0], a[1] - 0.03, 0.2], [a[0], a[1] - 0.03, -0.2], [b[0], b[1] - 0.03, -0.2]] : [[a[0], a[1] - 0.03, 0.2], [b[0], b[1] - 0.03, 0.2], [b[0], b[1] - 0.03, -0.2], [a[0], a[1] - 0.03, -0.2]], [-sg * 0.67, -0.74, 0], [[0, 0], [0, 1], [0.5, 1], [0.5, 0]]); }
    skin(PAINT, [0.75, 0.68, 0.5], 1.2); box(-0.17, 1.36, 0.075, 0.17, 1.56, 0.095);
    skin(WOOD, [0.7, 0.5, 0.35]); box(-0.3, 0.55, 0.075, 0.3, 0.70, 0.24); skin(PAINT, [0.7, 0.05, 0.06], 1.6); for (let i = 0; i < (fine ? 26 : 0); i++) { const x = rnd(-0.3, 0.3), y = rnd(0.70, 0.84), z = rnd(0.08, 0.25), r = rnd(0.018, 0.034); if (i % 3 === 0) skin(PAINT, [0.10, 0.20, 0.04], 1.6); else skin(PAINT, i % 2 ? [0.7, 0.05, 0.06] : [0.75, 0.2, 0.3], 1.6); box(x - r, y - r, z - r, x + r, y + r, z + r); }
  },
  marshal([k, side], fine) {
    skin(WOOD, [1.1, 1, 0.85]); box(-0.03, -0.3, -0.03, 0.03, 1.7, 0.03);
    plate(RECT, 0.52, 0.52, 1.42, 0.035, SIGNS, [512 + ((k - 1) % 4) * 128 + 1, 768 + (k > 4 ? 128 : 0) + 1, 126, 126], { rough: 1.4 });
    plate(RECT, 0.62, 0.27, 0.98, 0.035, BOARDS, [772, 822, 248, 64], { rough: 1.6 });
    for (const [x, cell, lean] of [[-0.75, [0, 400, 256, 256], 0.16], [0.72, [256, 400, 256, 256], -0.2]]) {
      skin(WOOD, [1.3, 1.15, 0.9]); bar([x, -0.3, -0.25], [x + lean * 1.7, 1.75, -0.25], 0.013, 0.012, fine ? 5 : 3, false);
      sheet(fine ? 8 : 2, fine ? 5 : 1, (u, v) => { const y = 1.72 - v * 0.55 - u * u * 0.18; return [x + lean * y * 0.98 + u * 0.68, y, -0.25 + Math.sin(u * 5 + v) * 0.05 * u, u * 0.5]; }, CLOTH, cell);
    }
    if (fine) { skin(PAINT, red, 0.8); bar([0.35, 0, 0.1], [0.35, 0.47, 0.1], 0.075, 0.075, 10); skin(STEEL, black, 1); bar([0.35, 0.47, 0.1], [0.35, 0.56, 0.1], 0.03, 0.02, 6); bar([0.37, 0.53, 0.1], [0.45, 0.25, 0.12], 0.012, 0.012, 4, false); }
    const { x, z } = F, away = 1.3 * side; F.x += F.s * away - 0.1 * F.c; F.z -= F.c * away + 0.1 * F.s; bale(fine); F.x = x; F.z = z;       // a seat, on the side away from the road
  },
  barrier([h0, h1], fine) {                                            // h0, h1: ground under its feet
    plate(RECT, 2.0, 0.25, 0.95, 0.02, BOARDS, [513, 681, 510, 108], { rough: 1.1 }); plate(RECT, 2.0, 0.25, 0.95, -0.02, BOARDS, [513, 681, 510, 108], { back: false, rough: 1.1 });
    F.c = -F.c; F.s = -F.s; plate(RECT, 2.0, 0.25, 0.95, 0.025, BOARDS, [513, 681, 510, 108], { back: false, rough: 1.1 }); F.c = -F.c; F.s = -F.s;
    for (const [x, h] of [[-0.8, h0], [0.8, h1]]) { skin(STEEL, [1.05, 1.06, 1.07], 1, 0.25); bar([x, h, 0], [x, 1.1, 0], 0.022, 0.022, fine ? 8 : 3, fine); skin(PAINT, [0.05, 0.05, 0.055], 1.7); box(x - 0.17, h - 0.06, -0.36, x + 0.17, h + 0.09, 0.36, '-y'); }
    if (rnd() < 0.45) plate(RECT, 0.70, 0.36, 0.58, 0.035, BOARDS, [772, 904, 248, 104], { rough: 1.4 });
  },
  hay([size], fine) {
    const n = fine ? 22 : 8, r = 0.64 * size, w = 0.6; skin(HAY, [1.08, 1.0, 0.82]); const o = rnd(), y0 = r * 0.96;
    // Match the irregular wrap at both ends, including the flattened base.
    const radius = a => r * (1 + 0.025 * Math.sin(a * 3 + o * 9)) * (Math.sin(a) < -0.8 ? 0.97 : 1);
    let a0, b0;
    for (let i = 0; i <= n; i++) { const a = i / n * 2 * Math.PI, c = Math.cos(a), s = Math.sin(a), q = radius(a);
      const a1 = put(c * q, y0 + s * q, w, c, s, 0, 0.5 * i / n * 7 + o, 0), b1 = put(c * q, y0 + s * q, -w, c, s, 0, 0.5 * i / n * 7 + o, 1); if (i) { M.tri(a0, b0, a1); M.tri(a1, b0, b1); } a0 = a1; b0 = b1; }
    for (const sg of [1, -1]) { let p; for (let j = 0; j < (fine ? 3 : 1); j++) { const J = fine ? 3 : 1, r0 = r * j / J, r1 = r * (j + 1) / J; p = [];
      for (let i = 0; i <= n; i++) { const a = i / n * 2 * Math.PI * sg, c = Math.cos(a), s = Math.sin(a), edge = j + 1 === J ? radius(a) : r1, bulge = q => w + 0.05 * (1 - (q / r) ** 2); p.push(put(c * r0, y0 + s * r0, sg * bulge(r0), 0, 0, sg, i / n * 2 * (j + 0.6), j * 0.3), put(c * edge, y0 + s * edge, sg * bulge(r1), 0, 0, sg, i / n * 2 * (j + 0.6), j * 0.3 + 0.25)); if (i) { const k = p.length; M.tri(p[k - 4], p[k - 3], p[k - 1]); if (j) M.tri(p[k - 4], p[k - 1], p[k - 2]); } } } }
  },
  bale([up], fine) { F.y += up * 0.355; bale(fine); },
  logs([sd, side], fine) {                                             // felled spruce, stacked along the road
    seed = sd * 7919 + 1; const len = 2.5, rows = [5, 4, 3, 2]; let y = 0;
    for (const n of rows) { const r = 0.19; for (let i = 0; i < n; i++) {
      const q = rnd(0.145, 0.205), z = (i - (n - 1) / 2) * 0.385 + rnd(-0.02, 0.02), yy = y + r + rnd(-0.015, 0.015), e0 = rnd(-0.16, 0.16), e1 = rnd(-0.16, 0.16), s = fine ? 11 : 5, cell = Math.floor(rnd(0, 4)), t = rnd(0.8, 1.15), lie = rnd(-0.03, 0.03);
      // the frame's reader stands on the road's axis: logs run along z
      skin(BARK, [t * 1.1, t, t * 0.92], 1); bar([z - lie, yy, -len + e0], [z + lie, yy, len + e1], q * 1.04, q * 0.95, s, false);
      for (const sg of [1, -1]) { skin(CUT, [t, t * 0.97, t * 0.9], 1); const w = sg > 0 ? len + e1 : -len + e0, a0 = rnd(0, 6), id = Array.from({ length: s }, (_, k) => { const a = k / s * 2 * Math.PI, c = Math.cos(a), d = Math.sin(a), b = a + a0; return put(z + sg * lie + c * q * sg, yy + d * q, w, 0, 0, sg, (cell % 2) / 2 + 0.25 + Math.cos(b) * 0.232, (cell >> 1) / 2 + 0.25 + Math.sin(b) * 0.232); }); for (let k = 2; k < s; k++) M.tri(id[0], id[k - 1], id[k]); }
    } y += 0.325; }
    skin(WOOD, [0.9, 0.75, 0.55]); for (const w of [-1.6, 1.6]) for (const sg of [1, -1]) bar([sg * 1.0, -0.4, w], [sg * 1.02, 1.3, w], 0.05, 0.045, fine ? 7 : 4);
  },
  rock([size, kind], fine) { rock(size, kind, fine); },
};

// small straw bale, 0.95 x 0.46 x 0.36 m, long side along the reader's line of sight
function bale(fine) {
  const L = 0.475, W = 0.225, H = 0.36, tone = rnd(0.86, 1.12); skin(STRAW, [tone * 1.05, tone, tone * 0.88], 1);
  if (!fine) { box(-W, 0.012, -L + 0.012, W, H - 0.012, L - 0.012); return; }
  const e = 0.035, j = () => rnd(-0.012, 0.012), t = TILE[STRAW], o = rnd(), q = rnd();
  // rings round the bale: end face, bevel, middle, bevel, end face
  const ring = (z, k) => [[-W + k, 0.0], [W - k, 0.0], [W, k + 0.01], [W, H - e], [W - e, H], [-W + e, H], [-W, H - e], [-W, k + 0.01]].map(([x, y]) => [x * (1 - k), y * (1 - k * 0.6) + k * 0.1, z]);
  const N = [[0, -1, 0], [0, -1, 0], [1, -0.1, 0], [1, 0.3, 0], [0.3, 1, 0], [-0.3, 1, 0], [-1, 0.3, 0], [-1, -0.1, 0]].map(n => { const l = Math.hypot(...n); return n.map(v => v / l); });
  const zs = [-L, -L + e, -0.16, 0.16, L - e, L]; let prev; let per = [0, 0.4, 0.42, 0.72, 0.8, 1.15, 1.2, 1.5];
  zs.forEach((z, r) => { const end = r === 0 || r === 5, tight = r === 2 || r === 3 ? 0.014 : 0, jag = ring(z, end ? 0.05 : tight).map(p => [p[0] + j(), Math.max(0, p[1] + j()), p[2] + j()]);
    const id = jag.map((p, k) => { const n = N[k], ez = end ? Math.sign(z) * 0.5 : 0, l = Math.hypot(n[0], n[1], ez); return put(...p, n[0] / l, n[1] / l, ez / l, z / t + o, per[k] / t * 0.62 + q); }); id.push(put(...jag[0], ...N[0], z / t + o, 1.7 / t * 0.62 + q));
    if (prev) for (let k = 0; k < 8; k++) { M.tri(prev[k], id[k], prev[k + 1]); M.tri(prev[k + 1], id[k], id[k + 1]); }
    if (end) { const f = jag.map(p => put(...p, 0, 0, Math.sign(z), p[0] / t + o + 0.3, p[1] / t + q)); for (let k = 2; k < 8; k++) z > 0 ? M.tri(f[0], f[k - 1], f[k]) : M.tri(f[0], f[k], f[k - 1]); }
    prev = id; });
  skin(PAINT, [0.55, 0.16, 0.05], 1.5);                                // baler twine
  for (const x of [-0.10, 0.10]) {
    quad([[x - 0.004, 0, L + 0.012], [x + 0.004, 0, L + 0.012], [x + 0.004, 0, -L - 0.012], [x - 0.004, 0, -L - 0.012]], [0, -1, 0], [[0, 0], [0, 0], [0, 1], [0, 1]]);
    quad([[x - 0.004, H + 0.006, L], [x + 0.004, H + 0.006, L], [x + 0.004, H + 0.006, -L], [x - 0.004, H + 0.006, -L]], [0, 1, 0], [[0, 0], [0, 0], [0, 1], [0, 1]]);
    for (const s of [1, -1]) quad(s > 0 ? [[x - 0.004, 0, L + 0.012], [x + 0.004, 0, L + 0.012], [x + 0.004, H + 0.006, L + 0.004], [x - 0.004, H + 0.006, L + 0.004]] : [[x + 0.004, 0, -L - 0.012], [x - 0.004, 0, -L - 0.012], [x - 0.004, H + 0.006, -L - 0.004], [x + 0.004, H + 0.006, -L - 0.004]], [0, 0, s], [[0, 0], [0, 0], [0, 1], [0, 1]]); }
}

// limestone blocks: a sphere cut by planes, six shapes
const ROCKS = {};
function rock(size, kind, fine) {
  const deep = fine && size > 0.55 ? 2 : fine && size > 0.2 ? 1 : 0, key = kind * 4 + deep;
  const shape = ROCKS[key] ||= (() => {
    const keep = seed; seed = kind * 977 + 13; const cuts = Array.from({ length: 11 }, () => { const a = rnd(0, 6.283), z = rnd(-0.6, 1), r = Math.sqrt(1 - z * z); return [Math.cos(a) * r, z, Math.sin(a) * r, rnd(0.52, 0.86)]; }), st = [rnd(0.85, 1.25), rnd(0.55, 0.85), rnd(0.75, 1.1)];
    const g = new THREE.IcosahedronGeometry(1, [1, 3, 6][deep]), p = g.attributes.position, out = []; const wob = [rnd(0, 9), rnd(0, 9), rnd(0, 9)];
    for (let i = 0; i < p.count; i++) { let x = p.getX(i), y = p.getY(i), z = p.getZ(i), k = 1; for (const [a, b, c, d] of cuts) { const q = a * x + b * y + c * z; if (q > 0) k = Math.min(k, d / q); }
      k *= 1 + 0.035 * Math.sin(x * 9 + wob[0]) * Math.sin(y * 8 + wob[1]) + 0.03 * Math.sin(z * 13 + wob[2] + x * 7); out.push([x * k * st[0], y * k * st[1], z * k * st[2]]); }
    g.dispose(); seed = keep; return out;
  })();
  const t = TILE[ROCK], o = rnd(), tone = rnd(0.95, 1.25), sum = new Map(), id = v => v.map(q => Math.round(q * 500)).join(), nn = [];
  skin(ROCK, [tone, tone * 0.99, tone * 0.95], 1.3);
  for (let i = 0; i < shape.length; i += 3) { const [a, b, c] = [shape[i], shape[i + 1], shape[i + 2]], u = b.map((v, k) => v - a[k]), w = c.map((v, k) => v - a[k]), n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]]; nn.push(n); for (const v of [a, b, c]) { const k = id(v), s = sum.get(k) || [0, 0, 0]; for (let q = 0; q < 3; q++) s[q] += n[q]; sum.set(k, s); } }
  for (let i = 0; i < shape.length; i += 3) { const f = nn[i / 3], ax = Math.abs(f[1]) > Math.abs(f[0]) && Math.abs(f[1]) > Math.abs(f[2]) ? 1 : Math.abs(f[0]) > Math.abs(f[2]) ? 0 : 2, fl = Math.hypot(...f) || 1;
    const v = [0, 1, 2].map(k => { const p = shape[i + k], s = sum.get(id(p)), l = Math.hypot(...s) || 1, n = s.map((q, m) => q / l * 0.55 + f[m] / fl * 0.45), m = Math.hypot(...n) || 1, r = size * 0.5, q = p.map(w => w * r); return put(q[0], q[1] + r * 0.32, q[2], n[0] / m, n[1] / m, n[2] / m, (ax === 0 ? q[2] : q[0]) / t + o, (ax === 1 ? q[2] : q[1]) / t + o); }); M.tri(v[0], v[1], v[2]); }
}

// ---- long things along the road ----------------------------------------------------------------------------------
// profile of the steel beam: distance towards the road, height from its middle
const BEAM = [[0.018, 0.155], [0.078, 0.122], [0.081, 0.068], [0.012, 0.026], [0.012, -0.026], [0.081, -0.068], [0.078, -0.122], [0.018, -0.155]];
const _v = new THREE.Vector3(), _p = {};

class Yard {
  constructor(course, detail, cell) { this.course = course; this.detail = detail; this.cell = cell; this.cells = new Map(); this.rails = []; this.props = []; this.edges = []; this.hint = undefined; }
  // draw into the square that holds (x, z): `make(fine)` twice, for near and far
  into(x, z, make, far = true, detail = this.detail, prop = null) {
    const k = Math.floor(x / this.cell) * 1000 + Math.floor(z / this.cell); let c = this.cells.get(k);
    if (!c) this.cells.set(k, c = [new Mesh(), new Mesh()]);
    const s = seed;
    for (let i = 0; i <= +far; i++) {
      M = c[i]; seed = s;
      const first = M.n;
      make(!i && detail);
      if (prop && M.n > first) {
        if (!i && prop.kind) {
          // Use the actual model for both contact and the pivot in flight.
          prop.bottom = Infinity; prop.top = -Infinity;
          for (let j = first; j < M.n; j++) {
            const y = M.f[j * 5 + 1];
            prop.bottom = Math.min(prop.bottom, y); prop.top = Math.max(prop.top, y);
          }
        }
        const range = { first, count: M.n - first };
        (M.ranges ||= []).push(range);
        (prop.ranges ||= []).push(range);
      }
    }
    if (prop) (prop.kind ? this.props : this.rails).push(prop);
  }
  ground(x, z) { return this.course.surface(x, z, undefined, this._s ||= {}).y; }

  rail({ s0, side, lat, ends }) {
    const C = this.course, n = lat.length, at = (s, d, y) => {              // d: from the back of the beam towards the road
      const f = Math.max(0, Math.min(n - 1.001, (s - s0) / 2)), i = Math.floor(f), l = lat[i] + (lat[i + 1] - lat[i]) * (f - i);
      const e0 = ends[0] ? Math.max(0, 1 - (s - s0) / 8) : 0, e1 = ends[1] ? Math.max(0, 1 - (s0 + (n - 1) * 2 - s) / 8) : 0, e = Math.max(e0, e1), low = e * e * (3 - 2 * e);
      C.point(s, side * (l + 0.081 - d + low * 0.35), 0, _v); return [_v.x, _v.y - 0.05 + y - low * (y > 0.3 ? 0.72 : 0.1) * 1.05, _v.z]; };
    const end = s0 + (n - 1) * 2;
    // Sample the beam itself, including the flare and drop at each end.
    let a = at(s0, 0.04, 0.75);
    for (let s = s0 + 1; s <= end; s++) {
      const b = at(s, 0.04, 0.75);
      this.edges.push([a[0], a[2], b[0], b[2], 0.05, 'metal', a[1] - 0.75, a[1], b[1] - a[1]]);
      a = b;
    }
    for (let s = s0; s < end - 0.01; s += 4) {
      const e = Math.min(end, s + 4), k = Math.abs(C.at(s + 2, _p).kappa), mid = at((s + e) / 2, 0, 0.6);
      this.into(mid[0], mid[2], fine => {
        frame(0, 0, 0, Math.PI / 2);                                      // world axes: local x -> +x, z -> +z
        const step = fine || !this.detail ? 1 : 2, stops = []; for (let q = s; q < e - 0.01; q += step) stops.push([q, 1]); stops.push([e, 1]);
        if (fine) stops.splice(1, 0, [s + 0.012, 0.28], [s + 0.03, 1]);       // the lap joint, a dark line and a step
        const prof = fine ? BEAM : [[0.02, 0.155], [0.08, 0.09], [0.012, 0], [0.08, -0.09], [0.02, -0.155]], T = C.at((s + e) / 2, _p), nx = T.tz * side, nz = -T.tx * side;    // towards the road
        for (let j = 1; j < prof.length; j++) {
          const [d0, y0] = prof[j - 1], [d1, y1] = prof[j], l = Math.hypot(d1 - d0, y1 - y0), out = (y0 - y1) / l, up = (d1 - d0) / l; let a0, b0;
          stops.forEach(([q, tone], i) => {
            skin(STEEL, [1.12 * tone, 1.13 * tone, 1.14 * tone], 0.86, 0.64);
            const f = at(q, d0, 0.595 + y0), g = at(q, d1, 0.595 + y1), a = M.vertex(...f, nx * out, up, nz * out, (q - s) / 1.72, y0 + 0.48, 0), b = M.vertex(...g, nx * out, up, nz * out, (q - s) / 1.72, y1 + 0.48, 0);
            if (i) { if (side > 0) { M.tri(a0, a, b0); M.tri(b0, a, b); } else { M.tri(a0, b0, a); M.tri(b0, b, a); } } a0 = a; b0 = b;
          });
        }
        for (let q = s + 0.4; q < e; q += k > 1 / 55 ? 2 : 4) {
          const b = at(q, -0.12, 0), h = at(q, 0, 0.73), T = C.at(q, _p); if (h[1] - b[1] < 0.35) continue;
          frame(b[0], b[1], b[2], Math.atan2(-T.tx * side, T.tz * side)); skin(STEEL, [0.98, 0.99, 1.0], 1.1, 0.2);
          const top = h[1] - b[1] - 0.02; box(-0.028, -0.4, -0.05, 0.028, top, 0.05);
          if (fine) {
            box(-0.05, top - 0.24, 0.05, 0.05, top - 0.04, 0.13);
            skin(STEEL, [0.74, 0.75, 0.76], 0.9, 0.65);
            // Galvanised carriage bolt through the valley of the W-beam.
            bar([0, top - 0.115, 0.128], [0, top - 0.115, 0.15], 0.023, 0.019, 6);
          }
        }
      }, true, true, { x: mid[0], z: mid[2] });
    }
  }

  fence({ kind, p }) {
    const y = p.map(([x, z]) => this.ground(x, z)), wood = kind === 'wood';
    // On phones the electric wire is omitted. Only the wooden rails
    // make a continuous obstacle to a car.
    if (wood) for (let i = 1; i < p.length; i++) {
      const [x, z] = p[i - 1], [xx, zz] = p[i];
      if (Math.hypot(xx - x, zz - z) <= 9) this.edges.push([x, z, xx, zz, 0.06, 'wood', y[i - 1], y[i - 1] + 1, y[i] - y[i - 1]]);
    }
    p.forEach(([x, z], i) => this.into(x, z, fine => {
      const q = p[i + 1], a = q ? Math.atan2(q[1] - z, q[0] - x) : 0; frame(x, y[i], z, a, rnd(-0.04, 0.04), rnd(-0.04, 0.04));
      if (wood) { const h = rnd(1.08, 1.2); skin(WOOD, [1, 0.96, 0.9]); bar([0, -0.4, 0], [0, h, 0], 0.062, 0.055, fine ? 8 : 4, fine); }
      else { skin(WOOD, [1.05, 0.95, 0.8]); bar([0, -0.3, 0], [0, 1.12, 0], 0.026, 0.024, fine ? 6 : 3, fine); if (fine) { skin(PAINT, [0.06, 0.06, 0.06], 1.2); for (const h of [0.55, 1.0]) box(-0.02, h - 0.02, -0.05, 0.02, h + 0.02, 0.05); } }
      if (!q || Math.hypot(q[0] - x, q[1] - z) > 9) return;
      frame(x, y[i], z, a); const l = Math.hypot(q[0] - x, q[1] - z), d = y[i + 1] - y[i];
      if (wood) for (const h of [0.46, 0.92]) { skin(WOOD, [rnd(0.85, 1.05), 0.95, 0.88]); bar([0.06, h + rnd(-0.04, 0.04), -0.12], [0.06, h + d + rnd(-0.04, 0.04), l + 0.12], rnd(0.038, 0.05), rnd(0.036, 0.046), fine ? 7 : 3, fine); }
      else if (fine) for (const h of [0.55, 1.0]) { skin(PAINT, h > 0.8 ? [0.85, 0.85, 0.82] : [0.5, 0.5, 0.5], 1.2); bar([0, h, 0], [0, h + d, l], 0.004, 0.004, 3, false); }
    }));
  }

  line(p) {                                                               // wooden poles, three wires
    const y = p.map(([x, z]) => this.ground(x, z)), n = p.length, a = Math.atan2(p[n - 1][1] - p[0][1], p[n - 1][0] - p[0][0]), at = [[-0.62, 8.42], [0, 8.98], [0.62, 8.42]];
    p.forEach(([x, z], i) => this.edges.push([x, z, x, z, 0.14, 'wood', y[i], y[i] + 8.7]));
    p.forEach(([x, z], i) => this.into(x, z, fine => {
      frame(x, y[i], z, a); skin(WOOD, [0.72, 0.56, 0.42]); bar([0, -0.6, 0], [0, 8.7, 0], 0.145, 0.095, fine ? 10 : 5, fine); skin(WOOD, [0.75, 0.6, 0.46]); box(-0.75, 8.2, 0.09, 0.75, 8.32, 0.18);
      if (fine) { for (const [u, h] of at) { skin(PAINT, [0.32, 0.14, 0.08], 0.5); bar([u, h - 0.14, u ? 0.13 : 0], [u, h + 0.02, u ? 0.13 : 0], 0.045, 0.03, 8); } skin(PAINT, [0.8, 0.65, 0.1], 1); box(-0.08, 1.9, 0.13, 0.08, 2.05, 0.14); }
      if (i === n - 1) return;
      const l = Math.hypot(p[i + 1][0] - x, p[i + 1][1] - z), d = y[i + 1] - y[i], S = fine ? 12 : 6; skin(PAINT, [0.10, 0.10, 0.105], 1.2);
      for (const [u, h] of at) for (let k = 0; k < S; k++) { const w = f => [u, h + d * f - 4 * 0.85 * f * (1 - f), l * f]; bar(w(k / S), w((k + 1) / S), fine ? 0.008 : 0.014, undefined, 3, false); }
    }));
  }

  // two masts and a cloth banner over the start, the line on the road
  gantry([left, right]) {
    const C = this.course, T = { ...C.at(0) }, mid = new THREE.Vector3(); C.point(0, 0, 0, mid); const l = left, r = right;
    for (const side of [-l, r]) {
      const { x, z } = C.point(0, side, 0, _v);
      this.edges.push([x, z, x, z, 0.11, 'wood', mid.y - 0.6, mid.y + 7]);
    }
    this.into(mid.x, mid.z, fine => {
      frame(mid.x, mid.y, mid.z, Math.atan2(-T.tz, -T.tx));                // read by those who arrive; their right is the road's right
      for (const x of [-r, l]) {
        skin(WOOD, [1.15, 0.98, 0.78]); bar([x, -0.6, 0], [x, 7.0, 0], 0.11, 0.085, fine ? 12 : 5, true);
        for (let i = 0; i < 4; i++) { skin(PAINT, i % 2 ? white : red, 1.2); bar([x, 0.55 + i * 0.4, 0], [x, 0.95 + i * 0.4, 0], 0.112 - i * 0.0014, 0.1105 - i * 0.0014, fine ? 12 : 5, false); }
        const o = Math.sign(x); skin(PAINT, [0.5, 0.42, 0.28], 1.6); for (const z of [-2.4, 2.4]) bar([x, 6.6, 0], [x + o * 1.3, 0, z], 0.011, 0.011, fine ? 5 : 3, false);
        skin(PAINT, [0.8, 0.55, 0.1], 0.5, 0.5); bar([x, 7.0, 0], [x, 7.12, 0], 0.07, 0.03, 8);
      }
      const W = 9.2, H = 0.9, c = (l - r) / 2, sag = q => -0.16 * (1 - (2 * q - 1) ** 2), x0 = c - W / 2, y0 = 6.05;
      skin(PAINT, [0.45, 0.38, 0.26], 1.6);
      for (const [dy, e] of [[0, 0], [-H, 0.05]]) for (const [px, side] of [[-r, 0], [l, 1]]) bar([px, y0 + dy + 0.18 - e, 0], [x0 + side * W, y0 + dy, 0], 0.012, 0.012, 4, false);
      // read the same from both sides: behind the left half of the front hangs the right half of the back
      const cell = half => [0, half * 200 + 1, 1024, 198];
      for (const half of [0, 1]) sheet(fine ? 26 : 8, fine ? 6 : 2, (u, v) => { const q = (u + half) / 2; return [x0 + q * W, y0 + sag(q) - v * H, Math.sin(q * 23) * 0.025 + Math.sin(q * 9 + v * 2) * 0.05 * v, 0.10 + 0.25 * v * Math.sin(q * Math.PI)]; }, CLOTH, cell(half), cell(1 - half));
    });
    // chequered line
    this.into(mid.x, mid.z, () => { frame(0, 0, 0, Math.PI / 2); const N = 14, w = C.at(0).half - 0.12; for (let i = 0; i < N; i++) for (let j = 0; j < 2; j++) { skin(PAINT, (i + j) % 2 ? [0.03, 0.03, 0.032] : [0.8, 0.8, 0.78], 1.5);
      const p = [[i, j], [i + 1, j], [i + 1, j + 1], [i, j + 1]].map(([a, b]) => { C.point((b - 1) * 0.42, (a / N * 2 - 1) * w, 0.016, _v); return M.vertex(_v.x, _v.y, _v.z, 0, 1, 0, a * 0.3, b * 0.4, 0); }); M.tri(p[0], p[1], p[2]); M.tri(p[0], p[2], p[3]); } });

  }
}

// ---- surfaces ---------------------------------------------------------------------------------------------------------
async function layers(file, srgb, aniso) {
  const b = await createImageBitmap(await fetchPicture(BASE + file), { colorSpaceConversion: 'none' });
  const n = b.width, c = new OffscreenCanvas(n, b.height), g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(b, 0, 0); b.close();
  const t = new THREE.DataArrayTexture(new Uint8Array(g.getImageData(0, 0, n, c.height).data.buffer), n, n, c.height / n);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true; t.anisotropy = aniso; t.needsUpdate = true; t.onUpdate = () => { t.image.data = null; t.onUpdate = null; };       // the graphics card has it now
  return t;
}

function material(tSkin, tRelief, uWind) {
  const m = new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: 1, metalness: 1, envMapIntensity: 1 });
  m.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, { tSkin: { value: tSkin }, tRelief: { value: tRelief }, uWind });
    sh.vertexShader = 'attribute vec2 aUv; attribute vec4 aTint; attribute vec4 aSkin; varying vec2 vSkinUv; varying vec3 vTint; flat varying vec3 vSkin; uniform float uWind;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      vSkinUv = aUv; vTint = aTint.rgb * aTint.rgb * ( 0.2 + 0.8 * aTint.rgb ); vSkin = vec3( aSkin.x, aSkin.y / 128.0, aSkin.z / 255.0 );
      if ( aSkin.w > 0.0 ) { float w = aSkin.w / 255.0, q = dot( position, vec3( 1.9, 0.9, 1.6 ) );      // cloth in a light wind, in gusts
        float gust = 0.55 + 0.45 * sin( uWind * 0.7 + position.x * 0.05 );
        transformed += normal * w * gust * 0.26 * ( sin( uWind * 5.3 - q * 2.1 ) + 0.5 * sin( uWind * 8.9 - q * 3.7 ) ) * ( normal.x + normal.z > 0.0 ? 1.0 : -1.0 );
        transformed.y += w * 0.05 * sin( uWind * 4.1 - q ); }`);
    sh.fragmentShader = 'varying vec2 vSkinUv; varying vec3 vTint; flat varying vec3 vSkin; uniform sampler2DArray tSkin; uniform sampler2DArray tRelief;\n' + sh.fragmentShader
      .replace('#include <color_fragment>', `vec4 relief = texture( tRelief, vec3( vSkinUv, vSkin.x ) );
        vec3 base = texture( tSkin, vec3( vSkinUv, vSkin.x ) ).rgb;
        if ( vSkin.x < 0.5 ) {
          // Rolled zinc has fine mottling but a nearly continuous reflection.
          base = mix( vec3( 0.51, 0.54, 0.57 ), base, 0.28 );
          relief.rg = mix( vec2( 0.5 ), relief.rg, 0.23 );
          relief.b = 0.38 + 0.24 * relief.b;
        }
        diffuseColor.rgb *= base * vTint;`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = clamp( relief.b * vSkin.y, 0.08, 1.0 );')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vSkin.z;')
      .replace('#include <normal_fragment_maps>', `{ vec3 q0 = dFdx( - vViewPosition ), q1 = dFdy( - vViewPosition ); vec2 u0 = dFdx( vSkinUv ), u1 = dFdy( vSkinUv );
        vec3 T = cross( q1, normal ) * u0.x + cross( normal, q0 ) * u1.x, B = cross( q1, normal ) * u0.y + cross( normal, q0 ) * u1.y; float k = max( dot( T, T ), dot( B, B ) );
        vec2 b = ( relief.rg * 2.0 - 1.0 ) * vec2( 1.0, - 1.0 ) * faceDirection; if ( k > 0.0 ) normal = normalize( normal + ( T * b.x + B * b.y ) * inversesqrt( k ) ); }`);
  };
  return courseLit(m, { key: 'roadside' });
}

export async function build({ renderer, course, lite, progress = () => {} }) {
  const tail = lite ? '-s' : '', aniso = lite ? 2 : 8;
  const [plan, tSkin, tRelief] = await Promise.all([fetch(BASE + 'roadside.json').then(r => { if (!r.ok) throw new Error(`roadside.json: ${r.status}`); return r.json(); }), layers(`skin${tail}.webp`, true, aniso), layers(`relief${tail}.webp`, false, lite ? 1 : 4)]);
  progress(0.5);
  const yard = new Yard(course, !lite, lite ? 128 : 64), { rails, fences, lines, gantry, post, ...things } = plan, p = {};
  for (const r of rails) yard.rail(r);
  for (const f of fences) yard.fence(f);
  for (const l of lines) yard.line(l);
  delete things.flagpole;
  yard.gantry(gantry);
  for (const [s, side, lateral, rail] of post) {
    course.point(s, side * lateral, -0.05, _v); course.at(s, p);
    const { x, z } = _v, y = rail ? _v.y : yard.ground(x, z), a = Math.atan2(-p.tz, -p.tx);
    yard.into(x, z, fine => { frame(x, y, z, a, rnd(-0.02, 0.02), rnd(-0.02, 0.02)); THINGS.post([side, rail], fine); }, true, true, { x, z, kind: 'post' });
  }
  for (const [kind, list] of Object.entries(things)) for (const [x, z, a, ...more] of list) {
    let y = yard.ground(x, z) - (kind === 'rock' ? 0.02 : 0.01);
    if (kind === 'logs') { const c = Math.cos(a), s = Math.sin(a); for (const [u, v] of [[-2.4, -0.95], [2.4, -0.95], [-2.4, 0.95], [2.4, 0.95]]) y = Math.min(y, yard.ground(x + c * u - s * v, z + s * u + c * v) + 0.02); }     // the lowest corner lies on the ground
    if (kind === 'barrier') { const g = u => yard.ground(x + u * Math.sin(a), z - u * Math.cos(a)), g0 = g(-0.8), g1 = g(0.8); y = (g0 + g1) / 2; more.push(Math.max(-0.7, g0 - y), Math.min(0.7, g1 - y)); }
    const lean = kind === 'snowpole' ? more : [rnd(-0.012, 0.012), rnd(-0.012, 0.012)];
    if (kind === 'logs') {
      const dx = Math.cos(a) * 1.65, dz = Math.sin(a) * 1.65;
      yard.edges.push([x - dx, z - dz, x + dx, z + dz, 0.95, 'wood', y, y + 1.4]);
    } else if (kind === 'bench') {
      const dx = Math.sin(a) * 0.68, dz = -Math.cos(a) * 0.68;
      yard.edges.push([x - dx, z - dz, x + dx, z + dz, 0.24, 'wood', y, y + 0.89]);
    } else if (kind === 'rock' && more[0] > 0.45) yard.edges.push([x, z, x, z, more[0] * 0.5, 'stone', y, y + more[0] * 0.55]);
    else if (kind === 'stone') yard.edges.push([x, z, x, z, 0.11, 'stone', y, y + 0.58]);
    else if (kind === 'cross') yard.edges.push([x, z, x, z, 0.08, 'wood', y, y + 3.28]);
    else if (kind === 'marshal') yard.edges.push([x, z, x, z, 0.05, 'wood', y, y + 1.7]);
    yard.into(x, z, fine => { frame(x, y, z, a, ...(['bale', 'hay', 'rock', 'logs', 'barrier'].includes(kind) ? [] : lean)); THINGS[kind](more, fine); }, kind !== 'rock' || more[0] > 0.3, !lite || kind === 'sign' || kind === 'hike',
      ['sign', 'chevron', 'hike', 'snowpole', 'barrier', 'hay', 'bale'].includes(kind) ? { x, z, a, kind } : null);
  }
  course.props = yard.props;
  course.roadEdges = yard.edges;
  const wreckage = new Wreckage(course, yard.rails);
  progress(0.9);
  const group = new THREE.Group(), uWind = { value: 0 }, mat = material(tSkin, tRelief, uWind), cells = [];
  const NEAR = lite ? 60 : 100, FAR = lite ? 330 : 800, CAST = lite ? 56 : 90;
  for (const pair of yard.cells.values()) {
    const m = pair.map(q => { if (!q.m) return null; const o = new THREE.Mesh(q.geometry(), mat); o.receiveShadow = true; o.visible = false; o.matrixAutoUpdate = false; group.add(o); return o; }), s = (m[0] || m[1]).geometry.boundingSphere;
    cells.push({ near: m[0], far: m[1], x: s.center.x, y: s.center.y, z: s.center.z, r: s.radius });
  }
  renderer.initTexture(tSkin); renderer.initTexture(tRelief);
  return { group,
    update({ camera, game }, dt) {
      if (game?.solids) wreckage.update(game);
      uWind.value = (uWind.value + dt) % 1000;
      const e = camera.position;
      for (const c of cells) {
        const d = Math.hypot(e.x - c.x, e.y - c.y, e.z - c.z) - c.r, near = d < NEAR;
        if (c.near) { c.near.visible = near; c.near.castShadow = d < CAST; }
        if (c.far) c.far.visible = !near && d < FAR;
      }
    },
    dispose() { for (const o of group.children) o.geometry.dispose(); mat.dispose(); tSkin.dispose(); tRelief.dispose(); } };
}
