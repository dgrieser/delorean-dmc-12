// Camera modes: orbit, free roam, driver, passenger, cinematic. Smooth transitions.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const EYE = { driver: new THREE.Vector3(-0.44, 0.985, -0.37), passenger: new THREE.Vector3(-0.44, 0.975, 0.37) };

// Points on the controls and on the moving parts in the body frame (metres).
// Include both ends of a gesture in the shot, even from the opposite seat.
const MAX_SEAT_FOV = 115;
const GLANCE_FOV = { hood: 46, lid: 30, doorL: 68, doorR: 68, gear: 32, handbrake: 35, stalk: 30, wipe: 54, windowL: 66, windowR: 66 };
const GLANCES = {
  hood: [[1.55, 0.99, 0]],
  lid: [[-0.94, 1.045, 0]],
  doorL: [[-0.015, 0.75, -0.8], [-0.015, 1.31, -0.8]],
  doorR: [[-0.015, 0.75, 0.8], [-0.015, 1.31, 0.8]],
  handbrake: [[0.04, 0.38, -0.67], [0.23, 0.53, -0.63]],
  gear: [[0.14, 0.53, -0.02], [0.14, 0.71, -0.02]],
  stalk: [[0.25, 0.69, -0.57], [0.27, 0.71, -0.49]],
  hazard: [[0.34, 0.59, 0.053], [0.36, 0.76, -0.36]],
  wipe: [[0.24, 0.67, -0.17], [0.72, 0.97, 0]],
  windowL: [[-0.055, 0.53, -0.048], [-0.035, 0.88, -0.77]],
  windowR: [[-0.055, 0.53, 0.025], [-0.035, 0.88, 0.77]],
  lights: [[0.265, 0.52, -0.063], [0.4, 0.76, -0.4]],
  cabin: [[0.005, 1.077, 0], [0.15, 0.96, 0]],
  fan: [[0.35, 0.55, 0.025]], radio: [[0.36, 0.64, 0]],
  glove: [[0.58, 0.7, 0.38]],
  visorL: [[0.05, 1.04, -0.27]], visorR: [[0.05, 1.04, 0.27]],
  visor: [[0.05, 1.04, -0.27], [0.05, 1.04, 0.27]],
};

// head movement that brings the ignition lock into view, metres and radians
const LEAN = { head: new THREE.Vector3(0.2, -0.12, 0.39), yaw: 0.5, pitch: -0.24, zoom: 0.78 };
// lower body and cabin, metres in the car's frame
const SHELL = [[[-2.15, 0, -0.95], [2.15, 0.82, 0.95]], [[-1.75, 0, -0.80], [0.85, 1.16, 0.80]]];

