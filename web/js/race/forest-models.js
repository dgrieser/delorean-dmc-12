// The trees themselves: trunks, limbs and photographed branches (tools/course/forest_cards.py), put together
// anew on every start. Each kind comes in three levels of detail, made of the same pictures:
//   0  every branch as a bent card with twigs hanging from it
//   1  about a third of the branches, wider
//   2  whole pieces of the crown on one card; this one only casts the shadow of a tree
// Height and crown radius of each kind are the ones tools/course/forest.py counts with (SHAPE).
import * as THREE from 'three';

export const EDGE = 0, MIDDLE = 1, TALL = 2, SAPLING = 3, BEECH = 4, BEECH_TALL = 5, MAPLE = 6, HAZEL = 7;
//                     metres tall, crown radius per metre, foot of the crown, atlas
export const KINDS = [
  { h: 24, r: 0.155, foot: 0.03, atlas: 'conifer' }, { h: 25, r: 0.125, foot: 0.17, atlas: 'conifer' }, { h: 26, r: 0.105, foot: 0.40, atlas: 'conifer' }, { h: 3.2, r: 0.24, foot: 0.02, atlas: 'conifer' },
  { h: 20, r: 0.27, foot: 0.12, atlas: 'broad' }, { h: 22, r: 0.185, foot: 0.26, atlas: 'broad' }, { h: 19, r: 0.22, foot: 0.22, atlas: 'broad' }, { h: 2.6, r: 0.55, foot: 0.0, atlas: 'broad' },
];

const { sin, cos, PI, min, max, abs, hypot, sqrt, floor } = Math, TAU = PI * 2;
const clamp = (v, a = 0, b = 1) => min(b, max(a, v)), mix = (a, b, t) => a + (b - a) * t, smooth = (a, b, v) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };
function random(seed) { let s = seed * 7919 + 17; const f = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; }; for (let i = 0; i < 5; i++) f();
  f.in = (a, b) => a + (b - a) * f(); f.about = (m, d) => m + d * (f() + f() + f() - 1.5) * 1.1; f.pick = a => a[floor(f() * a.length)]; return f; }

