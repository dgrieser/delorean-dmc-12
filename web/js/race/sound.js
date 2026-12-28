// Course acoustics, moving engine sources and race signals.
import { createEngines } from '../prv.js';
import { gain, gate, filter, loop, pan, target } from '../foley.js';
import { RACE, loadSamples } from '../samples.js';
import { RoadAudio } from './road-audio.js';

const clamp = (v, a, b) => v < a ? a : v > b ? b : v, step01 = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const MOUNTAIN = 0, VIADUCT = 1, FOREST = 2, VILLAGE = 3, C = 343, RIVALS = 5;
// things beside the road that can be heard: place on the lap, metres to the right, metres up, reach
const PLACES = {
  water: [[3895, 6, -59, 95], [6098, -6.06, 1, 22]],             // gorge below the viaduct, village fountain
};

const seconds = (ctx, s, fill, channels = 1) => { const b = ctx.createBuffer(channels, Math.round(s * ctx.sampleRate), ctx.sampleRate); for (let c = 0; c < channels; c++) fill(b.getChannelData(c), ctx.sampleRate, c); return b; };

export class RaceSound {
  constructor({ audio, course, state, lite = false }) {
    this.audio = audio; this.course = course; this.state = state; this.lite = lite; this.ready = false; this.building = null; this.muted = true;
    this.rel = Array.from({ length: RIVALS + 1 }, () => ({ d: 0, doppler: 1, was: -1 }));
    this.bird = 2; this.calls = 0; this.at = {};
  }

  async build() {
    const A = this.audio, ctx = this.ctx = A.ctx;
    const [race] = await Promise.all([loadSamples(ctx, RACE), A.ready]);
    const samples = Object.assign(A.foley.samples, race);
    // A hard blow flexes the body, then rings out at a lower pitch. Keep
    // a pair of upper modes so the thud survives small phone speakers.
    samples.thud = seconds(ctx, 0.39, (data, sr) => {
      for (let i = 0; i < data.length; i++) {
        const t = i / sr, phase = 2 * Math.PI * (59 * t + 2.45 * (1 - Math.exp(-32 * t)));
        const ring = Math.sin(phase) + 0.47 * Math.sin(phase * 2.71) + 0.24 * Math.sin(phase * 4.25);
        data[i] = ring * Math.min(1, t * 225) * Math.exp(-16 * t) * 0.67;
      }
    });
    // Leave headroom for contact transients. The impact bus goes directly
    // to the common limiter, avoiding the pack compressor's extra lookahead.
    const press = ctx.createDynamicsCompressor(); press.threshold.value = -15; press.ratio.value = 4; press.knee.value = 12; press.attack.value = 0.004; press.release.value = 0.18;
    this.out = gate(ctx, press);
    this.impacts = gate(ctx, A.master);
    const bed = gain(ctx, 0.66, A.master); press.connect(bed);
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
    this.engines = await createEngines(ctx, RIVALS, samples);
    const { split, msg } = this.engines;
    this.exhaust = this.voice(0);
    this.intake = gain(ctx, 0, this.out); split.connect(this.intake, 1);
    this.boom = gain(ctx, 0, this.out);
    const bulkhead = filter(ctx, 'lowpass', 320, 0.8);
    split.connect(bulkhead, 0); bulkhead.connect(this.boom);
    this.voices = msg.slice(1).map((_, i) => this.voice(i + 2));
    this.road = new RoadAudio(A, this.out, this.shell, this.send, this.impacts, bed);

    // --- places
    this.waterPan = pan(ctx, this.shell);
    this.water = loop(ctx, samples.brook || A.noise, this.waterPan, 1);
    this.spray = loop(ctx, samples.rain || A.noise, this.waterPan, 1.22, filter(ctx, 'highpass', 2400));
    this.leaves = [-1, 1].map(side => {
      const wind = pan(ctx, this.world, side * 0.68);
      return {
        air: loop(ctx, samples.wind || A.noise, wind, 0.88 + side * 0.06),
        rustle: loop(ctx, samples.leaves || A.noise, wind, 1 + side * 0.09),
      };
    });
    const at = ([s, right, up, reach]) => { const p = this.course.at(s, {}), x = p.x - p.tz * right, z = p.z + p.tx * right; return { x, y: p.y + up, z, reach: reach || 85 }; };
    this.spots = { water: PLACES.water.map(at) };
    this.ready = true;
  }

  // an engine out in the open: distance dulls it, the surroundings answer
  voice(output) {
    const ctx = this.ctx, input = filter(ctx, 'lowpass', 16000, 0.4), panner = pan(ctx, this.world), wet = gain(ctx, 0.5, this.send);
    const level = gate(ctx, panner, wet);
    input.connect(level);
    this.engines.split.connect(input, output);
    const tyre = output ? loop(ctx, this.audio.foley.samples.asphalt || this.audio.noise, input, 0.65) : null;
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
    this.stopCall(); this.pasture = null;
    this.muted = true; this.set(this.out.gain, 0, 0); this.set(this.impacts.gain, 0, 0);
    for (const m of this.engines.msg) m.on = 0;
    this.engines.post();
    this.road.resets = null;
    for (const r of this.rel) { r.was = -1; r.doppler = 1; }
  }

