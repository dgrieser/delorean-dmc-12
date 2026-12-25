// Spinning wheels. An open shutter turns fins, bolts and lettering into rings: every point of the
// picture is the average over one turn. That average is a surface of revolution, so it is worked out
// once from the rim's own geometry (tone, height and slope by radius) and faded in with speed.
import * as THREE from 'three';
import { enhance } from './materials.js';

const N = 288, RINGS = 72;                       // raster of the wheel face, rings of the averaged one
const SHUTTER = 1 / 90;                          // seconds

// the wheel's outer face is -Z in its own frame (web/js/car.js)
function averageFace(spin) {
  const zed = new Float32Array(N * N).fill(1e3), nor = new Float32Array(N * N * 3), tone = new Float32Array(N * N);
  const parts = [];
  let R = 0;
  spin.updateWorldMatrix(true, true);
  const inv = spin.matrixWorld.clone().invert(), M = new THREE.Matrix4(), NM = new THREE.Matrix3();
  spin.traverse(o => { if (o.isMesh && !o.name.startsWith('Tyre')) parts.push(o); });
  const v = new THREE.Vector3();
  const meshes = parts.map(o => {
    const g = o.geometry, P = g.attributes.position, A = g.attributes.normal, n = P.count, p = new Float32Array(n * 3), q = new Float32Array(n * 3);
    M.multiplyMatrices(inv, o.matrixWorld); NM.getNormalMatrix(M);
    for (let i = 0; i < n; i++) {
      v.fromBufferAttribute(P, i).applyMatrix4(M).toArray(p, i * 3); R = Math.max(R, Math.hypot(v.x, v.y));
      v.fromBufferAttribute(A, i).applyMatrix3(NM).normalize().toArray(q, i * 3);
    }
    const c = o.material.color;
    return { p, q, index: g.index.array, tone: o.name.startsWith('Rim_') ? 1 : Math.min(1, (c.r + c.g + c.b) / 3) };
  });
  const px = x => (x / R * 0.5 + 0.5) * N;
  for (const { p, q, index, tone: t } of meshes) for (let k = 0; k < index.length; k += 3) {
    const a = index[k] * 3, b = index[k + 1] * 3, c = index[k + 2] * 3;
    const ax = px(p[a]), ay = px(p[a + 1]), bx = px(p[b]), by = px(p[b + 1]), cx = px(p[c]), cy = px(p[c + 1]);
    const area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
    if (Math.abs(area) < 1e-6) continue;
    const y0 = Math.max(0, Math.ceil(Math.min(ay, by, cy) - 0.5)), y1 = Math.min(N - 1, Math.floor(Math.max(ay, by, cy) - 0.5));
    const x0 = Math.max(0, Math.ceil(Math.min(ax, bx, cx) - 0.5)), x1 = Math.min(N - 1, Math.floor(Math.max(ax, bx, cx) - 0.5));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const X = x + 0.5, Y = y + 0.5;
      const u = ((bx - X) * (cy - Y) - (cx - X) * (by - Y)) / area, w = ((cx - X) * (ay - Y) - (ax - X) * (cy - Y)) / area, s = 1 - u - w;
      if (u < 0 || w < 0 || s < 0) continue;
      const z = u * p[a + 2] + w * p[b + 2] + s * p[c + 2], i = y * N + x;
      if (z >= zed[i]) continue;
      zed[i] = z; tone[i] = t;
      for (let e = 0; e < 3; e++) nor[i * 3 + e] = u * q[a + e] + w * q[b + e] + s * q[c + e];
    }
  }
  const ring = Array.from({ length: RINGS }, () => ({ n: 0, front: 1e3, tone: 0, nr: 0, nz: 0 }));
  const each = fn => { for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const X = (x + 0.5) / N * 2 - 1, Y = (y + 0.5) / N * 2 - 1, r = Math.hypot(X, Y), g = ring[Math.floor(r * RINGS)];
    if (g) fn(g, y * N + x, X / (r || 1), Y / (r || 1));
  } };
  each((g, i) => { g.n++; if (zed[i] < g.front) g.front = zed[i]; });
  each((g, i, X, Y) => {
    // what lies deep between the fins is in shadow
    const lit = zed[i] > 100 ? 0 : Math.exp(-(zed[i] - g.front) / 0.022);
    g.tone += tone[i] * (0.06 + 0.94 * lit); g.nr += lit * (nor[i * 3] * X + nor[i * 3 + 1] * Y); g.nz += lit * Math.min(-0.05, nor[i * 3 + 2]);
  });
  return { R, ring: ring.filter(g => g.n && g.front < 100) };
}

