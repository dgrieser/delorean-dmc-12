// What the cars look like in the race. The show car has 800 000 triangles, most of them in its cabin: it is
// drawn only for the view from the driver's seat, and without what cannot be seen from there. Every
// other view, and all rivals, use the race versions made by tools/model/race_car.py, instanced per level:
//   A  the player's car from outside       B  the same on phones, rivals close by
//   C  rivals further away                 D  rivals in the distance (one mesh)
import * as THREE from 'three';
import { loadPacked } from '../loader.js';
import { fetchBinary } from '../fetchbin.js';
import { createLooks } from './car-looks.js';
import { Reflections } from './reflections.js';
import { Effects } from './effects.js';
import { RaceSound } from './sound.js';

const CARS = 8, WHEELS = ['FL', 'FR', 'RL', 'RR'], BASE = 2.434, TRACK = 1.56;
const MIRRORS = 7;                                              // layer of what only the mirrors show
const SHUTTER = 1 / 90;                                         // seconds; as in wheel-blur.js
const M = new THREE.Matrix4(), W = new THREE.Matrix4(), VP = new THREE.Matrix4(), Q = new THREE.Quaternion(), E = new THREE.Euler();
const P = new THREE.Vector3(), ONE = new THREE.Vector3(1, 1, 1), FRUSTUM = new THREE.Frustum(), BALL = new THREE.Sphere();
const { smoothstep, clamp } = THREE.MathUtils;

// Instances of several meshes that share place and look.
class Fleet {
  constructor(max) {
    this.max = max; this.count = 0; this.meshes = [];
    this.matrix = new THREE.InstancedBufferAttribute(new Float32Array(max * 16), 16).setUsage(THREE.DynamicDrawUsage);
    this.look = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4).setUsage(THREE.DynamicDrawUsage);
  }
  mesh(name, geometry, material, order = 0) {
    geometry.setAttribute('aCar', this.look);
    const m = new THREE.InstancedMesh(geometry, material, 0);
    m.instanceMatrix = this.matrix; m.name = name; m.frustumCulled = false; m.receiveShadow = true; m.renderOrder = order; m.visible = false;
    this.meshes.push(m);
    return m;
  }
  begin() { this.count = 0; }
  put(matrix, livery, brake = 0, reverse = 0, lights = 1) {
    if (this.count >= this.max) return;
    matrix.toArray(this.matrix.array, this.count * 16);
    const a = this.look.array, i = this.count++ * 4;
    a[i] = livery; a[i + 1] = brake; a[i + 2] = reverse; a[i + 3] = lights;
  }
  end() {
    for (const m of this.meshes) { m.count = this.count; m.visible = this.count > 0; }
    if (this.count) this.matrix.needsUpdate = this.look.needsUpdate = true;
  }
}

export class Garage {
  // ctx: the race's context with the course
  constructor(ctx) {
    this.ctx = ctx; this.group = new THREE.Group(); this.group.name = 'Garage';
    this.on = false; this.inside = null; this.states = new Map();
  }

