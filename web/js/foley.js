// Continuous controls only. One-shots schedule their complete envelopes separately.
// Each new destination replaces the old glide, including any updates from earlier
// physics steps in the same audio block. Keep no history for the duration of a lap.
const targets = new WeakMap();
// A zero gain alone leaves the upstream filters and effects running. Connect
// these layers on demand and disconnect after the fade, using the audio clock.
export function gate(ctx, ...outputs) {
  const node = gain(ctx, 0);
  targets.set(node.gain, { node, outputs, value: 0, connected: false });
  return node;
}

export function target(param, value, time, lag = 0.045) {
  value = Math.fround(value);
  let state = targets.get(param);
  if (!state) { state = {}; targets.set(param, state); }
  if (state.node) {
    if (value && !state.connected) {
      for (const out of state.outputs) state.node.connect(out);
      state.connected = true;
    } else if (!value && state.connected) {
      if (state.value) state.until = time + 7 * lag;
      if (!lag || time >= state.until) {
        for (const out of state.outputs) state.node.disconnect(out);
        state.connected = false;
      }
    }
  }
  if (lag && state.value === value) return;
  param.cancelScheduledValues(0);
  if (lag) param.setTargetAtTime(value, time, lag);
  else param.value = value;
  state.value = value;
}
export const jitter = amount => 1 + (Math.random() * 2 - 1) * amount;

export function filter(ctx, type, hz, q = 0.7) {
  const b = ctx.createBiquadFilter();
  b.type = type; b.frequency.value = hz; b.Q.value = q;
  // Filter controls change over tens of milliseconds. Recompute coefficients
  // once per audio block while keeping gain envelopes sample-accurate.
  b.frequency.automationRate = b.Q.automationRate = 'k-rate';
  return b;
}

export function gain(ctx, value, out) {
  const g = ctx.createGain(); g.gain.value = value;
  if (out) g.connect(out);
  return g;
}

export function pan(ctx, out, side = 0) {
  if (!ctx.createStereoPanner) return gain(ctx, 1, out);
  const p = ctx.createStereoPanner(); p.pan.value = side; p.connect(out); return p;
}

export function loop(ctx, buffer, out, rate, ...chain) {
  const s = ctx.createBufferSource(), level = gate(ctx, out);
  s.buffer = buffer; s.loop = true; s.playbackRate.value = rate;
  chain.reduce((a, b) => a.connect(b), s).connect(level);
  s.start(0, Math.random() * buffer.duration);
  return { level: level.gain, rate: s.playbackRate };
}

// Damped modes of a struck object plus a short broadband attack. Render into
// one reusable sample per object so even a multi-car pileup needs few nodes.
const BODIES = {
  chassis: [0.42, 0.12, 49, 74, 103, 167],
  shell: [0.26, 0.24, 66, 104, 173, 307, 516],
  door: [0.22, 0.34, 88, 132, 246, 385, 722],
  hood: [0.36, 0.22, 124, 223, 291, 475, 618],
  lid: [0.18, 0.42, 156, 262, 452, 795, 1086],
  latch: [0.079, 0.62, 362, 883, 1520, 2300, 3197],
  lever: [0.11, 0.31, 152, 279, 468, 736],
  switch: [0.034, 0.72, 935, 1730, 2722, 4050],
  metal: [0.46, 0.49, 117, 271, 424, 691, 1165, 1510, 2317, 3189],
  car: [0.31, 0.56, 117, 266, 386, 567, 833, 1520],
  wood: [0.15, 0.38, 174, 337, 703, 1382],
  stone: [0.11, 0.68, 109, 245, 381, 508],
  earth: [0.09, 0.24, 59, 91, 148],
  straw: [0.085, 0.46, 75, 120, 213],
  hedge: [0.12, 0.53, 185, 348, 807, 1298],
};

export class Foley {
  constructor(ctx, noise) {
    this.ctx = ctx; this.noise = noise; this.samples = {}; this.buffers = new Map();
  }

  sample(name) {
    if (this.samples[name]) return this.samples[name];
    if (!BODIES[name]) name = 'switch';
    if (this.buffers.has(name)) return this.buffers.get(name);
    const [dur, edge, ...modes] = BODIES[name], sr = this.ctx.sampleRate;
    const buffer = this.ctx.createBuffer(1, Math.ceil(dur * sr), sr), d = buffer.getChannelData(0);
    for (let k = 0; k < modes.length; k++) {
      const w = 2 * Math.PI * modes[k] / sr, fall = Math.exp(-(7 + k) / d.length);
      let a = 0.44 / (1 + k * 0.5);
      for (let i = 0; i < d.length; i++, a *= fall) d[i] += a * Math.sin(w * i);
    }
    const decay = Math.exp(-1 / (sr * Math.min(0.012, dur / 12)));
    for (let i = 0, a = edge; i < d.length; i++, a *= decay) d[i] += a * (Math.random() * 2 - 1);
    this.buffers.set(name, buffer);
    return buffer;
  }

  hit(out, name, volume, rate = 1, delay = 0) {
    const s = this.ctx.createBufferSource();
    s.buffer = this.sample(name); s.playbackRate.value = rate * jitter(0.05);
    s.connect(gain(this.ctx, volume * jitter(0.08), out));
    s.start(this.ctx.currentTime + delay);
  }

  burst(out, volume, hz, q, duration, delay = 0) {
    const c = this.ctx, t = c.currentTime + delay;
    const s = c.createBufferSource(), f = filter(c, 'bandpass', hz * jitter(0.07), q), g = gain(c, 0, out);
    s.buffer = this.noise; s.connect(f).connect(g);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(volume, t + 0.002);
    g.gain.exponentialRampToValueAtTime(0.00001, t + duration);
    s.start(t, Math.random()); s.stop(t + duration);
  }

  bird(out, level, send, side = Math.random() * 1.8 - 0.9, species) {
    if (!this.samples.blackbird0) return;
    const voice = pan(this.ctx, out, side);
    if (send) voice.connect(send);
    const birds = ['blackbird', 'robin', 'chaffinch', 'greattit'];
    const name = species ?? birds[Math.floor(Math.random() * birds.length)];
    const phrase = name + (this.lastBird === name + '0' ? 1 : this.lastBird === name + '1' ? 0 : Math.round(Math.random()));
    this.hit(voice, phrase, name === 'greattit' ? level * 0.62 : level, jitter(0.055));
    this.lastBird = phrase;
  }

  gear(out, volume, gear) {
    const pitch = gear === 'R' ? 0.82 : gear === 'N' ? 1.22 : 1;
    if (this.samples.shift) {
      this.hit(out, gear === 'R' || gear === '2' || gear === '4' ? 'select' : 'shift', volume, pitch);
      this.hit(out, 'lever', volume * 0.38, pitch * 0.74, 0.065);
      return;
    }
    this.burst(out, volume * 0.36, 750, 0.6, 0.14);
    this.hit(out, 'lever', volume, pitch, 0.012);
    this.hit(out, 'latch', volume * 0.38, pitch * 0.74, 0.035);
    this.hit(out, 'lever', volume * 0.46, pitch * 0.82, 0.064);
  }
}
