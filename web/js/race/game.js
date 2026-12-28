// Rules of the race: grid, start lights, laps and sectors, positions, finish, and the way back to the road.
//
// What display, sound and cameras read:
//   phase       'grid' (cars stand, start menu open), 'countdown', 'race', 'finished' (the player's
//               car drives on by itself)
//   countdown   seconds until the start; lights 0..3 red ones lit, 'green' during the first seconds
//   options     { laps, rivals, level }
//   time        race time of the player, lap (1..laps), lapTime, lastLap, bestLap (kept between visits, or null)
//   sector      0..2, sectors [s] where they end, splits [s] of the running lap, bestSplits or null
//   position, cars (cars[0] is the player), player
//   wrongWay, stuck (offer a reset), cut (left the course by a shortcut, which does not count)
//   standings() entries in order: { car, player, position, lap, dist, gap (s behind the first), interval
//               (s behind the one in front), finished, time, best }. The array and its entries are reused.
//   events      what happened during the last step() only; read them, do not remove them:
//     { type: 'light', count: 3 | 2 | 1, lit: 1..3 }, { type: 'go' }
//     { type: 'sector', sector, time, delta (s to the best lap, or null) }
//     { type: 'lap', lap, time, best (a new best lap), last (the last lap starts) }
//     { type: 'finish', position, time }, { type: 'position', position, was }
//     { type: 'landing', rate (m/s), rear, surface, x, y, z }
//     { type: 'impact', strength 0..1, x, y, z, material, car (the other one, or null) }
//     { type: 'wrongway', on }, { type: 'stuck', on }, { type: 'cut' }, { type: 'reset' }
//   All of them are about the player. While the race is paused step() is not called.
import { RaceCar, collide } from './physics.js';
import { Driver, LEVELS, RIVALS, dice, raceLine } from './rivals.js';
import { loadSolids } from './solids.js';

const KEY = 'dmc12.race.stock.best', MARK = 25, wrap = (v, n) => ((v % n) + n) % n, clamp = (v, a, b) => v < a ? a : v > b ? b : v, mix = (a, b, t) => a + (b - a) * t;
const COUNTDOWN = 3.8, ROLL = 7;                               // seconds; m/s after a reset

export class RaceGame {
  constructor(course, options = {}) {
    const { solids, seed, ...rest } = options;
    this.course = course; this.options = { laps: 2, rivals: 3, level: 'medium', ...rest };
    this.random = seed === undefined ? Math.random : dice(seed);
    this.player = new RaceCar(course, { name: 'You' }); this.cars = [this.player];
    this.entries = [entry(this.player, true)]; this.pool = []; this.order = []; this.events = [];
    const part = z => course.sections.find(q => q.zone === z)?.from;
    this.sectors = [part(1) ?? course.length / 3, part(3) ?? course.length * 2 / 3, course.length];
    this.record = readBest();
    this._p = {}; this._idle = {};
    this.solids = solids || null;
    this.ready = solids ? Promise.resolve() : loadSolids(course).then(s => { this.solids = s; for (const e of [...this.entries, ...this.pool]) e.car.solids = s; });
    this.player.solids = this.solids;
    this.restart();
  }