export class CameraRig {
  constructor(camera, dom, car) {
    this.camera = camera;
    this.dom = dom;
    this.car = car;
    this.mode = 'orbit';
    this.orbit = new OrbitControls(camera, dom);
    this.orbit.target.set(0, 0.6, 0);
    this.orbit.enableDamping = true;
    this.orbit.dampingFactor = 0.07;
    this.orbit.maxPolarAngle = Math.PI * 0.497;
    this.orbit.minPolarAngle = 0.12;                                 // straight down, 'up' would have no direction
    this.orbit.minDistance = 0.6;
    this.orbit.maxDistance = 18;
    this.orbit.zoomSpeed = 0.8;
    this.yaw = 0; this.pitch = 0; this.fov = 50;
    this.keys = {};
    this.vel = new THREE.Vector3();
    this.tween = null;
    this.orbit.addEventListener('start', () => { this.tween = null; });
    this.pointers = new Map();
    this.cine = { t: 0 };
    this.offset = new THREE.Vector3();
    this.leaning = { time: 0, k: 0 };
    this.inside = false;
    const down = e => {
      if (this.mode === 'orbit' || this.mode === 'cinematic') return;
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      if (this.mode === 'free' && this.pointers.size === 0) {
        // Start looking from the displayed pose, including interrupted transitions.
        const look = new THREE.Euler().setFromQuaternion(this.camera.quaternion, 'YXZ');
        this.yaw = look.y; this.pitch = look.x;
        this.vel.set(0, 0, 0);
      }
      this.tween = this.glancing = null;
      this.pointers.set(e.pointerId, [e.clientX, e.clientY]);
      dom.setPointerCapture?.(e.pointerId);
    };
    const move = e => {
      if (!this.pointers.has(e.pointerId)) return;
      const before = [...this.pointers.values()];
      const last = this.pointers.get(e.pointerId);
      const dx = e.clientX - last[0], dy = e.clientY - last[1];
      this.pointers.set(e.pointerId, [e.clientX, e.clientY]);
      if (this.pointers.size === 2) {
        const after = [...this.pointers.values()];
        const span = p => Math.hypot(p[0][0] - p[1][0], p[0][1] - p[1][1]);
        const oldSpan = span(before), newSpan = span(after);
        if (oldSpan < 8 || newSpan < 8) return;
        if (this.mode === 'free') {
          const cam = this.camera;
          const centre = this.car.body.getWorldPosition(new THREE.Vector3());
          const distance = this.inside ? .5 : THREE.MathUtils.clamp(cam.position.distanceTo(centre) - 1.3, .5, 8);
          const pixel = 2 * distance * Math.tan(THREE.MathUtils.degToRad(this.fov / 2)) / Math.max(1, dom.clientHeight);
          const panX = (after[0][0] + after[1][0] - before[0][0] - before[1][0]) / 2;
          const panY = (after[0][1] + after[1][1] - before[0][1] - before[1][1]) / 2;
          const offset = new THREE.Vector3(-panX * pixel, panY * pixel, -Math.log(newSpan / oldSpan) * distance);
          cam.position.add(offset.applyQuaternion(cam.quaternion));
          cam.position.y = Math.max(.12, cam.position.y);
          this.vel.set(0, 0, 0);
        } else {
          this.fov = THREE.MathUtils.clamp(this.fov * oldSpan / newSpan, 14, MAX_SEAT_FOV);
        }
        return;
      }
      if (this.pointers.size !== 1) return;
      const s = 0.0032 * (this.fov / 50);
      this.yaw -= dx * s; this.pitch -= dy * s;
      this.clampLook();
    };
    const up = e => { this.pointers.delete(e.pointerId); };
    dom.addEventListener('pointerdown', down);
    addEventListener('pointermove', move);
    addEventListener('pointerup', up);
    addEventListener('pointercancel', up);
    dom.addEventListener('lostpointercapture', up);
    dom.addEventListener('wheel', e => {
      if (this.mode === 'driver' || this.mode === 'passenger' || this.mode === 'free') {
        e.preventDefault();
        this.glancing = this.tween = null;
        this.fov = Math.min(this.mode === 'free' ? 80 : MAX_SEAT_FOV, Math.max(14, this.fov * Math.exp(e.deltaY * 0.0012)));
      }
    }, { passive: false });
    addEventListener('keydown', e => { if (!e.target.closest?.('input,select,textarea')) this.keys[e.code] = true; });
    addEventListener('keyup', e => { this.keys[e.code] = false; });
    addEventListener('blur', () => { this.keys = {}; this.resetInput(); });
  }

  resetInput() {
    const ids = [...this.pointers.keys()];
    this.pointers.clear();
    for (const id of ids) if (this.dom.hasPointerCapture?.(id)) this.dom.releasePointerCapture(id);
    this.vel.set(0, 0, 0);
  }

