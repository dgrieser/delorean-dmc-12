// Drives the race without a browser: physics against published figures, computer drivers, rules.
//   node tools/racetest.mjs [name ...]      exit code 1 on failure
import fs from 'node:fs';
import { Course, VERGE } from '../web/js/race/course.js';
import { RaceCar, engineTorque, collide } from '../web/js/race/physics.js';
import { Driver, dice, raceLine } from '../web/js/race/rivals.js';
import { Replay } from '../web/js/race/replay.js';
import { RaceGame } from '../web/js/race/game.js';
import { Solids, SOLID_FILES, loadSolids } from '../web/js/race/solids.js';
import { VehicleSim } from '../web/js/sim.js';

const base = new URL('../web/assets/course/', import.meta.url), G = 9.81, DT = 1 / 60;
const bin = f => { const b = fs.readFileSync(new URL(f, base)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.length); };
const json = f => JSON.parse(fs.readFileSync(new URL(f, base)));
const course = new Course(json('line.json'), new Float32Array(bin('line.bin')), json('ground.json'), new Uint16Array(bin('ground.bin')));
const solids = new Solids(course);
for (const f of SOLID_FILES) if (fs.existsSync(new URL(f, base))) solids.addJson(json(f), f); else console.log(`(no ${f} yet)`);

// an endless wide road for measurements
class Flat {
  constructor(grade = 0) { this.n = this.length = 20000; this.grade = grade; this.sections = []; }
  at(s, o = {}) { return Object.assign(o, { x: s, y: s * this.grade, z: 0, tx: 1, tz: 0, grade: this.grade, kappa: 0, bank: 0, half: 60, zone: 0, s }); }
  locate(x, z, hint, o = {}) { o.s = x; o.lateral = z; o.d = Math.abs(z); return o; }
  ground(x) { return x * this.grade; }
  surface(x, z, hint, o = {}) { o.y = x * this.grade; o.kind = 'road'; o.s = x; o.lateral = z; return o; }
}