const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k], sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = a => { const l = hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

// Collects triangles. Every vertex knows: which way its card faces and where the picture's u axis runs, the
// direction the crown faces there (soft), how much light reaches it inside the crown (open), how far wind
// moves it (flex) and whether light shines through (leaf).
class Shape {
  constructor(rects) { this.rects = rects; this.p = []; this.uv = []; this.n = []; this.t = []; this.s = []; this.i = []; }
  vertex(p, uv, n, t, leaf, soft, open, flex) {
    this.p.push(...p); this.uv.push(...uv); this.n.push(...n, leaf); this.t.push(...t, flex); this.s.push(...soft, open); return this.p.length / 3 - 1;
  }
  tri(a, b, c) { this.i.push(a, b, c); }
  geometry() {
    const g = new THREE.BufferGeometry(), i8 = a => new THREE.BufferAttribute(Int8Array.from(a, v => Math.round(clamp(v, -1, 1) * 127)), 4, true);
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(Uint16Array.from(this.uv, v => Math.round(clamp(v) * 65535)), 2, true));
    g.setAttribute('aFace', i8(this.n)); g.setAttribute('aAlong', i8(this.t)); g.setAttribute('aSoft', i8(this.s));
    g.setIndex(this.p.length / 3 > 65535 ? new THREE.Uint32BufferAttribute(this.i, 1) : new THREE.Uint16BufferAttribute(this.i, 1));
    return g;
  }

  /**
   * A picture bent along a line. path: points from its left to its right edge; side: direction from the line
   * to the picture's upper edge at each point; up, down: metres covered above and below the line; fold: how far
   * the edges hang below the line (needs a row of vertices on the line).
   */
  strip(card, path, side, up, down, { fold = 0, leaf = 1, light, flex = [0, 1], mirror = false }) {
    const [u0, v0, du, dv] = this.rects[card], n = path.length, rows = fold ? 3 : 2, base = this.p.length / 3, v1 = up / (up + down);
    for (let k = 0; k < n; k++) {
      const along = unit(sub(path[min(n - 1, k + 1)], path[max(0, k - 1)])), s = unit(add(side, along, -dot(side, along))), nor = unit(cross(along, s));
      const a = k / (n - 1), u = u0 + du * a, f = mix(flex[0], flex[1], a * a);
      for (let r = 0; r < rows; r++) {
        const q = rows === 2 ? (r ? -down : up) : [up, 0, -down][r], b = rows === 2 ? r : [0, v1, 1][r];
        let p = add(path[k], s, q), m = nor;
        if (fold && r !== 1) { p = [p[0], p[1] - fold * abs(q), p[2]]; m = unit(add(nor, s, (r ? -1 : 1) * fold * sign(nor[1]))); }
        const [soft, open] = light(p); this.vertex(p, [u, v0 + dv * (mirror ? 1 - b : b)], m, along, leaf, soft, open, f);
      }
      if (k) for (let r = 0; r < rows - 1; r++) { const a0 = base + (k - 1) * rows + r, a1 = a0 + 1, b0 = a0 + rows, b1 = b0 + 1; this.tri(a0, a1, b0); this.tri(b0, a1, b1); }
    }
  }

  // Bark round a bent line; coordinates see plantPlace() in forest-shade.js. rough: the second bark of the atlas
  tube(rough, path, radius, sides, { light, flex = [0, 0], roots = 0 }) {
    const n = path.length, wraps = max(1, Math.round(radius[0] * TAU / 1.4)); let run = 0;
    for (let k = 0; k < n; k++) {
      const along = unit(sub(path[min(n - 1, k + 1)], path[max(0, k - 1)])), x = unit(abs(along[1]) > 0.9 ? cross(along, [0, 0, 1]) : cross(along, [0, 1, 0])), z = cross(along, x), base = this.p.length / 3, f = mix(flex[0], flex[1], k / (n - 1));
      if (k) run += hypot(...sub(path[k], path[k - 1]));
      for (let j = 0; j <= sides; j++) {
        const a = j / sides * TAU, m = add([x[0] * cos(a), x[1] * cos(a), x[2] * cos(a)], z, sin(a)), p = add(path[k], m, radius[k] * (1 + roots * cos(a * 5 + radius[0] * 40) * Math.exp(-max(0, path[k][1]) * 1.1) + roots * 0.25 * cos(a * 2 + k * 1.7))), [soft, open] = light(p);
        this.vertex(p, [j / sides * wraps * 2 / 16, run / 64], m, along, rough ? -1 : -0.5, [mix(m[0], soft[0], 0.15), mix(m[1], soft[1], 0.15), mix(m[2], soft[2], 0.15)], open, f);
        if (k && j) { const c = base + j, d = c - sides - 1; this.tri(d - 1, c - 1, d); this.tri(d, c - 1, c); }
      }
    }
  }
}
const sign = v => (v < 0 ? -1 : 1);

