// Sound of the race, all of it computed. The engines (the player's twin-turbo V6 and those of the rivals) run
// in one audio worklet; wind, tyres, gravel, knocks, bells and the brook are shaped from noise and
// oscillators of the Web Audio API. Everything goes into the graph of js/audio.js behind its master volume.
//
//   const sound = new RaceSound({ audio, course, lite });
//   sound.update(game, view, dt, paused)      each step; builds itself once `audio` has been started
//   sound.leave()                             back to the show car's own engine sound
const clamp = (v, a, b) => v < a ? a : v > b ? b : v, step01 = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const MOUNTAIN = 0, VIADUCT = 1, FOREST = 2, VILLAGE = 3, C = 343, RIVALS = 5;
// things beside the road that can be heard: place on the lap, metres to the right, metres up, reach
const PLACES = {
  bells: [[520, -55, 6], [1260, 60, 4], [2120, -50, 8], [2960, 55, 4], [6690, -60, 5]],
  water: [[3830, 6, -22, 95], [6098, -8, 1, 22]],                  // Hirschbach under the viaduct, the village fountain
};

// Runs in the worklet. A cylinder's exhaust pulse is a pressure curve over crank angle; three cylinders 240
// degrees apart share a manifold, whose pipe answers with an echo. The two banks are 150 degrees apart: the
// uneven beat of the PRV V6. Turbines and silencer smooth it, the throttle opens it up.
export class EngineSynth {
  constructor(sr, full) {
    this.sr = sr; this.full = full; this.phase = 0; this.rpm = 900; this.load = 0; this.on = 0;
    this.to = { rpm: 900, load: 0, boost: 0, cut: 0, on: 0, pops: 0, blow: 0 };
    this.seed = 987654 + (full ? 0 : Math.random() * 1e6 | 0); this.cyl = [1, 0.91, 1.06, 0.95, 1.03, 0.93]; this.jit = [1, 1, 1, 1, 1, 1]; this.last = [0, 0];
    this.table = new Float32Array(257);
    for (let i = 0; i < 256; i++) { const t = i / 256; this.table[i] = (1 - Math.exp(-t * 26)) * Math.exp(-t * 7.5) * 1.55 - 0.16 * Math.exp(-(((t - 0.52) / 0.13) ** 2)); }
    this.line = [new Float32Array(1024), new Float32Array(1024)]; this.w = 0;
    this.len = [Math.round(sr * 0.0063), Math.round(sr * 0.0051)]; this.echo = [0, 0];
    this.a = this.b = this.c = this.d = this.hp = this.px = this.nl = this.nh = this.in1 = this.in2 = 0; this.spin = 0; this.spin2 = 0; this.boost = 0; this.pop = 0; this.valve = 0; this.flutter = 0;
    this.r = full ? [this.res(78, 3.2), this.res(165, 4), this.res(430, 3.5), this.res(1150, 3)] : [this.res(95, 3), this.res(300, 3)];
  }
  rnd() { this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0; return this.seed / 2147483648 - 1; }
  res(f, q) { const w = 2 * Math.PI * f / this.sr, a = Math.sin(w) / (2 * q), n = 1 + a; return { b: a / n, p: -2 * Math.cos(w) / n, q: (1 - a) / n, x1: 0, x2: 0, y1: 0, y2: 0 }; }
  biq(s, x) { const y = s.b * (x - s.x2) - s.p * s.y1 - s.q * s.y2; s.x2 = s.x1; s.x1 = x; s.y2 = s.y1; s.y1 = y; return y; }
  // out: exhaust; front (player only): intake, turbocharger, blow-off valve
  render(out, front, n) {
    const T = this.to, sr = this.sr, k = 1 - Math.exp(-1 / (sr * 0.012)), full = this.full;
    if (T.on < 0.01 && this.on < 0.002) { out.fill(0); front?.fill(0); return; }
    for (let i = 0; i < n; i++) {
      this.rpm += (T.rpm - this.rpm) * k; this.load += ((T.cut ? 0 : T.load) - this.load) * k * (T.cut ? 4 : 1.2); this.on += (T.on - this.on) * k * 0.3;
      const rpm = this.rpm, load = this.load, turn = Math.min(1, rpm / 6000);
      this.phase += rpm * 6 / sr; if (this.phase >= 720) this.phase -= 720;
      const noise = this.rnd(); let sum = 0, breath = 0;
      for (let b = 0; b < 2; b++) {
        let q = this.phase - (b ? 150 : 0); if (q < 0) q += 720;
        const c = Math.min(2, q / 240 | 0), f = (q - c * 240) / 240 * 256, j = f | 0, u = f - j, id = c + b * 3;
        // no two combustions are alike, least of all at idle
        if (this.last[b] !== c) { this.last[b] = c; this.jit[id] = 1 + this.rnd() * (0.05 + 0.13 * (1 - load) * (1 - turn)); }
        const p = this.table[j] + (this.table[j + 1] - this.table[j]) * u, amp = (0.23 + 0.77 * load) * this.cyl[id] * this.jit[id];
        const L = this.line[b], d = this.len[b], old = L[this.w - d & 1023];
        this.echo[b] += (old - this.echo[b]) * 0.36;
        const x = p * amp * (1 + noise * (0.10 + 0.16 * load)) + (this.pop && b === 0 ? this.pop * noise : 0) - this.echo[b] * 0.62;
        L[this.w] = x; sum += x * (b ? 0.86 : 1); breath += p;
      }
      this.w = this.w + 1 & 1023;
      if (this.pop) { this.pop *= 0.9972; if (this.pop < 0.02) this.pop = 0; } else if (T.pops > 0 && this.rnd() > 1 - T.pops * 0.0003) this.pop = 0.8 + this.rnd() * 0.5;
      // silencer: two poles that open with load and speed
      const open = Math.min(0.9, 0.030 + 0.10 * turn + load * (0.05 + 0.22 * turn));
      this.a += (sum - this.a) * open; this.b += (this.a - this.b) * Math.min(1, open * 1.7);
      const R = this.r; let y;
      if (full) y = this.b * 0.75 + this.biq(R[0], sum) * 1.05 + this.biq(R[1], sum) * 0.75 + this.biq(R[2], sum) * (0.10 + 0.34 * load) + this.biq(R[3], sum) * (0.03 + 0.16 * load * turn);
      else y = this.b * 0.95 + this.biq(R[0], sum) * 0.8 + this.biq(R[1], sum) * (0.15 + 0.4 * load);
      this.hp += (y - this.hp) * 0.0035; y -= this.hp;
      y *= 0.62 + 0.38 * turn;
      out[i] = Math.tanh(y * (1.0 + 0.5 * load)) * this.on * 0.8;
      if (!full) continue;
      // intake: air drawn past the throttle in gulps
      this.nl += (noise - this.nl) * 0.22; this.nh += (this.nl - this.nh) * 0.030;
      const gulp = this.nl - this.nh, valve = Math.sin(this.phase * Math.PI / 60) * Math.sin(this.phase * Math.PI / 20);
      this.in1 += (gulp * (0.35 + 0.65 * Math.max(0, breath)) - this.in1) * (0.10 + 0.30 * turn);
      let z = this.in1 * load * (0.25 + 0.75 * turn) * 1.5 + (this.rnd() * 0.012 + valve * 0.010) * turn + sum * 0.05 * load;
      // turbocharger: the wheel's whistle follows the boost with some inertia, the rush of air goes with it
      this.boost += (T.boost - this.boost) * k * 0.06;
      const B = this.boost, f = 2300 + 5200 * Math.pow(B, 0.8) + 500 * turn; this.spin += f / sr; if (this.spin > 1) this.spin--; this.spin2 += f * 0.502 / sr; if (this.spin2 > 1) this.spin2--;
      z += (Math.sin(this.spin * 6.28318) * 0.030 + Math.sin(this.spin2 * 6.28318) * 0.014) * B * (0.30 + 0.70 * load) + (noise - this.nl) * 0.045 * B * load;
      // the throttle shuts on full boost: the valve lets go with a fluttering hiss
      if (T.blow > 0) { this.valve = Math.max(this.valve, T.blow); T.blow = 0; this.flutter = 0; }
      if (this.valve > 0.004) {
        this.valve *= 1 - 5.2 / sr; this.flutter += (30 - 13 * Math.min(1, this.valve)) / sr;
        const chop = 0.5 + 0.5 * Math.sin(this.flutter * 6.28318);
        this.in2 += (noise - this.in2) * 0.42; z += (noise * 0.35 + this.in2 * 0.65 - this.nh) * this.valve * (0.25 + 0.75 * chop * chop) * 0.30;
      }
      front[i] = z * this.on;
    }
  }
}

