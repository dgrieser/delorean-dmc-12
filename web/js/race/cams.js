// Race cameras: chase, far chase, bonnet, bumper, cockpit and trackside television. Also the flight
// behind the start menu, the view back, and the round the camera makes after the finish.
import * as THREE from 'three';
import { options, setOption, calm, coarse, live } from './options.js';
import { replayCamera } from './replay-camera.js';
import { TRACKSIDE } from './trackside.js';

export const VIEWS = ['chase', 'far', 'bonnet', 'bumper', 'cockpit', 'tv'];
export const VIEW_NAMES = { action: 'Action', free: 'Free', chase: 'Chase', far: 'Far chase', bonnet: 'Bonnet', bumper: 'Bumper', cockpit: 'Cockpit', tv: 'Trackside' };

const V3 = THREE.Vector3, UP = new V3(0, 1, 0);
const EYE = new V3(-0.44, 0.985, -0.37);                   // the driver's eye in the car's frame, as in js/cameras.js
// A racing driver sits closer to the wheel than the garage's seat view: otherwise roof and sun visor fill a third of the
// picture and the mirror hangs in front of every bend to the right.
const CLOSE = { x: 0.18, y: -0.01 };
const FOLLOW = {                                           // metres behind and above the car, lens at rest and at speed
  chase: { back: 5.2, up: 1.46, aim: 0.88, fov: 52, wide: 15, stiff: 5.2 },
  far: { back: 7.9, up: 2.55, aim: 0.95, fov: 50, wide: 12, stiff: 3.9 },
};
const FIXED = {                                            // place in the car's frame, tilt, lens
  bonnet: { at: new V3(0.62, 1.12, 0), tilt: -0.075, fov: 60, wide: 8 },
  bumper: { at: new V3(2.16, 0.56, 0), tilt: 0.0, fov: 62, wide: 10 },
};
// The start menu's flight, world metres. `p` and `t`: where the camera and what it looks at go from and to.
const FLIGHT = [
  { time: 17 },                                            // round the car
  { time: 12, p: [[60, 182, -20], [-120, 172, -120]], t: [[-190, 112, -240], [-352, 122, -300]], fov: 46 },   // the hairpins
  { time: 12, s: [4040, 4360], up: [34, 27], look: 120, fov: 50 },                                          // down through the forest
  { time: 12, p: [[262, 226, -72], [352, 208, -24]], t: [[392, 186, -262], [446, 184, -222]], fov: 44 },  // the viaduct
  { time: 13, s: [5700, 6080], up: [30, 24], look: 95, fov: 48 },                                           // over the village
];

const wrapAngle = a => Math.atan2(Math.sin(a), Math.cos(a));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const ease = (dt, rate) => 1 - Math.exp(-dt * rate);
const smooth = t => t * t * (3 - 2 * t);

export class RaceCams {
  constructor({ camera, course, car, pipeline }) {
    this.camera = camera; this.course = course; this.model = car; this.pipeline = pipeline;
    this.view = options.view;
    this.first = true;                                     // nothing to be springy about yet
    this.focus = null;                                     // { s, position } while the camera is far from the player's car
    this.time = 0; this.flight = { shot: 0, t: 0 }; this.round = 0; this.station = null;
    this.yaw = 0; this.dist = 5; this.lift = 0; this.lean = 0; this.nod = 0; this.pitch = 0; this.roll = 0; this.rollAway = 0; this.bend = 0; this.rough = 0; this.jolt = 0;
    this.behind = this.away = this.done = false; this.push = 0;
    this.blend = 0; this.from = { p: new V3(), q: new THREE.Quaternion(), fov: 50 };
    this._e = new THREE.Euler(0, 0, 0, 'YXZ'); this._q = new THREE.Quaternion(); this._p = {}; this._l = {}; this._u = {};
    this._a = new V3(); this._b = new V3(); this._c = new V3(); this._f = new V3(); this._aim = new V3();
  }

  // the detailed cabin is needed: not while the camera looks back over the tail or goes round the car
  get inside() { return !this.tumbling && this.view === 'cockpit' && !this.away && !this.behind && !this.done; }

