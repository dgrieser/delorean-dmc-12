// Windscreen wipers: hardware, motion and the washer.
//
// Everything works in the windscreen's own flat coordinates: `lat` = metres to the car's left,
// `s` = metres up the slope from the foot of the glass, `h` = height of the glass over that plane.
// The rain (rain.js) uses the same coordinates, so the blades clear exactly the arcs they sweep.
import * as THREE from 'three';
import { enhance } from './materials.js';

const DEG = Math.PI / 180;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

// ---------------------------------------------------------------------------------------------
// The outer surface of the windscreen, sampled from the car's own glass mesh.
export class Windscreen {
  constructor(ws, body) {
    const l = Math.hypot(ws.nx, ws.nz);
    Object.assign(this, { ws, nx: ws.nx / l, ny: ws.nz / l, ox: ws.bx, oy: ws.bz });
    this.NX = 97; this.NY = 61;
    this.min = [-0.80, -0.06]; this.size = [1.60, 0.96];
    this.h = new Float32Array(this.NX * this.NY).fill(NaN);
    this.mask = new Uint8Array(this.NX * this.NY);
    this.top = 0.8;
    this.sample(body);
  }

  // three.js body frame <-> glass plane
  toPlane(p, out = {}) {
    const x = p.x - this.ox, y = p.y - this.oy;
    out.lat = -p.z; out.s = -x * this.ny + y * this.nx; out.h = x * this.nx + y * this.ny;
    return out;
  }
  fromPlane(lat, s, h, out = new THREE.Vector3()) {
    return out.set(this.ox - s * this.ny + h * this.nx, this.oy + s * this.nx + h * this.ny, -lat);
  }

  // rasterise the glass triangles into a height grid
  sample(body) {
    const { NX, NY, h, mask, min, size } = this, inv = new THREE.Matrix4(), M = new THREE.Matrix4();
    body.updateWorldMatrix(true, true);
    inv.copy(body.matrixWorld).invert();
    const v = [0, 1, 2].map(() => new THREE.Vector3()), q = [{}, {}, {}];
    let found = false, top = 0;
    body.traverse(o => {
      if (!o.isMesh || !/WindowFront|glass_windshield/.test(o.name)) return;
      M.multiplyMatrices(inv, o.matrixWorld);
      const P = o.geometry.attributes.position, I = o.geometry.index;
      for (let i = 0; i < I.count; i += 3) {
        for (let k = 0; k < 3; k++) v[k].fromBufferAttribute(P, I.getX(i + k)).applyMatrix4(M);
        if (Math.min(v[0].x, v[1].x, v[2].x) < -0.2) continue;             // rear quarters share the mesh
        const g = q.map((c, k) => { this.toPlane(v[k], c); top = Math.max(top, c.s);
          return [(c.lat - min[0]) / size[0] * (NX - 1), (c.s - min[1]) / size[1] * (NY - 1), c.h]; });
        const [A, B, C] = g, D = (B[1] - C[1]) * (A[0] - C[0]) + (C[0] - B[0]) * (A[1] - C[1]);
        if (Math.abs(D) < 1e-9) continue;
        found = true;
        for (let y = Math.max(0, Math.ceil(Math.min(A[1], B[1], C[1]))); y <= Math.min(NY - 1, Math.max(A[1], B[1], C[1])); y++)
          for (let x = Math.max(0, Math.ceil(Math.min(A[0], B[0], C[0]))); x <= Math.min(NX - 1, Math.max(A[0], B[0], C[0])); x++) {
            const a = ((B[1] - C[1]) * (x - C[0]) + (C[0] - B[0]) * (y - C[1])) / D;
            const b = ((C[1] - A[1]) * (x - C[0]) + (A[0] - C[0]) * (y - C[1])) / D;
            if (a < -1e-3 || b < -1e-3 || a + b > 1.002) continue;
            const z = a * A[2] + b * B[2] + (1 - a - b) * C[2], j = y * NX + x;
            if (!(h[j] >= z)) h[j] = z;                                      // keep the outer face
            mask[j] = 1;
          }
      }
    });
    if (!found) {
      // no glass mesh: the manifest's cylinder
      for (let y = 0; y < NY; y++) for (let x = 0; x < NX; x++) {
        const lat = min[0] + size[0] * x / (NX - 1);
        h[y * NX + x] = -this.ws.wrap * lat * lat * this.nx; mask[y * NX + x] = 1;
      }
      return;
    }
    this.top = top;
    // continue the surface smoothly past its edges: the arms start below the glass
    for (let pass = 0; pass < NX; pass++) {
      const add = [];
      for (let y = 0; y < NY; y++) for (let x = 0; x < NX; x++) {
        const j = y * NX + x;
        if (!Number.isNaN(h[j])) continue;
        let sum = 0, n = 0;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const x1 = x + dx, y1 = y + dy, x2 = x + 2 * dx, y2 = y + 2 * dy;
          if (x2 < 0 || y2 < 0 || x2 >= NX || y2 >= NY) continue;
          const a = h[y1 * NX + x1], b = h[y2 * NX + x2];
          if (Number.isNaN(a) || Number.isNaN(b)) continue;
          sum += 2 * a - b; n++;
        }
        if (n) add.push([j, sum / n]);
      }
      if (!add.length) break;
      for (const [j, z] of add) h[j] = z;
    }
    for (let j = 0; j < h.length; j++) if (Number.isNaN(h[j])) h[j] = 0;
  }

  height(lat, s) {
    const { NX, NY, h } = this;
    const x = clamp((lat - this.min[0]) / this.size[0] * (NX - 1), 0, NX - 1.001), y = clamp((s - this.min[1]) / this.size[1] * (NY - 1), 0, NY - 1.001);
    const i = Math.floor(x), k = Math.floor(y), u = x - i, v = y - k, j = k * NX + i;
    return (h[j] * (1 - u) + h[j + 1] * u) * (1 - v) + (h[j + NX] * (1 - u) + h[j + NX + 1] * u) * v;
  }
  inside(lat, s) {
    const x = Math.round((lat - this.min[0]) / this.size[0] * (this.NX - 1)), y = Math.round((s - this.min[1]) / this.size[1] * (this.NY - 1));
    return x >= 0 && y >= 0 && x < this.NX && y < this.NY && this.mask[y * this.NX + x] === 1;
  }
  // foot of the glass at this lateral position
  edge(lat) {
    for (let s = this.min[1]; s < 0.3; s += 0.004) if (this.inside(lat, s)) return s;
    return 0;
  }
  // surface slopes dh/dlat, dh/ds over a blade-sized baseline (evens out the mesh's facets)
  slope(lat, s, e = 0.03) {
    return [(this.height(lat + e, s) - this.height(lat - e, s)) / (2 * e), (this.height(lat, s + e) - this.height(lat, s - e)) / (2 * e)];
  }
}