  // options: { laps, rivals, level }; menu: true waits on the grid for the start menu
  restart(options = {}) {
    this.solids?.reset();
    this.round = (this.round || 0) + 1;
    const { menu = false, ...rest } = options, o = this.options;
    for (const k of ['laps', 'rivals', 'level']) if (rest[k] !== undefined) o[k] = rest[k];
    o.laps = clamp(Math.round(o.laps) || 1, 1, 3); o.rivals = clamp(Math.round(o.rivals) || 0, 0, RIVALS.length); if (!LEVELS[o.level]) o.level = 'medium';
    while (this.pool.length < o.rivals) {
      const car = new RaceCar(this.course, { ai: true, hz: 60, name: RIVALS[this.pool.length], solids: this.solids });
      this.pool.push(entry(car, false, new Driver(car, this.course, { level: o.level, random: this.random })));
    }
    this.entries.length = 1; this.entries.push(...this.pool.slice(0, o.rivals));
    this.cars.length = 0; for (const e of this.entries) this.cars.push(e.car);
    this.order.length = 0; this.order.push(...this.entries.slice(1), this.entries[0]);
    this.phase = menu ? 'grid' : 'countdown'; this.countdown = COUNTDOWN; this.lights = 0;
    this.clock = this.time = this.lapTime = 0; this.lap = 1; this.sector = 0; this.lastLap = null; this.splits = [];
    this.position = this.order.length; this._was = this.position; this._pos = 0;
    this.wrongWay = this.stuck = this.cut = false; this._wrong = this._still = this._bump = this._hard = this._roof = 0;
    this.player.ai = false; this.events.length = 0;
    this.form = { easy: 0.48, medium: 0.55, hard: 0.70 }[o.level];     // the player's pace, a guess until he has shown it (_help)
    const L = this.course.length, marks = Math.ceil(o.laps * L / MARK) + 2;
    this.order.forEach((e, i) => {
      const s = -10 - 8 * i; e.slot = i;
      Object.assign(e, { at: s, dist: s, safe: s, top: s, passed: 0, lap: 1, lapStart: 0, finished: false, time: 0, best: null, gap: 0, interval: 0, position: i + 1, idle: 0, cut: false, mark: 0 });
      if (e.marks?.length !== marks) e.marks = new Float32Array(marks);
      this._put(e, s, i % 2 ? 1.6 : -1.6, 0); e.car.ghost = 0;
      if (e.driver) { e.driver.start(o.level, o.rivals > 1 ? i / (o.rivals - 1) : 0.5); e.driver.calm = false; e.driver.pace = 1; }
    });
    this.day = 0.15 + 1.3 * this.random();                             // how good a day the fastest of the others has: the end of a race must stay open
  }

  get bestLap() { return this.record?.time ?? null; }
  get bestSplits() { return this.record?.splits ?? null; }

  _put(e, dist, lateral, speed) { e.car.reset(wrap(dist, this.course.length), lateral, speed); e.resets = e.car.resets; e.s = e.car.s; e.at = e.dist = dist; e.cut = false; }

  get offerFlip() { return this.phase === 'race' && this.player.overturned > 0.12; }

  flipPlayer() {
    if (!this.offerFlip) return false;
    this.player.flip();
    // Replay needs a cut, but _progress must not award distance, erase
    // a shortcut or count a lap for a recovery in place.
    this.entries[0].resets = this.player.resets;
    this.stuck = false; this._still = this._roof = this._bump = 0;
    this.events.push({ type: 'reset' });
    return true;
  }

  // Back onto the road where it was left, clear of the others.
  resetPlayer() {
    const e = this.entries[0];
    if (this.phase === 'finished') return;
    if (this.phase !== 'race') { this._put(e, -10 - 8 * e.slot, e.slot % 2 ? 1.6 : -1.6, 0); return; }
    this._back(e); this.stuck = this.cut = this.wrongWay = false; this._still = this._wrong = 0;
    this.events.push({ type: 'reset' });
  }
  _back(e) {
    let dist = e.safe - 3, side = 0;
    const L = this.course.length, free = (d, l) => this.cars.every(o => o === e.car || Math.abs(wrap(o.s - d + L / 2, L) - L / 2) > 7 || Math.abs(o.lateral - l) > 2.1);
    for (let k = 0; k < 6; k++, dist -= 8) { side = [0, 1.7, -1.7].find(l => free(dist, l)); if (side !== undefined) break; }
    this._put(e, dist, side || 0, this.phase === 'race' && dist > 0 ? ROLL : 0); e.car.ghost = 2.5; e.idle = 0;
  }