  update(game, view, dt, paused = false) {
    const A = this.audio;
    if (!A.ctx || !A.enabled) { this.stopCall(); return; }
    if (!this.ready) { this.building ||= this.build().catch(e => { console.warn('Race sound:', e); }); return; }
    this.muted = false;
    this.set(this.out.gain, paused ? 0 : 1.15, 0.06);
    this.set(this.impacts.gain, paused ? 0 : 1, 0.006);
    if (paused) { this.stopCall(); return; }
    this.tell(game, view.camera, view.inside);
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
    this.set(this.water.level, wet * (fountain ? 0.22 : 0.31), 0.16);
    this.set(this.water.rate, fountain ? 1.32 : 0.82, 0.18);
    this.set(this.spray.level, wet * (fountain ? 0.09 : 0.027), 0.13);
    if (w && this.waterPan.pan) this.set(this.waterPan.pan, w.pan, 0.1);
    this.cattle(game, cam, dt);
    if ((this.bird -= dt) < 0) {
      this.bird = (zone === FOREST ? 4.5 : 6) + Math.random() * 6;
      if (zone !== VILLAGE && rain < 0.7) {
        const perch = this.course.wildlife?.calling;
        this.chirp((0.027 + 0.062 * slow) * (1 - rain), perch?.pan, perch?.species);
      }
    }
  }

  stopCall() {
    if (!this.call) return;
    this.set(this.call.level.gain, 0, .008);
    this.call.source.stop(this.ctx.currentTime + .045);
    this.call = null;
  }

  // The passing car prompts the call. The camera hears it from the cow's
  // mouth, including when a trackside shot stays behind as the car drives on.
  cattle(game, cam, dt) {
    const herds = this.course.cattle;
    if (!herds) return;
    if (this.herdRound !== game.round || this.playback !== game.playback || game.phase !== 'race') {
      this.stopCall(); this.pasture = null;
      this.herdRound = game.round; this.playback = game.playback;
      if (game.phase !== 'race') return;
    }
    const { pose, speed } = game.player, v = Math.abs(speed);
    // Re-arm well outside the field so stopping or nudging the car back
    // across the approach distance cannot retrigger the same call.
    if (this.pasture && this.pasture.distanceToSquared(pose) > 70 ** 2) this.pasture = null;
    if (!this.pasture && !this.call && v > 1) {
      // Allow some lead at speed, staying clear of adjacent hairpins.
      const reach = Math.min(27, 17 + v * .55);
      let p;
      for (const cow of herds) if (cow.distanceToSquared(pose) < reach * reach) { p = cow; break; }
      if (!p) return;
      this.pasture = p;
      const buffer = this.audio.foley.samples['cow' + this.calls++ % 2];
      if (!buffer) return;
      const source = this.ctx.createBufferSource(), panner = pan(this.ctx, this.world);
      const level = gain(this.ctx, 0, panner);
      panner.connect(gain(this.ctx, .32, this.send));
      source.buffer = buffer;
      source.connect(level);
      this.call = { p, source, panner, level, was: -1, doppler: 1 };
      source.onended = () => {
        panner.disconnect();
        if (this.call?.source === source) this.call = null;
      };
      source.start();
    }
    const b = this.call;
    if (!b) return;
    this.hear(b, b.p.x, b.p.y, b.p.z, cam, dt);
    this.set(b.level.gain, .68 * (1 - step01(15, 66, b.d)) / (1 + b.d / 21), .025);
    if (b.panner.pan) this.set(b.panner.pan, b.pan, .025);
    this.set(b.source.playbackRate, b.doppler, .035);
  }
  near(list, cam) {
    const e = cam.matrixWorld.elements; let best = null, k = 0;
    for (const p of list) { const d = Math.hypot(p.x - e[12], p.y - e[13], p.z - e[14]), a = (1 - step01(p.reach * 0.3, p.reach * 2.2, d)); if (a > k) { k = a; best = p; best.k = a; best.pan = clamp(((p.x - e[12]) * e[0] + (p.z - e[14]) * e[2]) / Math.max(0.01, d), -0.9, 0.9); } }
    return best;
  }

  // --- single events
  tell(game, camera, inside) {
    for (const e of game.events) {
      if (e.type === 'light') this.tone([523], 0.24, 0.20);
      else if (e.type === 'go') this.tone([1046], 0.62, 0.22);
      else if (e.type === 'lap' && !e.last) this.tone(e.best ? [784, 988, 1175] : [784], 0.16, 0.10, 0.085);
      else if (e.type === 'lap') this.tone([784, 784], 0.12, 0.11, 0.16);
      else if (e.type === 'finish') this.tone([523, 659, 784, 1046], 0.34, 0.13, 0.12);
      else if (e.type === 'landing') this.road.land(e, camera, inside, this.state?.rain || 0);
      else if (e.type === 'impact') this.road.crash(e, camera);
    }
  }
  // short notes one after the other
  tone(notes, length, level, gap = 0) {
    const ctx = this.ctx, signal = this.audio.foley.samples.signal;
    let t = ctx.currentTime + 0.005;
    for (const f of notes) {
      const g = gain(ctx, 0, this.out);
      const source = signal ? ctx.createBufferSource() : ctx.createOscillator();
      if (signal) {
        source.buffer = signal;
        source.loop = true;
        source.playbackRate.value = f / 1047;
      } else source.frequency.value = f;
      source.connect(g);
      const volume = level * (signal ? 1.65 : 0.54);
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(volume, t + 0.006);
      g.gain.setValueAtTime(volume, t + length * 0.7); g.gain.exponentialRampToValueAtTime(0.0001, t + length);
      source.start(t); source.stop(t + length + 0.02); t += gap;
    }
  }

  chirp(level, side, species) { this.audio.foley.bird(this.world, level, this.send, side, species); }
}