  next() { this.set(VIEWS[(VIEWS.indexOf(this.view) + 1) % VIEWS.length]); }
  set(view) {
    if (view === this.view || !VIEWS.includes(view)) return;
    // From one view behind the car to the other, and over the roof to the bonnet, the camera travels;
    // the others are cuts, as a move there would lead through the bodywork.
    const travel = view === 'far' || view === 'bonnet' || (view === 'chase' && this.view === 'far');
    if (travel && !this.first && FOLLOW[this.view]) this.remember(); else this.blend = 0;
    this.view = view; this.station = null; setOption('view', view);
  }
  remember() {
    const r = this.root; if (!r) return;
    this.from.p.copy(this.camera.position).sub(r.position).applyQuaternion(this._q.copy(r.quaternion).invert());
    this.from.q.copy(this._q).multiply(this.camera.quaternion);
    this.from.fov = this.camera.fov; this.blend = 1;
  }

  // the car has been put somewhere else
  cut() { this.first = true; this.blend = 0; this.station = null; }

  // Lens for a 16:9 picture, in degrees up and down. On an upright phone the same angle would leave a slit
  // of road, so the view opens there; on a very wide screen it closes, or the edges would stretch.
  lens(deg) {
    const a = this.camera.aspect, t = Math.tan(deg * Math.PI / 360);
    const k = a < 1.6 ? Math.pow(1.6 / a, 0.58) : a > 2.2 ? 2.2 / a : 1;
    return Math.min(92, Math.atan(t * k) * 360 / Math.PI);
  }

  // Never in the ground: height of the camera above whatever lies under it.
  clear(p, hint, least) {
    const g = hint === undefined ? this.course.ground(p.x, p.z) : this.course.surface(p.x, p.z, hint, this._u).y;
    if (p.y < g + least) p.y = g + least;
  }

  update(dt, { car, root, input, game }) {
    const c = this.camera, q = car.pose; this.root = root; this.time += dt;
    if (!!car.tumbling !== !!this.tumbling) {
      this.tumbling = car.tumbling;
      if (!FOLLOW[this.view]) { this.cut(); this.pipeline?.cut(); }
    }
    const away = game.phase === 'grid', done = game.phase === 'finished';
    if (away !== this.away || done !== this.done) { this.away = away; this.done = done; this.first = true; this.blend = 0; this.round = 0; this.pipeline?.cut(); }
    this.focus = null; live.veil = 0;
    if (this.first) { this.yaw = q.yaw; this.pitch = q.pitch; this.roll = q.roll; this.dist = 0; this.push = this.lean = this.nod = this.lift = this.bend = 0; }
    this.push += (clamp(car.accel, -12, 12) - this.push) * ease(dt, 6);
    // the bend ahead, as an angle off the car's nose
    const speed = Math.abs(car.speed), ahead = this.course.at(car.s + 9 + speed * 0.62, this._p);
    const turn = wrapAngle(Math.atan2(-ahead.tz, ahead.tx) - q.yaw);
    this.bend += ((Math.abs(turn) < 1.9 ? clamp(turn, -0.75, 0.75) : 0) - this.bend) * ease(dt, 3.2);
    const rough = car.offroad * Math.min(1, speed / 12); this.rough += (rough - this.rough) * ease(dt, rough > this.rough ? 14 : 5);
    // a knock shakes the camera for a moment
    this.jolt = Math.max(this.jolt * Math.exp(-dt * 7), car.impact > 0.05 ? Math.min(1, car.impact * 1.6) : 0);

    if (this.away) this.fly(dt, root, car);
    else if (done) this.circle(dt, root, car);
    else if (game.playback && (this.view === 'action' || this.view === 'free')) replayCamera(this, root, game);
    else {
      const behind = !car.tumbling && !!input?.lookBack;
      if (behind !== this.behind) { this.behind = behind; this.first = true; this.blend = 0; this.pipeline?.cut(); }
      if (behind) this.back(root, car);
      else if (this.view === 'tv') this.trackside(dt, root, car, game);
      else if (car.tumbling && !FOLLOW[this.view]) this.follow(dt, root, car, FOLLOW.far, game);
      else if (this.view === 'cockpit') this.seat(dt, root, car);
      else if (FIXED[this.view]) this.fixed(dt, root, car, FIXED[this.view]);
      else this.follow(dt, root, car, FOLLOW[this.view] || FOLLOW.chase, game);
      if (this.blend > 0) this.travel(dt, root);
    }
    // Let the verge streak past before adding any high-speed vibration.
    // Blur builds from 54 km/h, while the camera stays steady up to 112 km/h.
    this.motion = options.motion && !calm.matches && !this.away && !done && !game.playback
      ? smooth(clamp((speed - 15) / 32, 0, 1)) : 0;
    if (this.motion && this.view !== 'tv' && speed > 31) {
      const vibration = smooth(clamp((speed - 31) / 19, 0, 1));
      this.shake(vibration * 0.008, vibration * 0.0028);
    }
    this.first = false;
    c.updateProjectionMatrix();
  }