// --- spruce -----------------------------------------------------------------------------------------------
// Branches in whorls, long below, short above; upright at the top, hanging with raised tips at the bottom.
function spruce(rects, level, { h, r, foot, seed, fine, dense, bare = 0, sapling = false }) {
  const S = new Shape(rects), rnd = random(seed), R = r * h, y0 = foot * h, tip = sapling ? 0.62 : 2.0, crown = h - y0;
  const lean = [rnd.about(0, 0.012), rnd.about(0, 0.012)], axis = y => [lean[0] * y * y / h + 0.0035 * h * sin(y / h * 5 + seed), y, lean[1] * y * y / h];
  const reach = y => { const t = clamp((y - y0) / crown); return R * (Math.pow(1 - t, 0.80) * 0.97 + 0.02) * (0.80 + 0.20 * smooth(0, 0.10, t)); };
  const light = p => { const a = axis(p[1]), x = p[0] - a[0], z = p[2] - a[2], d = hypot(x, z), l = max(0.3, reach(p[1])), k = clamp(d / l);
    return [unit([x / l * 1.05, 0.34 + 0.35 * (1 - k), z / l * 1.05]), mix(0.16, 1, smooth(0.05, 0.92, k)) * mix(0.72, 1, smooth(0, 0.16, (p[1] - y0) / crown + 0.03))]; };
  const bark = p => [unit([p[0], 0.2, p[2]]), mix(1, 0.4, smooth(y0 * 0.7, y0 + 1.5, p[1]))];

  // trunk: flares at the root
  const g = sapling ? 0.030 : 0.0135 * h * (foot > 0.3 ? 0.84 : 1), rings = [6, 3, 1][level] + 1, P = [], Q = [];
  for (let k = 0; k <= rings; k++) { const t = k / rings, y = mix(sapling ? 0 : -0.4, h * 0.93, Math.pow(t, 1.5)); P.push(axis(y)); Q.push(g * (1 - clamp(y / h) * 0.93) * (1 + 0.55 * Math.exp(-max(0, y + 0.1) * 2.4))); }
  S.tube(false, P, Q, sapling ? 4 : [9, 5, 3][level], { light: bark, flex: [0, 0.10], roots: level || sapling ? 0 : 0.16 });

  // dead lower branches of trees that grew up in the shade of others
  if (bare && level < 2) for (let y = max(1.6, y0 * 0.25); y < y0 + 1; y += rnd.in(0.22, 0.5) * (level ? 2.4 : 1)) {
    const a = rnd() * TAU, l = rnd.in(0.8, 2.4), d = [cos(a), rnd.in(-0.35, 0.02), sin(a)], o = axis(y);
    S.strip('dead0', [o, add(add(o, d, l * 0.5), [0, 0.03, 0]), add(o, d, l)], [-sin(a), rnd.in(-0.6, 0.6), cos(a)], l * 0.14, l * 0.14, { leaf: 0, light: p => [light(p)[0], 0.45], flex: [0, 0.12] });
  }

  const tall = h - tip * 0.96;
  if (level < 2) {
    const step = sapling ? [0.17, 0.30][level] : [0.37 / fine, 0.56 / dense][level], wide = [0.92 + 0.22 * (1 - fine), 1.18 / sqrt(dense)][level], arms = sapling ? [6, 5][level] : [6, 5][level];
    let turn = rnd() * TAU;
    for (let y = y0 + (sapling ? 0.10 : 0.35); y < tall; y += step * mix(1.1, 0.72, clamp((y - y0) / crown)) * rnd.in(0.85, 1.15)) {
      const t = (y - y0) / crown; turn += 2.4;
      for (let b = 0; b < arms; b++) {
        const a = turn + (b + rnd.in(-0.32, 0.32)) * TAU / arms, L = reach(y) * rnd.in(0.74, 1.13) * (rnd() < 0.07 ? 0.55 : 1) + (sapling ? 0.10 : 0.25), o = axis(y + rnd.in(-0.16, 0.16) * (sapling ? 0.4 : 1));
        const rise = mix(-0.36, 0.62, Math.pow(t, 0.9)) + rnd.in(-0.09, 0.09), sag = mix(0.34, 0.05, t), d = [cos(a), 0, sin(a)], side = [-sin(a), rnd.about(0, 0.16), cos(a)], n = level || L < 1.3 ? 3 : 4, path = [];
        for (let k = 0; k < n; k++) { const x = k / (n - 1); path.push(add(add(o, d, L * x), [0, 1, 0], L * (rise * x - sag * sin(x * PI) * 0.55 + (0.20 + sag * 0.35) * x * x * x))); }
        const small = L < (sapling ? 9 : 1.75), w = (small ? L * 0.30 : L * 0.27) * wide, flex = [0.02, sapling ? 0.35 : 0.5 + 0.2 * L / R];
        S.strip(small ? rnd.pick(['small0', 'small1']) : rnd.pick(['top0', 'top1', 'top2']), path, side, w, w, { fold: level ? 0 : mix(0.42, 0.15, t), light, flex, mirror: rnd() < 0.5 });
        // twigs that hang from the branch like a curtain; on short branches a second spray across
        const q = level ? [path[0], path[1], path[2]] : path;
        if (!small && (level === 0 || b % 2 === 0)) S.strip(rnd.pick(['hang0', 'hang1']), q, [rnd.about(0, 0.12), 1, rnd.about(0, 0.12)], L * 0.094 * wide, L * 0.406 * wide * mix(1, 0.7, t), { light: p => { const v = light(p); return [v[0], v[1] * 0.88]; }, flex });
        else if (small && level === 0 && !sapling && b % 2) S.strip('small1', [path[0], path[n - 1]], [0, 1, 0], w * 0.7, w * 1.1, { light, flex });
      }
    }
  } else {
    // pieces of crown on upright cards, a few branches flat between them for the view from above and below
    const step = sapling ? 0.42 : 1.15; let turn = rnd() * TAU;
    for (let y = y0 + (sapling ? 0.05 : 0.1); y < tall; y += step * mix(1.1, 0.75, (y - y0) / crown)) {
      const t = (y - y0) / crown, arms = t > 0.6 ? 3 : 4; turn += 1.1;
      for (let b = 0; b < arms; b++) {
        const a = turn + b * TAU / arms + rnd.in(-0.3, 0.3), L = reach(y) * rnd.in(0.9, 1.15) + (sapling ? 0.08 : 0.2), o = axis(y), d = [cos(a), 0, sin(a)], rise = mix(-0.22, 0.45, t), H = sapling ? 0.62 : 1.9 * mix(1.0, 0.8, t);
        S.strip('clump', [add(o, d, 0.02 * L), add(add(o, d, L), [0, L * rise, 0])], [0, 1, 0], H * 0.62, H * 0.38, { light, flex: [0, 0.4] });
      }
      for (let b = 0; b < 3; b++) { const a = turn + 0.5 + b * TAU / 3, L = reach(y) * 1.05, o = axis(y), w = L * 0.42;
        S.strip(b ? 'top2' : 'top0', [o, add(o, [cos(a) * L, L * mix(-0.25, 0.4, t), sin(a) * L])], [-sin(a), 0, cos(a)], w, w, { light, flex: [0, 0.4] }); }
    }
  }
  // the top: two or three crossed pictures of a leader with its last whorls
  const o = axis(h - tip), w = tip * 0.25, n = [3, 2, 2][level];
  for (let k = 0; k < n; k++) { const a = k * PI / n + seed;
    S.strip(k % 2 ? 'lead1' : 'lead0', [add(o, [cos(a), 0, sin(a)], -w), add(o, [cos(a), 0, sin(a)], w)], [0, 1, 0], tip, 0, { light: p => [unit([p[0] - o[0], 0.35, p[2] - o[2]]), 0.95], flex: [0.10, 0.10] }); }
  return S.geometry();
}