  step(dt, input = this._idle) {
    this.events.length = 0;
    const { phase, player, entries, cars } = this, hold = phase === 'grid' || phase === 'countdown';
    for (const c of cars) c.hold = hold;
    if (hold) {
      if (phase === 'countdown') this._lights(dt);
      const rev = phase === 'countdown';
      player.step(dt, rev ? { throttle: input.throttle, steer: input.steer } : this._idle);
      for (let i = 1; i < entries.length; i++) entries[i].car.step(dt, { throttle: rev ? clamp(Math.sin(this.countdown * (2.1 + i * 0.37) + i) * 1.4, 0, 0.8) : 0 });
      return;
    }
    this.clock += dt;
    if (this.solids) this.solids.clock = this.clock;
    if (phase === 'race') this.time = this.clock;
    this._help(dt);
    // everybody decides on what he sees now, then everybody moves
    for (const e of entries) if (e.driver && (!e.player || phase === 'finished')) e.driver.drive(dt, cars, this.clock);
    player.step(dt, phase === 'finished' ? entries[0].driver.input : input);
    for (let i = 1; i < entries.length; i++) entries[i].car.step(dt, entries[i].driver.input);
    for (let i = 0; i < cars.length; i++) for (let j = i + 1; j < cars.length; j++) collide(cars[i], cars[j]);
    if (player.landing) this.events.push(player.landing);
    this._bump -= dt; this._roof -= dt;
    const h = player.hit;
    if (player.impact > 0.02 && (h.roof ? this._roof <= 0 : this._bump <= 0 || player.impact > this._hard * 1.5)) {
      // The corners of the same roof strike can hit on successive steps.
      if (h.roof) this._roof = 0.26;
      this._bump = 0.085; this._hard = player.impact;
      this.events.push({ type: 'impact', strength: player.impact, x: h.x, y: h.y, z: h.z, material: h.material, car: h.car, roof: h.roof });
    }
    for (const e of entries) this._progress(e, dt);
    this._rank(dt);
    if (this.phase === 'race') this._watch(dt, input);
  }

  _lights(dt) {
    const was = Math.ceil(this.countdown); this.countdown = Math.max(0, this.countdown - dt);
    const now = Math.ceil(this.countdown);
    if (now < was && now > 0) { this.lights = 4 - now; this.events.push({ type: 'light', count: now, lit: this.lights }); }
    if (!this.countdown) { this.phase = 'race'; this.lights = 'green'; this.clock = this.time = 0; this.events.push({ type: 'go' }); }
  }

  // Where a car has got to. Only driving along the road counts: a jump of `s` to another leg of the
  // road (across the meadow between two hairpins) is a shortcut, to be driven back or reset.
  _progress(e, dt) {
    const { car } = e, L = this.course.length, laps = this.options.laps;
    if (car.resets !== e.resets) {                             // placed from outside: anywhere in the running lap
      e.resets = car.resets; e.s = car.s; e.at = e.dist = Math.max(0, Math.floor(e.dist / L)) * L + car.s; e.cut = false;
      while (e.passed < 3 * laps && this._line(e.passed) < e.dist) e.passed++;
    }
    const ds = wrap(car.s - e.s + L / 2, L) - L / 2; e.s = car.s; e.at += ds;
    if (ds > 25 && !e.cut) { e.cut = true; if (e.player && this.phase === 'race') { this.cut = true; this.events.push({ type: 'cut' }); } }
    if (e.cut && e.at <= e.dist + 2) { e.cut = false; if (e.player) this.cut = false; }
    if (!e.cut) {
      e.dist = e.at;
      if (!car.tumbling && car.offroad < 0.3 && Math.abs(car.lateral) < 4) e.safe = e.dist;
    }
    const v = Math.max(1, Math.abs(car.speed));
    while (e.mark * MARK <= e.dist && e.mark < e.marks.length) { e.marks[e.mark] = this.clock - Math.max(0, e.dist - e.mark * MARK) / v; e.mark++; }
    while (!e.finished && e.dist >= this._line(e.passed)) this._pass(e, this.clock - (e.dist - this._line(e.passed)) / v);
    // a rival that got into trouble is put back by itself
    if (!e.player || this.phase === 'finished') {
      e.idle = Math.abs(car.speed) < 1.2 || e.cut || car.offroad > 0.9 ? e.idle + dt : 0;
      if (e.idle > 3.5) this._back(e);
    }
  }
  _line(k) { return Math.floor(k / 3) * this.course.length + this.sectors[k % 3]; }     // place of the k-th timing line since the start