  // ---- behind the car: a spring for the direction, one for the distance
  follow(dt, root, car, F, game) {
    const c = this.camera, q = car.pose, speed = Math.abs(car.speed), fast = Math.min(1, speed / 58);
    // On touch screens look over the roof, with more height for the wider portrait lens.
    const mobile = coarse.matches;
    if (this.first) this.rollAway = car.tumbling ? 1 : 0;
    this.rollAway += ((car.tumbling ? 1 : 0) - this.rollAway) * ease(dt, 5);
    const narrow = mobile ? smooth(clamp((1.6 - c.aspect) / 1.1, 0, 1)) : 0;
    // between where the car points and where it goes, so that a slide shows its flank
    const drift = car.speed > 4 ? wrapAngle(Math.atan2(-car.vz, car.vx) - q.yaw) : 0, want = q.yaw + clamp(drift, -0.9, 0.9) * 0.45;
    const travel = Math.hypot(car.vx, car.vz) > 3 ? Math.atan2(-car.vz, car.vx) : this.yaw;
    const delta = wrapAngle((car.tumbling ? travel : want) - this.yaw);
    this.yaw += clamp(delta * ease(dt, car.tumbling ? 3 : F.stiff + speed * 0.06), -dt * 3, dt * 3);
    const back = F.back + 1.9 * this.rollAway + (mobile && F === FOLLOW.chase ? 0.85 : 0) + fast * 0.9 + clamp(this.push * 0.055, -0.45, 0.4);
    this.dist = this.dist ? this.dist + (back - this.dist) * ease(dt, 5) : back;
    this.pitch += ((car.tumbling ? 0 : q.pitch) - this.pitch) * ease(dt, 5);
    // a car close behind would fill the lens: look over it
    let over = 0;
    for (let i = 1; i < game.cars.length; i++) {
      const o = game.cars[i].pose, d = Math.hypot(o.x - c.position.x, o.z - c.position.z);
      over = Math.max(over, clamp((3.4 - d) / 1.4, 0, 1));
    }
    this.lift += (over * 1.05 - this.lift) * ease(dt, 4);
    const height = mobile ? F.back * (0.13 + narrow * 0.22) + fast * 0.5 : 0;
    const p = this._a, up = F.up + this.rollAway * 0.8 + height + fast * 0.12 + this.lift, cos = Math.cos(this.yaw), sin = Math.sin(this.yaw);
    p.set(q.x - cos * this.dist, q.y + up - Math.sin(this.pitch) * this.dist * 0.9, q.z + sin * this.dist);
    if (Math.abs(car.lateral) < this.course.at(car.s, this._u).half + 1) this.keepToRoad(p, car, 0.55);
    this.clear(p, car.s, 0.55);
    // a crest between car and camera must not hide the car
    this._b.set((p.x + q.x) / 2, 0, (p.z + q.z) / 2);
    const crest = this.course.surface(this._b.x, this._b.z, car.s, this._u).y + 0.5, line = (p.y + q.y + 0.9) / 2;
    if (crest > line) p.y += 2 * (crest - line);
    c.position.copy(p);
    c.fov = this.lens(calm.matches ? F.fov + 5 : F.fov + F.wide * Math.pow(fast, 1.2)); c.near = 0.25;
    // into the bend: the aim goes ahead of the car and to the side the road takes
    const look = q.yaw + this.bend * (0.12 + 0.36 * Math.min(1, speed / 14));
    const aim = this.yaw + clamp(wrapAngle(look - this.yaw), -0.75, 0.75) * (1 - this.rollAway);
    const reach = (4 + speed * 0.10) * (1 - 0.88 * this.rollAway);
    this._aim.set(q.x + Math.cos(aim) * reach, 0, q.z - Math.sin(aim) * reach);
    if (mobile) {
      // Frame the car two thirds down the screen. In portrait leave room for the
      // back of the car (17% of the picture) and the brake pedal below it (135px).
      const center = c.aspect < 1 ? clamp(0.83 - 135 / (this.pipeline?.viewportHeight ?? innerHeight), 0.60, 0.68) : 0.655;
      const down = Math.atan2(p.y - q.y - 0.6, Math.hypot(p.x - q.x, p.z - q.z));
      const offset = Math.atan((2 * center - 1) * Math.tan(c.fov * Math.PI / 360));
      this._aim.y = p.y - Math.tan(down - offset) * Math.hypot(p.x - this._aim.x, p.z - this._aim.z);
    } else this._aim.y = q.y + F.aim + Math.sin(this.pitch) * reach - Math.max(0, 1 - c.aspect) * 1.5;
    c.lookAt(this._aim);
    c.rotateZ(-Math.sin(q.roll) * (car.tumbling ? 0.045 : 0.3));
    if (!calm.matches) this.shake(this.rough * 0.018 + this.jolt * 0.05, this.rough * 0.004 + this.jolt * 0.018);
  }

