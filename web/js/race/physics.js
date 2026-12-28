// Stock PRV V6, five-speed transaxle with automated clutch and gear selection.
// Four tyres with slip angles and combined grip stand on course.surface() through springs and
// dampers; traction control, ABS and gentle stability help are always on.
//
// Signs: x east, y up, z south. Heading: forward = (cos yaw, 0, -sin yaw), so yaw grows to the left.
// Everything the driver sees is positive to the right: steer, lateral, roll (right side down).
import { IDLE_HOT as IDLE, LIMIT } from '../sim.js';

const G = 9.81, wrap = (v, n) => ((v % n) + n) % n;
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const step01 = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

// --- car
const MASS = 1290 + 80, IZ = 2050, IY = 1900, IX = 560;     // kerb weight and driver; inertia in yaw, pitch, roll
const BASE = 2.413, A = 0.62 * BASE, B = BASE - A;          // 38 % of the weight in front: distance of the axles from the centre of gravity
const MID = BASE / 2 - B;                                   // the car's origin (middle of the wheelbase) lies this far ahead of it
const HCG = 0.48;
const PX = [A, A, -B, -B], PZ = [-0.795, 0.795, -0.794, 0.794];                  // wheels: FL, FR, RL, RR
const REST = [B, B, A, A].map(l => MASS * G * l / BASE / 2);                     // their loads at rest
const SPRING = [30e3, 30e3, 49e3, 49e3], DAMP = [2500, 2500, 4200, 4200], ROLLBAR = [14e3, 8e3];
const DROOP = 0.09, BUMP = 0.075;                           // spring travel until a wheel hangs free, until the stop
export const BODY = { half: 0.93, circles: [0, 1.2, -1.2], length: 4.27, width: 1.86 };   // outline for contacts: three circles

// Two cars touching. Returns how hard (as `impact`), 0 if they do not.
export function collide(a, b) {
  if (a.ghost > 0 || b.ghost > 0 || (a._x - b._x) ** 2 + (a._z - b._z) ** 2 > 21 || Math.abs(a._y - b._y) > 1.28) return 0;
  const ac = Math.cos(a._yaw), as = Math.sin(a._yaw), bc = Math.cos(b._yaw), bs = Math.sin(b._yaw), R = BODY.half * 2;
  let deep = 0, nx = 0, nz = 0;
  for (const i of BODY.circles) for (const j of BODY.circles) {
    const dx = a._x + ac * (i + MID) - b._x - bc * (j + MID), dz = a._z - as * (i + MID) - b._z + bs * (j + MID), d = Math.hypot(dx, dz) || 1e-3;
    if (R - d > deep) { deep = R - d; nx = dx / d; nz = dz / d; }
  }
  if (!deep) return 0;
  // Share the load across a near-parallel contact patch. A tie between
  // the nose and tail must not put the entire impulse on one bumper.
  let weight = 0, sumA = 0, sumB = 0;
  for (const i of BODY.circles) for (const j of BODY.circles) {
    const dx = a._x + ac * (i + MID) - b._x - bc * (j + MID), dz = a._z - as * (i + MID) - b._z + bs * (j + MID);
    const w = Math.max(0, 0.045 + R - deep - Math.hypot(dx, dz));
    weight += w; sumA += (i + MID) * w; sumB += (j + MID) * w;
  }
  const la = sumA / weight, lb = sumB / weight;
  const ax = ac * la - nx * BODY.half, az = -as * la - nz * BODY.half, bx = bc * lb + nx * BODY.half, bz = -bs * lb + nz * BODY.half;
  a._x += nx * deep / 2; a._z += nz * deep / 2; b._x -= nx * deep / 2; b._z -= nz * deep / 2;
  const vx = a.vx + a.yawRate * az - b.vx - b.yawRate * bz, vz = a.vz - a.yawRate * ax - b.vz + b.yawRate * bx, vn = vx * nx + vz * nz;
  if (vn >= 0) return 0;
  const ta = az * nx - ax * nz, tb = bz * nx - bx * nz;
  const j = -(1 + 0.12 * step01(0.5, 6, -vn)) * vn / (2 / MASS + (ta * ta + tb * tb) / IZ);
  a.push(ax, az, nx * j, nz * j); b.push(bx, bz, -nx * j, -nz * j);
  const sa = -az * nz - ax * nx, sb = -bz * nz - bx * nx;
  const vt = -(a.vx - b.vx) * nz + (a.vz - b.vz) * nx + a.yawRate * sa - b.yawRate * sb;
  const f = -clamp(vt / (2 / MASS + (sa * sa + sb * sb) / IZ), -0.18 * j, 0.18 * j);
  a.push(ax, az, -nz * f, nx * f); b.push(bx, bz, nz * f, -nx * f);
  const hard = Math.min(1, -vn / 13.9), rub = clamp(Math.abs(vt) / 12, 0, 1);
  a._mark(ax, az, nx, nz, hard, rub, 'car', b);
  b._mark(bx, bz, -nx, -nz, hard, rub, 'car', a);
  // A hard broadside can trip the car over its loaded outside wheels.
  const sideA = (nx * as + nz * ac) * j / MASS, sideB = -(nx * bs + nz * bc) * j / MASS;
  if (!a.ai && !a.tumbling && Math.abs(sideA) > 9) a._tip(clamp(-sideA * 0.53, -8, 8));
  if (!b.ai && !b.tumbling && Math.abs(sideB) > 9) b._tip(clamp(-sideB * 0.53, -8, 8));
  return hard;
}
// --- tyres: grip on asphalt, slip angle at full grip, shape of the curve beyond it
const GRIP = [0.84, 0.84, 0.84, 0.84], PEAK = [0.145, 0.145, 0.128, 0.128], SHAPE = 1.38;
const STIFF = PEAK.map(p => Math.tan(Math.PI / 2 / SHAPE) / p);
const SURFACE = { road: { grip: 1, roll: 0.014 }, verge: { grip: 0.7, roll: 0.05 }, ground: { grip: 0.5, roll: 0.12 } };
const CDA = 0.36 * 1.85, AIR = 1.18;
// --- drive train
const RATIO = [-3.1818, 3.364, 2.059, 1.381, 1.057, 0.8205], NAMES = ['R', '1', '2', '3', '4', '5'];
const FINAL = 3.44, RT = 0.32, EFF = 0.83, REDLINE = 5850;
const RPM = 60 / (2 * Math.PI) / RT * FINAL;                // engine speed per m/s and gear ratio
// Net torque in Nm. 208 Nm at 2750 rpm and 130 SAE hp at 5500 rpm.
const BASE_TQ = [[600, 120], [1000, 160], [1500, 182], [2000, 198], [2750, 208], [3500, 203], [4500, 186], [5500, 168.3], [6000, 152], [6500, 120]];
const SHIFT = 0.34, LOCK = 0.62;
// the player's hands: how fast they turn the wheel and let go (1/s), pull towards the road with the hands off and with a key
// held into the bend (m/s2), seconds they look ahead, how firmly they line the car up and how hard at most (m/s2), share of a missing yaw rate they add,
// extra angle for whoever keeps the wheel on the stop: enough to bring the tail round under power
const HANDS = { out: 4.8, back: 8, pull: 2.6, hold: 7, look: 0.22, align: 1.2, line: 1.1, lead: 0.15, stop: 0.11 };
function table(t, x) {
  if (x <= t[0][0]) return t[0][1];
  for (let i = 1; i < t.length; i++) if (x <= t[i][0]) return t[i - 1][1] + (t[i][1] - t[i - 1][1]) * (x - t[i - 1][0]) / (t[i][0] - t[i - 1][0]);
  return t[t.length - 1][1];
}
export const lockAt = u => Math.min(LOCK, BASE * G * 1.02 / Math.max(u * u, 1) + 0.118);
export const engineTorque = rpm => table(BASE_TQ, rpm);