  glance(name) {
    if (!EYE[this.mode] || !GLANCES[name]) return;
    const cam = this.camera, driver = this.mode === 'driver', side = driver ? 1 : -1;
    if (this.glancing === name && this.glanceAspect === cam.aspect) return;
    this.glancing = name; this.glanceAspect = cam.aspect;
    this.leaning.time = this.leaning.k = 0;
    const seat = this.seatEye(), eye = seat.clone();
    const door = name === 'doorL' || name === 'doorR';
    // Lean between the headrests for the rear glass and below the roof
    // rail for the far door. The brake is beside the driver's sill.
    if (door) {
      const near = (name === 'doorL') === driver;
      eye.set(-0.27, near ? 0.96 : 0.86, -side * (near ? 0.35 : 0.035));
    } else if (name === 'lid') eye.set(-0.295, 0.675, -side * 0.035);
    else if (name === 'hood') eye.set(seat.x, 0.96, -side * 0.30);
    else if (name === 'handbrake') eye.set(-0.17, 1.01, driver ? -0.52 : -0.02);
    else if (name === 'stalk') {
      if (driver) eye.set(-0.2, 0.89, -0.64);
      else eye.set(-0.16, 1.02, 0.04);
    } else if (name.startsWith('window')) eye.add(new THREE.Vector3(-0.055, -0.025, side * 0.11));
    else eye.z += side * (['wipe', 'lights', 'hazard'].includes(name) ? 0.18 : 0.055);
    this.offset.subVectors(eye, seat);
    const rays = GLANCES[name].map(p => new THREE.Vector3(...p).sub(eye).normalize());
    const centre = rays[0].clone().add(rays.at(-1)).normalize();
    this.yaw = Math.atan2(-centre.z, centre.x);
    this.pitch = Math.asin(centre.y);
    const right = new THREE.Vector3(-centre.z, 0, centre.x).normalize();
    const up = new THREE.Vector3().crossVectors(right, centre);
    // Keep room for the panel on the right, or below on a portrait phone.
    const portrait = cam.aspect < 0.9;
    let tan = Math.tan((GLANCE_FOV[name] || 42) * Math.PI / 360);
    // Follow the gull-wing through its arc instead of fitting the whole
    // sweep in a single very wide shot.
    this.doorPitch = door ? rays.map(r => Math.asin(r.y)) : null;
    if (!door) for (const r of rays) {
      const depth = r.dot(centre);
      tan = Math.max(tan, (Math.abs(r.dot(right)) / depth + 0.14) / (cam.aspect * (portrait ? 0.94 : 0.56)),
        (Math.abs(r.dot(up)) / depth + 0.18) / (portrait ? 0.48 : 0.84));
    }
    this.fov = Math.min(MAX_SEAT_FOV, Math.atan(tan) * 360 / Math.PI);
    const quick = name === 'gear' || name === 'stalk' || name === 'handbrake';
    this.tween = { from: { p: cam.position.clone(), q: cam.quaternion.clone(), fov: cam.fov }, dur: quick ? 0.26 : 0.48, t: 0 };
  }

  seatEye() {
    const configured = this.car.cameraEyes?.[this.mode];
    return configured ? new THREE.Vector3(...configured) : EYE[this.mode].clone();
  }

  // look round the steering wheel at the ignition lock for some seconds
  lean(seconds) {
    if (this.glancing) {
      this.yaw = 0; this.pitch = -0.12; this.fov = 52;
      this.glancing = null; this.offset.setScalar(0);
    }
    this.leaning.time = Math.max(this.leaning.time, seconds);
  }

  clampLook() {
    if (this.mode === 'driver' || this.mode === 'passenger') {
      this.yaw = Math.max(-Math.PI, Math.min(Math.PI, this.yaw));
      this.pitch = Math.max(-1.35, Math.min(0.9, this.pitch));
    } else this.pitch = Math.max(-1.5, Math.min(1.5, this.pitch));
  }

  // how close the orbit may come: outside the body shell, seen from the point it turns about
  shellDistance() {
    const root = this.car.root, o = root.worldToLocal(this.orbit.target.clone()), d = root.worldToLocal(this.camera.position.clone()).sub(o).normalize();
    let far = 0.25;
    for (const [a, b] of SHELL) {
      if (o.x < a[0] || o.x > b[0] || o.y < a[1] || o.y > b[1] || Math.abs(o.z) > b[2]) continue;
      const t = ['x', 'y', 'z'].map((k, i) => d[k] > 1e-5 ? (b[i] - o[k]) / d[k] : d[k] < -1e-5 ? (a[i] - o[k]) / d[k] : Infinity);
      far = Math.max(far, Math.min(...t) + 0.15);
    }
    return far;
  }