let failed = 0;
const only = process.argv.slice(2), tests = {};
const ok = (cond, text) => { if (!cond) failed++; console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${text}`); };
const between = (v, a, b, text, d = 1) => ok(v >= a && v <= b, `${text}: ${v.toFixed(d)} (${a}..${b})`);
const mmss = t => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`;
const drift = c => Math.atan2(c.vx * Math.sin(c.pose.yaw) + c.vz * Math.cos(c.pose.yaw), Math.abs(c.speed)) * 57.3;
const finite = c => [c.pose.x, c.pose.y, c.pose.z, c.pose.yaw, c.pose.pitch, c.pose.roll, c.speed, c.rpm, c.s, c.lateral, c.steer].every(Number.isFinite);
const edge = c => Math.abs(c.lateral) + 0.93 - course.at(c.s).half;            // the car's side beyond the asphalt

tests.rest = () => {
  const c = new RaceCar(course), y = [];
  for (const s of [0, 1000, 3800, 5000, 6000]) {
    c.reset(s, 1); for (let i = 0; i < 240; i++) c.step(DT, {});
    const p = course.at(s); y.push(Math.abs(c.pose.y - (p.y - p.bank)));
    ok(Math.hypot(c.vx, c.vz) < 0.01 && Math.abs(c.s - s) < 0.3, `stands still at ${s} m, gradient ${(p.grade * 100).toFixed(1)} %`);
    ok(Math.abs(Math.tan(c.pose.pitch) - p.grade) < 0.02 && Math.abs(Math.tan(c.pose.roll) - p.bank) < 0.02, `  lies on the road: pitch ${(c.pose.pitch * 57.3).toFixed(1)}, roll ${(c.pose.roll * 57.3).toFixed(1)} degrees`);
  }
  between(Math.max(...y), 0, 0.03, 'height above the road', 3);
};

tests.figures = () => {
  between(engineTorque(2750), 207, 209, 'peak torque in Nm');
  between(engineTorque(5500) * 5500 * 2 * Math.PI / (60 * 745.7), 129, 131, 'net horsepower at 5500 rpm');
  const c = new RaceCar(new Flat()); let t = 0; const at = {}, gears = [];
  while (t < 70) { c.step(DT, { throttle: 1 }); t += DT; for (const v of [60, 96.56, 100, 160, 200]) if (c.speed * 3.6 > v) at[v] ??= t; if (gears.at(-1) !== c.gear) gears.push(c.gear); if (c.pose.x > 402.3) at.quarter ??= t; }
  between(at[96.56], 9.4, 10.8, '0-60 mph in s (Road & Track: 10.5)', 2); between(at[100], 9.8, 11.6, '0-100 km/h in s', 2);
  between(at.quarter, 17.0, 18.5, 'quarter mile in s (Road & Track: 17.9)', 2); between(c.speed * 3.6, 175, 205, 'top speed in km/h');
  ok(gears.join('') === '12345', `gears in order: ${gears.join(' ')}`);
  for (const [v, a, b] of [[50, 11, 15], [96.56, 44, 51], [128.75, 74, 86]]) { c.reset(100, 0, v / 3.6); const x = c.pose.x; while (c.speed > 0.4) c.step(DT, { brake: 1 }); between(c.pose.x - x, a, b, `braking from ${v} km/h in m`); }
  let most = 0; for (const v of [12, 20, 30]) { c.reset(5000, 0, v); let sum = 0; for (let i = 0; i < 150; i++) { c.step(DT, { steer: 1, throttle: c.speed < v ? 0.6 : 0.05 }); if (i > 90) sum += Math.abs(c.latAccel) / 60; } most = Math.max(most, sum / G); }
  between(most, 0.73, 0.83, 'lateral grip in g (Road & Track: 0.772)', 2);
  // up the steepest part of the climb, and down it with the foot off
  const up = new RaceCar(new Flat(0.118)); for (let i = 0; i < 60 * 12; i++) up.step(DT, { throttle: 1 }); between(up.speed * 3.6, 72, 90, 'after 12 s uphill at 11.8 % in km/h');
  const down = new RaceCar(new Flat(-0.118)); down.reset(100, 0, 14); let g = ''; for (let i = 0; i < 60 * 15; i++) { down.step(DT, {}); g = down.gear; }
  const free = Math.sqrt(14 ** 2 + 2 * 0.118 * G * (down.pose.x - 100)); between(down.speed / free, 0.5, 0.85, `engine braking downhill (gear ${g}): speed against free rolling`, 2);
};

tests.handling = () => {
  const c = new RaceCar(new Flat());
  const play = (v, sec, f) => { c.reset(5000, 0, v); let m = 0; for (let t = 0; t < sec; t += DT) { c.step(DT, f(t)); m = Math.max(m, Math.abs(drift(c))); } return m; };
  between(play(25, 4, t => ({ steer: 1, throttle: t < 1 ? 0.8 : 0 })), 3, 18, 'lifting in the bend swings the tail out by degrees');
  between(play(25, 5, t => ({ steer: t < 0.5 ? -1 : t < 2.5 ? 1 : 0, throttle: t < 0.6 ? 0.3 : 1 })), 5, 22, 'flick and full throttle: slide in degrees');
  ok(Math.abs(drift(c)) < 1.5 && Math.abs(c.yawRate) < 0.05, 'and it catches itself with the hands off');
  between(play(12, 3, () => ({ steer: 1, throttle: 1 })), 3, 20, 'full throttle out of a hairpin: slide in degrees');
  between(play(45, 6, t => ({ steer: Math.floor(t / 0.6) % 2 ? 1 : -1, throttle: 1 })), 0, 22, 'wild slalom at 160 km/h: never spins');
  between(play(40, 6.5, () => ({ steer: 1, brake: 1 })), 0, 22, 'full brake and full lock at 144 km/h: never spins');
  ok(c.speed < 1, 'and stops');
};

tests.gearbox = () => {
  // hunting = a change that is taken back within 1.2 s
  const count = (c, sec, f) => { let last = c.gear, was = '', since = 9, hunts = 0, n = 0; for (let t = 0; t < sec; t += DT) { c.step(DT, f(t)); since += DT; if (c.gear !== last) { if (c.gear === was && since < 1.2) hunts++; was = last; last = c.gear; since = 0; n++; } } return [n, hunts]; };
  for (const [name, grade] of [['level', 0], ['uphill 11 %', 0.11], ['downhill 11 %', -0.11]]) for (const thr of [0.25, 0.5, 0.75, 1]) {
    const c = new RaceCar(new Flat(grade)); c.reset(100, 0, 8); const [n, hunts] = count(c, 40, () => ({ throttle: thr })); ok(!hunts && n < 8, `${name}, ${thr * 100} % throttle: ${n} changes, gear ${c.gear} at ${(c.speed * 3.6).toFixed(0)} km/h`);
  }
  const c = new RaceCar(new Flat()); c.reset(100, 0, 20); const [n, hunts] = count(c, 60, t => ({ throttle: c.speed < 19 + Math.floor(t / 12) * 4 ? 1 : 0 })); ok(hunts <= 1 && n < 20, `on and off the throttle to hold a speed: ${n} changes, ${hunts} taken back`);
  c.reset(100, 0, 25); for (let i = 0; i < 900; i++) c.step(DT, { throttle: c.speed < 25 ? 0.4 : 0.15 }); const g0 = +c.gear; for (let i = 0; i < 30; i++) c.step(DT, { throttle: 1 }); ok(+c.gear < g0, `kick-down from ${g0} to ${c.gear}`);
};

tests.reverse = () => {
  const c = new RaceCar(new Flat()); c.reset(100, 0, 10); let t = 0, stop = 0;
  while (c.gear !== 'R' && t < 6) { c.step(DT, { brake: 1 }); t += DT; if (c.speed < 0.5 && !stop) stop = t; }
  between(t - stop, 0.35, 0.8, 'reverse engages after standing on the brake for s', 2);
  for (let i = 0; i < 75; i++) c.step(DT, { brake: 1 }); between(-c.speed * 3.6, 8, 32, 'backwards in km/h'); ok(c.throttle > 0.3 && c.brake < 0.05, 'the brake key works the throttle');
  for (let i = 0; i < 150; i++) c.step(DT, { throttle: 1 }); ok(c.speed > 3 && c.gear === '1', 'throttle leaves reverse');
};

// nothing solid may stand on the asphalt (the straw in the hairpins stands right beside it), and what the scenery tools write must be understood
tests.solids = () => {
  ok(solids.materials.length * 5 === solids.list.length && ['stone', 'wood', 'metal', 'straw', 'hedge'].every(m => solids.materials.includes(m)), 'each solid carries its contact material');
  const L = solids.list, bad = []; let near = 0, least = 99, where = 0;
  for (let k = 0; k < L.length; k += 5) for (let i = 0, m = Math.ceil(Math.hypot(L[k + 2] - L[k], L[k + 3] - L[k + 1])) || 1; i <= m; i++) {
    const q = course.locate(L[k] + (L[k + 2] - L[k]) * i / m, L[k + 1] + (L[k + 3] - L[k + 1]) * i / m, undefined, {}), off = Math.abs(q.lateral) - course.at(q.s).half - L[k + 4];
    if (off < 6) near++; if (off < least) { least = off; where = q.s; } if (off < 0) bad.push(`${q.s.toFixed(0)} m, ${off.toFixed(2)} m from the asphalt`);
  }
  ok(L.length > 0 && near > 0, `${L.length / 5} solids, the nearest ${least.toFixed(2)} m from the asphalt at ${where.toFixed(0)} m`); ok(!bad.length, `the road is clear ${bad.length ? `(${bad.length} points are not: ${bad.slice(0, 5).join('; ')})` : ''}`);
  const s = new Solids(course).addJson([[1, 2, 0.3], [0, 0, 50, 3, 0.2], [[0, 0], [5, 0], [5, 5]], { x: 3, z: 4, r: 1 }, { points: [[1, 1], [2, 2], [3, 3]], open: true }, { s0: 100, s1: 130, side: -1, lateral: 5, height: 2 }]); ok(s.list.length / 5 === 18, 'all kinds of entries are read');
};

// a full lap by the computer drivers, alone on the road
const lap = level => {
  const c = new RaceCar(course, { ai: true, hz: 60, solids }), d = new Driver(c, course, { level, random: dice(5) });
  let t = 0, dist = 0, s = c.s, off = 0, hit = 0, top = 0, hunts = 0, last = c.gear, was = '', since = 9, light = 0;
  while (dist < course.n && t < 900) {
    c.step(DT, d.drive(DT, [c], t)); t += DT; const ds = c.s - s; s = c.s; dist += ds < -3000 ? ds + course.n : ds > 3000 ? ds - course.n : ds;
    off = Math.max(off, edge(c)); hit = Math.max(hit, c.impact); top = Math.max(top, c.speed); light = Math.min(light, Math.min(...c.wheels.map(w => w.travel)));
    since += DT; if (c.gear !== last) { if (c.gear === was && since < 1.2) hunts++; was = last; last = c.gear; since = 0; }
  }
  return { t, off, hit, top, hunts, light };
};
tests.laps = () => {
  let before = 999;
  for (const level of ['easy', 'medium', 'hard']) {
    const r = lap(level); between(r.t, 300, 400, `${level}: ${mmss(r.t)}, top speed ${(r.top * 3.6).toFixed(0)} km/h, lap in s`);
    ok(r.off < 0.6 && !r.hit, `  stays on the road: at most ${r.off.toFixed(2)} m beyond the edge, impact ${r.hit.toFixed(2)}`); ok(r.hunts <= 2, `  gears taken back: ${r.hunts}`);
    ok(r.t < before - 5, '  faster than the level below'); before = r.t;
  }
};

// a beginner on a keyboard: keys all or nothing, late, looking a little ahead at the middle of the road
function clumsy(c, { react = 0.2, bold = 1, feel = 0.2 } = {}) {
  const k = course, queue = [], line = raceLine(k), p = {};
  return dt => {
    const v = Math.max(c.speed, 0), n = k.n; k.at(c.s + 5 + v * 0.75, p);
    const yaw = c.pose.yaw, dx = p.x - c.pose.x, dz = p.z - c.pose.z, a = Math.atan2(dx * Math.sin(yaw) + dz * Math.cos(yaw), dx * Math.cos(yaw) - dz * Math.sin(yaw));
    const see = a + c.yawRate * feel;                          // the feeling for how fast the car turns already
    let want = 99; for (let q = 0; q < v * 1.6 + 5; q += 4) want = Math.min(want, bold * 2.9 / Math.sqrt(Math.max(1e-3, Math.abs(line.kappa[Math.floor(c.s + q) % n]))));
    queue.push({ steer: Math.abs(see) < 0.06 ? 0 : Math.sign(see), throttle: v < want ? 1 : 0, brake: v > want + 2.5 ? 1 : 0 });
    return queue.length > react / dt ? queue.shift() : queue[0];
  };
}
const attempt = (name, options, limit) => {
  const g = new RaceGame(course, { laps: 1, rivals: 0, solids, seed: 3 }), drive = clumsy(g.player, options); let t = 0, resets = 0, off = 0, hits = 0;
  while (g.phase !== 'finished' && t < 1200) { const i = drive(DT); g.step(DT, i); t += DT; for (const e of g.events) { if (e.type === 'reset') resets++; if (e.type === 'impact' && e.strength > 0.1) hits++; } if (edge(g.player) > 1) off += DT; if (g.stuck) { g.resetPlayer(); resets++; } }
  ok(g.phase === 'finished' && g.time < limit, `${name}: ${mmss(g.time)}, ${resets} resets, ${off.toFixed(0)} s beside the road, ${hits} hits`); return { resets, time: g.time, hits };
};
tests.beginner = () => {
  const calm = attempt('keys, 0.2 s late', {}, 420); ok(calm.resets <= 1, 'hardly any help needed'); ok(calm.hits <= 8, 'and hardly a wall touched');
  attempt('keys, 0.3 s late and far too fast', { react: 0.3, bold: 1.6 }, 600);
  const mad = attempt('keys, foot always down', { react: 0.2, bold: 9 }, 600); ok(mad.time > calm.time + 8, 'the walls are no short cut: driving well is faster than never braking');
  attempt('keys, no feeling at all', { react: 0.25, bold: 1.1, feel: 0 }, 800);
};

// is it a race for the person at the keys? The others adapt to him: he wins on easy, has to fight on medium, and is never alone
tests.company = () => {
  for (const [level, bold, worst, near] of [['easy', 0.62, 1, 0.6], ['easy', 0.85, 1, 0.5], ['medium', 0.62, 4, 0.6], ['medium', 0.85, 3, 0.7], ['hard', 1, 4, 0.5]]) {
    const g = new RaceGame(course, { laps: 1, rivals: 3, level, solids, seed: 5 }), drive = clumsy(g.player, { bold }); let t = 0, close = 0, n = 0;
    while (g.phase !== 'finished' && t < 900) { g.step(DT, drive(DT)); t += DT; if (g.stuck) g.resetPlayer(); if (g.phase === 'race') { n++; const me = g.entries[0]; if (g.entries.some(e => e !== me && Math.abs(e.dist - me.dist) < 3 * Math.max(10, g.player.speed))) close++; } }
    for (let i = 0; i < 60 * 60 && !g.standings().every(e => e.finished); i++) g.step(DT, {});
    const o = g.standings(), place = o.findIndex(e => e.player) + 1; ok(place <= worst, `${level}, lap ${mmss(g.time)}: place ${place} of 4, others ${o.filter(e => !e.player).map(e => (e.time - g.time).toFixed(1)).join(' ')} s`);
    ok(close / n > near, `  somebody within 3 s for ${(close / n * 100).toFixed(0)} % of the race`);
  }
};

tests.race = () => {
  for (const [level, laps] of [['medium', 2], ['hard', 1], ['easy', 1]]) {
    const g = new RaceGame(course, { laps, rivals: 5, level, solids, seed: 11 }), me = new Driver(g.player, course, { level, random: dice(4) }), seen = {}; g.player.ai = true;
    ok(g.standings().at(-1).player && g.position === 6, `${level}, ${laps} lap(s): the player starts last`);
    const grid = g.cars.map(c => [c.s, c.lateral]); let t = 0, worst = 0, hits = 0, resets = new Map(g.cars.map(c => [c, c.resets])), nan = false, frames = 0, spent = 0, passes = 0;
    while (t < 1500 && !(g.phase === 'finished' && g.standings().every(e => e.finished))) {
      const inp = me.drive(DT, g.cars, g.clock), t0 = performance.now(); g.step(DT, inp); spent += performance.now() - t0; frames++; t += DT;
      for (const e of g.events) { seen[e.type] = (seen[e.type] || 0) + 1; if (e.type === 'impact') { worst = Math.max(worst, e.strength); hits++; } if (e.type === 'position') passes++; }
      if (frames === 200) ok(g.cars.every((c, i) => Math.abs(c.s - grid[i][0]) < 0.3), '  nobody moves before the lights go out');
      if (g.cars.some(c => !finite(c))) { nan = true; break; }
    }
    const o = g.standings(); ok(!nan && o.every((e, i) => e.finished && e.position === i + 1 && (!i || e.time >= o[i - 1].time)), `  finishes in order: ${o.map(e => `${e.name} ${mmss(e.time)}`).join(', ')}`);
    ok(seen.light === 3 && seen.go === 1 && seen.sector === 3 * laps && seen.lap === laps && seen.finish === 1, `  events ${JSON.stringify(seen)}`);
    ok(o.every((e, i) => !i || (e.gap >= o[i - 1].gap && e.gap < 120)), `  gaps in s: ${o.map(e => e.gap.toFixed(1)).join(' ')}`);
    ok(worst < 0.45, `  no ramming: ${hits} touches, hardest ${worst.toFixed(2)}, places changed ${passes} times`);
    const put = g.cars.map(c => c.resets - resets.get(c)); ok(put.reduce((a, b) => a + b) <= 2, `  put back onto the road: ${put.join(' ')}`);
    between(spent / frames, 0, 0.35, '  ms per frame with 5 rivals', 3);
  }
};

tests.rules = () => {
  const g = new RaceGame(course, { laps: 1, rivals: 0, solids, seed: 1 }), go = (sec, f) => { const seen = []; for (let t = 0; t < sec; t += DT) { g.step(DT, typeof f === 'function' ? f(t) : f); seen.push(...g.events.map(e => ({ ...e }))); } return seen; };
  g.restart({ menu: true }); ok(g.phase === 'grid', 'menu: waits on the grid'); go(3, { throttle: 1 }); ok(g.phase === 'grid' && Math.abs(g.player.speed) < 0.01, 'and stays there');
  g.restart(); ok(g.phase === 'countdown', 'countdown'); go(2, { throttle: 1 }); ok(g.player.rpm > 3000 && Math.abs(g.player.speed) < 0.01, `the engine can be revved: ${g.player.rpm.toFixed(0)} rpm`);
  go(2.2, { throttle: 1 }); ok(g.phase === 'race' && g.player.speed > 0.5, 'and off');
  // backwards
  g.player.reset(1000); g.player._yaw += Math.PI; let ev = go(4, { throttle: 0.5 }); ok(ev.some(e => e.type === 'wrongway' && e.on) && g.wrongWay, 'wrong way is told');
  g.resetPlayer(); ev = go(1, { throttle: 1 }); ok(!g.wrongWay && g.player.speed > 5 && Math.abs(g.player.lateral) < 1, 'a reset puts the car back in driving direction');
  // stuck in a wall
  const wall = new Solids(); const p = course.at(4300); wall.add(p.x - p.tz * -6, p.z + p.tx * -6, p.x - p.tz * 6, p.z + p.tx * 6, 0.3, 'wood'); const old = g.player.solids; g.player.solids = wall;
  g.player.reset(4270, 0, 15); ev = go(9, { throttle: 1 }); ok(ev.some(e => e.type === 'impact' && e.material === 'wood' && e.strength > 0.5) && Math.abs(g.player.s - 4300) < 25, `into a wall: impact ${Math.max(...ev.filter(e => e.type === 'impact').map(e => e.strength)).toFixed(2)}`);
  ok(g.stuck || Math.abs(g.player.speed) > 1, `a reset is offered, or the car has freed itself (${g.stuck})`); g.player.solids = old;
  // across the meadow from one leg to the other, wherever they come close
  let most = 0, tried = 0, crossed = 0;
  for (const [from, to] of [[520, 704], [700, 524], [2550, 2684], [2020, 2164], [3040, 3280], [4860, 4952], [2908, 3072]]) {
    g.restart(); go(4, {}); g.player.reset(from, 0, 0); go(0.1, {}); const a = g.player.pose, b = course.at(to), d0 = g.entries[0].dist; g.player._yaw = Math.atan2(-(b.z - a.z), b.x - a.x); tried++;
    let before = d0; for (let t = 0; t < 7; t += DT) { g.step(DT, { throttle: 1 }); const e = g.entries[0]; if (!g.events.some(q => q.type === 'reset')) most = Math.max(most, e.dist - before - Math.max(0, g.player.speed) * DT); before = e.dist; if (g.events.some(q => q.type === 'cut')) crossed++; }
  }
  between(most, -1, 6, `${tried} attempts to cut a hairpin, ${crossed} got across: most metres won in a step`);
  // carried over to the next leg by hand
  g.restart(); go(4, {}); g.player.reset(500); go(0.2, {}); const q = course.at(712); Object.assign(g.player, { _x: q.x, _z: q.z }); g.player.s = 712; ev = go(1, {}); ok(ev.some(e => e.type === 'cut') && g.entries[0].dist < 510 && g.cut, 'a jump ahead does not count');
  ev = go(5, {}); ok(!ev.some(e => e.type === 'reset') && g.offerReturn && g.cut, 'a shortcut offers a return without forcing it');
  g.resetPlayer(); ok(!g.cut && Math.abs(g.player.s - 500) < 20, 'manual return uses the last safe stretch');
  // over the line backwards and forwards again is no lap
  g.restart(); go(4, {}); g.player.reset(20); go(0.1, {}); g.player._yaw += Math.PI; go(5, { throttle: 0.6 }); g.player._yaw += Math.PI; ev = go(6, { throttle: 1 }); ok(!ev.some(e => e.type === 'lap' || e.type === 'sector') && g.phase === 'race', 'crossing the line there and back is no lap');
};

tests.handbrake = () => {
  const corner = slide => {
    const c = new RaceCar(new Flat()); c.reset(100, 0, 20);
    let angle = 0;
    for (let i = 0; i < 180; i++) {
      c.step(DT, { steer: i < 38 ? 1 : 0, drift: slide && i < 30, throttle: 0.6 });
      angle = Math.max(angle, Math.abs(drift(c)));
    }
    return { angle, final: Math.abs(drift(c)) };
  };
  const clean = corner(false), slide = corner(true);
  ok(slide.angle > clean.angle + 6 && slide.angle < 30, 'handbrake kicks the rear out with room for correction');
  ok(slide.final < 1, 'release catches the slide');
};

tests.landing = () => {
  function drop(height, speed, dt, kind = 'road', paved = false) {
    class Pad extends Flat {
      surface(...args) { return Object.assign(super.surface(...args), { kind, paved }); }
    }
    const g = new RaceGame(new Pad(), { rivals: 0, seed: 1 }), c = g.player, tape = new Replay(), land = [];
    g.phase = 'race'; c.reset(100, 0, speed); c._y += height;
    for (let t = 0; t < 1.6; t += dt) {
      g.step(dt); tape.record(g);
      for (const e of g.events) if (e.type === 'landing') land.push(e);
    }
    return { g, land, tape };
  }
  const { g, land, tape } = drop(0.65, 0, DT);
  ok(land.length === 1 && land[0].rate > 3 && land[0].surface === 'road', 'a vertical drop groups four wheels at first contact');
  const low = drop(0.23, 18, DT).land, high = drop(1.3, 18, 1 / 15).land;
  ok(low.length && high[0]?.rate > low[0].rate * 2, 'severity follows suspension closing speed even at 15 fps');
  ok(drop(0.5, 0, DT, 'ground').land[0]?.surface === 'ground' &&
    drop(0.5, 0, DT, 'verge', true).land[0]?.surface === 'road', 'landings distinguish dirt and paved shoulders');
  ok(!drop(0.095, 20, DT).land.length, 'momentary wheel lift does not count as a jump');
  tape.start(g); let hits = 0;
  while (!tape.paused) hits += tape.advance(1 / 240).events.filter(e => e.type === 'landing').length;
  tape.seek(tape.end);
  ok(hits === 1 && !tape.game.events.length, 'slow motion crosses a landing once and seeking stays silent');
  g.player._y += 1; g.step(0.1); g.player.reset(100); g.step(DT);
  ok(!g.player.landing, 'resetting from midair clears wheel flight');
};

tests.flip = () => {
  const pad = new Flat(), game = new RaceGame(pad, { rivals: 0, solids: new Solids(pad) });
  const c = game.player, tape = new Replay(), e = game.entries[0];
  game.phase = 'race'; c.reset(350, 28); game.step(DT);
  ok(!game.flipPlayer(), 'upright cars cannot use flip');
  c._tip(0); c._yaw = 0.43; c._roll = Math.PI; c._y = 1.5; c._vy = -3;
  let roofs = 0;
  for (let i = 0; i < 120; i++) {
    game.step(DT); tape.record(game);
    roofs += game.events.filter(v => v.type === 'impact' && v.roof).length;
    if (i === 8) ok(!game.offerFlip, 'no recovery prompt in mid-air');
  }
  ok(roofs === 1 && game.offerFlip && game.offerReturn, 'one roof strike and two recovery choices');
  const x = c._x, z = c._z, yaw = c._yaw, dist = e.dist;
  e.cut = game.cut = true; e.at = dist + 120;
  ok(game.flipPlayer() && !game.offerFlip && !c.tumbling, 'flip returns to wheel contact');
  game.step(DT); tape.record(game);
  ok(Math.hypot(c._x - x, c._z - z) < 0.001 && Math.abs(c._yaw - yaw) < 0.001 && !c.wheels.some(w => w.air), 'location and heading retained');
  ok(e.dist === dist && e.cut && game.cut && game.offerReturn, 'flip grants no progress or shortcut clearance');
  ok(tape.at(tape.count - 1).events.some(v => v.type === 'reset'), 'replay cuts at the recovery');
  c._tip(0); c._roll = Math.PI / 2; c._y = 0.45; c._vy = 0;
  for (let i = 0; i < 24; i++) game.step(DT);
  ok(game.offerFlip, 'a car resting on its side can flip too');
  // Slide over a ledge after coming to rest on the roof.
  c._roll = Math.PI; c._vr = 0;
  for (let i = 0; i < 120; i++) game.step(DT);
  ok(game.offerFlip, 'ready to recover on the upper surface');
  const ledge = c._x + 2;
  pad.surface = function (x, z, hint, o) {
    const floor = Flat.prototype.surface.call(this, x, z, hint, o);
    if (x > ledge) floor.y -= 20;
    return floor;
  };
  c.vx = 20;
  for (let i = 0; i < 32; i++) game.step(DT);
  ok(c._x > ledge + 2 && c._vy < -1 && !game.offerFlip && !game.flipPlayer(), 'no flip in free fall after leaving a ledge');
};

tests.crashes = async () => {
  class Meadow extends Flat {
    at(s, o) { const p = super.at(s, o); p.half = 4; return p; }
    surface(x, z, hint, o) {
      super.surface(x, z, hint, o);
      if (Math.abs(z) > 4) o.kind = 'ground';
      if (this.ramp && z > 6) o.y = Math.max(0, Math.min(1.1, (x - 110) * 0.6));
      return o;
    }
  }
  const m = new Meadow(), props = new Solids(m);
  const a = new RaceCar(m), b = new RaceCar(m);
  a.reset(100, 0, 25); b.reset(104.25, 0, 9);
  collide(a, b);
  ok(Math.abs(a.vx + b.vx - 34) < 1e-6 && a.vx < b.vx && !a.yawRate && !b.yawRate, 'centred rear hit conserves momentum without introducing spin');
  a.reset(100, 0, 23); b.reset(100, 1.85, 23); a.vz = 1;
  collide(a, b);
  ok(Math.abs(a.yawRate) < 0.12 && Math.abs(b.yawRate) < 0.12 && !a.tumbling && !b.tumbling, 'parallel contact shares the impulse along the flank');
  const scrape = new Solids(m);
  scrape.add(60, 2, 140, 2, 0.08, 'metal');
  const glance = new RaceCar(m, { solids: scrape });
  glance.reset(100, 0.98, 25); glance.vz = 2;
  for (let i = 0; i < 10; i++) glance.step(DT, {});
  ok(glance.vx > 22 && !glance.tumbling, 'a glancing scrape carries speed along the rail');
  const g = new RaceGame(m, { rivals: 0, seed: 1, solids: props }), c = g.player;
  g.phase = 'race';
  c.reset(90, 0, 18); g.step(DT);
  c.reset(100, 25, 16);
  for (let i = 0; i < 45; i++) g.step(DT);
  ok(c.lateral > 24 && c.impact === 0, 'open meadow has no invisible wall');
  const bridge = new RaceCar(course, { solids }), s = 3850, edge = course.at(s).half + VERGE;
  bridge.reset(s, edge + 4, 0); bridge.step(DT, {});
  ok(bridge.lateral > edge + 3.9, 'the viaduct does not pull cars back from beyond the parapet');
  const ground = course.surface(bridge.pose.x, bridge.pose.z, s);
  ok(ground.kind === 'ground' && ground.y < bridge.pose.y - 1, 'no invisible extension of the viaduct deck');
  bridge.reset(s, edge - 0.6, 0); bridge.step(DT, {});
  ok(bridge.lateral < edge - 0.85, 'the visible viaduct rail still holds a car on the deck');
  const fence = new Solids(m);
  fence.addAlong({ s0: 80, s1: 110, lateral: 5, height: 1 }, 'wood');
  const jump = new RaceCar(m, { solids: fence });
  jump.reset(90, 4.7); jump._y = 1.2; jump.step(DT, {});
  ok(jump.lateral > 4.6, 'a jump clears the top of a low fence');
  jump.reset(90, 4.7); jump.step(DT, {});
  ok(jump.lateral < 4.2, 'the same fence stops a grounded car');
  const bales = new Solids(m);
  bales.addProps([-2, 2].flatMap(z => [0, 0.355].map(bottom =>
    ({ x: 103, z, a: Math.PI / 2, kind: 'bale', bottom, top: bottom + 0.36 }))));
  const gap = new RaceCar(m, { solids: bales });
  gap.reset(100, 0, 15);
  for (let i = 0; i < 30; i++) gap.step(DT, {});
  ok(gap.s > 106 && !bales.flights.length, 'a gap in a row of bales stays open');
  gap.reset(100, 2, 15);
  for (let i = 0; i < 30; i++) gap.step(DT, {});
  ok(gap.s > 106 && bales.flights.length === 2 && bales.flights[0].vy !== bales.flights[1].vy, 'impact throws both layers of a stack independently');
  bales.reset();
  ok(!bales.removed.size && !bales.flights.length, 'restarting restores the stack');
  c.reset(100, 85, 16);
  const away = c.resets;
  for (let i = 0; i < 360; i++) g.step(DT, { throttle: 0.6 });
  ok(g.offerReturn && c.resets === away && c.lateral > 80 && c.s > 150, 'free driving beyond the old distance limit offers manual recovery');
  g.resetPlayer(); ok(!g.offerReturn && Math.abs(c.lateral) < 3, 'manual return clears the prompt');
  m.ramp = true; c.reset(100, 6, 21);
  let roll = 0;
  for (let i = 0; i < 120; i++) { g.step(DT); roll = Math.max(roll, Math.abs(c.pose.roll)); }
  ok(roll > Math.PI / 2, 'one side climbing a bank can overturn the car');
  for (let i = 0; i < 240; i++) g.step(DT);
  ok(finite(c) && (!c.tumbling || g.offerReturn), 'an overturned car can be recovered manually');
  m.ramp = false;
  props.addProps([{ kind: 'post', x: 103, z: 0 }, { kind: 'sign', x: 108, z: 0.3 }]);
  props.add(120, -6, 120, 6, 0.08, 'metal');
  c.reset(100, 0, 23);
  const tape = new Replay();
  for (let i = 0; i < 90; i++) { g.step(DT); tape.record(g); }
  ok(props.flights.length === 2 && props.flights.every(f => f.vy > 2), 'post and sign break free once and have momentum');
  ok(props.dents.some(d => d.force > 0.5), 'a hard impact dents the guardrail');
  ok(!('damage' in c), 'the car carries no damage after a hard impact');
  const end = g.clock, x = c.pose.x;
  tape.start(g); tape.seek(tape.from);
  ok(tape.game.clock < props.flights[0].t && tape.game.player.pose.x < 103, 'replay starts before the first post is struck');
  const firstShot = tape.game.shot;
  let hits = 0;
  while (!tape.paused) { const frame = tape.advance(1 / 240); hits += frame.events.filter(e => e.type === 'impact').length; }
  ok(hits && !('damage' in tape.game.player) && g.clock === end && c.pose.x === x, 'slow motion replays impacts without advancing the live race');
  ok(firstShot.name === 'rear' && tape.game.shot.name === 'crash', 'action camera cuts to the collision');
  tape.seek(tape.from);
  ok(tape.game.shot === firstShot, 'rewinding restores the original shot');
  g.resetPlayer();
  ok(props.removed.size === 2 && props.dents.length > 0, 'recovery leaves roadside damage in place');
  g.restart(); tape.record(g);
  ok(!props.removed.size && !props.dents.length && !tape.start(g), 'new race restores scenery and clears the replay');
};

tests.random = () => {
  let bad = 0, far = 0, high = 0, drop = 0, spin = 0, where = '';
  for (let seed = 1; seed <= 12; seed++) {
    const r = dice(seed), g = new RaceGame(course, { laps: 1, rivals: seed % 3, solids, seed }), i = { steer: 0, throttle: 0, brake: 0 };
    for (let k = 0; k < 60 * 600; k++) {
      if (r() < 0.03) { i.steer = r() < 0.3 ? 0 : r() * 2 - 1; i.throttle = r() < 0.7 ? 1 : r(); i.brake = r() < 0.12 ? 1 : 0; }
      if (r() < 0.0005) g.resetPlayer(); if (r() < 0.0004) g.player.reset(r() * course.n, 0, r() * 40);
      const c = g.player; g.step(r() < 0.1 ? 0.034 : r() * 0.02 + 0.002, i); if (!finite(c)) { bad++; break; }
      const o = course.surface(c.pose.x, c.pose.z, c.s, {}), up = c.pose.y - o.y;
      // The player can now fall the full height of a cliff. Keep the
      // penetration and on-road bounds separate from off-road airtime.
      if (up > 0 && o.kind !== 'road') drop = Math.max(drop, up);
      else if (Math.abs(up) > high) { high = Math.abs(up); where = `seed ${seed}, ${c.s.toFixed(0)} m`; }
      far = Math.max(far, Math.abs(c.lateral) - course.at(c.s).half); spin = Math.max(spin, Math.abs(c.yawRate));
    }
  }
  ok(!bad, '12 times 10 minutes of random input: no NaN'); ok(Number.isFinite(far), 'distance from the road remains finite during free driving'); between(high, 0, 8, `on-road height or terrain penetration in m (${where})`); between(drop, 0, 30, 'maximum off-road fall in m'); between(spin, 0, 4, 'yaw rate in rad/s');
  const c = new RaceCar(course); for (const v of [undefined, NaN, null]) c.step(DT, { steer: v, throttle: v, brake: v }); ok(finite(c), 'missing input is no input');
};

tests.cost = () => {
  const time = (o, n = 30000) => { const c = new RaceCar(course, { ...o, solids }), d = new Driver(c, course, { level: 'hard', random: dice(1) }); let spent = 0; for (let i = 0; i < n; i++) { const q = d.drive(DT, [c]); const t = performance.now(); c.step(DT, q); spent += performance.now() - t; } return spent / n * 1000; };
  time({}, 5000); between(time({}), 0, 60, 'player, us per frame'); between(time({ ai: true, hz: 60 }), 0, 40, 'rival, us per frame');
  const fresh = new Course(course.meta, course.line, course.grid, course.heights), t = performance.now(); raceLine(fresh); between(performance.now() - t, 0, 100, 'racing line in ms');
};

// The standing car (panel, key and gear lever outside the race), and the race feeding its gauges.
tests.sim = () => {
  const s = new VehicleSim(), run = sec => { for (let t = 0; t < sec; t += DT) s.step(DT); };
  s.setIgnition(2); run(0.5); ok(s.electrics && s.volts > 11, 'ignition on'); s.setIgnition(3); run(3); ok(s.running, 'the engine starts'); s.setIgnition(2); run(6); between(s.rpm, 1000, 1300, 'cold idle in rpm', 0);
  s.throttle = 1; run(3); between(s.rpm, 5500, 6500, 'revs in rpm', 0); s.gear = '1'; run(2); ok(s.running && s.speed === 0, 'a gear does not move the parked car'); s.throttle = 0; s.gear = 'N'; run(4); s.setIgnition(0); run(4); ok(s.engine === 'off' && s.rpm === 0, 'and stops');
  s.setIgnition(2); s.engine = 'running'; s.external = true; Object.assign(s, { speed: 30, rpm: 5200, gear: '3', steer: 0.1, throttle: 1, brake: 0 }); const km = s.odometer, fuel = s.fuel; run(20);
  ok(s.speed === 30 && s.rpm === 5200 && s.gear === '3' && s.steer === 0.1 && s.running, 'the race sets speed, engine speed and gear from outside'); ok(s.oil > 3 && s.volts > 13 && s.fuel < fuel && s.firingHz === 260, `and the gauges go on: oil ${s.oil.toFixed(1)} bar, ${s.volts.toFixed(1)} V, coolant ${s.coolant.toFixed(0)} C`); between((s.odometer - km) * 1000, 595, 605, 'odometer in m', 0);
  s.external = false; s.throttle = 0; s.gear = 'N'; run(5); ok(s.speed === 0 && s.running && s.rpm < 1300, 'afterwards it stands and idles');
};

for (const [name, f] of Object.entries(tests)) if (!only.length || only.includes(name)) { const t = performance.now(); console.log(name); await f(); console.log(`  (${((performance.now() - t) / 1000).toFixed(1)} s)`); }
console.log(failed ? `${failed} FAILED` : 'all passed'); process.exit(failed ? 1 : 0);
