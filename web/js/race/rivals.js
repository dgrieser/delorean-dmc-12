// The other drivers: racing line, speed profile and the person at the wheel. They drive the same
// RaceCar as the player, through the same three controls.
import { lockAt } from './physics.js';

const G = 9.81, wrap = (v, n) => ((v % n) + n) % n, clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const mix = (a, b, t) => a + (b - a) * t;

// grip: share of the tyres' grip a driver dares to use. slips: seconds between two small mistakes.
// The rest keeps the race together (game.js, _help): `match`: how much of the player's own pace the best and the last of
// the field show, `range`: least and most grip that may come to, `near`: seconds the best may drive away before he waits
// at the start and at the end of the race, `fade`: how much they tire until then, `chase`: seconds the field may fall behind before it tries harder.
export const LEVELS = {
  easy: { grip: 0.62, power: 0.94, slips: 40, react: 0.55, match: [1.05, 0.90], fade: 0.13, range: [0.20, 0.78], near: [6, 0.3], chase: 1.0 },
  medium: { grip: 0.80, power: 0.97, slips: 80, react: 0.3, match: [1.03, 0.92], fade: 0, range: [0.27, 0.90], near: [6, 0.9], chase: 0.8 },
  hard: { grip: 0.96, power: 1, slips: 160, react: 0.18, match: [1.11, 0.99], fade: 0, range: [0.40, 1.0], near: [8, 2], chase: 0.6 },
};
export const RIVALS = ['L. Besler', 'M. Wechs', 'A. Haug', 'T. Scholl', 'K. Finkel'];

/**
 * The racing line: the path of least bending between the edges of the road. Solved as a bounded least
 * squares problem over the sideways offsets, one unknown every 2 m (banded, so a few ms are enough).
 * Returns arrays with one entry per metre: lateral, kappa (+ = right), speed (m/s at grip 1).
 */
export function raceLine(course, edge = 1.2) {
  if (course.raceLine) return course.raceLine;
  const n = course.n, m = Math.round(n / 2), step = n / m, over = 120, N = m + 2 * over, p = {};
  const px = new Float64Array(N), pz = new Float64Array(N), nx = new Float64Array(N), nz = new Float64Array(N), w = new Float64Array(N);
  for (let i = 0; i < N; i++) { course.at((i - over) * step, p); px[i] = p.x; pz[i] = p.z; nx[i] = -p.tz; nz[i] = p.tx; w[i] = p.half - edge; }
  // H = sum of squared second differences, as three bands; g its gradient at offset 0
  const d0 = new Float64Array(N), d1 = new Float64Array(N), d2 = new Float64Array(N), g = new Float64Array(N), C = [1, -2, 1];
  for (let i = 1; i < N - 1; i++) {
    const cx = px[i - 1] - 2 * px[i] + px[i + 1], cz = pz[i - 1] - 2 * pz[i] + pz[i + 1];
    for (let a = 0; a < 3; a++) {
      const j = i - 1 + a; g[j] += C[a] * (cx * nx[j] + cz * nz[j]);
      for (let b = a; b < 3; b++) { const k = i - 1 + b; (b === a ? d0 : b === a + 1 ? d1 : d2)[j] += C[a] * C[b] * (nx[j] * nx[k] + nz[j] * nz[k]); }
    }
  }
  const rho = 0.005, a0 = new Float64Array(N), a1 = new Float64Array(N), a2 = new Float64Array(N);       // LDL' of H + rho
  for (let i = 0; i < N; i++) {
    let D = d0[i] + rho + 1e-5, E = d1[i];
    if (i > 0) { D -= a1[i - 1] ** 2 * a0[i - 1]; E -= a1[i - 1] * a2[i - 1] * a0[i - 1]; }
    if (i > 1) D -= a2[i - 2] ** 2 * a0[i - 2];
    a0[i] = D; a1[i] = E / D; a2[i] = d2[i] / D;
  }
  const x = new Float64Array(N), z = new Float64Array(N), u = new Float64Array(N);
  for (let it = 0; it < 150; it++) {
    for (let i = 0; i < N; i++) { let r = rho * (z[i] - u[i]) - g[i]; if (i > 0) r -= a1[i - 1] * x[i - 1]; if (i > 1) r -= a2[i - 2] * x[i - 2]; x[i] = r; }
    for (let i = N - 1; i >= 0; i--) { let r = x[i] / a0[i]; if (i < N - 1) r -= a1[i] * x[i + 1]; if (i < N - 2) r -= a2[i] * x[i + 2]; x[i] = r; }
    for (let i = 0; i < N; i++) { const q = 1.6 * x[i] + (1 - 1.6) * z[i], t = clamp(q + u[i], -w[i], w[i]); u[i] += q - t; z[i] = t; }
  }
  const lateral = new Float32Array(n), kappa = new Float32Array(n), speed = new Float32Array(n), X = new Float64Array(n), Z = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const f = i / step + over, j = Math.floor(f); course.at(i, p);
    lateral[i] = mix(z[j], z[j + 1], f - j); X[i] = p.x - p.tz * lateral[i]; Z[i] = p.z + p.tx * lateral[i];
  }
  const raw = new Float32Array(n);
  for (let i = 0; i < n; i++) {                                 // bend of the line, over 8 m
    const a = wrap(i - 4, n), b = wrap(i + 4, n), ax = X[i] - X[a], az = Z[i] - Z[a], bx = X[b] - X[i], bz = Z[b] - Z[i];
    raw[i] = 2 * (ax * bz - az * bx) / (Math.hypot(ax, az) * Math.hypot(bx, bz) * Math.hypot(X[b] - X[a], Z[b] - Z[a]));
  }
  for (let i = 0; i < n; i++) { let s = 0; for (let a = -3; a <= 3; a++) s += raw[wrap(i + a, n)]; kappa[i] = s / 7; }
  // speed: what the tyres hold in the bend, then backwards from bend to bend what the brakes can take off
  const grade = new Float32Array(n), crest = new Float32Array(n), bank = new Float32Array(n);
  for (let i = 0; i < n; i++) { course.at(i, p); grade[i] = p.grade; bank[i] = p.bank; }
  for (let i = 0; i < n; i++) crest[i] = (grade[wrap(i + 5, n)] - grade[wrap(i - 5, n)]) / 10;
  for (let i = 0; i < n; i++) {
    const k = Math.abs(kappa[i]), hold = 0.76 * G + G * bank[i] * Math.sign(kappa[i]), need = Math.max(k - crest[i], 1.5e-3);
    speed[i] = Math.min(66, Math.sqrt(hold / need));
  }
  for (let turn = 0; turn < 2; turn++) for (let i = n - 1; i >= 0; i--) {
    const v = speed[(i + 1) % n], load = 0.78 * G + v * v * crest[i], side = v * v * Math.abs(kappa[i]);
    const slow = Math.max(1.2, 0.86 * Math.sqrt(Math.max(0, load * load - side * side)) + G * grade[i]);
    speed[i] = Math.min(speed[i], Math.sqrt(v * v + 2 * slow));
  }
  return course.raceLine = { lateral, kappa, speed };
}