const seconds = (ctx, s, fill, channels = 1) => { const b = ctx.createBuffer(channels, Math.round(s * ctx.sampleRate), ctx.sampleRate); for (let c = 0; c < channels; c++) fill(b.getChannelData(c), ctx.sampleRate, c); return b; };

export class RaceSound {
  constructor({ audio, course, lite = false }) {
    this.audio = audio; this.course = course; this.lite = lite; this.ready = false; this.building = null; this.muted = true;
    this.rel = Array.from({ length: RIVALS + 1 }, () => ({ d: 0, doppler: 1, was: -1 }));
    this.boost = 0; this.throttle = 0; this.gear = '1'; this.travel = [0, 0, 0, 0]; this.bell = 1; this.bird = 2; this.at = {}; this.quietKnock = 0;
  }

  async build() {
    const A = this.audio, ctx = this.ctx = A.ctx, sr = ctx.sampleRate;
    this.out = ctx.createGain(); this.out.gain.value = 0;
    // keeps a pack of six cars, squeal and a knock from clipping
    const press = ctx.createDynamicsCompressor(); press.threshold.value = -15; press.ratio.value = 4; press.knee.value = 12; press.attack.value = 0.004; press.release.value = 0.18;
    this.out.connect(press).connect(A.master);
    this.world = this.gain(0.9, this.out);                      // outside; through the bodywork when the driver hears it
    this.shell = ctx.createBiquadFilter(); this.shell.type = 'lowpass'; this.shell.frequency.value = 18000; this.shell.connect(this.out);
    this.world.disconnect(); this.world.connect(this.shell);
    this.send = this.gain(1);                                   // what the surroundings throw back
    this.echo = {};
    for (const [zone, len, dark, slaps] of [['forest', 1.3, 0.16, [[0.021, 0.3], [0.034, 0.22]]], ['village', 0.75, 0.42, [[0.017, 0.8], [0.029, 0.65], [0.046, 0.5], [0.071, 0.32]]], ['open', 2.6, 0.07, [[0.42, 0.20], [0.71, 0.16], [1.25, 0.12]]]]) {
      if (this.lite && zone === 'open') continue;
      const c = ctx.createConvolver(); c.normalize = true; c.buffer = seconds(ctx, len, (d, sr) => {
        let lp = 0; const start = zone === 'open' ? 0.3 : 0.008;
        for (let i = 0; i < d.length; i++) { const t = i / sr; lp += ((Math.random() * 2 - 1) - lp) * dark * Math.exp(-t * 0.8); d[i] = t < start ? 0 : lp * Math.exp(-t * 6.9 / len) * (zone === 'forest' ? 0.7 + 0.3 * Math.sin(t * 90) : 1); }
        for (const [t, a] of slaps) { const o = Math.floor((t + Math.random() * 0.003) * sr); for (let i = 0; i < 90; i++) d[o + i] += a * (Math.random() * 2 - 1) * Math.exp(-i / 24) * (dark + 0.3); }
      }, 2);
      const g = this.gain(0, this.shell); this.send.connect(c).connect(g); this.echo[zone] = g.gain;
    }

    // --- engines
    const outputs = 1 + (this.lite ? 3 : RIVALS), src = `const EngineSynth = ${EngineSynth.toString()};
class P extends AudioWorkletProcessor {
  constructor(o) { super(); this.e = Array.from({ length: o.numberOfOutputs }, (_, i) => new EngineSynth(sampleRate, i === 0)); this.port.onmessage = m => m.data.forEach((d, i) => { if (this.e[i]) { const b = this.e[i].to.blow; Object.assign(this.e[i].to, d); this.e[i].to.blow = Math.max(b, d.blow || 0); } }); }
  process(_, out) { for (let i = 0; i < out.length; i++) this.e[i].render(out[i][0], out[i][1], out[i][0].length); return true; }
}
registerProcessor('race-engines', P);`;
    this.msg = Array.from({ length: outputs }, () => ({ rpm: 900, load: 0, boost: 0, cut: 0, on: 0, pops: 0, blow: 0 }));
    this.voices = [];
    const split = ctx.createChannelSplitter(2);
    try {
      const url = URL.createObjectURL(new Blob([src], { type: 'application/javascript' }));
      await ctx.audioWorklet.addModule(url); URL.revokeObjectURL(url);
      this.node = new AudioWorkletNode(ctx, 'race-engines', { numberOfInputs: 0, numberOfOutputs: outputs, outputChannelCount: Array.from({ length: outputs }, (_, i) => i ? 1 : 2), processorOptions: {} });
      this.post = () => this.node.port.postMessage(this.msg);
      this.node.connect(split, 0);
    } catch {
      // no worklet (an insecure page): the player's engine only, on the main thread
      const e = new EngineSynth(sr, true); this.node = ctx.createScriptProcessor(1024, 0, 2);
      this.node.onaudioprocess = ev => e.render(ev.outputBuffer.getChannelData(0), ev.outputBuffer.getChannelData(1), ev.outputBuffer.length);
      this.post = () => { const b = e.to.blow; Object.assign(e.to, this.msg[0]); e.to.blow = Math.max(b, this.msg[0].blow); };
      this.node.connect(split); this.msg.length = 1;
    }
    this.exhaust = this.voice(null); split.connect(this.exhaust.input, 0);
    this.intake = this.gain(0, this.out); split.connect(this.intake, 1);
    this.boomLP = this.filter('lowpass', 320, 0.8); this.boom = this.gain(0, this.out); split.connect(this.boomLP, 0); this.boomLP.connect(this.boom);      // what comes through the bulkhead
    for (let i = 1; i < this.msg.length; i++) this.voices.push(this.voice(i));

    // --- steady noises
    const noise = A.noise, loop = (buffer, rate, chain, to) => { const s = ctx.createBufferSource(); s.buffer = buffer; s.loop = true; s.playbackRate.value = rate; let n = s; for (const f of chain) n = n.connect(f); const g = this.gain(0, to); n.connect(g); s.start(0, Math.random()); return g.gain; };
    this.windF = this.filter('bandpass', 500, 0.5); this.wind = loop(noise, 0.9, [this.windF], this.out);
    this.gustF = this.filter('lowpass', 160, 0.7); this.gust = loop(noise, 0.35, [this.gustF], this.out);
    this.rollF = this.filter('bandpass', 420, 0.6); this.rolling = loop(noise, 0.6, [this.rollF], this.shell);
    const stones = seconds(ctx, 3, (d, sr) => {                 // loose gravel thrown about: many short clicks
      for (let k = 0; k < 2600; k++) { const o = Math.floor(Math.random() * (d.length - 400)), a = Math.random() ** 3 * 0.8 + 0.05, f = 900 + Math.random() * 3800, q = 30 + Math.random() * 90; for (let i = 0; i < 350; i++) d[o + i] += a * Math.sin(i / sr * 6.283 * f) * Math.exp(-i / q); }
    });
    this.gravel = loop(stones, 1, [this.filter('highpass', 300, 0.5)], this.shell);
    this.grass = loop(noise, 0.5, [this.filter('bandpass', 1500, 0.4)], this.shell);
    // a tyre on the limit sings: three narrow bands, unsteady in pitch
    this.squealF = [[780, 26], [1190, 30], [1840, 22]].map(([f, q]) => { const b = this.filter('bandpass', f, q); b.userF = f; return b; });
    this.squeal = this.gain(0, this.shell);
    const scream = ctx.createBufferSource(); scream.buffer = noise; scream.loop = true; this.squealF.forEach((b, i) => { scream.connect(b); const g = this.gain([9, 6, 3][i], this.squeal); b.connect(g); }); scream.start();
    this.squeal.connect(this.send);
    const rub = [[1730, 14], [2950, 18], [4300, 12], [520, 4]].map(([f, q]) => this.filter('bandpass', f, q)); this.scrape = this.gain(0, this.shell);
    const file = ctx.createBufferSource(); file.buffer = noise; file.loop = true; file.playbackRate.value = 0.8; for (const b of rub) { file.connect(b); b.connect(this.scrape); } file.start(); this.scrape.connect(this.send);

    // --- places
    const brook = seconds(ctx, 5, (d, sr) => {                  // water: a soft rush and hundreds of drops that ring upwards
      let a = 0, b = 0; for (let i = 0; i < d.length; i++) { a += ((Math.random() * 2 - 1) - a) * 0.12; b += (a - b) * 0.02; d[i] = (a - b) * 0.45; }
      for (let k = 0; k < 900; k++) { const o = Math.floor(Math.random() * (d.length - 2600)), f = 380 + Math.random() ** 2 * 1700, l = 500 + Math.random() * 1500, g = 0.05 + Math.random() * 0.09; let p = 0; for (let i = 0; i < l; i++) { p += 6.283 * f * (1 + 0.35 * i / l) / sr; d[o + i] += g * Math.sin(p) * Math.sin(3.1416 * i / l) ** 2; } }
    });
    this.waterPan = this.pan(this.shell); this.water = loop(brook, 1, [], this.waterPan);
    this.leaves = loop(noise, 0.45, [this.filter('bandpass', 2600, 0.5)], this.shell);       // wind in the trees
    const at = ([s, right, up, reach]) => { const p = this.course.at(s, {}), x = p.x - p.tz * right, z = p.z + p.tx * right; return { x, y: p.y + up, z, reach: reach || 85 }; };
    this.spots = { bells: PLACES.bells.map(at), water: PLACES.water.map(at) };
    this.ready = true;
  }

