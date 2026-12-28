// Runs in the worklet. A cylinder's exhaust pulse is a pressure curve over crank angle; three cylinders 240
// degrees apart share a manifold, whose pipe answers with an echo. The two banks are 150 degrees apart: the
// uneven beat of the PRV V6. The cross-flow silencer couples the banks.
export class EngineSynth {
  constructor(sr, full, clips) {
    // All engines in the worklet share one set of samples. Give the
    // opponents independent playheads so two idling cars don't phase-lock.
    this.layers = clips?.map((data, i) => ({
      data, rpm: [700, 1120, 2460, 5300, 190][i],
      at: full ? 0 : Math.random() * data.length, level: 0,
    }));
    this.sr = sr; this.full = full; this.phase = 0; this.rpm = 0; this.load = 0; this.on = 0;
    this.to = { rpm: 0, load: 0, cut: 0, on: 0, crank: 0 };
    this.seed = 987654 + (full ? 0 : Math.random() * 1e6 | 0); this.cyl = [1.03, 0.88, 1.09, 0.89, 1.07, 0.95]; this.jit = [1, 1, 1, 1, 1, 1]; this.last = [0, 0];
    this.table = new Float32Array(257);
    for (let i = 0; i < 256; i++) { const t = i / 256; this.table[i] = (1 - Math.exp(-t * 26)) * Math.exp(-t * 7.5) * 1.55 - 0.16 * Math.exp(-(((t - 0.52) / 0.13) ** 2)); }
    this.line = [new Float32Array(2048), new Float32Array(2048)]; this.w = 0;
    this.len = [Math.round(sr * 0.0063), Math.round(sr * 0.0051)]; this.echo = [0, 0];
    this.a = this.b = this.hp = this.nl = this.nh = this.in1 = this.pop = 0;
    this.crank = this.motor = this.drift = this.wander = this.rocker = this.rush = 0;
    this.flow = this.gear = this.ripple = this.friction = 0;
    this.duct = this.res(205, 2.4); this.baffle = this.res(735, 1.5);
    this.rasp = this.res(1480, 1.6); this.crankcase = this.res(124, 1.75);
    this.r = [this.res(91, 2.2), this.res(176, 2.9), this.res(410, 2.8), this.res(990, 2.1)];
    this.plenum = this.res(315, 3.6); this.cover = this.res(2380, 3);
    this.block = this.res(570, 4); this.starter = this.res(730, 2);
    this.smooth = 1 - Math.exp(-1 / (sr * 0.016));
  }
  rnd() { this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0; return this.seed / 2147483648 - 1; }
  res(f, q) { const w = 2 * Math.PI * f / this.sr, a = Math.sin(w) / (2 * q), n = 1 + a; return { b: a / n, p: -2 * Math.cos(w) / n, q: (1 - a) / n, x1: 0, x2: 0, y1: 0, y2: 0 }; }
  biq(s, x) { const y = s.b * (x - s.x2) - s.p * s.y1 - s.q * s.y2; s.x2 = s.x1; s.x1 = x; s.y2 = s.y1; s.y1 = y; return y; }
  // Keep the crank model underneath the recorded texture. Interpolate the
  // playhead and ramp gains through each block, including cuts and stalls.
  layer(output, n, layer, level, rpm) {
    if (!level && !layer.level) return;
    const data = layer.data, step = Math.min(1.95, Math.max(0.53, rpm / layer.rpm));
    let at = layer.at, amp = layer.level;
    const delta = (level - amp) / n;
    for (let i = 0; i < n; i++) {
      const j = at | 0, next = j + 1 === data.length ? 0 : j + 1;
      amp += delta;
      output[i] += (data[j] + (data[next] - data[j]) * (at - j)) * amp;
      at += step;
      if (at >= data.length) at -= data.length;
    }
    layer.at = at; layer.level = level;
  }

  textures(out, front, n) {
    const rpm = this.rpm;
    // Crossfade adjacent recordings. The strongest component of the idle
    // clip is the second harmonic, the others follow the V6 firing rate.
    const idle = Math.max(0, Math.min(1, (1240 - rpm) / 390));
    const low = Math.max(0, Math.min(1, (1890 - rpm) / 560));
    const high = Math.max(0, Math.min(1, (rpm - 2700) / 1400));
    const level = this.on * (0.32 + this.load * 0.58 + Math.min(1, rpm / 5300) * 0.11);
    this.layer(out, n, this.layers[0], level * Math.sqrt(idle), rpm);
    this.layer(out, n, this.layers[1], level * Math.sqrt(low - idle), rpm);
    this.layer(out, n, this.layers[2], level * Math.sqrt(1 - low - high), rpm);
    this.layer(out, n, this.layers[3], level * Math.sqrt(high), rpm);
    if (front) this.layer(front, n, this.layers[4], 0.68 * this.crank, Math.min(212, rpm));
  }

