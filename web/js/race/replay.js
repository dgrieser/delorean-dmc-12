// A rolling half minute of presentation state. No second simulation, no writes to
// standings or to live cars. Retain the actual contact frame even between samples.
import { planShots } from './replay-camera.js';

const CAPACITY = 1024;
const fields = 'speed rpm vx vz s lateral accel latAccel throttle brake steer offroad slip scrape'.split(' ');
const switches = 'gear shifting limiter hold tumbling resets scrapeMaterial'.split(' ');
const pose = ['x', 'y', 'z', 'yaw', 'pitch', 'roll'];
const tyre = ['x', 'y', 'z', 'travel', 'slip', 'load'];
const car = () => ({ pose: {}, hit: {}, scrapePoint: {}, wheels: [{}, {}, {}, {}] });

function interpolate(out, a, b, keys, t) {
  for (const k of keys) out[k] = a[k] + (b[k] - a[k]) * t;
}

function read(out, a, b, t) {
  // A reset is a cut. Roll can wrap through 2π on landing.
  if (a.resets !== b.resets) b = a;
  interpolate(out, a, b, fields, t);
  if (Math.abs(b.s - a.s) > 20) out.s = a.s;
  interpolate(out.pose, a.pose, b.pose, pose, t);
  if (Math.abs(b.pose.roll - a.pose.roll) > Math.PI) out.pose.roll = a.pose.roll;
  for (const k of switches) out[k] = a[k];
  Object.assign(out.scrapePoint, a.scrapePoint);
  out.impact = 0;
  for (let i = 0; i < 4; i++) {
    const w = out.wheels[i], u = a.wheels[i];
    interpolate(w, u, b.wheels[i], tyre, t);
    w.air = u.air; w.kind = u.kind; w.paved = u.paved; w.s = u.s;
  }
}

export class Replay {
  constructor() {
    this.frames = []; this.count = 0; this.active = false;
    this.game = { phase: 'race', playback: true, cars: [], events: [] };
  }

  record(game) {
    if (game.round !== this.round) {
      this.count = this.next = this.due = 0; this.round = game.round;
    }
    if (game.phase !== 'race' && game.phase !== 'finished') return;
    if (game.phase === 'finished' && game.clock > game.time + 2.2) return;
    const previous = this.count ? this.at(this.count - 1) : null;
    const reset = previous && previous.cars[0].resets !== game.player.resets;
    if (game.clock < this.due && !reset && !game.events.length && !game.cars.some(c => c.impact > 0.1)) return;
    if (game.clock >= this.due) this.due = Math.max(this.due + 1 / 30, game.clock + 0.001);
    const frame = this.frames[this.next] ||= { cars: [], events: [] };
    frame.cars.length = game.cars.length;
    frame.time = game.clock; frame.events.length = 0;
    for (const e of game.events) if (e.type === 'impact' || e.type === 'landing' || e.type === 'reset') frame.events.push({ ...e, car: null });
    if (reset && !frame.events.some(e => e.type === 'reset')) frame.events.push({ type: 'reset' });
    for (let i = 0; i < game.cars.length; i++) {
      const c = game.cars[i], d = frame.cars[i] ||= car();
      for (const k of fields) d[k] = c[k] ?? 0;
      for (const k of switches) d[k] = c[k];
      Object.assign(d.pose, c.pose);
      d.impact = c.impact;
      if (c.impact) { Object.assign(d.hit, c.hit); d.hit.car = null; }
      if (c.scrape) Object.assign(d.scrapePoint, c.scrapePoint);
      for (let j = 0; j < 4; j++) Object.assign(d.wheels[j], c.wheels[j]);
    }
    this.next = (this.next + 1) % CAPACITY;
    this.count = Math.min(this.count + 1, CAPACITY);
    while (this.count > 1 && game.clock - this.at(0).time > 30) this.count--;
  }

  at(i) { return this.frames[(this.next - this.count + i + CAPACITY) % CAPACITY]; }

  start(live) {
    if (this.round !== live.round || this.count < 2) return false;
    const g = this.game;
    g.cars.length = live.cars.length;
    for (let i = 0; i < g.cars.length; i++) g.cars[i] ||= car();
    g.player = g.cars[0]; g.round = live.round; g.solids = live.solids; g.course = live.course;
    this.from = this.at(0).time; this.end = this.at(this.count - 1).time;
    this.rate = 1; this.scrubbing = false; this.active = true; this.paused = false;
    planShots(this);
    this.seek(Math.max(this.from, this.end - 9));
    g.orbit = { radius: 7.5, pitch: 0.25, angle: g.player.pose.yaw + 2.6 };
    return true;
  }

  seek(time) {
    this.time = Math.max(this.from, Math.min(this.end, time));
    this.index = 0;
    while (this.index + 1 < this.count && this.at(this.index + 1).time <= this.time) this.index++;
    this.advance(0); this.restore = true;
  }

  advance(dt) {
    const g = this.game, prev = this.index;
    g.events.length = 0;
    this.time = g.clock = Math.min(this.end, this.time + dt);
    while (this.index + 1 < this.count && this.at(this.index + 1).time <= this.time) this.index++;
    const a = this.at(this.index), b = this.at(Math.min(this.index + 1, this.count - 1));
    g.shot = a.shot;
    const t = (this.time - a.time) / (b.time - a.time || 1);
    for (let i = 0; i < g.cars.length; i++) read(g.cars[i], a.cars[i], b.cars[i], t);
    for (let k = prev + 1; k <= this.index; k++) {
      const frame = this.at(k);
      g.events.push(...frame.events);
      for (let i = 0; i < g.cars.length; i++) {
        const c = frame.cars[i], out = g.cars[i];
        if (c.impact > out.impact) { out.impact = c.impact; Object.assign(out.hit, c.hit); }
      }
    }
    if (this.time >= this.end) this.paused = true;
    return g;
  }
}