// During a rollover the suspension is unloaded. Contact switches to the
// outer edges of the wheels, sills and roof, measured from the centre of mass.
const ROOF = 0.75;
const HULL = [[0.79, -HCG], [0.93, -0.22], [0.83, 0.26], [0.61, ROOF]];
const TAU = Math.PI * 2;

/**
 * Public state after step():
 *   pose { x, y, z, yaw, pitch, roll }  origin: on the ground, middle of the wheelbase. pitch + = nose up,
 *                roll + = right side down: rotation.set(roll, yaw, pitch, 'YZX')
 *   speed        m/s along the car, vx, vz m/s in the world, yawRate rad/s (+ = left)
 *   accel        m/s2 along the car, latAccel m/s2 (+ = left turn)
 *   rpm, gear ('R', 'N', '1'..'5'), shifting (true while the clutch is open), limiter
 *   throttle, brake   the pedals as the car uses them (in reverse the brake key works the throttle)
 *   steer        road wheel angle in rad (+ = right)
 *   slip 0..1    squeal of the tyres; offroad 0..1; s, lateral  place on the course
 *   impact       strength of a hit during the last step() (0 = none, 1 = into a wall at 50 km/h), scrape 0..1,
 *   hit { x, y, z, nx, nz, material, car }  where the last contact was (n points to the car)
 *   wheels[4]    front left, front right, rear left, rear right: { x, y, z  the contact on the ground,
 *                slip 0..1, kind 'road' | 'verge' | 'ground', travel  metres the wheel has moved up
 *                in the body, load N, air  true while it hangs free }
 */
