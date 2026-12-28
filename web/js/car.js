// Car rig: finds the named pivots in the packed scene, places wheels, simulates hinged
// panels (torsion bar + gas strut + gravity), steering geometry, suspension body motion,
// pedals / shifter / handbrake. The windscreen wipers live in wipers.js.
import * as THREE from 'three';
import { initGearBoot } from './gear-boot.js';
export { Wipers } from './wipers.js';

const DEG = Math.PI / 180;

// ---------------------------------------------------------------------------------------------
// Hinged panel dynamics. Angle 0 = closed. Torques in N*m, inertia in kg*m^2.
export class HingedPanel {
  constructor(node, axis, sign, p) {
    this.node = node;
    this.axis = axis.clone().normalize();
    this.sign = sign;
    this.base = node.quaternion.clone();
    this.p = Object.assign({ max: 1.2, I: 5, mgr: 80, phase: 0, spring: () => 0, damp: 20, handTorque: 160, latchAt: 0.035 }, p);
    this.theta = 0; this.omega = 0;
    this.latched = true;
    this.intent = 0;        // +1 open, -1 close, 0 none
    this.handTime = 0;
    this.onEvent = null;
    this.moving = false;
  }
  get open() { return !this.latched && this.theta > 0.05; }
  get amount() { return this.theta / this.p.max; }
  toggle() { (this.latched || this.intent < 0) ? this.openUp() : this.close(); }
  openUp() {
    if (this.latched) { this.latched = false; this.onEvent?.('unlatch'); }
    this.intent = 1; this.handTime = 0.55;
    this.omega = Math.max(this.omega, 0.4);
  }
  close() { this.intent = -1; this.handTime = 3.0; this.onEvent?.('pull'); }
  torque(th, w) {
    const p = this.p;
    let t = p.spring(th) - p.mgr * Math.cos(p.phase - th) - p.damp * w;
    if (this.handTime > 0) t += this.intent * p.handTorque;
    if (th > p.max) t -= 4000 * (th - p.max) + 60 * w;         // rubber end stop / strut end
    return t;
  }
  step(dt) {
    if (this.latched) return;
    const n = 6, h = dt / n;
    for (let i = 0; i < n; i++) {
      const a = this.torque(this.theta, this.omega) / this.p.I;
      this.omega += a * h;
      this.theta += this.omega * h;
      if (this.theta <= 0) {
        this.theta = 0;
        if (this.omega < -0.05 || this.intent <= 0) {
          const v = this.omega;
          this.omega = 0;
          this.latched = true; this.intent = 0; this.handTime = 0;
          this.onEvent?.('latch', -v);
          break;
        }
        this.omega = 0;
      }
    }
    this.handTime = Math.max(0, this.handTime - dt);
    if (this.intent < 0 && this.handTime <= 0 && this.theta > this.p.latchAt) this.handTime = 0.5;
    this.moving = Math.abs(this.omega) > 0.02;
    this.apply();
  }
  apply() {
    const q = new THREE.Quaternion().setFromAxisAngle(this.axis, this.sign * this.theta);
    this.node.quaternion.copy(this.base).multiply(q);
    this.onPose?.();
  }
}

// ---------------------------------------------------------------------------------------------
// The reference car (ref/studio) runs low-profile tyres on the stock 14/15 in. rims: its wheel
// centres stand 0.271 / 0.298 m above the floor. The tyre model is a 60-series pair (0.293 /
// 0.330 m), so its sidewalls are squashed radially, keeping the bead seated on the rim.
const TYRE_R = { F: 0.272, R: 0.299 };
const BEAD_R = { F: 0.178, R: 0.191 };