  async load() {
    const { car, lib, lite, renderer } = this.ctx;
    const [root] = await Promise.all([loadPacked('assets/course/car/race', () => null), this.loadSeat('assets/course/car/seat')]);
    const geo = {};
    root.traverse(o => { if (o.isMesh) geo[o.name] = dress(o.geometry); });
    const looks = this.looks = createLooks({ car, lib, lite });
    this.places = WHEELS.map(k => ({ at: car.wheels[k].pos.position.clone(), radius: car.wheels[k].radius, right: k[1] === 'R' }));

    // --- fleets
    this.fleets = {};
    const add = (key, max, parts) => {
      const f = this.fleets[key] = new Fleet(max);
      for (const [name, g, material, order] of parts) if (g) this.group.add(f.mesh(name, g, material, order));
    };
    for (const [level, max] of lite ? [['B', 2], ['C', CARS], ['D', CARS]] : [['A', 1], ['B', CARS], ['C', CARS], ['D', CARS]]) {
      const g = part => geo[`${level}_${part}`];
      if (g('steel')) brush(g('steel'));
      const paint = level === (lite ? 'B' : 'A') ? withWipers(g('paint'), car) : g('paint');
      add(level, max, [['steel', g('steel'), looks.steel], ['paint', paint, looks.paint], ['lens', g('lens'), looks.lens], ['beam', g('beam'), looks.beam], ['glass', g('glass'), looks.glass, 6]].map(p => [level + '_' + p[0], ...p.slice(1)]));
      if (g('wheelF')) for (const axle of 'FR') add(level + axle, max * 2, [[level + '_wheel' + axle, g('wheel' + axle), looks.paint]]);
    }
    for (const axle of 'FR') {
      const disc = this.ctx.wheelBlur?.discs.find(d => d.name === 'wheel_blur_' + axle + 'L');
      if (disc) add('blur' + axle, CARS * 2, [['wheel_blur_' + axle, thin(disc.geometry), looks.blur, 1]]);
    }
    // One low mesh per car throws its shadow. It must not show in the picture: its triangles are only
    // there while the shadow map is drawn.
    const none = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, side: THREE.DoubleSide });
    add('shadow', CARS, [['car_shadow', join([geo.X_shell, geo.X_wheels]), none]]);
    add('sitting', 1, [['cabin_shadow', join([geo.X_cabin]), none]]);
    for (const m of [...this.fleets.shadow.meshes, ...this.fleets.sitting.meshes]) {
      m.castShadow = true; m.receiveShadow = false; m.geometry.setDrawRange(0, 0);
      m.onBeforeShadow = () => { m.geometry.setDrawRange(0, Infinity); };
      m.onAfterShadow = () => { m.geometry.setDrawRange(0, 0); };
    }

    // --- light on the steel
    this.reflections = new Reflections({ renderer, lite });
    await this.reflections.load().catch(e => console.warn('No reflections:', e.message));
    for (const m of [looks.steel, looks.paint, looks.glass, looks.lens, looks.beam, looks.blur]) m.envMap = this.reflections.texture;

    this.effects = new Effects(this.ctx);
    this.group.add(this.effects.group);
    this.sound = this.ctx.audio ? new RaceSound(this.ctx) : null;
  }

  // The show car as the driver sees it: shorter index lists for the same vertices (race_car.py --seat),
  // and the names of what he never sees or sees in the mirrors only.
  async loadSeat(url) {
    const [head, data] = await Promise.all([fetch(url + '.json').then(r => { if (!r.ok) throw new Error(`${url}: ${r.status}`); return r.json(); }), fetchBinary(url + '.bin')]);
    const bytes = new Uint8Array(data), names = {}, meshes = [], unseen = new Set(this.ctx.lite ? [...head.unseen, ...head.fine] : head.unseen), glimpsed = new Set(head.mirror);
    this.ctx.car.root.traverse(o => {
      if (!o.isMesh) return;
      const k = names[o.name] = (names[o.name] ?? -1) + 1, key = `${o.name}#${k}`, list = !k && head.meshes[o.name];
      let index = null;
      if (list && o.geometry.index) {
        const n = o.geometry.attributes.position.count, a = new (n < 65536 ? Uint16Array : Uint32Array)(list[1]);
        for (let i = 0, p = list[0], at = 0; i < a.length; i++) {
          let v = 0, shift = 0, b;
          do { b = bytes[p++]; v |= (b & 127) << shift; shift += 7; } while (b & 128);
          a[i] = at += v & 1 ? -(v + 1 >> 1) : v >> 1;
        }
        index = new THREE.BufferAttribute(a, 1);
      }
      meshes.push({ o, index, hide: unseen.has(key), mirror: glimpsed.has(key) });
    });
    this.seat = meshes;
  }

  // Take the show car over: its shadows, small lamps and surroundings are the race's while this lasts.
  enter() {
    if (this.on) return;                                       // what is kept is the show car's, not the race's
    const { car, lamps, env, renderer, scene, camera } = this.ctx, keep = this.keep = { lights: [], meshes: [], materials: [], contact: env.contact?.mesh.visible };
    this.on = true; this.inside = null; this.states.clear();
    for (const l of Object.values(lamps.spill || {})) { keep.lights.push(l); l.visible = false; }
    if (env.contact) env.contact.mesh.visible = false;
    // from the seat a pane mirrors the dark cabin, not the sky: little of the surroundings on glass
    const seen = new Set();
    for (const { o, index, hide, mirror } of this.seat) {
      keep.meshes.push([o, o.castShadow, o.visible, o.geometry.index, o.layers.mask]);
      o.castShadow = false;
      if (hide) o.visible = false;
      if (index) o.geometry.index = index;
      if (mirror) o.layers.set(MIRRORS);
      for (const m of [].concat(o.material)) if (m.isMeshStandardMaterial && !m.envMap && !seen.has(m)) { seen.add(m); keep.materials.push([m, m.envMapIntensity]); m.envMap = this.reflections.texture; m.envMapIntensity = m.transparent ? 0.3 : 1; }
    }
    // Shaders for both ways of seeing the car, so that the first change of view does not stutter. They are
    // others for a picture in a buffer (post.js) than for the screen.
    const rt = renderer.getRenderTarget(), buffer = this.buffer ||= new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType });
    renderer.setRenderTarget(buffer); renderer.compile(car.root, camera, scene); renderer.compile(this.group, camera, scene); renderer.setRenderTarget(rt);
  }

  leave() {
    if (!this.on) return;
    const { car, env } = this.ctx, keep = this.keep;
    this.on = false; car.root.visible = true;
    for (const l of keep.lights) l.visible = true;
    if (env.contact) env.contact.mesh.visible = keep.contact;
    for (const [o, cast, visible, index, layers] of keep.meshes) { o.castShadow = cast; o.visible = visible; o.geometry.index = index; o.layers.mask = layers; }
    for (const [m, k] of keep.materials) { m.envMap = null; m.envMapIntensity = k; }
    this.effects.clear(); this.sound?.leave();
  }

  // the race's view of a car that game.js knows nothing about: wheel turn, lamps, level of detail
  state(car, i) {
    let s = this.states.get(car);
    if (!s) this.states.set(car, s = { livery: car.livery ?? i, turn: [i, i + 1, i + 2, i + 3], brake: 0, level: '', dist: 0, matrix: new THREE.Matrix4() });
    return s;
  }

  update(game, view, dt) {
    this.enter();
    const { car: show, lite } = this.ctx, cam = view.camera, F = this.fleets;
    if (this.inside !== view.inside) { this.inside = view.inside; show.root.visible = view.inside; }
    for (const k in F) F[k].begin();
    FRUSTUM.setFromProjectionMatrix(VP.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
    const zoom = Math.tan(cam.fov * Math.PI / 360) / 0.52;
    for (let i = 0; i < game.cars.length && i < CARS; i++) {
      const car = game.cars[i], me = car === game.player, s = this.state(car, i), q = car.pose;
      // physics.js: roll > 0 = right side down
      s.matrix.compose(P.set(q.x, q.y, q.z), Q.setFromEuler(E.set(q.roll, q.yaw, q.pitch, 'YZX')), ONE);
      const d = s.dist = P.distanceTo(cam.position) * zoom;
      const moving = this.roll(car, s, view.paused ? 0 : dt);
      const braking = car.gear === 'R' ? car.brake > 0.05 : (car.brake ?? 0) > 0.05 || !!car.hold;
      s.brake += ((braking ? 1 : 0) - s.brake) * Math.min(1, dt * (braking ? 25 : 11));
      if (P.distanceTo(cam.position) < (lite ? 40 : 70)) F.shadow.put(s.matrix, 0);
      if (me && view.inside) { F.sitting.put(s.matrix, 0); continue; }
      BALL.center.copy(P); BALL.center.y += 0.6; BALL.radius = 2.7;
      const ahead = FRUSTUM.intersectsSphere(BALL);
      if (!ahead && !view.inside) { s.level = ''; continue; }  // from the seat, the mirrors show who is behind
      // a little further out before it changes back, or a car at the limit would flicker
      const near = me ? 1e9 : (lite ? 7 : view.inside ? 11 : 17) + (s.level === 'B' ? 2 : 0), mid = (lite ? 55 : 95) + (s.level === 'C' ? 6 : 0);
      const level = s.level = me ? (lite ? 'B' : 'A') : ahead && d < near && F.B.count < F.B.max ? 'B' : d < mid ? 'C' : 'D';
      F[level].put(s.matrix, s.livery, s.brake, car.gear === 'R' ? 1 : 0, 1);
      if (level === 'A' || level === 'B') this.wheels(car, s, level, moving);
    }
    for (const k in F) F[k].end();
    this.reflections.update(game.player.s);
    this.effects.update(game, view, view.paused ? 0 : dt, this.states);
    this.sound?.update(game, view, dt, view.paused);
  }

  // turn the wheels; returns how much of a turn the shutter sees
  roll(car, s, dt) {
    for (let k = 0; k < 4; k++) {
      const w = car.wheels?.[k], spin = k > 1 && w && car.throttle > 0.5 ? 1 + w.slip * 0.6 : 1;
      s.turn[k] = (s.turn[k] - car.speed * spin / this.places[k].radius * dt) % (2 * Math.PI);
    }
    return smoothstep(Math.abs(car.speed) / 0.285 * SHUTTER, 0.06, 0.42);
  }

  wheels(car, s, level, blur) {
    const steer = car.steer || 0, a = Math.abs(steer), R = a > 1e-4 ? BASE / Math.tan(a) : 0;
    for (let k = 0; k < 4; k++) {
      const { at, right } = this.places[k], axle = k < 2 ? 'F' : 'R', w = car.wheels?.[k];
      const angle = k > 1 || !R ? 0 : Math.sign(steer) * Math.atan(BASE / (R + (right === steer > 0 ? -1 : 1) * TRACK / 2));      // the inner wheel turns further
      Q.setFromEuler(E.set(0, (right ? Math.PI : 0) - angle, s.turn[k] * (right ? -1 : 1), 'YXZ'));
      W.compose(P.set(at.x, at.y + clamp(w?.travel ?? 0, -0.09, 0.09), at.z), Q, ONE).premultiply(s.matrix);
      this.fleets[level + axle].put(W, 100 + s.livery);
      if (blur > 0.01) this.fleets['blur' + axle]?.put(W, 100, blur);
    }
  }
}