export class RaceCar {
  constructor(course, { ai = false, hz = 120, name = '', solids = null } = {}) {
    this.course = course; this.ai = ai; this.h = 1 / hz; this.name = name; this.solids = solids;
    this.pose = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0 };
    this.wheels = PX.map(() => ({ x: 0, y: 0, z: 0, slip: 0, kind: 'road', travel: 0, load: 0, air: false }));
    this.hit = { x: 0, y: 0, z: 0, nx: 0, nz: 0, material: 'stone', car: null };
    this.hold = false;             // clutch open, brakes on: the grid. The engine can be revved
    this.ghost = 0;                // seconds without contact to other cars, after a reset
    this.resets = 0;
    this._w = PX.map(() => ({ y: 0, py: 0, comp: 0, grip: 1, roll: 0, kind: 'road', x: 0, z: 0, slip: 0, fy: 0, fx: 0 }));
    this._o = {}; this._p = {}; this._was = new Float64Array(6 + 12);
    this.scrapePoint = {};
    this.reset(0, 0);
  }

  // Stand on the road at s, or roll along it with `speed`.
  reset(s, lateral = 0, speed = 0) {
    const p = this.course.at(s, this._p), n = this.course.length;
    this.s = wrap(s, n); this.lateral = lateral;
    this._yaw = Math.atan2(-p.tz, p.tx); this._w0 = 0;
    const c = p.tx, sn = -p.tz;
    this._x = p.x - p.tz * lateral - MID * c; this._z = p.z + p.tx * lateral + MID * sn;     // centre of gravity
    this._pitch = p.grade; this._roll = p.bank; this._vp = this._vr = 0;
    this._y = p.y - p.bank * lateral - MID * p.grade; this._vy = speed * p.grade;
    this.vx = c * speed; this.vz = -sn * speed; this.yawRate = 0;
    this.speed = speed; this.accel = this.latAccel = 0;
    this._gear = 1; this._rev = false; this._revT = 0; this._shift = 0; this._since = 9; this._sport = 1; this._coast = this._kick = 0;
    if (speed) while (this._gear < 5 && speed * RPM * RATIO[this._gear] > 4800) this._gear++;
    this.gear = NAMES[this._gear]; this.rpm = Math.max(IDLE, speed * RPM * RATIO[this._gear]);
    this.throttle = this.brake = this.steer = 0; this._st = this._stop = this._held = this._way = this._swing = 0; this._stuck = 0; this._touch = 9;
    this.slip = this.offroad = this.impact = this.scrape = 0; this.shifting = this.limiter = false;
    this.tumbling = false; this.overturned = this._rollTime = this.drift = 0;
    this.hit.car = null; this.scrapeMaterial = null;
    this.landing = null; this._settle = 0;
    for (const q of this._w) q.flight = 0;
    this._acc = this._side = 0; this._off = 0; this.resets++;
    this._ground(true); this._keep(); this._publish(1);
  }

  // Stand up at this spot, even far from the centre line. Retain the
  // heading and centre of mass, then fit the wheel plane to the terrain.
  flip() {
    const { _x, _z, _yaw } = this;
    this.reset(this.s, this.lateral);
    this._x = _x; this._z = _z; this._yaw = _yaw;
    this._ground(true);
    const [fl, fr, rl, rr] = this._w;
    this._pitch = clamp((fl.y + fr.y - rl.y - rr.y) / (2 * BASE), -0.75, 0.75);
    this._roll = clamp((fl.y + rl.y - fr.y - rr.y) / (4 * 0.7945), -0.55, 0.55);
    this._y = -Infinity;
    for (let i = 0; i < 4; i++) {
      const q = this._w[i];
      this._y = Math.max(this._y, q.y - PX[i] * this._pitch + PZ[i] * this._roll);
      q.slip = 0; q.f = REST[i];
    }
    this._keep(); this._publish(1);
  }

  step(dt, input) {
    this.landing = null; this.impact = 0; this.hit.car = null; this.scrape = Math.max(0, this.scrape - dt * 6);
    this.ghost = Math.max(0, this.ghost - dt);
    this._acc = Math.min(this._acc + dt, 0.1);
    const v0 = this.speed, t0 = this._acc;
    let n = 0;
    while (this._acc >= this.h) { this._acc -= this.h; this._keep(); this._advance(this.h, input); n++; }
    if (n) {
      const k = Math.min(1, n * this.h * 14);
      this.accel += ((this.speed - v0) / (n * this.h) - this.accel) * k;
      this.latAccel += (this._side - this.latAccel) * k;
    }
    this._publish(this._acc / this.h);
  }

  // The strike belongs to the first loaded spring, before the damper
  // slows the body. Group near-simultaneous wheels into one sound.
  _land(q, rate, rear) {
    if (this._settle > 0 && !this.landing) return;
    if (this.landing && this.landing.rate >= rate) return;
    this.landing = { type: 'landing', rate, rear, x: q.x, y: q.y, z: q.z, surface: q.paved ? 'road' : q.kind };
    this._settle = 0.065;
  }

  // --- one fixed step
  _advance(h, input) {
    this._settle -= h;
    if (this.tumbling) { this._tumble(h); return; }
    this._pedals(h, input);
    const slide = !this.hold && !this.ai && this.speed > 5 && (input.drift || (input.brake > 0.65 && input.throttle > 0.65));
    this.drift += ((slide ? 1 : 0) - this.drift) * Math.min(1, h * (slide ? 11 : 5));
    const c = Math.cos(this._yaw), sn = Math.sin(this._yaw), w = this.yawRate, W = this._w, p = this._p;
    const u = this.vx * c - this.vz * sn, v = this.vx * sn + this.vz * c, au = Math.abs(u);       // along the car, to its right
    this._steer(h, input, u, v);

    // springs: the body stands on four heights
    let sumF = 0, mp = 0, mr = 0;
    for (let i = 0; i < 4; i++) {
      const q = W[i], comp = q.y - (this._y + PX[i] * this._pitch - PZ[i] * this._roll);
      const rate = clamp((q.y - q.py) / h, -4, 4) - (this._vy + PX[i] * this._vp - PZ[i] * this._vr);
      const mate = W[i ^ 1], other = mate.y - (this._y + PX[i ^ 1] * this._pitch - PZ[i ^ 1] * this._roll);
      let f = REST[i] + SPRING[i] * comp + DAMP[i] * clamp(rate, -2, 2) + ROLLBAR[i >> 1] * (comp - other);
      if (comp > BUMP) f += SPRING[i] * 4 * (comp - BUMP);
      if (comp < -DROOP || f < 0) f = 0;
      if (!this.ai) {
        if (comp < -DROOP) q.flight += h;
        else {
          if (q.flight >= 0.055 && rate > 0.65 && f > 0) this._land(q, rate, i >= 2);
          q.flight = 0;
        }
      }
      f = Math.min(f, 67000);
      q.comp = comp; q.f = f; sumF += f; mp += f * PX[i]; mr -= f * PZ[i];
    }

    // slope below the car, from the four contacts; off the road the ground never pulls more than the tyres can hold
    const cap = 0.2 + 0.3 * (1 - this._off);
    const along = clamp((W[0].y + W[1].y - W[2].y - W[3].y) / (2 * BASE), -cap, cap), across = clamp((W[1].y + W[3].y - W[0].y - W[2].y) / (4 * 0.7945), -cap, cap);

    // engine
    const push = this._engine(h, au) / 2;                        // N per rear wheel

    // tyres
    let fu = 0, fv = 0, mz = 0, tu = 0, tv = 0, squeal = 0;
    const cd = Math.cos(this.steer), sd = Math.sin(this.steer), rev = u < 0 ? -1 : 1;
    for (let i = 0; i < 4; i++) {
      const q = W[i], front = i < 2, C = front ? cd : 1, S = front ? sd : 0;
      const wu = u + w * PZ[i], wv = v - w * PX[i], lu = wu * C + wv * S, lv = -wu * S + wv * C;
      const load = Math.min(q.f, 23000), most = GRIP[i] * q.grip * (front ? 1 : 1 - this.drift * 0.60) * load * (1 - 0.07 * (load / 3360 - 1));
      let fx = 0, fy = 0, use = 0;
      if (most > 1) {
        const a = Math.atan(lv / Math.max(Math.abs(lu), 3.2)), lat = Math.min(1, Math.abs(a) / PEAK[i]);
        // traction control and ABS leave the tyre what it needs sideways, but not all of it
        if (!front) { const m = most * Math.sqrt(Math.max(0.3, 1 - (0.85 * lat) ** 2)); fx = clamp(push, -m, m); use = Math.abs(push) > m * 1.02 ? 0.5 : 0; }
        if (this.brake > 0) { const want = this.brake * 1.25 * load, m = most * 0.96 * Math.sqrt(Math.max(0.12, 1 - (0.9 * lat) ** 2)); if (want > m) use = 0.45; fx -= rev * Math.min(want, m); }
        if (!front && this.drift > 0.05) {
          fx += (-most * 0.64 - fx) * this.drift;
          use = Math.max(use, this.drift);
        }
        fx -= rev * q.roll * load * Math.min(1, au);
        fx = clamp(fx, -most, most);
        fy = -most * Math.sin(SHAPE * Math.atan(STIFF[i] * a)) * Math.sqrt(Math.max(0, 1 - (fx / most) ** 2));
        use = Math.max(use * step01(1, 5, au), step01(0.72, 1.7, Math.abs(a) / PEAK[i]) * step01(2, 7, au));
      }
      q.slip += (use - q.slip) * Math.min(1, h * 20); squeal = Math.max(squeal, q.grip > 0.9 ? q.slip : q.slip * 0.4);
      const xu = fx * C - fy * S, xv = fx * S + fy * C;           // back into the car's axes
      tu += xu; tv += xv; mz += -PX[i] * xv + PZ[i] * xu;
    }
    this.slip = squeal;
    fu = tu - sumF * along; fv = tv - sumF * across; this._side = -tv / MASS;
    const drag = 0.5 * AIR * CDA * Math.hypot(this.vx, this.vz);
    fu -= drag * u; fv -= drag * v;

    // gentle stability help: takes the swing out of a slide that has become more than fun
    const beta = au > 5 ? Math.atan2(v + w * B, au) : 0, out = step01(0.09, 0.26, Math.abs(beta));
    if (u > 5) mz -= IZ * 5.5 * out * (w + clamp(this.steer, -0.1, 0.1) * u / BASE * 0.5);
    if (!this.ai && u > 5 && sumF > MASS * 3) {
      // A brake tap rotates the rear, releasing it pulls the car back into line.
      mz -= IZ * this.drift * (this._st * 2.7 + w * 1.8);
      const catchSlide = step01(0.13, 0.38, Math.abs(beta)) * (1 - 0.64 * this.drift);
      fv -= MASS * clamp(v * 1.65, -5, 5) * catchSlide;
    }
    if (sumF < MASS * 2) mz -= IZ * w * 0.8;                      // hardly any weight on the wheels

    // body: heave, pitch, roll. The tyres push below the centre of gravity
    this._vy = Math.min(this._vy + (sumF / MASS - G) * h, 2.5 + au * 0.16);
    // A bank can lift just one side. Use the actual difference in wheel
    // heights and the unloading spring force, independent of steering input.
    const lift = (W[0].y + W[2].y - W[1].y - W[3].y) * 0.5;
    // A steady crossfall or climbing a hill on both sides is not a ramp.
    const prevLift = (W[0].py + W[2].py - W[1].py - W[3].py) * 0.5;
    const rise = (Math.abs(lift) - Math.abs(prevLift)) / h;
    if (!this.ai && this._off > 0.04 && au > 6 && Math.abs(lift) > 0.38 && Math.abs(lift - 1.59 * this._roll) > 0.25 && rise > 3 && Math.abs(mr) > 12500) {
      this._tip(Math.sign(lift) * Math.min(8, 2.7 + rise * 0.38 + Math.abs(v) * 0.15));
      return;
    }
    this._y += this._vy * h;
    this._vp += (mp + HCG * tu) / IY * h; this._pitch += this._vp * h;
    this._vr += (mr - HCG * tv) / IX * h; this._roll += this._vr * h;
    this._pitch = clamp(this._pitch, -0.8, 0.8); this._vp = clamp(this._vp, -3, 3);
    if (!this.ai && Math.abs(this._roll) > 0.63 && this._off > 0.1 && this._roll * this._vr > 0.6) {
      this._tip(Math.sign(this._roll) * clamp(Math.abs(this._vr), 2.8, 8));
      return;
    }
    this._roll = clamp(this._roll, -0.8, 0.8); this._vr = clamp(this._vr, -7, 7);

    // standing still is a state of its own: no creeping on the slope
    const still = this.hold || (au < 0.5 && this.throttle < 0.04 && Math.abs(v) < 0.6 && !(input.steer && this._rev && this.throttle));
    if (still) { const k = Math.exp(-h * 14); this.vx *= k; this.vz *= k; this.yawRate *= k; }
    else {
      const heavy = MASS * (1.03 + (this._shift > 0 ? 0 : 0.0007 * (RATIO[this._gear] * FINAL) ** 2));     // the engine and wheels have to be spun up too
      const du = fu / (push > 0 ? heavy : MASS) * h, dv = fv / MASS * h;
      this.vx += du * c + dv * sn; this.vz += -du * sn + dv * c; this.yawRate += mz / IZ * h;
    }
    if (this._touch < 0.65) this.yawRate /= 1 + h * 3 * Math.max(0, Math.abs(this.yawRate) - 0.8);
    this._yaw += this.yawRate * h; this._x += this.vx * h; this._z += this.vz * h;
    this._bounds(h, c, sn, input);
    this._ground(false);
    this.speed = this.vx * Math.cos(this._yaw) - this.vz * Math.sin(this._yaw);
  }

  _tip(rate) {
    for (const q of this._w) q.flight = 0;
    this.tumbling = true; this._rollTime = this.overturned = 0; this._hullAir = Infinity;
    this._roll = Math.atan(this._roll); this._vr = rate;
    this.shifting = this.limiter = false; this._side = 0;
    this._vy = clamp(Math.max(this._vy, 0.37 * Math.abs(rate)), 0.8, 4);
    this._vp = clamp(this._vp, -1.2, 1.2);
  }

  _tumble(h) {
    this._rollTime += h;
    this.throttle = this.brake = this.slip = this.drift = 0;
    this.rpm += (IDLE - this.rpm) * h * 2;
    this._vy -= G * h; this._y += this._vy * h;
    this._roll += this._vr * h; this._vr *= 1 - h * 0.26;
    this._pitch = clamp(this._pitch + this._vp * h, -0.72, 0.72); this._vp *= 1 - h * 2;
    this._x += this.vx * h; this._z += this.vz * h; this._yaw += this.yawRate * h;
    const c = Math.cos(this._yaw), sn = Math.sin(this._yaw);
    this._bounds(h, c, sn, {}); this._ground(false);
    const cr = Math.cos(this._roll), sr = Math.sin(this._roll);
    let deep = -Infinity, arm = 0, below = 0, along = 0, paved = false, wheel = -1, roof = false;
    // Find the lowest corner relative to its own patch of terrain.
    for (const [width, height] of HULL) for (let i = 0; i < 4; i++) {
      const w = i % 2 ? width : -width;
      const side = w * cr + height * sr, forward = PX[i];
      const y = this._y + HCG + forward * this._pitch + height * cr - w * sr;
      const floor = this.course.surface(this._x + c * forward + sn * side, this._z - sn * forward + c * side, this.s, this._o);
      if (floor.y - y > deep) {
        deep = floor.y - y; arm = side; below = w * sr - height * cr; along = forward;
        wheel = height === -HCG ? i : -1; roof = height === ROOF;
        paved = floor.kind === 'road' || floor.paved;
      }
    }
    if (deep > 0) {
      this._y += Math.min(0.23, deep);
      const vn = this._vy + along * this._vp - arm * this._vr;
      if (vn < 0) {
        const impulse = -(1 + 0.18 * step01(1, 6, -vn)) * vn / (1 / MASS + arm * arm / IX + along * along / IY);
        this._vy = Math.min(6, this._vy + impulse / MASS);
        this._vr = clamp(this._vr - arm * impulse / IX, -9, 9);
        this._vp = clamp(this._vp + along * impulse / IY, -2, 2);
        // Slip at the actual corner, including rotation about the CG.
        // Share one friction budget between lateral and forward impulses.
        const lateral = this.vx * sn + this.vz * c - this._vr * below - this.yawRate * along;
        const forward = this.vx * c - this.vz * sn + this.yawRate * arm;
        const jt = -lateral / (1 / MASS + below ** 2 / IX + along ** 2 / IZ);
        const jf = -forward / (1 / MASS + arm ** 2 / IZ);
        const k = Math.min(1, impulse * (paved ? 0.57 : 0.74) / (Math.hypot(jt, jf) || 1));
        this._vr -= k * jt * below / IX;
        this.push(c * along + sn * arm, -sn * along + c * arm, k * (sn * jt + c * jf), k * (c * jt - sn * jf));
        this.yawRate *= Math.exp(-1.6 * h);
        if (vn < -1.5 && wheel >= 0 && cr > 0.9) {
          this._land(this._w[wheel], -vn, wheel >= 2);
        } else if (vn < -1.5) {
          this._mark(c * along + sn * arm, -sn * along + c * arm, 0, 0, Math.min(1, -vn / 10), 0, paved ? 'stone' : 'earth', null, roof);
        }
      }
      if (paved && cr < 0.4) {
        this._mark(c * along + sn * arm, -sn * along + c * arm, 0, 0, 0, Math.min(1, Math.hypot(this.vx, this.vz) / 10), 'metal');
        this.scrapePoint.y = this._y + HCG + along * this._pitch - 0.54;
      }
      if (cr > 0.94 && Math.abs(this._vr) < 2.4 && this._rollTime > 0.38) {
        this.tumbling = false; this._roll = Math.tan(this._roll % TAU);
        this._was[5] = this._roll;
      }
    }
    // Do not offer recovery in mid-air. Allow small contact gaps as the
    // chassis comes to rest alternately on its two lowest corners.
    this._hullAir = deep > 0 ? 0 : this._hullAir + h;
    this.overturned = this.tumbling && cr < 0.5 && Math.abs(this._vr) < 1.6 && deep > -0.02 && this._hullAir < 0.05
      ? this.overturned + h : 0;
    this.speed = this.vx * c - this.vz * sn;
  }

  // What the wheels stand on, and the car's own place on the course.
  _ground(first) {
    const c = Math.cos(this._yaw), sn = Math.sin(this._yaw), o = this._o, course = this.course;
    let off = 0;
    for (let i = 0; i < 4; i++) {
      const q = this._w[i], x = this._x + c * PX[i] + sn * PZ[i], z = this._z - sn * PX[i] + c * PZ[i];
      course.surface(x, z, this.s, o);
      let y = o.y; const k = SURFACE[o.kind];
      // turf is not a table
      if (o.kind !== 'road') y += (Math.sin(x * 1.9 + z * 0.7) + Math.sin(z * 2.3 - x * 0.9)) * (o.kind === 'verge' ? 0.006 : 0.014);
      q.py = first ? y : q.y; q.y = y; q.x = x; q.z = z; q.kind = o.kind; q.s = o.s; q.paved = o.paved; q.grip = k.grip; q.roll = k.roll;
      off += o.kind === 'road' ? 0 : o.kind === 'verge' ? 0.12 : 0.25;
    }
    this._off = first ? off : this._off + (off - this._off) * Math.min(1, this.h * 12);
    this.offroad = this._off;
    const x = this._x + c * MID, z = this._z - sn * MID;
    course.locate(x, z, this.s, o); this.s = o.s; this.lateral = o.lateral;
    // between two hairpins the other leg of the road may have become the nearer one
    if (!first && off > 0.4 && (this._look = (this._look || 0) + 1) % 12 === 0) {
      const lat = Math.abs(o.lateral);
      course.locate(x, z, undefined, o);
      if (Math.abs(o.lateral) < lat - 1.5) { this.s = o.s; this.lateral = o.lateral; }
    }
  }

  // Only the physical scenery makes contact.
  _bounds(h, c, sn, input) {
    const course = this.course, p = course.at(this.s, this._p), rel = -(c * p.tz) - sn * p.tx, side = this.lateral < 0 ? -1 : 1;
    this._touch += h;
    const cell = this.solids?.near(this._x, this._z), L = this.solids?.list;
    if (cell) for (const l of BODY.circles) {
      let best = 0, nx = 0, nz = 0, solid = -1;
      const cx = this._x + c * (l + MID), cz = this._z - sn * (l + MID);
      const y = this._y + (l + MID) * this._pitch;
      for (const id of cell) {
        if (this.solids.removed.has(id)) continue;
        const k = id * 5, ax = L[k], az = L[k + 1], ex = L[k + 2] - ax, ez = L[k + 3] - az, ll = ex * ex + ez * ez;
        const t = ll ? clamp(((cx - ax) * ex + (cz - az) * ez) / ll, 0, 1) : 0, dx = cx - ax - ex * t, dz = cz - az - ez * t;
        const d2 = dx * dx + dz * dz, r = L[k + 4] + BODY.half;
        if (d2 >= r * r) continue;
        // Check the height at the closest point on a sloping rail, including
        // its buried ends. A car on its side extends farther below its axle.
        const bounds = this.solids.bounds[id], low = this.tumbling ? y - 0.5 : y + 0.06;
        if (bounds && (low > bounds.top + t * bounds.rise || y + 1.3 < bounds.base + t * bounds.rise)) continue;
        if (this.solids.props.has(id) && this.solids.strike(id, this)) continue;
        const d = Math.sqrt(d2) || 1e-3, q = r - d;
        if (q > best) { best = q; solid = id; nx = dx / d; nz = dz / d; }
      }
      if (!best) continue;
      this._contact(l + MID, nx, nz, best, this.solids.materials[solid]);
    }

    // nose against a wall and the foot down: turn along the road, so that nobody has to give up
    if (this._touch < 0.25 && Math.abs(this.speed) < 2.5 && input.throttle > 0.2) this._stuck += h; else this._stuck = Math.max(0, this._stuck - h * 2);
    if (this.ai && this._stuck > 0.4) {
      const turn = Math.abs(rel) > 0.08 || c * p.tx - sn * p.tz < 0 ? Math.sign(rel) || 1 : 0;       // nose to the right of the road: turn left
      this._yaw += turn * 0.9 * h;
      this._x += side * p.tz * 0.5 * h; this._z -= side * p.tx * 0.5 * h;
    }
  }

  // A contact `at` metres ahead of the centre of gravity, normal (nx, nz) towards the car.
  _contact(at, nx, nz, deep, material) {
    const c = Math.cos(this._yaw), sn = Math.sin(this._yaw), rx = c * at - nx * BODY.half, rz = -sn * at - nz * BODY.half;
    this._x += nx * deep; this._z += nz * deep;
    const vx = this.vx + this.yawRate * rz, vz = this.vz - this.yawRate * rx, vn = vx * nx + vz * nz;
    if (vn < 0) {
      const bounce = 0.14 * step01(0.5, 6, -vn), rub = material === 'metal' ? 0.31 : 0.46;
      const arm = rz * nx - rx * nz, j = -(1 + bounce) * vn / (1 / MASS + arm * arm / IZ);
      this.push(rx, rz, nx * j, nz * j);
      const tx = -nz, tz = nx, tarm = rz * tx - rx * tz;
      const vt = this.vx * tx + this.vz * tz + this.yawRate * tarm;
      const f = -clamp(vt / (1 / MASS + tarm * tarm / IZ), -rub * j, rub * j);
      this.push(rx, rz, tx * f, tz * f);
      const hard = -vn / 13.9;
      this._mark(rx, rz, nx, nz, hard > 0.03 ? Math.min(1, hard) : 0, Math.min(1, Math.abs(vt) / 12), material);
      if (material === 'metal' && hard > 0.12) this.solids?.dent(this._x + rx, this._z + rz, nx, nz, Math.min(1, hard));
      const side = nx * sn + nz * c;
      if (!this.ai && !this.tumbling && Math.abs(side) > 0.75 && Math.abs(side) * j / MASS > 11.5 && (vx * sn + vz * c) * side < -6)
        this._tip(clamp(-side * j / MASS * 0.42, -8, 8));
      this._vr += (nx * sn + nz * c) * Math.min(2, -vn) * 0.12; this._vp += (nx * c - nz * sn) * Math.min(3, -vn) * 0.06;
    }
    this._touch = 0;
  }

  // Impulse (jx, jz) in Ns at (rx, rz) from the centre of gravity.
  push(rx, rz, jx, jz) { this.vx += jx / MASS; this.vz += jz / MASS; this.yawRate = clamp(this.yawRate + (rz * jx - rx * jz) / IZ, -3, 3); }
  // Several contacts can land in one frame. Keep the point and material of the
  // strongest impact together, independent of the loudest sliding contact.
  _mark(rx, rz, nx, nz, hard, rub, material, car = null, roof = false) {
    if (rub > 0 && rub >= this.scrape) {
      this.scrape = rub; this.scrapeMaterial = material;
      const p = this.scrapePoint;
      p.x = this._x + rx; p.y = this._y + 0.47; p.z = this._z + rz; p.nx = nx; p.nz = nz;
    }
    if (!hard || hard < this.impact) return;
    this.impact = hard;
    const k = this.hit;
    k.x = this._x + rx; k.z = this._z + rz; k.y = this._y + 0.45;
    k.nx = nx; k.nz = nz; k.material = material; k.car = car; k.roof = roof;
  }

  // --- driver's side
  _pedals(h, input) {
    let t = clamp(input.throttle || 0, 0, 1), b = clamp(input.brake || 0, 0, 1);
    const u = this.speed;
    if (this.hold) { b = 0; this._revT = 0; this._rev = false; }
    else if (this._rev) {
      if (t > 0.05) { if (u > -0.6) this._gears(false); else { b = Math.max(b, t); t = 0; } }
      else { t = b * 0.7 * clamp((8.5 + u) / 2, 0, 1); b = 0; }
    } else if (b > 0.3 && t < 0.05 && Math.abs(u) < 0.5) { this._revT += h; if (this._revT > 0.5) this._gears(true); }
    else this._revT = 0;
    if (u < -1 && !this._rev && t > 0.05) b = Math.max(b, 0.5);      // rolling back while pulling away
    // running wide with the wheel turned in: ESP takes the foot off and brakes a little. It never steers
    if (!this.ai && u > 6 && !this.hold && this.offroad < 0.9) {
      const p = this.course.at(this.s, this._p), out = this.vz * p.tx - this.vx * p.tz, st = input.steer || 0;
      let wide = st * out < 0 ? step01(0.45, 0.9, Math.abs(st)) * step01(0, 2, Math.abs(this.lateral + out * 0.7) - p.half + 1) * step01(0.4, 2, Math.abs(out)) : 0;
      // Light trail braking helps late turn-in on a keyboard. Handbrake bypasses it.
      const bend = this.course.at(this.s + u * 0.75, this._p).kappa;
      if (st * bend > 0) wide = Math.max(wide, step01(7, 10, Math.abs(bend) * u * u) * Math.abs(st));
      t *= 1 - 0.85 * wide * (1 - this.drift); b = Math.max(b, 0.5 * wide * (1 - this.drift));
    }
    this.throttle += clamp(t - this.throttle, -h * 9, h * 5.5);
    this.brake += clamp(b - this.brake, -h * 10, h * 7);
  }
  _gears(back) { this._rev = back; this._revT = 0; this._gear = back ? 0 : 1; this._shift = SHIFT; this._since = 0; this.throttle = 0; }

  _steer(h, input, u, v) {
    const want = clamp(input.steer || 0, -1, 1), au = Math.abs(u), st = this._st;
    // the hands take a quarter of a second to full lock at best, and come back faster
    const back = want * st <= 0 || Math.abs(want) < Math.abs(st), rate = this.ai ? 7 : back ? HANDS.back : HANDS.out;
    this._st += clamp(want - st, -h * rate, h * rate);
    const beta = u > 5 ? Math.atan2(v + this.yawRate * B, u) : 0, free = Math.sign(beta) * Math.max(0, Math.abs(beta) - 0.075);
    let d;
    if (this.ai) d = this._st * lockAt(au);                    // full lock is what the front tyres can use at this speed, no more
    else {
      // The player asks for a bend, not for a wheel angle. The hands off, the car keeps to the road as far as a gentle
      // pull on the wheel does that; a key towards the bend holds it through the bend and tightens it up to the last of
      // the grip, a key the other way opens it. So a tap is a correction in every bend and at every speed.
      const s = this._st * (0.3 + 0.7 * Math.abs(this._st)), most = 1.02 * G / Math.max(u * u, 16);
      let road = 0;
      if (u > 5) {
        const p = this.course.at(this.s + u * HANDS.look, this._p), rel = -(Math.cos(this._yaw) * p.tz) - Math.sin(this._yaw) * p.tx;
        const on = (1 - step01(0.9, 2.4, Math.abs(this.lateral) - p.half)) * (1 - step01(0.35, 0.7, Math.abs(rel))) * step01(5, 8, u), k = p.kappa - clamp(rel * HANDS.align / Math.max(8, u), -HANDS.line / (u * u), HANDS.line / (u * u));
        const pull = s * k > 0 ? HANDS.pull + (HANDS.hold - HANDS.pull) * Math.min(1, Math.abs(s) * 3) : HANDS.pull;
        road = clamp(k, -pull / (u * u), pull / (u * u)) * on;
        // about to run wide with the wheel turned in: a little more of it
        if (s * this.lateral < 0) road -= Math.sign(this.lateral) * step01(-1.3, 0.3, Math.abs(this.lateral) - p.half) * Math.min(1, Math.abs(s) * 4) * 2.2 / (u * u) * on;
      }
      const bend = clamp(road + s * (s * road > 0 ? most - Math.min(most, Math.abs(road)) : most - 0.8 * Math.min(most, Math.abs(road))), -most, most), turn = -this.yawRate;
      d = Math.atan(BASE * bend) + this._st * (1 - step01(3, 9, au)) * 0.25;
      // held on the stop, the wheel brings the tail round; thrown over from stop to stop under power it swings round.
      // That is the way to slide the car through a bend
      const full = Math.abs(this._st) > 0.97 && u > 4, way = Math.sign(this._st);
      this._stop = full ? Math.min(1 - this._swing, this._stop + h * 2.2) : Math.max(0, this._stop - h * 8);
      if (full) { if (way !== this._way) this._swing = this._held > 0.1 && this.throttle > 0.9 && u > 17 ? 1 : 0; this._way = way; this._held = Math.min(0.5, this._held + h); }
      else this._held = Math.max(0, this._held - h * 0.2);
      this._swing = Math.max(0, this._swing - h * 0.6);
      d += way * this._stop ** 2 * HANDS.stop;
      if (u > 3) d += 0.016 * bend / most + way * clamp(way * (bend * u * (1 + 2 * this._swing) - turn) * HANDS.lead * (1 - this._stop ** 2) , -0.09, 0.09 + 0.05 * this._swing) * step01(3, 8, u);
    }
    if (u > 5) d += clamp(free * 0.85, -0.42, 0.42);           // self-aligning: in a slide the wheels turn to where the car is going
    this.steer += clamp(clamp(d, -LOCK, LOCK) - this.steer, -h * 5, h * 5);
  }

  // Engine and gearbox. Returns the force at the driven wheels in N.
  _engine(h, au) {
    const thr = this.throttle, R = RATIO[this._gear], locked = au * RPM * Math.abs(R);
    this._since += h;
    this.limiter = this.rpm > LIMIT;
    if (this.hold) {
      this.shifting = false;
      const to = IDLE + thr * (4300 - IDLE);
      this.rpm += (to - this.rpm) * h * (to > this.rpm ? 6 : 2.4); this.gear = NAMES[1];
      return 0;
    }
    this._choose(h, locked, au);
    this.shifting = this._shift > 0;
    this.gear = NAMES[this._gear];
    if (this._shift > 0) { this._shift -= h; this.rpm += (Math.max(IDLE, au * RPM * Math.abs(RATIO[this._gear])) - this.rpm) * Math.min(1, h * 22); return 0; }
    const launch = IDLE + thr * 1850, slipping = locked < launch || this.speed * R < 0;          // the clutch slips until the car has caught up
    const to = slipping ? launch : locked * (1 + 0.05 * Math.max(this._w[2].slip, this._w[3].slip));
    this.rpm += (to - this.rpm) * Math.min(1, h * (slipping ? 7 : 30));
    const drag = 9 + this.rpm / 1000 * 3.2 + (1 - thr) * this.rpm / 6000 * 26;
    const foot = 1 - (1 - thr) ** 1.5;                          // half the way is more than half the torque, as in most cars
    let t = this.limiter ? -drag : engineTorque(this.rpm) * foot - drag * (1 - foot);
    if (slipping) t = Math.max(0, t);
    return t * R * FINAL * EFF / RT;
  }

  // Automatic gearbox. `sport` remembers how the car was driven during the last seconds, so that lifting
  // for a bend does not change up; every change down stays well below the next change up.
  _choose(h, locked, au) {
    if (this._gear === 0 || this._shift > 0) return;
    const thr = this.throttle, g = this._gear;
    this._sport += (Math.max(thr, this.brake) - this._sport) * h * (Math.max(thr, this.brake) > this._sport ? 8 : 0.22);
    this._kick = thr > 0.9 ? this._kick + h : 0;
    this._coast = thr < 0.1 ? this._coast + h : 0;
    if (g < 5 && this._since > 0.35) {
      let up = 2700 + (REDLINE - 2700) * this._sport;
      if (this._coast > 0 && (this._coast < 1.6 || this.accel > 0.1)) up = 5900;                    // lifted for a bend, or rolling downhill
      if (Math.abs(this.latAccel) > 6 && thr < 0.8) up = Math.max(up, 5700);
      const next = locked * RATIO[g + 1] / RATIO[g];
      if (locked > up && (next > 2300 || locked > 6200)) return this._change(g + 1);
    }
    if (g > 1 && this._since > 0.45) {
      const lower = locked * RATIO[g - 1] / RATIO[g];
      let down = 1500 + (this._kick > 0.30 ? 3950 : 3300) * thr * thr;                                                            // kick-down
      if (this.brake > 0.25) down = Math.max(down, 4300);                                            // changes down into the bend
      else if (this._coast > 1 && this.accel > 0.25) down = Math.max(down, 4000);                    // holds the car back downhill
      if (g === 2) down = Math.min(down, 3900);
      if (lower < down) this._change(g - 1);
    }
  }
  _change(g) { this._gear = g; this._shift = SHIFT; this._since = 0; }

  // --- what others see: the state between the last two fixed steps
  _keep() {
    const k = this._was; k[0] = this._x; k[1] = this._y; k[2] = this._z; k[3] = this._yaw; k[4] = this._pitch; k[5] = this._roll;
    for (let i = 0; i < 4; i++) { const q = this._w[i]; k[6 + i * 3] = q.x; k[7 + i * 3] = q.y; k[8 + i * 3] = q.z; }
  }
  _publish(t) {
    const k = this._was, q = this.pose, mix = (a, b) => a + (b - a) * t;
    const yaw = mix(k[3], this._yaw), pitch = mix(k[4], this._pitch), roll = mix(k[5], this._roll);
    q.x = mix(k[0], this._x) + Math.cos(yaw) * MID; q.z = mix(k[2], this._z) - Math.sin(yaw) * MID; q.y = mix(k[1], this._y) + pitch * MID;
    q.yaw = yaw; q.pitch = Math.atan(pitch); q.roll = this.tumbling ? roll : Math.atan(roll);
    if (this.tumbling) {
      const shift = HCG * Math.sin(roll);
      q.x -= Math.sin(yaw) * shift; q.z -= Math.cos(yaw) * shift;
      q.y += HCG * (1 - Math.cos(roll));
    }
    for (let i = 0; i < 4; i++) {
      const w = this.wheels[i], g = this._w[i], hang = this._y + PX[i] * this._pitch - PZ[i] * this._roll - DROOP;
      w.x = mix(k[6 + i * 3], g.x); w.y = mix(k[7 + i * 3], g.y); w.z = mix(k[8 + i * 3], g.z);
      w.slip = g.slip; w.kind = g.kind; w.s = g.s; w.paved = g.paved; w.load = this.tumbling ? 0 : g.f || 0; w.air = this.tumbling || g.y < hang; w.travel = this.tumbling ? -DROOP : clamp(g.y - hang - DROOP, -DROOP, BUMP + 0.04);
    }
  }
}
