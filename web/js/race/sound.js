// Course acoustics, moving engine sources and race signals.
import { createEngines } from '../prv.js';
import { gain, gate, filter, loop, pan, target, jitter } from '../foley.js';
import { RoadAudio } from './road-audio.js';

const clamp = (v, a, b) => v < a ? a : v > b ? b : v, step01 = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const MOUNTAIN = 0, VIADUCT = 1, FOREST = 2, VILLAGE = 3, C = 343, RIVALS = 5;
// things beside the road that can be heard: place on the lap, metres to the right, metres up, reach
const PLACES = {
  bells: [[520, -55, 6], [1260, 60, 4], [2120, -50, 8], [2960, 55, 4], [6690, -60, 5]],
  water: [[3895, 6, -59, 95], [6098, -6.06, 1, 22]],             // gorge below the viaduct, village fountain
};

const seconds = (ctx, s, fill, channels = 1) => { const b = ctx.createBuffer(channels, Math.round(s * ctx.sampleRate), ctx.sampleRate); for (let c = 0; c < channels; c++) fill(b.getChannelData(c), ctx.sampleRate, c); return b; };

export class RaceSound {
  constructor({ audio, course, state, lite = false }) {
    this.audio = audio; this.course = course; this.state = state; this.lite = lite; this.ready = false; this.building = null; this.muted = true;
    this.rel = Array.from({ length: RIVALS + 1 }, () => ({ d: 0, doppler: 1, was: -1 }));
    this.bell = 1; this.bird = 2; this.at = {};
  }

  async build() {
    const A = this.audio, ctx = this.ctx = A.ctx;
    // keeps a pack of six cars, squeal and a knock from clipping
    const press = ctx.createDynamicsCompressor(); press.threshold.value = -15; press.ratio.value = 4; press.knee.value = 12; press.attack.value = 0.004; press.release.value = 0.18;
    this.out = gate(ctx, press); press.connect(A.master);
    this.shell = filter(ctx, 'lowpass', 17000); this.shell.connect(this.out);
    this.world = gain(ctx, 0.9, this.shell);
    this.send = gain(ctx, 1);                                   // what the surroundings throw back
    this.echo = {};
    for (const [zone, len, dark, slaps] of [['forest', 1.3, 0.16, [[0.021, 0.3], [0.034, 0.22]]], ['village', 0.75, 0.42, [[0.017, 0.8], [0.029, 0.65], [0.046, 0.5], [0.071, 0.32]]], ['open', 2.6, 0.07, [[0.42, 0.20], [0.71, 0.16], [1.25, 0.12]]]]) {
      if (this.lite && zone === 'open') continue;
      const c = ctx.createConvolver(); c.normalize = true; c.buffer = seconds(ctx, len, (d, sr) => {
        let lp = 0; const start = zone === 'open' ? 0.3 : 0.008;
        for (let i = 0; i < d.length; i++) { const t = i / sr; lp += ((Math.random() * 2 - 1) - lp) * dark * Math.exp(-t * 0.8); d[i] = t < start ? 0 : lp * Math.exp(-t * 6.9 / len) * (zone === 'forest' ? 0.7 + 0.3 * Math.sin(t * 90) : 1); }
        for (const [t, a] of slaps) { const o = Math.floor((t + Math.random() * 0.003) * sr); for (let i = 0; i < 90; i++) d[o + i] += a * (Math.random() * 2 - 1) * Math.exp(-i / 24) * (dark + 0.3); }
      }, 2);
      const g = gate(ctx, this.shell); this.send.connect(c).connect(g); this.echo[zone] = g.gain;
    }

    // --- engines
    this.engines = await createEngines(ctx, RIVALS);
    const { split, msg } = this.engines;
    this.exhaust = this.voice(0);
    this.intake = gain(ctx, 0, this.out); split.connect(this.intake, 1);
    this.boom = gain(ctx, 0, this.out);
    const bulkhead = filter(ctx, 'lowpass', 320, 0.8);
    split.connect(bulkhead, 0); bulkhead.connect(this.boom);
    this.voices = msg.slice(1).map((_, i) => this.voice(i + 2));
    this.road = new RoadAudio(A, this.out, this.shell, this.send);

    // --- places
    const brook = seconds(ctx, 5, (d, sr) => {                  // water: a soft rush and hundreds of drops that ring upwards
      let a = 0, b = 0; for (let i = 0; i < d.length; i++) { a += ((Math.random() * 2 - 1) - a) * 0.12; b += (a - b) * 0.02; d[i] = (a - b) * 0.45; }
      for (let k = 0; k < 900; k++) { const o = Math.floor(Math.random() * (d.length - 2600)), f = 380 + Math.random() ** 2 * 1700, l = 500 + Math.random() * 1500, g = 0.05 + Math.random() * 0.09; let p = 0; for (let i = 0; i < l; i++) { p += 6.283 * f * (1 + 0.35 * i / l) / sr; d[o + i] += g * Math.sin(p) * Math.sin(3.1416 * i / l) ** 2; } }
    });
    this.waterPan = pan(ctx, this.shell);
    this.water = loop(ctx, brook, this.waterPan, 1);
    this.spray = loop(ctx, A.noise, this.waterPan, 0.89, filter(ctx, 'bandpass', 3300, 0.7));
    this.leaves = [-1, 1].map(side => {
      const wind = pan(ctx, this.world, side * 0.68);
      return {
        air: loop(ctx, A.noise, wind, 0.52, filter(ctx, 'bandpass', 385, 0.63)),
        rustle: loop(ctx, A.noise, wind, 0.78, filter(ctx, 'bandpass', 2830, 0.6)),
      };
    });
    const at = ([s, right, up, reach]) => { const p = this.course.at(s, {}), x = p.x - p.tz * right, z = p.z + p.tx * right; return { x, y: p.y + up, z, reach: reach || 85 }; };
    this.spots = { bells: PLACES.bells.map(at), water: PLACES.water.map(at) };
    this.ready = true;
  }