  // world transform of the car body (seat views ride with the sprung body)
  bodyMatrix() { this.car.body.updateWorldMatrix(true, false); return this.car.body.matrixWorld; }

  setMode(mode, instant = false) {
    this.resetInput();
    this.tween = null;
    const cam = this.camera;
    const from = { p: cam.position.clone(), q: cam.quaternion.clone(), fov: cam.fov };
    this.glancing = null; this.offset.setScalar(0);
    this.leaning.time = this.leaning.k = 0;
    this.mode = mode;
    this.orbit.enabled = mode === 'orbit';
    if (mode === 'driver' || mode === 'passenger') { this.yaw = 0; this.pitch = -0.12; this.fov = 52; }
    if (mode === 'free') {
      const e = new THREE.Euler().setFromQuaternion(cam.quaternion, 'YXZ');
      this.yaw = e.y; this.pitch = e.x; this.fov = cam.fov;
    }
    if (mode === 'orbit') {
      this.car.root.updateWorldMatrix(true, false);
      this.orbit.target.copy(this.car.root.localToWorld(new THREE.Vector3(0, 0.6, 0)));
      if (cam.position.distanceTo(this.orbit.target) < 2.5) {
        cam.position.copy(this.car.root.localToWorld(new THREE.Vector3(5.2, 1.5, 4.4)));
      }
      cam.lookAt(this.orbit.target);
      this.fov = 35;
    }
    if (mode === 'cinematic') { this.cine.t = 0; this.fov = 32; }
    if (!instant) this.tween = { from, t: 0, dur: 1.1,
      to: mode === 'orbit' ? { p: cam.position.clone(), q: cam.quaternion.clone(), fov: this.fov } : null };
  }

  goto(pos, target, fov = 35) {
    this.resetInput();
    // orbit preset shots (engine bay, trunk, wheel, dash...)
    const cam = this.camera;
    const from = { p: cam.position.clone(), q: cam.quaternion.clone(), fov: cam.fov };
    this.glancing = null;
    this.mode = 'orbit'; this.orbit.enabled = true;
    this.car.root.updateWorldMatrix(true, false);                        // the shots are given in the car's frame
    this.orbit.target.copy(this.car.root.localToWorld(target.clone()));
    cam.position.copy(this.car.root.localToWorld(pos.clone()));
    cam.lookAt(this.orbit.target);
    this.fov = fov;
    this.tween = { from, t: 0, dur: 1.3,
      to: { p: cam.position.clone(), q: cam.quaternion.clone(), fov } };
  }