// --- geometry ---------------------------------------------------------------------------------------
// the container's single channels, bundled the way the shaders read them
function dress(g) {
  const A = g.attributes, n = A.position.count, bundle = (name, keys) => {
    if (!A[keys[0]]) return;
    const out = new Uint8Array(n * keys.length);
    keys.forEach((k, j) => { const src = A[k].array; for (let i = 0; i < n; i++) out[i * keys.length + j] = src[i]; g.deleteAttribute(k); });
    g.setAttribute(name, new THREE.BufferAttribute(out, keys.length, true));
  };
  bundle('tint', ['cr', 'cg', 'cb']); bundle('surf', ['rough', 'metal', 'ao', 'kind']);
  if (A.ao) g.setAttribute('ao2', A.ao);
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.6, 0), 2.8);
  return g;
}

// Direction of the brushing: along the car, across it on nose and tail (the same rule as in main.js).
function brush(g) {
  const p = g.attributes.position, m = g.attributes.normal, n = p.count, uv = new Float32Array(n * 2), tan = new Float32Array(n * 4);
  const N = new THREE.Vector3(), t = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    N.fromBufferAttribute(m, i);
    const across = Math.abs(N.x) > 0.72;
    uv[i * 2] = across ? p.getZ(i) : p.getX(i); uv[i * 2 + 1] = across ? p.getY(i) : 0.8 * Math.atan2(p.getZ(i), p.getY(i) - 0.55);
    t.set(across ? 0 : 1, 0, across ? 1 : 0).addScaledVector(N, -(across ? N.z : N.x));
    if (t.lengthSq() < 1e-6) t.set(0, 1, 0).addScaledVector(N, -N.y);
    t.normalize().toArray(tan, i * 4); tan[i * 4 + 3] = 1;
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setAttribute('tangent', new THREE.BufferAttribute(tan, 4));
}