function lowProfile(obj, R, bead) {
  obj?.traverse(o => {
    if (!o.isMesh || o.geometry.userData.lowProfile) return;
    const g = o.geometry, P = g.attributes.position, n = P.count;
    g.computeBoundingBox();
    const s = g.boundingBox.getSize(new THREE.Vector3()), c = g.boundingBox.getCenter(new THREE.Vector3());
    const ax = s.x < s.y && s.x < s.z ? 0 : s.y < s.z ? 1 : 2;        // axle = the thin dimension
    const [i, j] = [0, 1, 2].filter(a => a !== ax);
    const v = [0, 0, 0];
    let rmax = 0;
    for (let q = 0; q < n; q++) rmax = Math.max(rmax, Math.hypot(P.getComponent(q, i) - c.getComponent(i), P.getComponent(q, j) - c.getComponent(j)));
    const k = (R - bead) / (rmax - bead);
    const N = g.attributes.normal;
    for (let q = 0; q < n; q++) {
      for (let a = 0; a < 3; a++) v[a] = P.getComponent(q, a);
      const du = v[i] - c.getComponent(i), dv = v[j] - c.getComponent(j), r = Math.hypot(du, dv);
      if (r <= bead) continue;
      const f = (bead + (r - bead) * k) / r;
      P.setComponent(q, i, c.getComponent(i) + du * f);
      P.setComponent(q, j, c.getComponent(j) + dv * f);
      if (!N) continue;
      // normals take the inverse transpose of the map: radial stretch k, tangential stretch f
      const ur = du / r, vr = dv / r, ni = N.getComponent(q, i), nj = N.getComponent(q, j), na = N.getComponent(q, ax);
      const nr = (ni * ur + nj * vr) / k, nt = (-ni * vr + nj * ur) / f;
      const mi = nr * ur - nt * vr, mj = nr * vr + nt * ur, l = Math.hypot(mi, mj, na) || 1;
      N.setComponent(q, i, mi / l); N.setComponent(q, j, mj / l); N.setComponent(q, ax, na / l);
    }
    P.needsUpdate = true;
    if (N) N.needsUpdate = true;
    g.computeBoundingSphere();
    g.userData.lowProfile = true;
  });
}

const SHIFT_E = new THREE.Euler();

// Move a hinge line to (x, y) in the body's side view without moving what hangs on it.
function rehinge(node, x, y) {
  const dx = x - node.position.x, dy = y - node.position.y;
  node.position.x = x; node.position.y = y;
  for (const c of node.children) { c.position.x -= dx; c.position.y -= dy; }
}