// ---------------------------------------------------------------------------------------------
// Small modelling kit: rounded sections lofted along a path, tubes, and vertex colours.
class Kit {
  constructor() { this.p = []; this.n = []; this.c = []; this.i = []; this.color = [0.012, 0.012, 0.0125]; }
  tint(...c) { this.color = c.length === 1 ? [c[0], c[0], c[0]] : c; return this; }
  // rings: { o: [x, y, z], w, h, r, u?: [..] across, v?: [..] up }; closed section, optional caps
  loft(rings, { seg = 3, cap = true, circle = 0 } = {}) {
    const base = this.p.length / 3, sect = [];
    if (circle) for (let k = 0; k < circle; k++) { const a = k / circle * Math.PI * 2; sect.push([0, 0, Math.cos(a), Math.sin(a)]); }
    else for (const [sx, sy, a0] of [[1, 1, 0], [-1, 1, 1], [-1, -1, 2], [1, -1, 3]])
      for (let k = 0; k <= seg; k++) { const a = (a0 + k / seg) * Math.PI / 2; sect.push([sx, sy, Math.cos(a), Math.sin(a)]); }
    const m = sect.length;
    // sections turn counter-clockwise about u x v: flip the faces where the path runs the other way
    const F = rings[0], E = rings[rings.length - 1], fu = new THREE.Vector3(...(F.u || [0, 1, 0])), fv = new THREE.Vector3(...(F.v || [0, 0, 1]));
    const back = fu.cross(fv).dot(new THREE.Vector3(...rings[1].o).sub(new THREE.Vector3(...F.o))) < 0;
    const tri = (a, b, c) => { back ? this.i.push(a, c, b) : this.i.push(a, b, c); };
    const put = (P, N) => { this.p.push(...P); this.n.push(...N); this.c.push(...this.color); };
    const at = (R, [sx, sy, nx, ny]) => {
      const u = R.u || [0, 1, 0], v = R.v || [0, 0, 1], r = Math.min(R.r ?? 0.001, R.w / 2, R.h / 2);
      const a = circle ? nx * R.w / 2 : sx * (R.w / 2 - r) + nx * r, b = circle ? ny * R.h / 2 : sy * (R.h / 2 - r) + ny * r;
      return [[0, 1, 2].map(i => R.o[i] + u[i] * a + v[i] * b), [0, 1, 2].map(i => u[i] * nx + v[i] * ny)];
    };
    for (const R of rings) for (const s of sect) put(...at(R, s));
    for (let j = 0; j < rings.length - 1; j++) for (let k = 0; k < m; k++) {
      const a = base + j * m + k, b = base + j * m + (k + 1) % m, c = a + m, d = b + m;
      tri(a, b, c); tri(b, d, c);
    }
    if (cap) for (const [R, S, flip] of [[F, rings[1], 1], [E, rings[rings.length - 2], 0]]) {
      const N = [0, 1, 2].map(i => R.o[i] - S.o[i]), l = Math.hypot(...N) || 1, o = this.p.length / 3;
      for (let i = 0; i < 3; i++) N[i] /= l;
      put(R.o, N);
      for (const s of sect) put(at(R, s)[0], N);
      for (let k = 0; k < m; k++) { const a = o + 1 + k, b = o + 1 + (k + 1) % m; flip ? tri(o, b, a) : tri(o, a, b); }
    }
    return this;
  }
  tube(points, r, circle = 7) {
    const P = points.map(p => new THREE.Vector3(...p)), rings = [];
    let u = new THREE.Vector3(0, 1, 0);
    P.forEach((p, i) => {
      const t = new THREE.Vector3().subVectors(P[Math.min(i + 1, P.length - 1)], P[Math.max(i - 1, 0)]).normalize();
      u = u.clone().addScaledVector(t, -u.dot(t)).normalize();
      const v = new THREE.Vector3().crossVectors(t, u);
      rings.push({ o: p.toArray(), w: 2 * r, h: 2 * r, u: u.toArray(), v: v.toArray() });
    });
    return this.loft(rings, { circle });
  }
  geometry() {
    const g = new THREE.BufferGeometry(), n = this.p.length / 3;
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    const ao = new THREE.BufferAttribute(new Uint8Array(n).fill(255), 1, true);
    g.setAttribute('ao', ao); g.setAttribute('ao2', ao);
    g.setIndex(this.i);
    return g;
  }
}
const X = [1, 0, 0], Y = [0, 1, 0], Z = [0, 0, 1];