function join(list) {
  const g = new THREE.BufferGeometry(), pos = [], idx = []; let base = 0;
  for (const m of list) { const p = m.attributes.position; pos.push(p.array); for (const i of m.index.array) idx.push(i + base); base += p.count; }
  const all = new Float32Array(base * 3); let o = 0;
  for (const p of pos) { all.set(p, o); o += p.length; }
  g.setAttribute('position', new THREE.BufferAttribute(all, 3)); g.setIndex(idx);
  return g;
}

// The wipers are built by the page itself (wipers.js): copy them in, parked.
function withWipers(g, car) {
  const parts = [], toBody = new THREE.Matrix4(), N = new THREE.Matrix3(), v = new THREE.Vector3();
  car.root.updateMatrixWorld(true);
  const inv = car.body.matrixWorld.clone().invert();
  car.wipers?.group.traverse(o => { if (o.isMesh && o.geometry.index) parts.push(o); });
  if (!parts.length) return g;
  const n0 = g.attributes.position.count, n = parts.reduce((a, o) => a + o.geometry.attributes.position.count, n0), idx = [...g.index.array];
  const grow = (name, size, Type) => { const a = new Type(n * size); a.set(g.attributes[name].array); return a; };
  const pos = grow('position', 3, Float32Array), nor = grow('normal', 3, Float32Array), uv = grow('uv', 2, Float32Array), tint = grow('tint', 3, Uint8Array), surf = grow('surf', 4, Uint8Array);
  let k = n0;
  for (const o of parts) {
    const G = o.geometry, C = G.attributes.color, c = o.material.color;
    toBody.multiplyMatrices(inv, o.matrixWorld); N.getNormalMatrix(toBody);
    for (const i of G.index.array) idx.push(i + k);
    for (let i = 0; i < G.attributes.position.count; i++, k++) {
      v.fromBufferAttribute(G.attributes.position, i).applyMatrix4(toBody).toArray(pos, k * 3);
      v.fromBufferAttribute(G.attributes.normal, i).applyMatrix3(N).normalize().toArray(nor, k * 3);
      uv[k * 2] = 268 / 1024; uv[k * 2 + 1] = 524 / 1024;
      [c.r * (C ? C.getX(i) : 1), c.g * (C ? C.getY(i) : 1), c.b * (C ? C.getZ(i) : 1)].forEach((x, j) => { tint[k * 3 + j] = 255 * x ** (1 / 2.2); });
      surf[k * 4] = 255 * o.material.roughness; surf[k * 4 + 1] = 0; surf[k * 4 + 2] = 255; surf[k * 4 + 3] = 0;
    }
  }
  const out = new THREE.BufferGeometry();
  for (const [name, a, size, norm] of [['position', pos, 3], ['normal', nor, 3], ['uv', uv, 2], ['tint', tint, 3, true], ['surf', surf, 4, true]]) out.setAttribute(name, new THREE.BufferAttribute(a, size, !!norm));
  out.setIndex(idx); out.boundingSphere = g.boundingSphere;
  return out;
}

// The averaged wheel of wheel-blur.js with a sixth of its triangles.
function thin(src) {
  const S = 64, A = src.attributes, rings = A.position.count / (S + 1), pick = [], idx = [], step = 2;
  for (let r = 0; r < rings; r += 3) pick.push(r);
  if (pick.at(-1) !== rings - 1) pick.push(rings - 1);
  const n = S / step + 1, g = new THREE.BufferGeometry();
  for (const [name, size] of [['position', 3], ['normal', 3], ['color', 3]]) {
    const out = new Float32Array(pick.length * n * size);
    pick.forEach((r, i) => { for (let s = 0; s < n; s++) for (let c = 0; c < size; c++) out[(i * n + s) * size + c] = A[name].array[(r * (S + 1) + s * step) * size + c]; });
    g.setAttribute(name, new THREE.BufferAttribute(out, size));
  }
  for (let i = 1; i < pick.length; i++) for (let s = 0; s < n - 1; s++) { const a = i * n + s, b = a - n; idx.push(b, b + 1, a, b + 1, a + 1, a); }
  g.setIndex(idx);
  return g;
}