  // Trees, houses and rock stand beside the road; a camera above the road meets none of them.
  keepToRoad(p, car, spare) {
    const l = this.course.locate(p.x, p.z, car.s - 4, this._l), at = this.course.at(l.s, this._u);
    const side = Math.max(at.half + (at.zone === 1 ? 0.1 : spare), Math.min(Math.abs(car.lateral || 0) + 0.3, at.half + 6));
    if (Math.abs(l.lateral) <= side || l.d > 40) return;
    const to = clamp(l.lateral, -side, side) - l.lateral;
    p.x -= at.tz * to; p.z += at.tx * to;
  }

  // ---- on the car
  fixed(dt, root, car, F) {
    const c = this.camera, fast = Math.min(1, Math.abs(car.speed) / 58), q = car.pose;
    const M = this.bodyMatrix(root);
    c.position.copy(F.at).applyMatrix4(M);
    this.stand(dt, M, 11);
    this._e.set(this.pitch + F.tilt - Math.max(0, 1 - c.aspect) * 0.12, this.heading - Math.PI / 2 + this.bend * 0.10, -this.roll * 0.7);
    c.quaternion.setFromEuler(this._e);
    if (!calm.matches) this.shake(0.0012 + this.rough * 0.012 + this.jolt * 0.02, 0.0006 + this.rough * 0.006 + this.jolt * 0.02);
    this.clear(c.position, car.s, 0.3);
    c.fov = this.lens(F.fov + (calm.matches ? 4 : F.wide * fast)); c.near = 0.25;
    this.yaw = q.yaw; this.dist = 0;
  }

  // The driver: the eyes keep the horizon steadier than the car does, look where the road goes, and the
  // head leans into the bend and nods under the brakes.
  seat(dt, root, car) {
    const c = this.camera, speed = Math.abs(car.speed), fast = Math.min(1, speed / 58), k = calm.matches ? 0.3 : 1;
    const M = this.bodyMatrix(root), side = clamp(car.latAccel / 9, -1, 1);           // + = to the left
    this.lean += (side - this.lean) * ease(dt, 3.6);
    this.nod += (clamp(-this.push / 10, -0.6, 1) - this.nod) * ease(dt, 5);
    const eye = this.model?.cameraEyes?.driver; if (eye) this._b.fromArray(eye); else this._b.copy(EYE);
    this._b.x += CLOSE.x; this._b.y += CLOSE.y;
    this._b.x += this.nod * 0.035 * k; this._b.y -= (Math.abs(this.lean) * 0.012 + Math.max(0, this.nod) * 0.008) * k; this._b.z -= this.lean * 0.055 * k;
    c.position.copy(this._b).applyMatrix4(M);
    this.stand(dt, M, 13);
    // to the left the windscreen pillar is close: look less far that way
    this._e.set(this.pitch - 0.085 - Math.max(0, this.nod) * 0.012 * k, this.heading - Math.PI / 2 + this.bend * (this.bend > 0 ? 0.2 : 0.32), -this.roll * 0.75 + this.lean * 0.045 * k);
    c.quaternion.setFromEuler(this._e);
    if (!calm.matches) this.shake(0.0007 + this.rough * 0.009 + this.jolt * 0.02, 0.0005 + this.rough * 0.004 + this.jolt * 0.022);
    c.fov = this.lens(calm.matches ? 58 : 57 + 4 * fast); c.near = 0.05;
    this.yaw = car.pose.yaw; this.dist = 0;
  }