  // an engine out in the open: distance dulls it, the surroundings answer
  voice(output) {
    const ctx = this.ctx, input = filter(ctx, 'lowpass', 16000, 0.4), panner = pan(ctx, this.world), wet = gain(ctx, 0.5, this.send);
    const level = gate(ctx, panner, wet);
    input.connect(level);
    this.engines.split.connect(input, output);
    const tyre = output ? loop(ctx, this.audio.noise, input, 0.65, filter(ctx, 'bandpass', 780, 0.67)) : null;
    return { input, level, pan: panner, tyre };
  }
  set(param, v, t = 0.05) { target(param, v, this.ctx.currentTime, t); }

  // direction and distance of a point for this camera; Doppler from how fast the distance changes
  hear(r, x, y, z, cam, dt) {
    const e = cam.matrixWorld.elements, dx = x - e[12], dy = y - e[13], dz = z - e[14], d = Math.hypot(dx, dy, dz) || 1e-3, v = r.was < 0 || dt <= 0 ? 0 : (d - r.was) / dt;
    r.was = d; r.d = d; r.pan = clamp((dx * e[0] + dy * e[1] + dz * e[2]) / d, -1, 1) * Math.min(1, d / 5) * 0.85;
    r.doppler += ((Math.abs(v) > 110 ? 1 : C / (C + clamp(v, -90, 90))) - r.doppler) * Math.min(1, dt * 12);
    return r;
  }

  leave() {
    if (!this.ready || this.muted) return;
    this.muted = true; this.set(this.out.gain, 0, 0);
    for (const m of this.engines.msg) m.on = 0;
    this.engines.post();
    this.road.resets = null;
    for (const r of this.rel) { r.was = -1; r.doppler = 1; }
  }