// --- beech, maple, bushes ------------------------------------------------------------------------------------
// A trunk that divides; leaves in clouds round the ends of the limbs, laid out towards the light.
function broadleaf(rects, level, { h, r, foot, seed, fine, dense, cards, rough = false, clouds, leaf, bush = false }) {
  const S = new Shape(rects), rnd = random(seed), R = r * h, y0 = foot * h, mid = mix(y0, h, 0.52), half = (h - y0) * 0.5;
  // clouds sit on an egg-shaped shell and inside it
  const C = [];
  for (let k = 0; k < clouds; k++) {
    // no crown is a ball: one side reaches further, boughs of all sizes stand apart, some hang low
    const t = (k + 0.5) / clouds, el = bush ? mix(0.15, 1, sqrt(t)) : mix(-0.80, 1, Math.pow(t, 0.95)), a = k * 2.39996 + rnd.in(-0.4, 0.4), c = sqrt(max(0, 1 - el * el)), lop = bush ? 1 : 1 + 0.16 * sin(a + seed) + 0.12 * sin(2 * a + seed * 3), q = (k % 5 === 4 ? 0.40 : bush ? rnd.in(0.64, 0.82) : rnd.in(0.58, 0.95)) * lop;
    const size = (bush ? 0.42 : 0.36) * R * (bush ? rnd.in(0.82, 1.22) : rnd.in(0.66, 1.30)) * (el > 0.8 ? 0.85 : 1) + (bush ? 0.05 : 0.35);
    C.push({ p: [cos(a) * c * R * q, (bush ? h * 0.42 : mid) + el * (bush ? h * 0.36 : half) * q * 1.06, sin(a) * c * R * q], s: size });
  }
  const light = p => {
    let best = 1e9, c = C[0]; for (const e of C) { const d = hypot(...sub(p, e.p)) / e.s; if (d < best) { best = d; c = e; } }
    const own = unit(add(sub(p, c.p), [0, 0.25 * c.s, 0])), e = [p[0] / R, (p[1] - (bush ? h * 0.3 : mid)) / (bush ? h * 0.6 : half), p[2] / R], shell = clamp(hypot(...e));
    return [unit(add(add([0, 0.15, 0], own, 0.75), unit(e), 0.75)), clamp(mix(0.14, 1, smooth(0.30, 1.0, shell)) * mix(0.55, 1, smooth(0.2, 1.0, best)) * mix(0.75, 1, smooth(-0.9, 0.3, e[1])), 0.1, 1)];
  };
  const wood = p => [unit([p[0], 0.2, p[2]]), mix(1, 0.4, smooth(y0 * 0.8, y0 + 2, p[1]))];

  // trunk and limbs
  if (!bush) {
    // the trunk runs on into the crown and thins out as limbs leave it
    const g = 0.0155 * h, lean = y => [0.018 * h * sin(y / h * 4 + seed) - 0.018 * h * sin(seed), y, 0.016 * h * (cos(y / h * 3.3 + seed * 2) - cos(seed * 2))], P = [], Q = [], n = [9, 5, 3][level], end = h * 0.84;
    const thick = y => g * (y < y0 ? 1 - 0.18 * max(0, y) / y0 : 0.82 * Math.pow(1 - clamp((y - y0) / (h * 0.90 - y0)), 0.8)) * (1 + 0.5 * Math.exp(-max(0, y + 0.1) * 2.2));
    for (let k = 0; k <= n; k++) { const y = mix(-0.4, end, Math.pow(k / n, 1.15)); P.push(lean(y)); Q.push(max(0.02, thick(y))); }
    S.tube(rough, P, Q, [10, 6, 4][level], { light: wood, flex: [0, 0.03], roots: level ? 0 : 0.20 });
    if (level < 2) C.forEach((c, k) => {
      if (level && k % 2) return;
      const out = hypot(c.p[0], c.p[2]), y = clamp(c.p[1] - out * rnd.in(0.55, 0.95) - 0.05 * h, y0 * 0.92, end * 0.93), o = lean(y), d = sub(c.p, o), r = min(thick(y) * 0.72, 0.012 * hypot(...d) + 0.025);
      const bow = rnd.in(0.04, 0.16) * hypot(...d), side = [-d[2] * rnd.in(-0.1, 0.1), 0, d[0] * rnd.in(-0.1, 0.1)];
      S.tube(rough, [o, add(add(add(o, d, 0.45), [0, -bow, 0]), side), add(add(o, d, 0.8), [0, -bow * 0.7, 0]), add(c.p, d, 0.05)].filter((_, i) => !level || i !== 2), [r, r * 0.62, r * 0.36, r * 0.12].filter((_, i) => !level || i !== 2), level ? 3 : 5, { light: wood, flex: [0.02, 0.2] });
    });
  } else if (level < 2) for (let k = 0; k < (level ? 4 : 9); k++) { const c = C[k % C.length], o = [rnd.about(0, 0.10), -0.05, rnd.about(0, 0.10)]; S.tube(rough, [o, add(o, sub(c.p, o), 0.55), c.p], [0.022, 0.015, 0.005], 3, { light: wood, flex: [0, 0.3] }); }

  const N = level === 2 ? clouds * (bush ? 1.5 : 2.3) : cards * [fine, 0.36 * dense][level], L = leaf * [1 + 0.35 * (1 - fine), 1.12, bush ? 1.5 : 2.6][level];
  for (let k = 0; k < N; k++) {
    const c = C[k % C.length], q = level === 2 ? rnd.in(0.1, 0.5) : sqrt(rnd.in(0.10, 1)), z = rnd.in(-0.72, 1), a = rnd() * TAU, w = sqrt(max(0, 1 - z * z)), dir = [cos(a) * w, z, sin(a) * w];
    const p = [c.p[0] + dir[0] * c.s * q * 1.05, c.p[1] + dir[1] * c.s * q * 0.82, c.p[2] + dir[2] * c.s * q * 1.05], away = unit(add(dir, unit([p[0], (p[1] - mid) * 0.5, p[2]]), 0.8));
    if (level === 2 || level === 1 && !bush && k % 3) {
      // whole boughs on one card, facing outwards
      const sd = unit(cross([0, 1, 0], away[1] > 0.95 ? [1, 0, 0] : away)), l = (level === 2 ? L : leaf * 1.35) * rnd.in(0.8, 1.2), v = cross(away, sd), w = level === 2 ? rnd.in(-0.4, 0.4) : rnd.in(-1.3, 1.3), run = unit(add([sd[0] * cos(w), sd[1] * cos(w), sd[2] * cos(w)], v, sin(w))), up = unit(cross(run, away));
      S.strip('clump', [add(p, run, -l / 2), add(p, run, l / 2)], up, l * 0.27, l * 0.27, { light, flex: [0.25, 0.25] }); continue;
    }
    // twigs reach outwards and hang a little; the leaves lie flat to the sky
    const along = unit([away[0] + rnd.in(-0.5, 0.5), away[1] * 0.55 + rnd.in(-0.35, 0.20), away[2] + rnd.in(-0.5, 0.5)]), l = L * rnd.in(0.78, 1.18), side = unit(cross(along, unit([rnd.in(-0.95, 0.95), 1, rnd.in(-0.95, 0.95)])));
    const s = add(p, along, -l * 0.45), e = add(add(s, along, l), [0, -l * rnd.in(0.05, 0.22), 0]), m = add(add(s, along, l * 0.5), [0, l * 0.03, 0]);
    S.strip(rnd.pick(BRANCHES[leafOf(seed)]), level ? [s, e] : [s, m, e], side, l * 0.25, l * 0.25, { light, flex: [0.25, 0.8], mirror: rnd() < 0.5 });
  }
  return S.geometry();
}
const BRANCHES = [['beech0', 'beech1', 'beech2'], ['maple0', 'maple0', 'maple1'], ['hazel0', 'hazel0', 'beech1']], leafOf = seed => (seed === 7 ? 1 : seed === 8 ? 2 : 0);

/**
 * Geometry of a kind at a level of detail (0 near .. 2 far); rects: where each picture lies in the atlas.
 * fine, dense: share of the branches at level 0 (phones: fewer) and more or fewer than usual at level 1.
 */
export function model(kind, level, rects, { fine = 1, dense = 1 } = {}) {
  const K = KINDS[kind], o = { h: K.h, r: K.r, foot: K.foot, seed: kind + 1, fine, dense };
  if (kind <= SAPLING) return spruce(rects, level, { ...o, bare: kind === TALL || kind === MIDDLE, sapling: kind === SAPLING });
  return broadleaf(rects, level, { ...o, ...[{ clouds: 26, cards: 900, leaf: 2.0 }, { clouds: 21, cards: 680, leaf: 2.0 }, { clouds: 20, cards: 680, leaf: 2.1, rough: true }, { clouds: 9, cards: 140, leaf: 0.95, bush: true }][kind - BEECH] });
}