  update(dt) {
    const cam = this.camera;
    const k = this.keys;
    if (this.mode === 'orbit') {
      // OrbitControls reads the displayed camera. Restore its destination first,
      // otherwise each blended frame feeds back into the next and collapses the move.
      if (this.tween?.to) {
        cam.position.copy(this.tween.to.p);
        cam.quaternion.copy(this.tween.to.q);
        cam.fov = this.tween.to.fov;
      }
      this.orbit.dampingFactor = 1 - Math.pow(0.9, dt * 60);              // the same glide at any frame rate
      this.orbit.minDistance = this.shellDistance();
      this.orbit.update();
      cam.fov += (this.fov - cam.fov) * Math.min(1, dt * 6);
    } else if (this.mode === 'free') {
      const sp = (k.ShiftLeft || k.ShiftRight ? 5 : 1.4);
      const f = new THREE.Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
      const r = new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
      const want = new THREE.Vector3();
      if (k.KeyW) want.add(f); if (k.KeyS) want.sub(f);
      if (k.KeyD) want.add(r); if (k.KeyA) want.sub(r);
      if (k.KeyE || k.Space) want.y += 1; if (k.KeyQ || k.KeyC) want.y -= 1;
      if (want.lengthSq() > 0) want.normalize().multiplyScalar(sp);
      this.vel.lerp(want, Math.min(1, dt * 8));
      cam.position.addScaledVector(this.vel, dt);
      cam.position.y = Math.max(0.12, cam.position.y);
      cam.quaternion.setFromEuler(new THREE.Euler(this.pitch, this.yaw, 0, 'YXZ'));
      cam.fov += (this.fov - cam.fov) * Math.min(1, dt * 8);
    } else if (this.mode === 'driver' || this.mode === 'passenger') {
      const M = this.bodyMatrix();
      if (this.glancing && this.glanceAspect !== cam.aspect) this.glance(this.glancing);
      if (this.glancing && this.doorPitch) {
        const lift = this.car.panels[this.glancing].amount;
        this.pitch = THREE.MathUtils.lerp(this.doorPitch[0], this.doorPitch[1], Math.min(1, lift));
      }
      // leaning past the wheel hub: the head moves over and the eyes go to the lock, then both come back
      const L = this.leaning, on = L.time > 0 && this.mode === 'driver';
      L.time -= dt; L.k += ((on ? 1 : 0) - L.k) * Math.min(1, dt * (on ? 5 : 3.2));
      if (!on && L.k < 0.002) L.k = 0;
      const eye = this.seatEye().add(this.offset)
        .addScaledVector(LEAN.head, L.k).applyMatrix4(M);
      cam.position.copy(eye);
      const bq = new THREE.Quaternion().setFromRotationMatrix(M);
      // base look direction: forward (+X) => camera yaw -90deg
      const look = new THREE.Quaternion().setFromEuler(new THREE.Euler(this.pitch + LEAN.pitch * L.k, -Math.PI / 2 + this.yaw + LEAN.yaw * L.k, 0, 'YXZ'));
      cam.quaternion.copy(bq).multiply(look);
      if (this.glancing) cam.fov = this.fov;
      else cam.fov += (this.fov * (1 + (LEAN.zoom - 1) * L.k) - cam.fov) * Math.min(1, dt * 8);
    } else if (this.mode === 'cinematic') {
      this.cine.t += dt;
      const t = this.cine.t;
      const a = t * 0.085 + 0.6;
      const r = 6.2 + Math.sin(t * 0.13) * 1.6;
      const h = 0.75 + (Math.sin(t * 0.07) * 0.5 + 0.5) * 1.3;
      const o = this.car.root.getWorldPosition(new THREE.Vector3());                                  // the car may be driving
      cam.position.set(o.x + Math.cos(a) * r, h, o.z + Math.sin(a) * r);
      cam.lookAt(o.x, 0.55 + Math.sin(t * 0.11) * 0.08, o.z);
      this.fov = 30 + Math.sin(t * 0.05) * 6;
      cam.fov += (this.fov - cam.fov) * Math.min(1, dt * 2);
    }
    // blend from the previous pose
    if (this.tween) {
      this.tween.t += dt / this.tween.dur;
      const e = this.tween.t >= 1 ? 1 : 1 - Math.pow(1 - this.tween.t, 3);
      const p = cam.position.clone(), q = cam.quaternion.clone();
      if (this.tween.to) this.tween.to = { p, q, fov: cam.fov };
      cam.position.lerpVectors(this.tween.from.p, p, e);
      cam.quaternion.slerpQuaternions(this.tween.from.q, q, e);
      cam.fov = this.tween.from.fov + (cam.fov - this.tween.from.fov) * e;
      if (this.tween.t >= 1) this.tween = null;
    }
    cam.updateProjectionMatrix();
    // inside the cabin? (for audio muffling and near plane)
    const local = this.car.body.worldToLocal(cam.position.clone());
    this.inside = local.x > -0.8 && local.x < 0.9 && Math.abs(local.z) < 0.78 && local.y > 0.25 && local.y < 1.1;
    cam.near = this.inside || this.mode === 'driver' || this.mode === 'passenger' ? 0.01 : 0.05;
  }
}