  update(game, view, dt, paused = false) {
    const A = this.audio;
    if (!A.ctx || !A.enabled) return;
    if (!this.ready) { this.building ||= this.build().catch(e => { console.warn('Race sound:', e); }); return; }
    this.muted = false;
    this.set(this.out.gain, paused ? 0 : 1.15, 0.06);
    if (paused) return;
    this.tell(game, view.camera);
    const cam = view.camera, me = game.player, q = me.pose, inside = view.inside ? 1 : 0, v = Math.abs(me.speed), own = this.hear(this.rel[0], q.x, q.y + 0.4, q.z, cam, dt), away = step01(9, 26, own.d), near = 1 - away;

    // --- engines
    const m = this.engines.msg[0];
    m.on = 1; m.rpm = me.rpm * own.doppler; m.load = me.throttle; m.cut = +(me.shifting || me.limiter);
    // behind the car the exhaust leads, in the seat the bulkhead and the air intake, on the bonnet the intake
    const front = view.view === 'bonnet' || view.view === 'bumper';
    this.set(this.exhaust.level.gain, (inside ? 0.24 : front ? 0.33 : 0.84) / (1 + Math.max(0, own.d - 5) / 9)); this.set(this.exhaust.input.frequency, clamp(16000 / (1 + own.d / 60), 900, 16000));
    this.exhaust.pan.pan && this.set(this.exhaust.pan.pan, away * own.pan);
    this.set(this.intake.gain, (inside ? 0.52 : front ? 0.57 : 0.48) * near); this.set(this.boom.gain, (inside ? 0.50 : front ? 0.26 : 0) * near);
    this.set(this.shell.frequency, inside ? 1500 : 17000, 0.03);
    for (let i = 0; i < this.voices.length; i++) {
      const o = this.voices[i], car = game.cars[i + 1], w = this.engines.msg[i + 1];
      if (!car) { w.on = 0; this.rel[i + 1].was = -1; this.set(o.level.gain, 0); continue; }
      const p = car.pose, r = this.hear(this.rel[i + 1], p.x, p.y + 0.4, p.z, cam, dt), far = r.d > 260;
      if (far) { w.on = 0; this.set(o.level.gain, 0); continue; }
      w.on = 1; w.rpm = car.rpm * r.doppler * (0.989 + i * 0.005);
      w.load = car.throttle; w.cut = +(car.shifting || car.limiter);
      this.set(o.tyre.level, (0.18 + car.slip * 0.25 + car.offroad * 0.24) * step01(0, 35, Math.abs(car.speed)));
      this.set(o.tyre.rate, (0.45 + Math.abs(car.speed) * 0.012) * r.doppler);
      this.set(o.level.gain, 0.72 / (1 + r.d / 7) * step01(260, 160, r.d)); this.set(o.input.frequency, clamp(15000 / (1 + r.d / 45), 700, 15000)); o.pan.pan && this.set(o.pan.pan, r.pan);
    }
    this.engines.post();
    const rain = this.state?.rain || 0;
    this.road.update(me, own, dt, near, inside, rain);

    // --- surroundings
    const zone = this.course.at(view.s, this.at).zone, E = this.echo, slow = 1 - step01(4, 34, v * near);
    // Crossfade between acoustic zones. Only the viaduct hears both the
    // open valley and reflections from the buildings below it.
    this.set(E.forest, zone === FOREST ? 1 : 0, 0.5);
    this.set(E.village, zone === VILLAGE ? 1.1 : zone === VIADUCT ? 0.18 : 0, 0.4);
    if (E.open) this.set(E.open, zone === MOUNTAIN || zone === VIADUCT ? 0.42 : 0, 0.6);
    const t = A.ctx.currentTime;
    this.leaves.forEach(({ air, rustle }, i) => {
      const gust = 0.76 + 0.41 * Math.sin(t * 0.7 + i) * Math.sin(t * 0.31) + 0.17 * Math.sin(t * 2.4 + i);
      const volume = gust * (0.43 + 0.57 * slow);
      target(air.level, volume * (zone === VILLAGE ? 0.038 : 0.078), t, 0.24);
      target(rustle.level, volume * (zone === FOREST ? 0.049 : 0.014), t, 0.18);
    });
    const w = this.near(this.spots.water, cam), fountain = w === this.spots.water[1];
    const wet = w ? w.k * (0.55 + 0.45 * slow) : 0;
    this.set(this.water.level, wet * (fountain ? 0.54 : 0.91), 0.16);
    this.set(this.water.rate, fountain ? 1.32 : 0.82, 0.18);
    this.set(this.spray.level, wet * (fountain ? 0.09 : 0.027), 0.13);
    if (w && this.waterPan.pan) this.set(this.waterPan.pan, w.pan, 0.1);
    if ((this.bell -= dt) < 0) {
      this.bell = 0.19 + Math.random() ** 2 * 2.6;
      const b = this.near(this.spots.bells, cam);
      if (b) this.cowbell(b.k * (0.32 + 0.68 * slow), b.pan);
    }
    if ((this.bird -= dt) < 0) {
      this.bird = (zone === FOREST ? 1.3 : 3.2) + Math.random() * 5;
      if (zone !== VILLAGE && rain < 0.7) this.chirp(0.012 + 0.028 * slow);
    }
  }
  near(list, cam) {
    const e = cam.matrixWorld.elements; let best = null, k = 0;
    for (const p of list) { const d = Math.hypot(p.x - e[12], p.y - e[13], p.z - e[14]), a = (1 - step01(p.reach * 0.3, p.reach * 2.2, d)); if (a > k) { k = a; best = p; best.k = a; best.pan = clamp(((p.x - e[12]) * e[0] + (p.z - e[14]) * e[2]) / Math.max(0.01, d), -0.9, 0.9); } }
    return best;
  }