  gain(v, to) { const g = this.ctx.createGain(); g.gain.value = v; if (to) g.connect(to); return g; }
  filter(type, f, q) { const b = this.ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; return b; }
  pan(to) { const p = this.ctx.createStereoPanner ? this.ctx.createStereoPanner() : this.ctx.createGain(); p.connect(to); return p; }
  // an engine out in the open: distance dulls it, the surroundings answer
  voice(output) {
    const input = this.filter('lowpass', 16000, 0.4), level = this.gain(0), pan = this.pan(this.world), wet = this.gain(0.5, this.send);
    input.connect(level); level.connect(pan); level.connect(wet);
    if (output !== null) this.node.connect(input, output);
    return { input, level, pan };
  }
  set(param, v, t = 0.05) { param.setTargetAtTime(v, this.ctx.currentTime, t); }

  // direction and distance of a point for this camera; Doppler from how fast the distance changes
  hear(r, x, y, z, cam, dt) {
    const e = cam.matrixWorld.elements, dx = x - e[12], dy = y - e[13], dz = z - e[14], d = Math.hypot(dx, dy, dz) || 1e-3, v = r.was < 0 || dt <= 0 ? 0 : (d - r.was) / dt;
    r.was = d; r.d = d; r.pan = clamp((dx * e[0] + dy * e[1] + dz * e[2]) / d, -1, 1) * Math.min(1, d / 5) * 0.85;
    r.doppler += ((Math.abs(v) > 110 ? 1 : C / (C + clamp(v, -90, 90))) - r.doppler) * Math.min(1, dt * 12);
    return r;
  }