export class Car {
  constructor(root, wheels, manifest, lib) {
    this.root = root;
    this.lib = lib;
    const get = n => root.getObjectByName(n);
    this.body = get('Body');
    this.bodyBase = { p: this.body.position.clone(), q: this.body.quaternion.clone() };
    this.nodes = {
      doorL: get('Door_L_Pivot'), doorR: get('Door_R_Pivot'), hood: get('Hood_Pivot'),
      lid: get('EngineLid_Pivot'), wheel: get('SteeringWheel_Pivot'),
      shifter: get('Shifter_Pivot'), handbrake: get('Handbrake_Pivot'),
      clutch: get('Pedal_Clutch_Pivot'), brake: get('Pedal_Brake_Pivot'), gas: get('Pedal_Gas_Pivot'),
      gauge: get('GaugeFace_Pivot'), clock: get('ClockFace_Pivot'), radio: get('RadioFace_Pivot'),
    };
    for (const k of ['wheel', 'shifter', 'handbrake', 'clutch', 'brake', 'gas']) {
      const n = this.nodes[k];
      if (n) { n.userData.base = n.quaternion.clone(); n.userData.baseY = n.position.y; }
    }
    // --- hinged panels (masses and spring rates are estimates for a DMC-12)
    const X = new THREE.Vector3(1, 0, 0), Z = new THREE.Vector3(0, 0, 1);
    // gull-wing: cryogenically treated torsion bar (preloaded, falls with angle) + gas strut
    const doorSpring = th => 121 * (1 - 0.36 * th) + 46 * smooth(0.35, 0.9, th);
    const doorP = { max: 69 * DEG, I: 6.5, mgr: 108, phase: 40 * DEG, spring: doorSpring, damp: 58, handTorque: 95 };
    this.doorL = new HingedPanel(this.nodes.doorL, X, +1, doorP);
    this.doorR = new HingedPanel(this.nodes.doorR, X, -1, doorP);
    // bonnet on gas struts: hinged at the nose, so its rear edge rises
    rehinge(this.nodes.hood, 1.89, 0.665);
    this.hood = new HingedPanel(this.nodes.hood, Z, -1, { max: 55 * DEG, I: 4.2, mgr: 62, phase: 4 * DEG,
      spring: th => 66 * smooth(0.0, 0.25, th) + 12, damp: 18, handTorque: 120 });
    // louvred engine cover on gas struts
    this.lid = new HingedPanel(this.nodes.lid, Z, -1, { max: 42 * DEG, I: 3.6, mgr: 54, phase: 8 * DEG,
      spring: th => 58 * smooth(0.0, 0.3, th) + 10, damp: 16, handTorque: 110 });
    this.panels = { doorL: this.doorL, doorR: this.doorR, hood: this.hood, lid: this.lid };

    // --- wheels
    this.wheels = {};
    const asmF = wheels.getObjectByName('WheelAsm_F'), asmR = wheels.getObjectByName('WheelAsm_R');
    const tyreR = manifest?.tyreRadius || TYRE_R;
    if (manifest?.lowProfile !== false) for (const [k, R] of Object.entries(tyreR)) lowProfile(wheels.getObjectByName('Tyre_' + k), R, BEAD_R[k]);
    for (const [k, asm] of [['FL', asmF], ['FR', asmF], ['RL', asmR], ['RR', asmR]]) {
      const pos = get('WheelPos_' + k);
      const steer = new THREE.Group();
      steer.name = 'Steer_' + k;
      pos.add(steer);
      const w = asm.clone(true);
      w.name = 'Wheel_' + k;
      // right side: the same wheel turned round (not mirrored, so the sidewall lettering reads
      // correctly); its spin axis then points the other way. The caliper is mirrored back so it
      // stays behind the axle.
      const right = k.endsWith('R');
      if (right) {
        w.rotation.y = Math.PI;
        const cal = w.getObjectByName('Caliper_' + k[0]);
        if (cal) cal.scale.x = -1;
      }
      steer.add(w);
      const spin = w.getObjectByName(k[0] === 'F' ? 'Wheel_F' : 'Wheel_R');
      this.wheels[k] = { pos, steer, spin, dir: right ? -1 : 1, radius: tyreR[k[0]], angle: 0 };
    }
    this.track = manifest?.track ?? 1.59; this.wheelbase = manifest?.wheelbase ?? 2.413;

    // --- state
    this.steerWheelAngle = 0;     // steering wheel angle (rad), + = left
    this.steerRatio = 13.0;
    this.pedal = { clutch: 0, brake: 0, gas: 0 };
    this.clutchFoot = 0;
    this.gear = 'N';
    this.shift = { gear: 'N', path: [], wait: 0, p: [0, 0, 0], v: [0, 0, 0] };   // lateral, fore-aft, lift
    this.handbrake = 1;
    this.susp = { pitch: 0, pitchV: 0, roll: 0, rollV: 0, heave: 0, heaveV: 0 };
    this.engineShake = 0;
    this.wipers = null;
    this.windshield = manifest?.windshield;
    this.cameraEyes = manifest?.cameraEyes;
    this.doorPull = manifest?.doorPull;

    // toll windows: small power panes in the lower door glass, sliding down along the glass plane
    const lean = (manifest?.tollWindow?.lean ?? 50) * DEG;
    const c50 = Math.cos(lean), s50 = Math.sin(lean);
    this.toll = {};
    for (const [k, dir] of [['L', new THREE.Vector3(0, -c50, -s50)], ['R', new THREE.Vector3(0, -c50, s50)]]) {
      let mesh = null;
      root.traverse(o => { if (!mesh && o.isMesh && o.name === 'glass_toll_' + k) mesh = o; });
      if (mesh) this.toll[k] = { mesh, base: mesh.position.clone(), dir, pos: 0, target: 0, travel: manifest?.tollWindow?.travel ?? 0.085 };
    }
    this.updateGearBoot = initGearBoot(root, this.nodes.shifter, manifest?.gearBoot);
    this.addDoorStrut(this.doorL, 1, 'L');
    this.addDoorStrut(this.doorR, -1, 'R');
  }