  _pass(e, t) {
    const k = e.passed++, sector = k % 3, split = t - e.lapStart, mine = e.player && this.phase === 'race';
    if (mine) {
      const best = this.record?.splits?.[sector];
      this.splits[sector] = split; this.sector = (sector + 1) % 3;
      this.events.push({ type: 'sector', sector, time: split, delta: best === undefined ? null : split - best });
    }
    if (sector < 2) return;
    const { laps } = this.options, n = (k + 1) / 3;
    if (e.best === null || split < e.best) e.best = split;
    e.lapStart = t; e.lap = Math.min(laps, n + 1);
    if (n >= laps) { e.finished = true; e.time = t; if (e.driver) e.driver.calm = true; }
    if (!mine) return;
    const record = !this.record || split < this.record.time;
    if (record) { this.record = { time: split, splits: this.splits.slice() }; writeBest(this.record); }
    this.lastLap = split; this.lap = e.lap; this.splits = [];
    this.events.push({ type: 'lap', lap: n, time: split, best: record, last: n === laps - 1 });
    if (!e.finished) return;
    this.phase = 'finished'; this.time = t; this.wrongWay = this.stuck = this.cut = false;
    if (!e.driver) e.driver = new Driver(e.car, this.course, { level: 'medium', random: this.random });
    e.driver.start('medium'); e.driver.calm = true; e.car.ai = true; e.done = true;
  }

  _rank(dt) {
    const o = this.order, front = (a, b) => a.finished !== b.finished ? a.finished : a.finished ? a.time < b.time : a.dist > b.dist;
    for (let i = 1; i < o.length; i++) for (let j = i; j > 0 && front(o[j], o[j - 1]); j--) { const t = o[j]; o[j] = o[j - 1]; o[j - 1] = t; }
    for (let i = 0; i < o.length; i++) {
      const e = o[i]; e.position = i + 1;
      e.gap = i ? this._behind(e, o[0]) : 0; e.interval = i ? Math.max(0, e.gap - o[i - 1].gap) : 0;
    }
    const now = this.entries[0].position; this.lapTime = this.phase === 'race' ? this.clock - this.entries[0].lapStart : 0;
    if (this.phase === 'finished') { if (this.entries[0].done) { this.entries[0].done = false; this.position = now; this.events.push({ type: 'finish', position: now, time: this.time }); } return; }
    // side by side the order flickers: tell only what lasts
    this._pos = now === this.position ? 0 : this._pos + dt;
    if (this._pos > 0.35) { this.events.push({ type: 'position', position: now, was: this.position }); this.position = now; this._pos = 0; }
  }
  // Seconds since `a` was where `b` is now.
  _behind(b, a) {
    if (b.finished) return b.time - a.time;
    const f = Math.max(0, b.dist / MARK), i = Math.min(Math.floor(f), a.mark - 1);
    if (i < 0) return Math.max(0, a.dist - b.dist) / 15;
    const t0 = a.marks[i], t1 = i + 1 < a.mark ? a.marks[i + 1] : t0;
    return Math.max(0, this.clock - (t0 + (t1 - t0) * Math.min(1, f - i)));
  }
  standings() { return this.order; }