// Arm head: spindle, knurled boss, cap nut and the cast lever it clamps. x along the arm, z off the glass.
const HINGE = 0.052;
function headGeometry() {
  const k = new Kit();
  // spindle housing rising from the cowl, with its rubber grommet
  k.tint(0.010).loft([[-0.030, 0.034], [-0.004, 0.034], [-0.001, 0.028], [0.001, 0.022]].map(([z, d]) => ({ o: [0, 0, z], w: d, h: d, u: X, v: Y })), { circle: 22 });
  k.tint(0.16).loft([[0, 0.0125], [0.006, 0.0125]].map(([z, d]) => ({ o: [0, 0, z], w: d, h: d, u: X, v: Y })), { circle: 18 });
  // cast lever: round boss blending into a waisted neck
  k.tint(0.0125);
  k.loft([[0.004, 0.0235], [0.006, 0.0255], [0.014, 0.0250], [0.0165, 0.0225]].map(([z, d]) => ({ o: [0, 0, z], w: d, h: d, u: X, v: Y })), { circle: 26 });
  k.loft([[0.004, 0.0215, 0.0110, 0.0100], [0.016, 0.0195, 0.0120, 0.0105], [0.030, 0.0180, 0.0125, 0.0115], [0.044, 0.0175, 0.0125, 0.0125], [HINGE + 0.004, 0.0170, 0.0110, 0.0130], [HINGE + 0.008, 0.0150, 0.0070, 0.0130]]
    .map(([x, w, h, z]) => ({ o: [x, 0, z], w, h, r: 0.0032 })), { seg: 4 });
  // domed cap nut with a hexagon under it
  k.tint(0.05).loft([[0.0165, 0.0165], [0.0215, 0.0165]].map(([z, d]) => ({ o: [0, 0, z], w: d, h: d, u: X, v: Y })), { circle: 6 });
  k.tint(0.016).loft([[0.0210, 0.0140], [0.0240, 0.0136], [0.0268, 0.0112], [0.0284, 0.0070], [0.0290, 0.0016]].map(([z, d]) => ({ o: [0, 0, z], w: d, h: d, u: X, v: Y })), { circle: 20 });
  // hinge pin
  k.tint(0.14).loft([[-0.0098, 0.0044], [0.0098, 0.0044]].map(([y, d]) => ({ o: [HINGE, y, 0.0125], w: d, h: d, u: X, v: Z })), { circle: 12 });
  return k.geometry();
}