  // the sprung body, whose roll and dive the seat views feel
  bodyMatrix(root) { const b = this.model?.body; if (!b) { root.updateWorldMatrix(true, false); return root.matrixWorld; } b.updateWorldMatrix(true, false); return b.matrixWorld; }

  // heading, and pitch and roll without the jitter, of a matrix whose x axis is the car's nose
  stand(dt, M, rate) {
    const e = M.elements, k = this.first ? 1 : ease(dt, rate);
    // the head follows the car with a moment's delay, which takes the twitching of quick corrections out of the picture
    const to = Math.atan2(-e[2], e[0]); this.heading = this.first ? to : this.heading + wrapAngle(to - this.heading) * ease(dt, 13);
    this.pitch += (Math.asin(clamp(e[1], -1, 1)) - this.pitch) * k;
    this.roll += (-Math.asin(clamp(e[9], -1, 1)) - this.roll) * k;       // + = right side lower
  }

  // small, never twice the same: sines whose periods do not fit into each other
  shake(move, turn) {
    const t = this.time * 6.2832, c = this.camera;
    c.position.y += move * (Math.sin(t * 7.3) * 0.6 + Math.sin(t * 11.9 + 1.3) * 0.4);
    c.rotateX(turn * (Math.sin(t * 6.1 + 0.7) * 0.6 + Math.sin(t * 13.7) * 0.4));
    c.rotateZ(turn * 0.7 * Math.sin(t * 4.7 + 2.1));
  }

  // ---- over the shoulder: from the tail, or for the views from behind, from ahead of the car
  back(root, car) {
    const c = this.camera, q = car.pose, F = FOLLOW[this.view] || (this.view === 'tv' ? FOLLOW.chase : null);
    if (F) {
      const p = this._a.set(F.back, F.up + 0.1, 0).applyQuaternion(root.quaternion).add(root.position);
      this.keepToRoad(p, car, 0.4); this.clear(p, car.s, 0.55);
      c.position.copy(p); c.lookAt(q.x, q.y + 0.8, q.z);
    } else {
      c.position.set(-2.3, 1.12, 0).applyQuaternion(root.quaternion).add(root.position);
      this._e.set(-q.pitch - 0.05, q.yaw + Math.PI / 2, q.roll); c.quaternion.setFromEuler(this._e);
    }
    c.fov = this.lens(58); c.near = 0.25;
  }

  // ---- television: fixed places beside the road (tools/course/trackside.py), each for its part of the lap
  trackside(dt, root, car, game) {
    const c = this.camera, n = this.course.length, inPart = (T, more) => { const d = (car.s - T.from + more + n * 2) % n; return d < (T.to - T.from + n) % n + more * 2; };
    let cut = false;
    if (!this.station || !inPart(this.station, 6)) {
      const T = TRACKSIDE.find(t => inPart(t, 0)) || TRACKSIDE[0];
      cut = T !== this.station; this.station = T;
    }
    const T = this.station;
    c.position.set(T.x, T.y, T.z); this.clear(c.position, undefined, 1.2);
    // the operator leads the car a little and never quite holds it still
    const lead = Math.min(3.2, Math.abs(car.speed) * 0.09), q = car.pose;
    this._b.set(q.x + Math.cos(q.yaw) * lead, q.y + 0.62, q.z - Math.sin(q.yaw) * lead);
    if (cut || this.first) { this._aim.copy(this._b); this.pipeline?.cut(); } else this._aim.lerp(this._b, ease(dt, 9));
    const d = c.position.distanceTo(this._aim), frame = 2.3 + d * 0.030;
    const fov = clamp(Math.atan(frame / d) * 360 / Math.PI, 5, 58);
    this.zoom = cut || this.first ? fov * 1.12 : this.zoom + (fov - this.zoom) * ease(dt, 2.6);
    c.lookAt(this._aim);
    if (!calm.matches) { const t = this.time; c.rotateX(0.0011 * Math.sin(t * 1.7) * this.zoom / 30); c.rotateY(0.0014 * Math.sin(t * 1.1 + 1) * this.zoom / 30); }
    c.fov = this.lens(this.zoom); c.near = 0.4;
    this.yaw = q.yaw; this.dist = 0;
  }