  // --- single events
  tell(game, camera) {
    for (const e of game.events) {
      if (e.type === 'light') this.tone([523], 0.24, 0.20);
      else if (e.type === 'go') this.tone([1046], 0.62, 0.22);
      else if (e.type === 'lap' && !e.last) this.tone(e.best ? [784, 988, 1175] : [784], 0.16, 0.10, 0.085);
      else if (e.type === 'lap') this.tone([784, 784], 0.12, 0.11, 0.16);
      else if (e.type === 'finish') this.tone([523, 659, 784, 1046], 0.34, 0.13, 0.12);
      else if (e.type === 'impact') this.road.crash(e, camera);
    }
  }
  // short notes one after the other
  tone(notes, length, level, gap = 0) {
    const ctx = this.ctx; let t = ctx.currentTime + 0.005;
    for (const f of notes) {
      const g = gain(ctx, 0, this.out), o = ctx.createOscillator(), h = ctx.createOscillator(), hg = gain(ctx, 0.12, g);
      this.audio.foley.hit(this.out, 'switch', level * 0.42, 0.8, t - ctx.currentTime);
      o.frequency.value = f; h.frequency.value = f * 2; h.type = 'triangle'; o.connect(g); h.connect(hg);
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(level * 0.6, t + 0.006); g.gain.setValueAtTime(level * 0.52, t + length * 0.7); g.gain.exponentialRampToValueAtTime(0.0001, t + length);
      o.start(t); h.start(t); o.stop(t + length + 0.02); h.stop(t + length + 0.02); t += gap;
    }
  }
  // hammered sheet-iron bell of a cow somewhere on the meadow
  cowbell(level, side) {
    const ctx = this.ctx, t = ctx.currentTime + 0.01, base = [410, 462, 528, 590][Math.floor(Math.random() * 4)], panner = pan(ctx, this.world); if (panner.pan) panner.pan.value = side;
    const g = gain(ctx, 0.077 * level * (0.4 + Math.random() * 0.6), panner); g.connect(this.send);
    for (const [r, a, d] of [[1, 1, 0.55], [1.52, 0.75, 0.42], [2.48, 0.55, 0.26], [3.61, 0.35, 0.15], [5.2, 0.2, 0.07]]) {
      const o = ctx.createOscillator(), e = gain(ctx, 0, g); o.frequency.value = base * r * jitter(0.012); e.gain.setValueAtTime(a, t); e.gain.exponentialRampToValueAtTime(0.0002, t + d); o.connect(e); o.start(t); o.stop(t + d + 0.02);
    }
    this.audio.foley.burst(g, 0.75, base * 2, 1.3, 0.04);
  }

  // Whistled phrases, a descending trill or short two-part calls. The pitch
  // contours of the syllables repeat with small variations within one call.
  chirp(level) {
    const ctx = this.ctx, side = Math.random() * 1.8 - 0.9;
    const voice = pan(ctx, this.world, side); voice.connect(this.send);
    const calls = [
      [[2090, 2640, 1780, 0.16], [1710, 2130, 2180, 0.1], [2420, 2950, 2190, 0.18]],
      [[3900, 4640, 3120, 0.067], [3660, 3870, 3080, 0.052]],
      [[3330, 2890, 2670, 0.14], [2340, 2610, 2130, 0.16]],
    ];
    const call = calls[Math.floor(Math.random() * calls.length)], pitch = jitter(0.16);
    const o = ctx.createOscillator(), g = gain(ctx, 0, voice);
    let t = ctx.currentTime + 0.015;
    o.connect(g); o.start(t);
    for (let r = 0; r < (call === calls[1] ? 4 : 2); r++) {
      for (const [a, b, c, len] of call) {
        const d = len * jitter(0.14), f = pitch * jitter(0.02) * (1 - 0.028 * r);
        o.frequency.setValueAtTime(a * f, t);
        o.frequency.exponentialRampToValueAtTime(b * f, t + d * 0.43);
        o.frequency.exponentialRampToValueAtTime(c * f, t + d);
        g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(level * jitter(0.23), t + d * 0.28);
        g.gain.linearRampToValueAtTime(0, t + d);
        t += d + 0.023 * jitter(0.53);
      }
      if (call !== calls[1]) t += 0.32 * jitter(0.5);
    }
    o.stop(t);
  }
}