// Sprung arm: pressed-steel channel, riveted flat strip, washer hose and jet. Origin at the hinge pin.
function armGeometry(L) {
  const k = new Kit(), end = L - HINGE;
  const chan = end * 0.60, rise = x => 0.004 * Math.sin(Math.PI * clamp(x / chan, 0, 1));
  k.tint(0.0125);
  // channel: a roof with two side walls, open underneath so the return spring shows
  const st = [-0.007, -0.002, 0.012, 0.05, chan * 0.45, chan * 0.75, chan * 0.96, chan];
  const w = x => THREE.MathUtils.lerp(0.0205, 0.0105, THREE.MathUtils.smoothstep(x, 0.0, chan));
  const h = x => THREE.MathUtils.lerp(0.0120, 0.0050, THREE.MathUtils.smoothstep(x, 0.0, chan));
  k.loft(st.map((x, i) => ({ o: [x, 0, rise(x) + h(x) * 0.5 - 0.0012], w: w(x) * (i ? 1 : 0.8), h: 0.0024, r: 0.0011 })), { seg: 3 });
  for (const side of [-1, 1]) k.loft(st.map((x, i) => ({ o: [x, side * (w(x) / 2 - 0.0008) * (i ? 1 : 0.8), rise(x)], w: 0.0016, h: h(x) * (i ? 0.98 : 0.6), r: 0.0007 })), { seg: 2 });
  // return spring from the head's hook to a cross pin
  const helix = [], turns = 22, x0 = 0.004, x1 = Math.min(0.092, chan * 0.62);
  for (let i = 0; i <= turns * 5; i++) { const t = i / (turns * 5), a = t * turns * 2 * Math.PI; helix.push([x0 + (x1 - x0) * t, Math.cos(a) * 0.0030, -0.0012 + rise(x0) + Math.sin(a) * 0.0030]); }
  k.tint(0.10).tube(helix, 0.00055, 4);
  // flat strip: riveted into the channel, dips towards the blade
  k.tint(0.0125);
  const dip = x => rise(chan) * (1 - THREE.MathUtils.smoothstep(x, chan * 0.9, end));
  const xs = [chan * 0.80, chan * 0.98, chan + 0.02, (chan + end) / 2, end - 0.03, end - 0.012, end + 0.006];
  k.loft(xs.map(x => ({ o: [x, 0, dip(x) - 0.0004], w: 0.0078, h: 0.0026, r: 0.0010 })), { seg: 2 });
  for (const x of [chan * 0.86, chan * 0.95]) k.loft([[0.0, 0.0042], [0.0010, 0.0040], [0.0016, 0.0022]].map(([z, d]) => ({ o: [x, 0, rise(x) + h(x) * 0.5 + z], w: d, h: d, u: X, v: Y })), { circle: 10 });
  // bayonet block that takes the blade
  k.loft([[end - 0.017, 0.0094, 0.0055], [end - 0.012, 0.0116, 0.0074], [end + 0.010, 0.0116, 0.0074], [end + 0.014, 0.0092, 0.0050]].map(([x, ww, hh]) => ({ o: [x, 0, -0.0006], w: ww, h: hh, r: 0.0016 })), { seg: 3 });
  // washer hose clipped along the arm to the jet, as on the DMC-12 (the jets ride on the arms)
  const jet = chan * 1.02, hose = [];
  hose.push([-0.030, 0.016, -0.018], [-0.018, 0.0155, -0.006], [-0.004, 0.0142, 0.003]);
  for (let i = 0; i <= 12; i++) { const x = 0.012 + (jet - 0.012) * i / 12; hose.push([x, w(x) / 2 + 0.0026 + 0.0004 * Math.sin(i * 2.1), rise(x) + 0.0014 + 0.0007 * Math.sin(i * 1.3)]); }
  k.tint(0.014).tube(hose, 0.0021, 8);
  for (const f of [0.18, 0.62]) { const x = chan * f; k.loft([[x - 0.0025, 1], [x + 0.0025, 1]].map(([xx]) => ({ o: [xx, w(x) / 2 + 0.001, rise(x) + 0.0012], w: 0.0090, h: 0.0062, r: 0.0022 })), { seg: 3 }); }
  k.loft([[jet - 0.006, 0.0062, 0.0062], [jet + 0.004, 0.0078, 0.0076], [jet + 0.010, 0.0070, 0.0066], [jet + 0.0125, 0.0040, 0.0036]]
    .map(([x, ww, hh]) => ({ o: [x, w(chan) / 2 + 0.0034, dip(jet) + 0.0022], w: ww, h: hh, r: 0.0018 })), { seg: 3 });
  const g = k.geometry();
  g.userData.jet = [jet + 0.012, w(chan) / 2 + 0.0034, dip(jet) + 0.004];
  return g;
}