function disc({ R, ring }) {
  const S = 64, pos = [], nor = [], col = [], ao = [], idx = [];
  ring.forEach((g, k) => {
    const r = (k + 0.5) / RINGS * R, near = ring.slice(Math.max(0, k - 1), k + 2);
    const z = Math.min(...near.map(h => h.front)) - 0.0012, l = Math.hypot(g.nr, g.nz) || 1, t = (g.tone / g.n) ** 1.5;          // fins also shade each other
    for (let s = 0; s <= S; s++) {
      const a = s / S * 2 * Math.PI, c = Math.cos(a), d = Math.sin(a);
      pos.push(r * c, r * d, z); nor.push(g.nr / l * c, g.nr / l * d, g.nz / l); col.push(t, t, t); ao.push(1);
      if (k && s < S) { const i = k * (S + 1) + s, j = i - S - 1; idx.push(j, j + 1, i, j + 1, i + 1, i); }
    }
  });
  const g = new THREE.BufferGeometry(), F = (a, n) => new THREE.Float32BufferAttribute(a, n);
  g.setAttribute('position', F(pos, 3)); g.setAttribute('normal', F(nor, 3)); g.setAttribute('color', F(col, 3));
  g.setAttribute('ao', F(ao, 1)); g.setAttribute('ao2', F(ao, 1)); g.setIndex(idx);
  return g;
}

export class WheelBlur {
  constructor(car) {
    this.car = car; this.mats = []; this.discs = []; this.tyres = new Map();
    const made = {};
    for (const [k, w] of Object.entries(car.wheels)) {
      const rim = w.spin?.getObjectByName('Rim_' + k[0]);
      let src = null;
      rim?.traverse(o => { if (o.isMesh) src ||= o; });
      if (!src) continue;
      if (!made[k[0]]) {
        const m = enhance(src.material.clone());
        Object.assign(m, { vertexColors: true, normalMap: null, transparent: true, depthWrite: false, opacity: 0, side: THREE.DoubleSide });
        made[k[0]] = { g: disc(averageFace(w.spin)), m }; this.mats.push(m);
      }
      const mesh = new THREE.Mesh(made[k[0]].g, made[k[0]].m);
      mesh.name = 'wheel_blur_' + k; mesh.visible = false; mesh.castShadow = false; mesh.receiveShadow = true;
      mesh.raycast = () => {};
      w.spin.add(mesh); this.discs.push(mesh);
      w.spin.traverse(o => { if (o.isMesh && o.name.startsWith('Tyre') && o.material.normalMap) this.tyres.set(o.material, o.material.normalScale.clone()); });
    }
  }
  update(speed) {
    const turn = Math.abs(speed) / 0.285 * SHUTTER;                              // radians while the shutter is open
    const t = THREE.MathUtils.smoothstep(turn, 0.06, 0.42);
    if (t === this.t) return;
    this.t = t;
    // in the depth buffer it also hides the fins from the ambient occlusion pass
    for (const m of this.mats) { m.opacity = 0.985 * t; m.depthWrite = t > 0.4; }
    for (const d of this.discs) d.visible = t > 0;
    for (const [m, s] of this.tyres) m.normalScale.copy(s).multiplyScalar(1 - 0.92 * t);      // tread and lettering
  }
}