  // out: exhaust; front (player only): intake, valve train and starter
  render(out, front, n) {
    const T = this.to, sr = this.sr, k = this.smooth, full = this.full;
    if (!T.on && !T.crank && this.on < 0.001 && this.crank < 0.001) {
      this.rpm = 0; out.fill(0); front?.fill(0); return;
    }
    if (!this.rpm) this.rpm = T.rpm;
    if (!full && this.layers) {
      // Distant rivals only need the moving exhaust source. Smooth their
      // controls once per block instead of modelling six more cylinders.
      const glide = 1 - (1 - k) ** n;
      this.rpm += (T.rpm - this.rpm) * glide;
      this.on += (T.on - this.on) * glide;
      this.load += ((T.cut ? 0 : T.load) - this.load) * glide;
      out.fill(0);
      this.textures(out, null, n);
      return;
    }
    const overrun = T.load < 0.04 && T.rpm > 2600 && !T.cut;
    const drop = Math.exp(-1 / (0.008 * sr));
    for (let i = 0; i < n; i++) {
      this.rpm += (T.rpm - this.rpm) * k; this.load += ((T.cut ? 0 : T.load) - this.load) * k * (T.cut ? 4 : 1.2); this.on += (T.on - this.on) * k;
      this.crank += (T.crank - this.crank) * k * 1.8;
      this.drift += (this.wander - this.drift) * k * 0.25;
      const rpm = this.rpm, load = this.load, turn = Math.min(1, rpm / 6000);
      // The flywheel smooths out speed fluctuations as revs rise.
      this.phase += rpm * (1 + this.drift + this.ripple * (0.034 - turn * 0.021)) * 6 / sr; if (this.phase >= 720) this.phase -= 720;
      const noise = this.rnd(); let sum = 0, breath = 0, compression = 0;
      for (let b = 0; b < 2; b++) {
        let q = this.phase - (b ? 150 : 0); if (q < 0) q += 720;
        const c = Math.min(2, q / 240 | 0), f = (q - c * 240) / 240 * 256, j = f | 0, u = f - j, id = c + b * 3;
        // no two combustions are alike, least of all at idle
        if (this.last[b] !== c) {
          this.last[b] = c;
          this.wander = this.rnd() * (0.011 + 0.039 * (1 - turn) * (1 - load));
          this.jit[id] = 1 + this.rnd() * (0.12 + 0.15 * (1 - load) * (1 - turn));
          this.ripple = this.rnd();
          this.rocker = 0.8 + this.rnd() * 0.2;
          if (overrun && this.rnd() > 0.974) this.pop = 0.16 + this.rnd() * 0.06;
        }
        const p = this.table[j] + (this.table[j + 1] - this.table[j]) * u;
        const amp = (0.32 + 0.51 * load) * this.cyl[id] * this.jit[id] * (T.cut ? 0.28 : overrun ? 0.74 : 1);
        // Uneven resistance as the starter turns each cylinder through compression.
        if (this.crank > 0.001) compression += Math.max(0, 1 - Math.abs(f - 46) / 46);
        const L = this.line[b], d = this.len[b], old = L[this.w - d & 2047];
        this.echo[b] += (old - this.echo[b]) * 0.36;
        const x = p * amp * (1 + noise * (0.14 + 0.35 * load)) + (this.pop && b === 0 ? this.pop * noise : 0) - this.echo[b] * 0.44;
        L[this.w] = x; sum += x * (b ? 0.85 : 1) + old * 0.14; breath += p;
      }
      this.w = this.w + 1 & 2047;
      this.pop = this.pop > 1e-6 ? this.pop * drop : 0;
      // silencer: two poles that open with load and speed
      const open = Math.min(0.9, 0.030 + 0.10 * turn + load * (0.05 + 0.22 * turn));
      this.a += (sum - this.a) * open; this.b += (this.a - this.b) * Math.min(1, open * 1.7);
      const R = this.r; let y;
      if (full) y = this.b * 0.75 + this.biq(R[0], sum) * 1.05 + this.biq(R[1], sum) * 0.75 + this.biq(R[2], sum) * (0.10 + 0.34 * load) + this.biq(R[3], sum) * (0.03 + 0.16 * load * turn);
      else y = this.b * 0.95 + this.biq(R[0], sum) * 0.8 + this.biq(R[1], sum) * (0.15 + 0.4 * load);
      this.hp += (y - this.hp) * (155 / sr); y -= this.hp;
      // Air turbulence at the outlets: modulated by the pressure at the
      // silencer, but with resonances fixed by the pipe and baffle lengths.
      this.flow += (noise - this.flow) * (0.09 + turn * 0.17);
      const turbulence = (this.flow + 0.18 * noise) * (0.5 + Math.abs(sum));
      const bark = this.biq(this.duct, turbulence) + 0.64 * this.biq(this.baffle, turbulence);
      y = y * (0.68 + 0.08 * turn) + bark * (0.25 + 0.59 * load);
      if (full) y += this.biq(this.rasp, turbulence) * (0.09 + load * 0.32);
      out[i] = Math.tanh(y * (1 + 0.18 * load)) * this.on * 0.78;
      if (!full) continue;
      // intake: air drawn past the throttle in gulps
      this.nl += (noise - this.nl) * 0.22; this.nh += (this.nl - this.nh) * 0.030;
      const gulp = this.nl - this.nh;
      this.in1 += (gulp * (0.14 + Math.max(0, breath)) - this.in1) * (0.12 + 0.32 * turn);
      this.rocker *= 1 - 720 / sr;
      const valves = this.biq(this.cover, (noise - this.nl) * (0.10 + this.rocker));
      const induction = this.biq(this.plenum, breath * (0.55 + gulp) + gulp * 0.98);
      const block = this.biq(this.block, sum + this.rocker * noise * 0.35);
      // The inlet rush ebbs more slowly than the cut in torque on a gear change.
      this.rush += (load - this.rush) * k * 0.24;
      const air = (induction * 0.78 + this.in1 * 0.97) * this.rush * (0.25 + 0.75 * turn);
      let z = (air + block * 0.57 + valves * (0.21 + 0.26 * turn) + gulp * (0.016 + 0.044 * turn)) * this.on;
      // Timing chains, fan belt and the geared-in starter. Armature
      // acceleration lags the cyclic compression load.
      this.gear += rpm * 7.72 / (60 * sr); this.gear -= Math.floor(this.gear);
      z += Math.sin(this.gear * 2 * Math.PI) * this.on * (0.004 + 0.014 * turn) * (1 + this.nl);
      if (this.crank > 0.001) {
        this.friction += (compression - this.friction) * k;
        const rate = Math.min(250, rpm) / 190;
        this.motor += (132 + rate * (370 - 206 * this.friction) + this.nl * 69) / sr;
        this.motor -= Math.floor(this.motor);
        const phase = this.motor * 2 * Math.PI;
        const mesh = Math.sin(phase) + 0.46 * Math.sin(phase * 2) + 0.31 * Math.sin(phase * 4);
        const grind = this.biq(this.starter, mesh * 0.108 + this.flow * 1.31 + noise * 0.28);
        const rock = this.biq(this.crankcase, breath + this.flow * compression);
        z += this.crank * (grind * (0.45 + compression) + gulp * 0.17 + mesh * 0.025);
        out[i] += rock * this.crank * 0.93;
      }
      front[i] = z;
      if (this.layers) { out[i] *= 0.54; front[i] *= 0.74; }
    }
    if (this.layers) this.textures(out, front, n);
    // Bring the player's idle up about 4 dB. Blend back to the normal
    // mix above idle and leave the starter and other cars alone.
    if (full && this.rpm < 1900) {
      const gain = 1 + 0.55 * Math.max(0, Math.min(1, (this.rpm - 350) / 350, (1900 - this.rpm) / 800));
      for (let i = 0; i < n; i++) { out[i] *= gain; front[i] *= gain; }
    }
  }
}