  clipTollWindows() {
    for (const t of Object.values(this.toll)) {
      const mesh = t.mesh, source = mesh.material;
      mesh.updateMatrix();
      mesh.geometry.computeBoundingBox();
      const bounds = mesh.geometry.boundingBox;
      t.travel = Math.max(t.travel, (bounds.max.y - bounds.min.y + .002) / -t.dir.y);
      // The door entry stays fixed while the pane slides below it. Anchor the
      // plane in the closed mesh frame so it follows open doors and driving too.
      const entry = new THREE.Plane(new THREE.Vector3(0, 1, 0), -bounds.min.y);
      const rest = mesh.matrix.clone(), world = new THREE.Matrix4();
      t.clipPlane = entry.clone();
      mesh.material = source.clone();
      mesh.material.onBeforeCompile = source.onBeforeCompile;
      mesh.material.customProgramCacheKey = source.customProgramCacheKey;
      mesh.material.clippingPlanes = [t.clipPlane];
      mesh.material.clipShadows = true;
      mesh.onBeforeRender = () => {
        world.multiplyMatrices(mesh.parent.matrixWorld, rest);
        t.clipPlane.copy(entry).applyMatrix4(world);
      };
    }
  }

  addDoorStrut(panel, side, tag) {
    // Rear-quarter ball mount and the door's rear inner frame, measured in the body frame.
    // Recess the fixed ball under the sail skin; it must not pierce the closed exterior.
    this.body.updateWorldMatrix(true, true);
    const fixedAnchor = this.root.getObjectByName('StrutBody_' + tag);
    const doorAnchor = this.root.getObjectByName('StrutDoor_' + tag);
    const a = fixedAnchor
      ? this.body.worldToLocal(fixedAnchor.getWorldPosition(new THREE.Vector3()))
      : Car.b2t(-0.81, side * 0.53, 1.035);
    const local = doorAnchor
      ? panel.node.worldToLocal(doorAnchor.getWorldPosition(new THREE.Vector3()))
      : panel.node.worldToLocal(this.body.localToWorld(Car.b2t(-0.697, side * 0.31, 1.093)));
    const group = new THREE.Group(); group.name = 'door_strut_' + tag;
    this.body.add(group);
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 1, 12), this.lib.PlasticBlack);
    const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.005, 0.005, 1, 10), this.lib.Chrome);
    const ballA = new THREE.Mesh(new THREE.SphereGeometry(0.014, 10, 6), this.lib.MetalDark);
    const ballB = ballA.clone();
    ballA.name = 'strut_ball_body_' + tag; ballB.name = 'strut_ball_door_' + tag;
    group.add(barrel, rod, ballA, ballB);
    for (const mesh of group.children) { mesh.castShadow = true; mesh.receiveShadow = true; }
    const b = new THREE.Vector3(), dir = new THREE.Vector3(), joint = new THREE.Vector3();
    const up = new THREE.Vector3(0, 1, 0);
    const pull = this.root.getObjectByName('DoorPull_' + tag + '_Pivot');
    const pullRest = pull?.quaternion.clone();
    const inverseSwing = new THREE.Quaternion();
    const segment = (mesh, start, end) => {
      dir.subVectors(end, start);
      mesh.position.copy(start).add(end).multiplyScalar(0.5);
      mesh.scale.y = dir.length();
      mesh.quaternion.setFromUnitVectors(up, dir.normalize());
    };
    panel.onPose = () => {
      // Door pulls hang from their mounting pad rather than sticking sideways
      // when the gullwing opens. Preserve the donor's rest frame and anchor.
      if (pull) {
        inverseSwing.setFromAxisAngle(panel.axis, -panel.sign * panel.theta);
        pull.quaternion.copy(inverseSwing).multiply(pullRest);
        if (this.doorPull) {
          // The loop lies flat beside the seat when shut, then opens freely
          // once the armrest rises clear. Its pinned end never moves locally.
          const t = THREE.MathUtils.smoothstep(panel.theta, 0, this.doorPull.freeAngle);
          pull.scale.z = THREE.MathUtils.lerp(this.doorPull.closedScale, 1, t);
        }
      }
      panel.node.updateWorldMatrix(true, false);
      b.copy(local); panel.node.localToWorld(b); this.body.worldToLocal(b);
      const length = a.distanceTo(b);
      joint.copy(a).lerp(b, Math.min(0.205 / Math.max(length, 0.001), 0.8));
      segment(barrel, a, joint); segment(rod, joint, b);
      ballA.position.copy(a); ballB.position.copy(b);
    };
    panel.onPose();
  }

  setToll(side, down) { const t = this.toll[side]; if (t) t.target = down ? 1 : 0; }
  get tollMoving() { return Object.values(this.toll).some(t => Math.abs(t.target - t.pos) > 1e-3); }

  // three.js frame helpers: Blender (x, y, z) -> three (x, z, -y)
  static b2t(x, y, z) { return new THREE.Vector3(x, z, -y); }

  // Gate positions [plane, fore-aft], planes left to right: R | 1 2 | 3 4 | 5. The lever is sprung
  // to the 3-4 plane in neutral and has to be lifted over a stop to reach reverse.
  static GATE = { N: [0, 0], 1: [-1, 1], 2: [-1, -1], 3: [0, 1], 4: [0, -1], 5: [1, 1], R: [-2, -1] };
  // seconds from the clutch going down to the gear being home
  static shiftTime(from, to) {
    const a = Car.GATE[from] || [0, 0], b = Car.GATE[to] || [0, 0];
    return 0.16 + 0.22 * (Math.abs(a[1]) + Math.abs(b[1])) + 0.17 * Math.abs(b[0] - a[0]) + (to === 'R' ? 0.42 : 0);
  }
  moveShifter(dt) {
    const s = this.shift, node = this.nodes.shifter;
    if (String(this.gear) !== s.gear) {
      const b = Car.GATE[this.gear] || [0, 0], reverse = this.gear === 'R';
      s.gear = String(this.gear); s.wait = 0.09; s.path = [];
      if (Math.abs(s.p[1]) > 0.1 && Math.abs(s.p[0] - b[0]) > 0.1) s.path.push([Math.round(s.p[0]), 0, 0]);
      if (reverse) s.path.push([-1, 0, 0], [-1, 0, 1], [-2, 0, 1], [-2, 0, 0]);
      else if (Math.abs(s.p[0] - b[0]) > 0.1) s.path.push([b[0], 0, 0]);
      s.path.push([b[0], b[1], 0]);
    }
    if (s.wait > 0) s.wait -= dt;
    else if (s.path.length) {
      // a hand pushes the lever along the gate: spring to the next corner, cut it slightly
      for (let left = dt; left > 0; left -= 0.006) {
        const h = Math.min(left, 0.006), to = s.path[0], last = s.path.length === 1, w = last ? 21 : 27;
        let gap = 0;
        for (let i = 0; i < 3; i++) {
          s.v[i] += (w * w * (to[i] - s.p[i]) - 2 * (last ? 0.72 : 0.9) * w * s.v[i]) * h;
          s.p[i] += s.v[i] * h;
          gap = Math.max(gap, Math.abs(to[i] - s.p[i]));
        }
        if (last ? gap < 1e-4 && Math.hypot(...s.v) < 1e-2 : gap < 0.09) {
          if (last) { s.p = [...to]; s.v = [0, 0, 0]; this.onGearHome?.(s.gear); }
          s.path.shift();
          if (!s.path.length) break;
        }
      }
    }
    if (!node) return;
    node.quaternion.setFromEuler(SHIFT_E.set(s.p[0] * 0.115, 0, -s.p[1] * 0.225, 'XYZ')).premultiply(node.userData.base);
    node.position.y = node.userData.baseY + s.p[2] * 0.009;
    this.bootMoving = !!this.updateGearBoot?.(dt);
  }

  roadWheelAngles() {
    const d = this.steerWheelAngle / this.steerRatio;
    if (Math.abs(d) < 1e-4) return [d, d];
    const R = this.wheelbase / Math.tan(Math.abs(d));
    const inner = Math.atan(this.wheelbase / (R - this.track / 2));
    const outer = Math.atan(this.wheelbase / (R + this.track / 2));
    // + = turning left: left wheel is inner
    return d > 0 ? [inner, outer] : [-outer, -inner];
  }

  update(dt, sim) {
    for (const p of Object.values(this.panels)) p.step(dt);
    // window motors run only on the accessory relay (~2.4 s for the full travel)
    const powered = !sim || sim.accessory;
    for (const t of Object.values(this.toll)) {
      if (powered) t.pos += Math.sign(t.target - t.pos) * Math.min(Math.abs(t.target - t.pos), dt / 2.4);
      t.mesh.position.copy(t.base).addScaledVector(t.dir, t.pos * t.travel);
    }
    // steering + wheel spin
    const [aL, aR] = this.roadWheelAngles();
    this.wheels.FL.steer.rotation.y = aL;
    this.wheels.FR.steer.rotation.y = aR;
    const v = sim ? sim.speed : 0;
    for (const w of Object.values(this.wheels)) {
      w.angle -= (v / w.radius) * dt;
      if (w.spin) w.spin.rotation.z = w.angle * w.dir;
    }
    const sw = this.nodes.wheel;
    if (sw) sw.quaternion.copy(sw.userData.base).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), this.steerWheelAngle));
    // pedals (rotate about local z, pads move forward)
    const ped = (n, a) => { if (n) n.quaternion.copy(n.userData.base).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), a)); };
    // the clutch command is a step: a foot takes about a tenth of a second for the travel
    this.clutchFoot += (this.pedal.clutch - this.clutchFoot) * Math.min(1, dt * (this.pedal.clutch > this.clutchFoot ? 14 : 7));
    ped(this.nodes.clutch, this.clutchFoot * 0.42);
    ped(this.nodes.brake, this.pedal.brake * 0.30);
    ped(this.nodes.gas, this.pedal.gas * 0.32);
    this.moveShifter(dt);
    // suspension: body pitch/roll/heave as damped springs driven by accelerations
    const s = this.susp;
    const ax = sim ? sim.accel : 0, ay = sim ? sim.latAccel : 0;
    const kP = 38, cP = 7.5;          // pitch natural freq ~1 Hz, ~0.6 damping
    const tP = -ax * 0.0042, tR = ay * 0.0062;
    s.pitchV += (kP * (tP - s.pitch) - cP * s.pitchV) * dt; s.pitch += s.pitchV * dt;
    s.rollV += (kP * (tR - s.roll) - cP * s.rollV) * dt; s.roll += s.rollV * dt;
    const shake = sim ? sim.shake : 0;
    const t = performance.now() / 1000;
    const jitter = shake * 0.0002 * (Math.sin(t * 2 * Math.PI * (sim ? sim.firingHz : 20)) + 0.4 * Math.sin(t * 61.0));
    this.body.position.copy(this.bodyBase.p);
    this.body.position.y += s.heave + jitter;
    this.body.quaternion.copy(this.bodyBase.q).multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(s.roll + jitter * 0.6, 0, s.pitch, 'XYZ')));
    if (this.wipers) { this.wipers.powered = !sim || sim.electrics; this.wipers.update(dt); }
  }
}

function smooth(a, b, x) { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); }