// Blade frame: primary yoke, two secondary yokes with their claws, spring rails and the connector.
// x along the blade, z off the glass (the rubber's lip is at z = 0).
function frameGeometry(L) {
  const k = new Kit(), f = L / 0.508;
  const yoke = (cx, half, zc, ze, w0, w1, h0, h1) => {
    // bowed U-section: strong in the middle, tapering to its pivots
    const rings = [];
    for (let i = 0; i <= 14; i++) {
      const t = i / 7 - 1, a = Math.abs(t), bow = 1 - a * a;
      rings.push({ o: [cx + t * half, 0, ze + (zc - ze) * bow], w: w1 + (w0 - w1) * (1 - a), h: h1 + (h0 - h1) * (1 - a * a), r: 0.0012 });
    }
    k.loft(rings, { seg: 3 });
  };
  const pin = (x, z, w) => k.loft([[-w, 0.0030], [w, 0.0030]].map(([y, d]) => ({ o: [x, y, z], w: d, h: d, u: X, v: Z })), { circle: 9 });
  k.tint(0.0125);
  yoke(0, 0.142 * f, 0.0225, 0.0128, 0.0086, 0.0058, 0.0078, 0.0046);
  for (const s of [-1, 1]) {
    yoke(s * 0.142 * f, 0.077 * f, 0.0142, 0.0092, 0.0068, 0.0046, 0.0050, 0.0030);
    yoke(s * 0.209 * f, 0.034 * f, 0.0112, 0.0082, 0.0058, 0.0042, 0.0034, 0.0024);
    k.tint(0.07); pin(s * 0.142 * f, 0.0142, 0.0046); pin(s * 0.209 * f, 0.0106, 0.0039); k.tint(0.0125);
    // claws gripping the rubber's spine
    for (const x of [0.066, 0.176, 0.242]) for (const side of [-1, 1])
      k.loft([[0.0092, 0.0030], [0.0068, 0.0036], [0.0052, 0.0030]].map(([z, d]) => ({ o: [s * x * f, side * d, z], w: 0.0056, h: 0.0011, r: 0.0005, u: X, v: Y })), { seg: 2 });
  }
  // stainless spring rails either side of the rubber's neck: the bright line along the blade
  k.tint(0.30);
  for (const side of [-1, 1]) k.loft([-1, -0.5, 0, 0.5, 1].map(t => ({ o: [t * (L / 2 - 0.004), side * 0.0024, 0.0064], w: 0.0020, h: 0.0009, r: 0.0003 })), { seg: 1 });
  // connector saddle and its latch
  k.tint(0.0125).loft([[-0.020, 0.0082, 0.0070], [-0.016, 0.0124, 0.0104], [0.016, 0.0124, 0.0104], [0.020, 0.0082, 0.0070]].map(([x, w, h]) => ({ o: [x, 0, 0.0232], w, h, r: 0.0020 })), { seg: 3 });
  k.loft([[-0.006, 0.0050, 0.0030], [0.006, 0.0066, 0.0036]].map(([x, w, h]) => ({ o: [x, 0, 0.0288], w, h, r: 0.0010 })), { seg: 2 });
  k.tint(0.12); pin(0, 0.0222, 0.0074);
  return k.geometry();
}

// Squeegee cross-section, (across, up) in metres; the lower part leans over with `lean`.
const LIP = [[-0.0029, 0.0086], [0.0029, 0.0086], [0.0031, 0.0070], [0.0026, 0.0062], [0.0009, 0.0060], [0.0009, 0.0051], [0.0024, 0.0047], [0.0017, 0.0036],
  [0.00045, 0.0002], [-0.00045, 0.0002], [-0.0017, 0.0036], [-0.0024, 0.0047], [-0.0009, 0.0051], [-0.0009, 0.0060], [-0.0026, 0.0062], [-0.0031, 0.0070]];