// One graph for either mode. Exhaust and mechanical sound have separate paths
// into the cabin. Each rival gets a mono channel for its own position and delay.
function render(voices, channels) {
  voices[0].render(channels[0], channels[1], channels[0].length);
  for (let i = 1; i < voices.length; i++) voices[i].render(channels[i + 1], null, channels[0].length);
}

if (typeof AudioWorkletProcessor !== 'undefined') {
  registerProcessor('prv-v6', class extends AudioWorkletProcessor {
    constructor(options) {
      super();
      const { count, clips } = options.processorOptions;
      this.voices = Array.from({ length: count }, (_, i) => new EngineSynth(sampleRate, i === 0, clips));
      this.port.onmessage = ({ data }) => {
        for (let i = 0; i < data.length; i++) this.voices[i].to = data[i];
      };
    }
    process(_, outputs) { render(this.voices, outputs[0]); return true; }
  });
}

export async function createEngines(ctx, rivals = 0, samples = {}) {
  const clips = samples.idle && ['idle', 'low', 'cruise', 'load', 'crank'].map(name => samples[name].getChannelData(0));
  const count = rivals + 1, channels = count + 1;
  const msg = Array.from({ length: count }, () => ({ rpm: 0, load: 0, on: 0, cut: 0, crank: 0 }));
  const split = ctx.createChannelSplitter(channels);
  let node, post;
  try {
    await ctx.audioWorklet.addModule(new URL('./prv.js', import.meta.url));
    node = new AudioWorkletNode(ctx, 'prv-v6', {
      numberOfInputs: 0, outputChannelCount: [channels], processorOptions: { count, clips },
    });
    post = () => node.port.postMessage(msg);
  } catch {
    // HTTP on the LAN: use the same DSP on the main thread.
    const voices = msg.map((state, i) => {
      const v = new EngineSynth(ctx.sampleRate, i === 0, clips);
      v.to = state; return v;
    });
    const data = new Array(channels);
    node = ctx.createScriptProcessor(1024, 0, channels);
    node.onaudioprocess = ({ outputBuffer }) => {
      for (let i = 0; i < channels; i++) data[i] = outputBuffer.getChannelData(i);
      render(voices, data);
    };
    post = () => {};
  }
  node.connect(split);
  return { split, msg, post, node };
}