  // Keeps the race together, so that there is always somebody to race against. The others drive about as fast as the
  // player has shown to be, better or worse by level and by driver, and within what the level allows. Whoever gets
  // out of sight ahead takes it easier, whoever falls behind tries harder; nobody is ever faster than his car.
  _help(dt) {
    const me = this.entries[0], car = this.player, q = LEVELS[this.options.level], v = Math.abs(car.speed), n = this.course.n, line = raceLine(this.course).speed;
    if (this.phase === 'race' && this.clock > 5) {
      // How much of the grip the player uses where bends set the speed. A crash or a rest beside the road says nothing about that.
      const most = line[Math.floor(car.s) % n], used = v / most;
      if (most < 30 && v > 6 && car.offroad < 0.3 && !me.cut) this.form += (Math.min(1.1, used * used) - this.form) * dt / (12 + Math.min(18, this.clock * 0.3));
    }
    const like = this.form * (0.72 + 0.5 * this.form), pace = Math.max(12, v);
    const done = clamp(me.dist / (this.options.laps * this.course.length), 0, 1);
    for (let i = 1; i < this.entries.length; i++) {
      const e = this.entries[i], d = e.driver, rank = d.rank, gap = (e.dist - me.dist) / pace, t = this.clock + d.mood * 9;
      // good and bad stretches, a minute or so each, or the order would never change
      const mood = 1 + 0.05 * Math.sin(t / 11 + d.mood) + 0.04 * Math.sin(t / 6.3);
      let skill = clamp(like * mix(q.match[0], q.match[1], rank) * (1 - q.fade * done) * mood, q.range[0], q.range[1]), power = 1;
      // the field spreads out at first and draws together again, so that there is one after the other to catch
      const wait = mix(q.near[0], q.near[1] * this.day, Math.min(1, done * 1.25)) * (1 - 0.75 * rank), away = clamp((gap - wait) / 3, 0, 1), lost = clamp((-gap - q.chase) / 4, 0, 1);
      if (away) { skill *= 1 - 0.32 * away; power = 1 - 0.18 * away; } else if (lost) { skill = Math.min(q.range[1] * 1.04, skill * (1 + 0.28 * lost)); power = 1 + 0.06 * lost; }
      d.pace += (skill / d.skill - d.pace) * Math.min(1, dt * 0.8);
      d.throttleLimit += (Math.min(1, q.power * power) - d.throttleLimit) * Math.min(1, dt * 0.8);
    }
  }

  // Recovery is the driver's choice, including after a jump or rollover.
  get offerReturn() {
    return this.phase === 'race' && (this.stuck || this.cut || this.player.tumbling || this.player.offroad > 0.6);
  }

  // The player's troubles: the wrong direction, stuck, on a shortcut.
  _watch(dt, input) {
    const car = this.player, p = this.course.at(car.s, this._p), yaw = car.pose.yaw;
    const ahead = Math.cos(yaw) * p.tx - Math.sin(yaw) * p.tz, v = Math.abs(car.speed), off = Math.abs(car.lateral) - p.half;
    this._wrong = this.offerReturn ? 0 : ahead < -0.3 && car.speed > 2 ? this._wrong + dt : ahead > 0 || this._wrong < 1 ? 0 : this._wrong;
    if (this.wrongWay !== this._wrong > 1) { this.wrongWay = this._wrong > 1; this.events.push({ type: 'wrongway', on: this.wrongWay }); }
    const trying = input.throttle > 0.3 || input.brake > 0.3;
    if ((v < 1 && trying) || (off > 2.5 && v < 4)) this._still += dt; else if (v > 3 && off < 1.5) this._still = 0;
    if (this.stuck !== this._still > 3) { this.stuck = this._still > 3; this.events.push({ type: 'stuck', on: this.stuck }); }
  }
}

const entry = (car, player, driver = null) => ({ car, player, driver, name: car.name, marks: null });

function readBest() {
  try { const b = JSON.parse(localStorage.getItem(KEY)); if (b && b.time > 30 && b.time < 3600 && Array.isArray(b.splits)) return b; } catch { /* storage unavailable or damaged */ }
  return null;
}
function writeBest(b) { try { localStorage.setItem(KEY, JSON.stringify(b)); } catch { /* storage unavailable */ } }