// Small random numbers of its own, so that a race can be repeated in a test.
export function dice(seed) { let a = seed >>> 0 || 1; return () => { a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

// Being careful shows in the sharp bends; down a fast stretch everybody keeps his foot in.
const brave = (v, k) => { const t = clamp((v - 24) / 20, 0, 1); return v * (k + Math.max(0, 0.94 - k) * t * t * (3 - 2 * t)); };

export class Driver {
  constructor(car, course, { level = 'medium', random = Math.random } = {}) {
    this.car = car; this.course = course; this.line = raceLine(course); this.random = random;
    this.input = { steer: 0, throttle: 0, brake: 0 }; this._p = {}; this._q = {};
    this.start(level);
  }

  // `rank` 0..1: the best of the field stand in front, the slowest just ahead of the player
  start(level = this.level, rank = 0.5) {
    this.level = level; const q = LEVELS[level], r = this.random;
    this.skill = q.grip * (1.05 - rank * 0.12 + (r() - 0.5) * 0.03); this.react = q.react * (0.5 + r());
    this.throttleLimit = q.power; this.pace = 1; this.rank = rank; this.mood = r() * 60;     // pace: factor on the skill, set by the game
    this.aside = 0; this.taste = (r() - 0.5) * 0.5;            // metres beside the line; nobody hits it exactly
    this.next = q.slips * (0.4 + r()); this.slip = this.pass = null; this.calm = false;
  }

  // One decision. `cars`: everybody on the road, `wait`: seconds since the lights went out.
  drive(dt, cars, wait = 99) {
    const car = this.car, L = this.line, n = this.course.n, out = this.input, v = Math.max(0, car.speed), s = car.s;
    if (wait < this.react) { out.steer = 0; out.throttle = 0.6; out.brake = 0; return out; }
    this._slips(dt, v);
    const ahead = 3.2 + v * 0.34, at = Math.floor(wrap(s + ahead, n));
    const bend = Math.abs(L.kappa[Math.floor(wrap(s + v * 0.8, n))]);

    // --- others: go round them where the road has room for two, else stay behind
    let top = 99, shift = this.taste * (1 - clamp(bend * 40, 0, 1)) + (this.slip?.wide || 0) * -Math.sign(L.kappa[at]);
    const here = this.course.at(s + ahead, this._p), most = here.half - 0.9, mine = car.lateral, line = L.lateral[at];
    const own = brave(L.speed[Math.floor(wrap(s + v * 0.5, n))], Math.sqrt(this.skill * this.pace));
    let lo = -most, hi = most, pass = this.pass;
    if (pass && (pass.t -= dt) < 0) pass = this.pass = null;
    for (const o of cars) {
      if (o === car || o.ghost > 0 || car.ghost > 0) continue;
      const gap = wrap(o.s - s + n / 2, n) - n / 2;
      const closing = Math.max(0, v - o.speed);
      if (gap < -11 || gap > 14 + v * 1.1 + closing * closing / 14) continue;
      const beside = Math.abs(gap) < 5.2, apart = Math.abs(mine - o.lateral);
      // whoever has put his nose beside the car behind him is not shut out any more
      if (!beside && gap < 0 && (apart < 1.1 || o.speed < v - 0.5)) continue;
      let side = 0, clear = 2.4;
      if (o.speed < 4) {                                        // stands about, perhaps across the road
        const q = this.course.at(o.s, this._q), y = o.pose.yaw; clear += 1.25 * Math.abs(Math.cos(y) * q.tz + Math.sin(y) * q.tx);
      }
      if (beside || gap < 0) side = Math.sign(mine - o.lateral) || 1;
      else if (own > o.speed + 0.3 || v > o.speed) {
        // pick a side by where he will be, and stay with it for a while
        const then = mix(o.lateral, L.lateral[Math.floor(wrap(o.s + v * 0.7, n))], 0.5);
        if (pass?.car !== o) {
          const left = then - clear, right = then + clear, cost = l => Math.abs(l - mine) + Math.abs(l - line) * 0.6 + (Math.abs(l) > most + 0.2 ? 20 : 0);
          pass = this.pass = { car: o, side: cost(left) < cost(right) ? -1 : 1, t: 2.8 };
        }
        const place = o.lateral + pass.side * clear;
        if (Math.abs(place) < most + 0.4 && (gap < 7 + v * 0.12 || gap < closing * 2.4) && (bend < 1 / 18 || o.speed < 3)) side = pass.side;
      }
      if (side > 0) lo = Math.max(lo, Math.min(o.lateral + clear, most + 0.25)); else if (side < 0) hi = Math.min(hi, Math.max(o.lateral - clear, -most - 0.25));
      if (!beside && gap > 0 && apart < clear - 0.4) top = Math.min(top, Math.max(o.speed, 2) + Math.min((gap - (side ? 5.6 : 6) - (side ? 0.05 : 0.1) * v) * (side ? 1.4 : 0.9), Math.sqrt(Math.max(0, gap - 6) * 14)));
      else if (beside && gap > 0 && apart < clear - 0.4) top = Math.min(top, Math.max(2, o.speed - 0.5));
      else if (beside && gap > 1.5 && bend > 1 / 22 && apart < 2.5) top = Math.min(top, o.speed + 0.3);
    }
    if (lo > hi) lo = hi = (lo + hi) / 2;
    const want = clamp(line + shift, lo, hi) - line, sweep = Math.abs(L.lateral[(at + 1) % n] - line) * v;
    this.aside += clamp(want - this.aside, -dt * (2.2 + sweep), dt * (2.2 + sweep));

    // --- steering: towards a point on the line ahead
    const lat = clamp(line + this.aside, -here.half + 0.7, here.half - 0.7), yaw = car.pose.yaw, c = Math.cos(yaw), sn = Math.sin(yaw);
    const dx = here.x - here.tz * lat - car.pose.x, dz = here.z + here.tx * lat - car.pose.z, fwd = dx * c - dz * sn, side = dx * sn + dz * c;
    const d2 = Math.max(4, dx * dx + dz * dz);
    let steer = Math.atan(2.413 * 2 * side / d2) * (1 + v * v * 0.0006) + (car.yawRate + v * 2 * side / d2) * 0.05;
    if (fwd < 0) steer = Math.sign(side) * 0.6;                 // facing the wrong way
    out.steer = clamp(steer / lockAt(v), -1, 1);

    // --- speed
    const k = Math.sqrt(this.skill * this.pace) * (this.slip?.fast || 1) * (this.calm ? 0.72 : 1) * (1 - 0.03 * Math.min(2.5, Math.abs(this.aside)));
    const i0 = Math.floor(wrap(s + v * 0.10, n)), i1 = (i0 + 3) % n;
    const v0 = brave(L.speed[i0], k), v1 = brave(L.speed[i1], k); let aim = v0, need = (v1 * v1 - v0 * v0) / 6;
    if (car.offroad > 0.6) aim = Math.min(aim, 11);
    if (top < aim) { aim = Math.max(0, top); need = Math.min(need, 0); }
    if (this.calm) aim = Math.min(aim, 22);
    const a = need + (aim - v) * 1.7;
    out.throttle = a > -0.4 ? clamp((a + 0.8 + G * Math.max(0, here.grade)) / 5, 0, this.throttleLimit) * (this.slip?.lift ?? 1) : 0;
    out.brake = a < -0.9 ? clamp(-a / 11, 0, 1) : 0;
    if (Math.abs(steer) > 0.35 && v > 9) out.throttle *= 0.6;
    return out;
  }

  // People brake late, run wide or miss a pedal now and then.
  _slips(dt, v) {
    if (this.slip) { if ((this.slip.t -= dt) < 0) this.slip = null; return; }
    if (this.calm || v < 12 || (this.next -= dt) > 0) return;
    const r = this.random(); this.next = LEVELS[this.level].slips * (0.5 + this.random());
    this.slip = r < 0.4 ? { t: 2.2, fast: 1.05 } : r < 0.75 ? { t: 2.5, wide: 0.8 } : { t: 0.7, lift: 0.2 };
  }
}
