// One dynamic batch for the small silhouettes over the road and meadow.
import * as THREE from 'three';
import { KINDS } from './forest-models.js';

const { sin, cos, abs, min, max, PI } = Math;
const birds = ['blackbird', 'robin', 'chaffinch', 'greattit'];
const dark = [0.026, 0.029, 0.037], wing = [0.052, 0.054, 0.061], gold = [1, 0.48, 0.06];
const chest = [dark, [0.63, 0.16, 0.042], [0.27, 0.15, 0.09], [0.65, 0.48, 0.08]];
const wings = [gold, [0.92, 0.86, 0.49], [0.12, 0.44, 0.92], [0.96, 0.93, 0.84]];
const MAX = 4096;
const distance2 = (a, b) => (a.x - b.x) ** 2 + (a.z - b.z) ** 2;

export class Wildlife {
  constructor(course, trees, stride) {
    this.course = course;
    const g = new THREE.BufferGeometry();
    for (const name of ['position', 'color']) {
      const attr = new THREE.BufferAttribute(new Float32Array(MAX * 3), 3).setUsage(THREE.DynamicDrawUsage);
      g.setAttribute(name, attr);
    }
    const mat = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, vertexColors: true });
    this.mesh = new THREE.Mesh(g, mat); this.mesh.name = 'Wildlife'; this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    // Pick real low crowns close to the carriageway, at most one per stretch.
    const perches = new Map(), p = {}, q = {};
    const near = new Set(), cell = (x, z) => Math.floor(x / 32) + 128 * Math.floor(z / 32);
    this.crossings = [];
    for (let s = 0; s < course.length; s += 16) {
      course.at(s, p);
      if (s % 320 === 0) this.crossings.push({ x: p.x, y: p.y, z: p.z, phase: s * 0.13 });
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) near.add(cell(p.x, p.z) + i + 128 * j);
    }
    for (let i = 0; i < trees.length; i += stride) {
      const k = KINDS[trees[i + 9]], h = trees[i + 3] * k.h;
      if (h < 2.2 || h > 10) continue;
      const x = trees[i], z = trees[i + 2];
      if (!near.has(cell(x, z))) continue;
      course.locate(x, z, undefined, q);
      if (q.d > 21) continue;
      const id = Math.floor(q.s / 53);
      if (perches.has(id) && perches.get(id).d < q.d) continue;
      course.at(q.s, p);
      const dx = (p.x - x) / q.d, dz = (p.z - z) / q.d, r = k.r * trees[i + 5] * h * 0.8;
      if (q.d < p.half + 0.1 || p.zone === 1) continue;
      const y = trees[i + 1] + h * (k.atlas === 'broad' ? 0.57 : 0.39);
      if (y < p.y + 1.6 || y > p.y + 6) continue;
      perches.set(id, { id, d: q.d, x: x + dx * r, y, z: z + dz * r, angle: Math.atan2(dz, dx),
        species: birds[id % 4], flights: [] });
    }
    this.perches = [...perches.values()];
    this.meadows = [];
    for (let s = 28; s < course.length; s += 93) {
      course.at(s, p);
      if (p.zone !== 0 && p.zone !== 2) continue;
      const side = sin(s) < 0 ? 1 : -1;
      const at = course.point(s, side * (p.half + 1.4), 0, new THREE.Vector3());
      at.y = course.ground(at.x, at.z);
      if (abs(at.y - p.y) < 0.65) this.meadows.push(at);
    }
  }

  tri(a, b, c, color) {
    if (this.n + 3 > MAX) return;
    const { position, color: tint } = this.mesh.geometry.attributes;
    for (const v of [a, b, c]) {
      position.setXYZ(this.n, this.x + v[0] * this.c - v[2] * this.s, this.y + v[1] * this.scale, this.z + v[0] * this.s + v[2] * this.c);
      tint.setXYZ(this.n++, ...color);
    }
  }

  draw(x, y, z, angle, scale, phase, id, butterfly = false) {
    this.x = x; this.y = y; this.z = z; this.scale = scale;
    this.c = cos(angle) * scale; this.s = sin(angle) * scale;
    const perched = phase === null, flap = perched ? 0 : sin(phase);
    const head = [0.14, perched ? 0.10 : 0.027, 0], tail = [-0.12, 0, 0];
    for (const side of [-1, 1]) {
      if (butterfly) {
        const a = 0.42 + flap * 0.88, w = cos(a) * side, h = sin(a);
        const tip = [0.17, 0.31 * h, 0.31 * w], back = [-0.13, 0.21 * h, 0.21 * w];
        this.tri(head, tail, tip, wings[id]);
        this.tri(tail, tip, back, wings[id]);
        this.tri(tip, back, [0.02, 0.32 * h, 0.32 * w], dark);
        continue;
      }
      const root = [0.01, 0.014, side * 0.047], back = [-0.17, 0.01, side * 0.035];
      this.tri(tail, head, root, dark);
      this.tri(root, head, [0.025, -0.052, 0], chest[id]);
      this.tri(root, tail, [0.025, -0.052, 0], wing);
      this.tri(tail, back, [-0.23, -0.014, side * 0.052], dark);
      this.tri(tail, [-0.23, -0.014, side * 0.052], [-0.23, -0.014, 0], dark);
      this.tri(head, [0.11, head[1] + 0.033, 0], root, dark);
      this.tri(head, [0.19, head[1] - 0.009, 0], [0.12, head[1] - 0.018, 0.018 * side], gold);
      if (perched) { this.tri(root, back, [0.07, 0.053, 0], wing); continue; }
      const elbow = [0.055, 0.045 + 0.11 * flap, side * 0.17], wrist = [-0.12, 0.02 + 0.11 * flap, side * 0.17];
      const tip = [-0.082 + 0.04 * flap, 0.24 * flap - 0.037 * cos(phase), side * (0.36 - 0.075 * flap ** 2)];
      this.tri(root, elbow, wrist, wing); this.tri(tail, root, wrist, dark);
      this.tri(elbow, wrist, tip, dark);
      this.tri(wrist, tip, [tip[0] - 0.062, tip[1] - 0.02, tip[2] * 0.86], wing);
    }
  }

  update({ camera, game }) {
    if (!game) return;
    const t = game.clock, e = camera.position, m = camera.matrixWorld.elements;
    if (game.round !== this.round) {
      for (const p of this.perches) p.flights.length = 0;
      this.round = game.round;
    }
    this.calling = null; this.n = 0;
    for (const p of this.perches) {
      const d = distance2(e, p);
      if (d > 180 ** 2) continue;
      if (!game.playback && game.phase === 'race' && t - (p.flights.at(-1) ?? -30) > 20 &&
          game.cars.some(c => Math.abs(c.speed) > 3 && distance2(c.pose, p) < (12 + Math.min(20, Math.abs(c.speed) * 0.8)) ** 2)) {
        p.flights.push(t);
      }
      let start = -Infinity;
      for (const at of p.flights) if (at <= t) start = at;
      const age = t - start;
      if (age < 20 && age > 7) continue;
      if (age >= 20 && d < 50 ** 2) {
        if (!this.calling || d < this.calling.range) {
          this.calling = p; p.range = d;
          p.pan = ((p.x - e.x) * m[0] + (p.z - e.z) * m[2]) / Math.sqrt(d + 1);
        }
        this.draw(p.x, p.y, p.z, p.angle, 1.08, null, p.id % 4);
      } else if (age <= 7) {
        for (let i = 0; i < 1 + p.id % 3; i++) {
          const u = max(0, age - i * 0.12), a = p.angle + i * 0.26 - 0.23;
          const range = 10 * u, x = p.x + cos(a) * range, z = p.z + sin(a) * range;
          const y = max(p.y + 1.9 * u + 0.56 * u ** 2 + 0.2 * sin(u * 6), this.course.ground(x, z) + 1);
          this.draw(x, y, z, a, min(1.12, (7 - u) * 2), 33 * u, p.id % 4);
        }
      }
    }
    // A pair of larger birds crossing the valley, alternating glides and flaps.
    for (const p of this.crossings) if (distance2(e, p) < 280 ** 2) for (let i = 0; i < 2; i++) {
      const a = p.phase + 0.105 * t + i * 0.13, dx = 49 * cos(a), dz = 47 * sin(a);
      const x = p.x + dx, z = p.z + dz;
      const y = max(p.y + 16 + 4 * sin(a * 2), this.course.ground(x, z) + 6);
      this.draw(x, y, z, a + PI / 2, 1.85, t % 6 < 2 ? t * 14 + i : 0.18, 0);
    }
    for (const patch of this.meadows) if (distance2(e, patch) < 32 ** 2) {
      for (let i = 0; i < 6; i++) {
        const a = t * (1.3 + i * 0.08) + i * 2.4;
        const x = patch.x + cos(a) * 0.74, z = patch.z + sin(a) * 0.74;
        this.draw(x, this.course.ground(x, z) + 0.74 + 0.28 * sin(a * 2.7), z, a + PI / 2,
          0.135, t * 62 + i * 2, i % 4, true);
      }
    }
    const g = this.mesh.geometry;
    this.mesh.visible = this.n > 0;
    g.setDrawRange(0, this.n);
    for (const a of Object.values(g.attributes)) {
      a.clearUpdateRanges(); a.addUpdateRange(0, this.n * 3); a.needsUpdate = true;
    }
  }

  dispose() { this.mesh.geometry.dispose(); this.mesh.material.dispose(); }
}