  leave() {
    if (!this.ready || this.muted) return;
    this.muted = true; this.out.gain.cancelScheduledValues(0); this.out.gain.value = 0;
    for (const m of this.msg) m.on = 0;
    this.post(); this.audio.engineOut.connect(this.audio.cabinLP);
  }

  update(game, view, dt, paused = false) {
    const A = this.audio;
    if (!A.ctx || !A.enabled) return;
    if (!this.ready) { this.building ||= this.build().catch(e => { console.warn('Race sound:', e); }); return; }
    if (this.muted) { this.muted = false; A.engineOut.disconnect(); }          // the show car's engine is silent meanwhile
    this.set(this.out.gain, paused ? 0 : 1.15, 0.06);
    if (paused) return;
    this.tell(game);
    const cam = view.camera, me = game.player, q = me.pose, inside = view.inside ? 1 : 0, v = Math.abs(me.speed), own = this.hear(this.rel[0], q.x, q.y + 0.4, q.z, cam, dt), away = step01(9, 26, own.d), near = 1 - away;

    // --- engines
    const m = this.msg[0], thr = me.throttle ?? 0, boost = me.boost ?? 0, lift = this.throttle > 0.5 && thr < 0.25;
    m.on = 1; m.rpm = me.rpm * own.doppler; m.load = Math.max(0.04, thr); m.cut = me.shifting || me.limiter ? 1 : 0; m.boost = boost;
    m.pops = thr < 0.1 && me.rpm > 2900 ? step01(2900, 5200, me.rpm) * (1 - inside * 0.5) : 0;
    m.blow = (lift || (me.shifting && !this.shifting && thr > 0.5)) && this.boost > 0.3 ? this.boost * (lift ? 1 : 0.45) : 0;
    if (me.shifting && !this.shifting) this.knock(0.10 + 0.05 * inside, 85, 0.09);
    this.shifting = me.shifting; if (Math.abs(thr - this.throttle) > 0.02 || !thr) this.throttle += (thr - this.throttle) * Math.min(1, dt * 14); this.boost = Math.max(boost, this.boost - dt * 1.5);
    // behind the car the exhaust leads, in the seat the bulkhead and the air intake, on the bonnet the intake
    const front = view.view === 'bonnet' || view.view === 'bumper';
    this.set(this.exhaust.level.gain, (inside ? 0.24 : front ? 0.30 : 0.64) / (1 + Math.max(0, own.d - 5) / 9)); this.set(this.exhaust.input.frequency, clamp(16000 / (1 + own.d / 60), 900, 16000));
    this.exhaust.pan.pan && this.set(this.exhaust.pan.pan, away * own.pan);
    this.set(this.intake.gain, (inside ? 0.40 : front ? 0.80 : 0.52) * near); this.set(this.boom.gain, (inside ? 0.50 : front ? 0.26 : 0) * near);
    this.set(this.shell.frequency, inside ? 1500 : 17000, 0.03);
    for (let i = 0; i < this.voices.length; i++) {
      const o = this.voices[i], car = game.cars[i + 1], w = this.msg[i + 1];
      if (!car) { w.on = 0; this.set(o.level.gain, 0); continue; }
      const p = car.pose, r = this.hear(this.rel[i + 1], p.x, p.y + 0.4, p.z, cam, dt), far = r.d > 260;
      w.on = far ? 0 : 1; w.rpm = car.rpm * r.doppler * (0.985 + i * 0.008); w.load = Math.max(0.05, car.throttle ?? 0.6); w.cut = car.shifting ? 1 : 0; w.pops = 0;
      this.set(o.level.gain, far ? 0 : 0.95 / (1 + r.d / 8) * step01(260, 160, r.d)); this.set(o.input.frequency, clamp(15000 / (1 + r.d / 45), 700, 15000)); o.pan.pan && this.set(o.pan.pan, r.pan);
    }
    this.post(); m.blow = 0;

    // --- air and road
    const fast = v / 55, out = (1 - inside * 0.45) * near;
    this.set(this.wind, fast * fast * 0.95 * out, 0.12); this.set(this.windF.frequency, 380 + 620 * fast, 0.12); this.set(this.gust, fast * fast * (1.3 + inside * 0.3) * near, 0.12);
    let road = 0, verge = 0, meadow = 0, sing = 0;
    for (let k = 0; k < 4; k++) {
      const w = me.wheels[k]; if (w.air) continue;
      if (w.kind === 'road') { road += 0.25; sing = Math.max(sing, w.slip); } else if (w.kind === 'verge') verge += 0.25; else meadow += 0.25;
      // drains, kerbs and landings
      const hit = Math.abs((w.travel || 0) - this.travel[k]) / Math.max(dt, 0.004); this.travel[k] = w.travel || 0;
      if (hit > 1.3 && this.quietKnock <= 0) { this.knock(clamp((hit - 1.0) * 0.12, 0.05, 0.4) * near, 62 + k * 6, 0.12); this.quietKnock = 0.09; }
    }
    this.quietKnock -= dt;
    this.set(this.rolling, road * step01(1, 30, v) * 0.52 * near, 0.08); this.set(this.rollF.frequency, 240 + v * 11, 0.1);
    this.set(this.gravel, (verge + meadow * 0.12) * step01(1.5, 14, v) * 1.8 * near); this.set(this.grass, meadow * step01(1.5, 16, v) * 0.75 * near);
    const s = step01(0.52, 0.95, sing) * step01(2, 7, v), wob = performance.now() / 1000;
    this.set(this.squeal.gain, s * 0.70 * (0.45 + 0.55 * near), 0.035);
    if (s > 0) for (const b of this.squealF) this.set(b.frequency, b.userF * (0.88 + 0.16 * s + 0.035 * Math.sin(wob * 23) + 0.02 * Math.sin(wob * 51 + b.userF)) * own.doppler, 0.02);
    this.set(this.scrape.gain, (me.scrape || 0) * step01(1, 14, v) * 1.6 * near, 0.03);

    // --- surroundings
    const zone = this.course.at(view.s, this.at).zone, E = this.echo, slow = 1 - step01(4, 26, v);
    if (E.forest) this.set(E.forest, zone === FOREST ? 1.0 : 0.08, 0.5); if (E.village) this.set(E.village, zone === VILLAGE ? 1.1 : zone === VIADUCT ? 0.18 : 0, 0.4); if (E.open) this.set(E.open, zone === MOUNTAIN || zone === VIADUCT ? 0.42 : 0.07, 0.6);
    this.set(this.leaves, (zone === FOREST ? 0.10 : 0.045) * (0.35 + 0.65 * slow) * (1 + 0.5 * Math.sin(wob * 0.7) * Math.sin(wob * 0.23)), 0.4);
    const w = this.near(this.spots.water, cam); this.set(this.water, w ? 1.0 * w.k * (0.25 + 0.75 * slow) : 0, 0.2); if (w && this.waterPan.pan) this.set(this.waterPan.pan, w.pan, 0.1);
    if ((this.bell -= dt) < 0) { this.bell = 0.12 + Math.random() ** 2 * 1.7; const b = this.near(this.spots.bells, cam); if (b) this.cowbell(b.k * (0.3 + 0.7 * slow), b.pan); }
    if ((this.bird -= dt) < 0) { this.bird = 1 + Math.random() * 5; if (zone !== VILLAGE && slow > 0.3) this.chirp(0.07 * slow); }
  }
  near(list, cam) {
    const e = cam.matrixWorld.elements; let best = null, k = 0;
    for (const p of list) { const d = Math.hypot(p.x - e[12], p.y - e[13], p.z - e[14]), a = (1 - step01(p.reach * 0.3, p.reach * 2.2, d)); if (a > k) { k = a; best = p; best.k = a; best.pan = clamp(((p.x - e[12]) * e[0] + (p.z - e[14]) * e[2]) / d, -0.9, 0.9); } }
    return best;
  }