const STATIONS = 25;
function rubberGeometry() {
  // flat-shaded facets: every edge of the section owns its two rows of vertices
  const m = LIP.length, n = STATIONS * m * 2 + m * 2, idx = [];
  for (let i = 0; i < STATIONS - 1; i++) for (let k = 0; k < m; k++) { const a = (i * m + k) * 2, b = a + 1, c = a + m * 2, d = c + 1; idx.push(a, c, b, b, c, d); }
  const o = STATIONS * m * 2;
  for (let e = 0; e < 2; e++) for (let k = 1; k < m / 2; k++) {                // end faces, fanned across the symmetric section
    const a = o + e * m + k - 1, b = o + e * m + k, c = o + e * m + m - k, d = o + e * m + (m - k + 1) % m;
    e ? idx.push(a, d, b, b, d, c) : idx.push(a, b, d, b, c, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
  g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
  const ao = new THREE.BufferAttribute(new Uint8Array(n).fill(255), 1, true);
  g.setAttribute('ao', ao); g.setAttribute('ao2', ao);
  g.setIndex(idx);
  return g;
}

// ---------------------------------------------------------------------------------------------
// Motor crank -> rocker arm: a real four-bar linkage, so the stroke is quick through the middle,
// slows into each reversal, and its two halves differ slightly. Table: crank turn -> 0..1.
const LINK = (() => {
  const N = 256, a = new Float32Array(N + 1), g = 1, r = 0.31, c = 0.95, k = 0.47;
  let lo = Infinity, hi = -Infinity, at = 0;
  for (let i = 0; i < N; i++) {
    const t = i / N * 2 * Math.PI, x = r * Math.cos(t), y = r * Math.sin(t), d = Math.hypot(g - x, y);
    const b = Math.atan2(y, g - x), q = Math.acos(clamp((d * d + k * k - c * c) / (2 * d * k), -1, 1));
    a[i] = b + q;
    if (a[i] < lo) { lo = a[i]; at = i; } hi = Math.max(hi, a[i]);
  }
  const out = new Float32Array(N + 1);
  for (let i = 0; i <= N; i++) out[i] = (a[(i + at) % N] - lo) / (hi - lo);
  return out;
})();
const link = p => { const x = (((p % 1) + 1) % 1) * 256, i = Math.floor(x), t = x - i; return LINK[i] * (1 - t) + LINK[i + 1] * t; };

// Tandem pattern for left-hand drive: pivots at the centre and in front of the driver; parked, both
// blades lie along the foot of the glass and point to the passenger's side.
export class Wipers {
  constructor(parent, ws, lib) {
    this.ws = ws;
    this.glass = new Windscreen(ws, parent);
    this.group = new THREE.Group();
    this.group.name = 'Wipers';
    parent.add(this.group);
    this.reset();
    const satin = enhance(new THREE.MeshStandardMaterial({ name: 'WiperSatin', color: 0xffffff, vertexColors: true, roughness: 0.44, metalness: 0.1 }));
    const G = this.glass, sDriver = G.edge(0.60) - 0.018, k = Math.min(1, (G.top - 0.032 - sDriver) / 0.735);
    this.units = [{ pivotY: 0.60, crook: 6 * DEG }, { pivotY: 0.03, crook: 4 * DEG }].map(u => {
      Object.assign(u, { armL: 0.484 * k, bladeL: 0.508 * k, flex: 0, flexV: 0, lean: 1 });
      const edge = G.edge(u.pivotY);
      u.pivotS = edge - 0.018;
      // clearance of a blade at this arm angle: the worst of a few points along it
      const worst = (ang, f) => Math.min(...[-1, -0.5, 0, 0.5, 1].map(t => {
        const b = ang - u.crook, x = t * u.bladeL / 2;
        return f(u.pivotY - Math.cos(ang) * u.armL - Math.cos(b) * x, u.pivotS + Math.sin(ang) * u.armL + Math.sin(b) * x); }));
      // parked: a hand's breadth above the foot of the glass; other end: short of pillar and header
      u.park = 0;
      while (u.park < 0.5 && worst(u.park, (l, s) => s - G.edge(l)) < 0.038) u.park += 0.005;
      u.sweep = 81 * DEG;
      while (u.sweep > 1 && worst(u.park + u.sweep, (l, s) => G.inside(l + 0.025, s) && G.inside(l, s + 0.022) ? 1 : 0) < 1) u.sweep -= 0.005;
      u.pivotH = G.height(u.pivotY, edge) + 0.004;
      u.head = new THREE.Group(); u.head.name = 'wiper_head';
      const cap = new THREE.Mesh(headGeometry(), satin), arm = new THREE.Mesh(armGeometry(u.armL), satin);
      const frame = new THREE.Mesh(frameGeometry(u.bladeL), satin), blade = new THREE.Mesh(rubberGeometry(), lib.Rubber);
      arm.position.set(HINGE, 0, 0.0125);
      u.head.add(cap, arm);
      G.fromPlane(u.pivotY, u.pivotS, u.pivotH, u.head.position);
      blade.geometry.boundingSphere = new THREE.Sphere(G.fromPlane(0, 0.4, 0), 1.1);
      for (const [m, n] of [[cap, 'wiper_spindle'], [arm, 'wiper_arm'], [frame, 'wiper_frame'], [blade, 'wiper_rubber']]) { m.name = n; m.castShadow = m.receiveShadow = true; }
      this.group.add(u.head, frame, blade);
      // where the rubber lies on the glass, now and one step ago (read by rain.js)
      return Object.assign(u, { cap, arm, frame, blade, pose: { lat: 0, s: 0, dl: 0, ds: 0 }, last: { lat: 0, s: 0, dl: 0, ds: 0 }, jet: new THREE.Vector3(), jetDir: new THREE.Vector3() });
    });
    // one crank drives both arms
    const sweep = Math.min(...this.units.map(u => u.sweep));
    for (const u of this.units) u.sweep = sweep;
    this.place(true);
    this.place(true);
  }

  // windscreen surface in Blender coordinates (x front, y left, z up)
  surf(yLeft, s, lift = 0) {
    const G = this.glass, [a, b] = G.slope(yLeft, s), p = G.fromPlane(yLeft, s, G.height(yLeft, s));
    // normal = N - dh/dlat * lat - dh/ds * s
    const n = new THREE.Vector3(G.nx + b * G.ny, -a, G.ny - b * G.nx).normalize();
    return { p: new THREE.Vector3(p.x + n.x * lift, yLeft + n.y * lift, p.y + n.z * lift), n };
  }

  setMode(m) {
    this.mode = m;
    if (m !== 'off') { this.running = true; this.wait = 0; }
  }
  reset() {
    this.mode = 'off';        // off | int | low | high
    this.powered = true;      // fed with the ignition on; without it the blades stop where they are
    this.phase = 0;           // 0..1 within a wipe cycle (0 = parked)
    this.running = false;
    this.intDelay = 4;
    this.wait = 0;
    this.washing = 0;
    this.washCycles = 0;
    this.motorLoad = 0;
    this.spray = 0;           // washer pressure 0..1
    this.sweep = 0;           // blade speed over the glass, m/s (sound, wet glass)
    this.flips = 0;           // counts the rubber snapping over at each reversal (sound)
    this.rate = 0;            // motor speed, wipe cycles per second
    this.drag = 1;            // 1 = wet glass, 0 = dry: a dry blade judders (set by rain.js)
    this.time = 0;
    for (const u of this.units || []) u.flex = u.flexV = 0;
    if (this.units) { this.place(true); this.place(true); }
  }

  // The race borrows these blades, even when the parked car has no power.
  // Restore their exact position before handing control back to the key.
  borrow(mode) {
    const saved = {};
    for (const k of ['mode', 'powered', 'running', 'wait', 'phase', 'rate', 'motorLoad', 'sweep', 'washing', 'washCycles', 'spray', 'drag']) saved[k] = this[k];
    this.washing = this.washCycles = this.spray = 0;
    this.setMode(mode);
    return () => {
      Object.assign(this, saved);
      for (const u of this.units) u.flex = u.flexV = 0;
      this.place(true); this.place(true); // previous and current sweep coincide
    };
  }
  // spray for as long as it is held; the wipers join in and finish with three dry strokes
  wash(on) {
    this.washing = on ? 1 : 0;
    if (on) { this.running = true; this.wait = 0; this.washCycles = 3; }
  }
  get parked() { return this.phase === 0; }
  get moving() { return this.settling || (this.powered && this.running && this.wait <= 0); }

  update(dt) {
    this.time += dt;
    this.spray += ((this.washing ? 1 : 0) - this.spray) * Math.min(1, dt * (this.washing ? 9 : 16));
    if (this.spray < 0.01 && !this.washing) this.spray = 0;
    if (!this.powered) {
      this.spray = this.rate = this.motorLoad = this.sweep = 0;
      if (this.settling) this.settling = this.place(false, dt); else for (const u of this.units) Object.assign(u.last, u.pose);
      return;
    }
    if (this.washing) this.washCycles = 3;
    const busy = this.running && this.wait <= 0;
    // the motor takes a moment to spin up and slows a little where the rubber turns over
    const want = busy ? (this.mode === 'high' ? 60 : 45) / 60 : 0;
    this.rate += (want - this.rate) * Math.min(1, dt * 14);
    if (this.running) {
      if (this.wait > 0) this.wait -= dt;
      else {
        this.phase += dt * Math.max(this.rate, 0.1) * (1 + 0.06 * Math.cos(this.phase * 4 * Math.PI + 2.6));
        if (this.phase >= 1) {
          this.phase = 0;
          if (this.washCycles > 0 && !this.washing) this.washCycles--;
          const more = this.washing || this.washCycles > 0;
          if (this.mode === 'off' && !more) this.running = false;
          else if (this.mode === 'int' && !more) this.wait = this.intDelay;
          if (!this.running || this.wait > 0) this.rate = 0;              // the park switch brakes the motor
        }
      }
    }
    this.motorLoad = this.running && this.wait <= 0 ? 1 : 0;
    if (busy || this.settling) this.settling = this.place(false, dt) || busy;
    else { this.sweep = 0; for (const u of this.units) Object.assign(u.last, u.pose); }
  }

  // Pose everything for the current phase. Returns true while the rubber is still settling.
  place(still, dt = 1 / 60) {
    const a = link(this.phase);
    let fastest = 0, unrest = false;
    this.units.forEach((u, i) => {
      const drive = a * u.sweep, w = still || !dt ? 0 : (drive - (u.drive ?? drive)) / dt;
      u.drive = drive;
      // the sprung arm and rubber trail the spindle a little, then swing through at the reversal
      const lag = clamp(-w * 0.006, -0.03, 0.03), n = 4, h = dt / n;
      for (let q = 0; q < n && !still; q++) { u.flexV += (2600 * (lag - u.flex) - 38 * u.flexV) * h; u.flex += u.flexV * h; }
      const dry = 1 - this.drag, judder = dry * 0.0022 * Math.min(1, Math.abs(w) * 0.5) * Math.sin(this.time * 2 * Math.PI * (23 + i * 1.7));
      const ang = u.park + drive + u.flex + judder;
      if (Math.abs(w) > 0.05 && Math.sign(w) !== u.dir) { u.dir = Math.sign(w); if (i === 0) this.flips++; }
      const to = u.dir ?? 1, step = dt * 34;
      if (!still) u.lean += clamp(to - u.lean, -step, step);
      unrest = unrest || Math.abs(u.flexV) > 0.002 || Math.abs(to - u.lean) > 0.01;
      this.pose(u, ang);
      fastest = Math.max(fastest, Math.abs(w) * (u.armL + u.bladeL * 0.3));
    });
    this.sweep = fastest;
    return unrest;
  }

  pose(u, ang) {
    const G = this.glass, { M, A, B, C, P } = scratch;
    const dl = -Math.cos(ang), ds = Math.sin(ang), at = (l, s, h, out) => out.set(-s * G.ny + h * G.nx, s * G.nx + h * G.ny, -l);
    // head: turns with the spindle, which stands square to the glass
    at(dl, ds, 0, A); at(0, 0, 1, C); B.crossVectors(C, A);
    u.head.quaternion.setFromRotationMatrix(M.makeBasis(A, B, C));
    // rubber: centred on the end of the arm, at a slight angle to it
    const b = ang - u.crook, cl = -Math.cos(b), cs = Math.sin(b), q = u.pose;
    Object.assign(u.last, q);
    q.lat = u.pivotY + dl * u.armL; q.s = u.pivotS + ds * u.armL; q.dl = cl; q.ds = cs;
    const half = u.bladeL / 2;
    // frame: rides on the glass at its quarter points
    const e = half * 0.72, h0 = G.height(q.lat - cl * e, q.s - cs * e), h1 = G.height(q.lat + cl * e, q.s + cs * e), hm = G.height(q.lat, q.s);
    const h = 0.5 * hm + 0.25 * (h0 + h1), [gl, gs] = G.slope(q.lat, q.s, 0.05);
    at(cl, cs, (h1 - h0) / (2 * e), A).normalize(); at(-gl, -gs, 1, C); C.addScaledVector(A, -A.dot(C)).normalize(); B.crossVectors(C, A);
    u.frame.quaternion.setFromRotationMatrix(M.makeBasis(A, B, C));
    G.fromPlane(q.lat, q.s, h, u.frame.position);
    // arm: pitched so that it always bears on the blade's connector
    P.copy(u.frame.position).addScaledVector(C, 0.0240);
    u.head.updateMatrix(); P.applyMatrix4(M.copy(u.head.matrix).invert());
    u.arm.rotation.y = -Math.atan2(P.z - 0.0125, P.x - HINGE);
    this.bend(u, q, half);
    // washer jet on the arm, aimed at the glass a hand's breadth ahead of the blade
    const j = u.arm.geometry.userData.jet;
    u.arm.updateMatrix(); u.head.updateMatrix();
    u.jet.set(...j).applyMatrix4(u.arm.matrix).applyMatrix4(u.head.matrix);
  }

  // Rubber: every station follows the curved glass, the lip leans against the stroke.
  bend(u, q, half) {
    const G = this.glass, m = LIP.length, pos = u.blade.geometry.attributes.position, nor = u.blade.geometry.attributes.normal;
    const p = pos.array, n = nor.array, sect = scratch.sect, sn = scratch.sn;
    // across (b) points towards the bonnet when parked, so on the up-stroke (dir +1) the lip trails to +b
    for (let k = 0; k < m; k++) {
      const [b, z] = LIP[k], low = clamp((0.0051 - z) / 0.0049, 0, 1);
      sect[k * 2] = b + u.lean * 0.0024 * low * (0.55 + 0.45 * low);
      sect[k * 2 + 1] = z + 0.0002 * low;
    }
    for (let k = 0; k < m; k++) {
      const j = (k + 1) % m, db = sect[j * 2] - sect[k * 2], dz = sect[j * 2 + 1] - sect[k * 2 + 1], l = Math.hypot(db, dz) || 1;
      sn[k * 2] = -dz / l; sn[k * 2 + 1] = db / l;                            // clockwise outline: outward normal
    }
    let o = 0;
    const put = (lat, s, h, b, z, nb, nz, na) => {
      // across = (ds, -dl) in (lat, s) turned to +b
      const L = lat - q.ds * b, S = s + q.dl * b, H = h + z;
      p[o] = G.ox - S * G.ny + H * G.nx; p[o + 1] = G.oy + S * G.nx + H * G.ny; p[o + 2] = -L;
      const nl = -q.ds * nb + q.dl * na, ns = q.dl * nb + q.ds * na;
      n[o] = -ns * G.ny + nz * G.nx; n[o + 1] = ns * G.nx + nz * G.ny; n[o + 2] = -nl;
      o += 3;
    };
    for (let i = 0; i < STATIONS; i++) {
      const t = (i / (STATIONS - 1) * 2 - 1) * half, lat = q.lat + q.dl * t, s = q.s + q.ds * t, h = G.height(lat, s) + 0.0002;
      for (let k = 0; k < m; k++) { const j = (k + 1) % m; put(lat, s, h, sect[k * 2], sect[k * 2 + 1], sn[k * 2], sn[k * 2 + 1], 0); put(lat, s, h, sect[j * 2], sect[j * 2 + 1], sn[k * 2], sn[k * 2 + 1], 0); }
    }
    for (const e of [-1, 1]) {
      const t = e * half, lat = q.lat + q.dl * t, s = q.s + q.ds * t, h = G.height(lat, s) + 0.0002;
      for (let k = 0; k < m; k++) put(lat, s, h, sect[k * 2], sect[k * 2 + 1], 0, 0, e);
    }
    pos.needsUpdate = nor.needsUpdate = true;
  }
}
const scratch = { M: new THREE.Matrix4(), A: new THREE.Vector3(), B: new THREE.Vector3(), C: new THREE.Vector3(), P: new THREE.Vector3(),
  sect: new Float32Array(LIP.length * 2), sn: new Float32Array(LIP.length * 2) };