  // ---- behind the start menu
  fly(dt, root, car) {
    const c = this.camera, F = this.flight, q = car.pose, still = calm.matches;
    if (this.first) { F.shot = F.t = 0; }
    if (!still) F.t += dt;
    if (F.t >= FLIGHT[F.shot].time) { F.t = 0; F.shot = (F.shot + 1) % FLIGHT.length; this.pipeline?.cut(); }
    const S = FLIGHT[F.shot], k = F.t / S.time;
    if (S.time - F.t < 0.45) live.veil = 1 - (S.time - F.t) / 0.45; else if (F.t < 0.6 && !this.first && !still) live.veil = 1 - F.t / 0.6;
    if (!S.p && !S.s) {
      // The car stands to the right of the menu, seen from ahead and then along its flank.
      const a = q.yaw - 0.62 + k * 0.95, r = 6.4 - k * 0.5, side = c.aspect > 1.2 ? 1 : 0;
      const p = this._a.set(q.x + Math.cos(a) * r, q.y + 1.25 + k * 0.35, q.z - Math.sin(a) * r);
      this.keepToRoad(p, car, 0.3); this.clear(p, car.s, 0.8);              // on this side of the guard rail
      c.position.copy(p); this._b.set(q.x, q.y + 0.55 - (side ? 0 : 0.9), q.z); c.lookAt(this._b);
      if (side) c.rotateY(0.13); c.fov = this.lens(38); c.near = 0.25;
      return;
    }
    const e = k * 0.86 + smooth(k) * 0.14, p = this._a, t = this._b;
    if (S.p) {
      p.set(...S.p[0]).lerp(this._c.set(...S.p[1]), e); t.set(...S.t[0]).lerp(this._c.set(...S.t[1]), e);
      const at = this.course.locate(t.x, t.z, undefined, this._l); this.focus = this.spot(at.s, p);
    } else {
      const s = S.s[0] + (S.s[1] - S.s[0]) * e, up = S.up[0] + (S.up[1] - S.up[0]) * e;
      this.course.point(s, -4, up, p); this.course.point(s + S.look, 0, 0, t);
      // a road of short bends would swing the camera about: average the aim
      this.course.point(s + S.look * 1.6, 0, 0, this._c); t.lerp(this._c, 0.5); this.focus = this.spot(s + 40, p);
    }
    this.clear(p, undefined, 22);
    c.position.copy(p); c.lookAt(t); if (c.aspect > 1.2) c.rotateY(0.12);          // the menu covers the left
    c.fov = this.lens(S.fov); c.near = 0.5;
  }
  spot(s, position) { const f = this.spot_ ||= { s: 0, position: new V3() }; f.s = (s + this.course.length) % this.course.length; f.position.copy(position); return f; }

  // ---- after the finish: once round the car, slowly
  circle(dt, root, car) {
    const c = this.camera, q = car.pose; this.round += dt;
    const a = q.yaw - 0.55 + (calm.matches ? 0 : this.round * 0.11), p = this._a.set(q.x + Math.cos(a) * 6.3, q.y + 1.35, q.z - Math.sin(a) * 6.3);
    this.keepToRoad(p, car, 0.3); this.clear(p, car.s, 0.7);
    c.position.copy(p); this._b.set(q.x, q.y + 0.6 - Math.max(0, 1 - c.aspect) * 3, q.z); c.lookAt(this._b);     // upright, the table covers the lower half
    if (c.aspect > 1.2) c.rotateY(0.12);
    c.fov = this.lens(40); c.near = 0.25; this.yaw = q.yaw; this.dist = 0; this.blend = 0;
  }

  // from the last view to this one, in the car's frame and over its roof
  travel(dt, root) {
    this.blend = Math.max(0, this.blend - dt / 0.55);
    const c = this.camera, k = smooth(1 - this.blend), F = this.from;
    const to = this._a.copy(c.position).sub(root.position).applyQuaternion(this._q.copy(root.quaternion).invert()), tq = this._q.multiply(c.quaternion);
    to.lerpVectors(F.p, to, k); if (this.view === 'bonnet') to.y += Math.sin(k * Math.PI) * 0.75;
    c.position.copy(to).applyQuaternion(root.quaternion).add(root.position);
    tq.slerp(F.q, 1 - k); c.quaternion.copy(root.quaternion).multiply(tq);
    c.fov = F.fov + (c.fov - F.fov) * k;
  }
}