  // --- single events
  tell(game) {
    for (const e of game.events) {
      if (e.type === 'light') this.tone([523], 0.24, 0.20);
      else if (e.type === 'go') this.tone([1046], 0.62, 0.22);
      else if (e.type === 'lap' && !e.last) this.tone(e.best ? [784, 988, 1175] : [784], 0.16, 0.10, 0.085);
      else if (e.type === 'lap') this.tone([784, 784], 0.12, 0.11, 0.16);
      else if (e.type === 'finish') this.tone([523, 659, 784, 1046], 0.34, 0.13, 0.12);
      else if (e.type === 'impact') this.crash(e.strength, !!e.car);
    }
  }
  // short notes one after the other
  tone(notes, length, level, gap = 0) {
    const c = this.ctx; let t = c.currentTime + 0.005;
    for (const f of notes) {
      const g = this.gain(0, this.out), o = c.createOscillator(), h = c.createOscillator(), hg = this.gain(0.18, g);
      o.frequency.value = f; h.frequency.value = f * 2; h.type = 'triangle'; o.connect(g); h.connect(hg);
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(level, t + 0.006); g.gain.setValueAtTime(level, t + length * 0.7); g.gain.exponentialRampToValueAtTime(0.0001, t + length);
      o.start(t); h.start(t); o.stop(t + length + 0.02); h.stop(t + length + 0.02); t += gap;
    }
  }
  knock(level, f, dur) {
    const c = this.ctx, t = c.currentTime, o = c.createOscillator(), g = this.gain(0, this.shell);
    o.frequency.setValueAtTime(f * 1.7, t); o.frequency.exponentialRampToValueAtTime(f * 0.75, t + dur); g.gain.setValueAtTime(level, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur * 1.4);
    o.connect(g); o.start(t); o.stop(t + dur * 1.5); this.burst(level * 0.5, 700, 0.8, dur * 0.5);
  }
  burst(level, f, q, dur, late = 0) {
    const c = this.ctx, t = c.currentTime + late, n = c.createBufferSource(), b = this.filter('bandpass', f, q), g = this.gain(0, this.shell);
    n.buffer = this.audio.noise; g.gain.setValueAtTime(level, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur); n.connect(b).connect(g); g.connect(this.send); n.start(t, Math.random()); n.stop(t + dur + 0.02);
  }
  // sheet metal: a thud, the crunch, and panels that ring for a moment
  crash(k, metal) {
    this.knock(0.35 + 0.6 * k, 58, 0.22 + 0.15 * k); this.burst(0.5 * k + 0.12, 1500, 0.5, 0.12 + 0.2 * k); this.burst(0.35 * k, 480, 0.7, 0.3);
    for (const f of [337, 611, 947, 1490, 2230]) this.burst((metal ? 2.2 : 1.4) * (0.15 + k) * (0.5 + Math.random() * 0.5), f * (0.94 + Math.random() * 0.12), 38, 0.18 + 0.4 * k, Math.random() * 0.02);
    if (k > 0.35) for (let i = 0; i < 5; i++) this.burst(0.25 * k, 2600 + Math.random() * 3200, 5, 0.04, 0.12 + Math.random() * 0.5);
  }
  // hammered sheet-iron bell of a cow somewhere on the meadow
  cowbell(level, side) {
    const c = this.ctx, t = c.currentTime + 0.01, base = [410, 462, 528, 590][Math.floor(Math.random() * 4)], pan = this.pan(this.world); if (pan.pan) pan.pan.value = side;
    const g = this.gain(0.12 * level * (0.4 + Math.random() * 0.6), pan); g.connect(this.send);
    for (const [r, a, d] of [[1, 1, 0.55], [1.52, 0.75, 0.42], [2.48, 0.55, 0.26], [3.61, 0.35, 0.15], [5.2, 0.2, 0.07]]) {
      const o = c.createOscillator(), e = this.gain(0, g); o.frequency.value = base * r; e.gain.setValueAtTime(a, t); e.gain.exponentialRampToValueAtTime(0.0002, t + d); o.connect(e); o.start(t); o.stop(t + d + 0.02);
    }
    setTimeout(() => pan.disconnect(), 1200);
  }
  chirp(level) {
    const c = this.ctx, pan = this.pan(this.world), n = 2 + Math.floor(Math.random() * 5), f = 2900 + Math.random() * 1900; let t = c.currentTime + 0.02; if (pan.pan) pan.pan.value = Math.random() * 1.6 - 0.8;
    const o = c.createOscillator(), g = this.gain(0, pan); o.connect(g); g.connect(this.send); o.start(t);
    for (let i = 0; i < n; i++) { const l = 0.05 + Math.random() * 0.07; o.frequency.setValueAtTime(f * (1 + 0.12 * Math.random()), t); o.frequency.exponentialRampToValueAtTime(f * (0.78 + 0.4 * Math.random()), t + l); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(level * (0.5 + Math.random() * 0.5), t + l * 0.3); g.gain.linearRampToValueAtTime(0, t + l); t += l + 0.03 + Math.random() * 0.07; }
    o.stop(t + 0.05); setTimeout(() => pan.disconnect(), 2500);
  }
}
