// Rain levels, blade speed and reversal counts come from the glass simulation.
import { filter, gain, loop, pan, target } from './foley.js';

// Splashes are noisy, with a much quieter resonance in the panel. A different pan
// per drop, with the tail wrapped to the start, keeps the loop seamless.
function drops(ctx, seconds, density, low, high, decay) {
  const sr = ctx.sampleRate, b = ctx.createBuffer(2, Math.floor(seconds * sr), sr);
  const l = b.getChannelData(0), r = b.getChannelData(1);
  for (let k = 0; k < seconds * density; k++) {
    const at = Math.floor(Math.random() * b.length), side = Math.random() * 1.4 - 0.7;
    const w = (low + (high - low) * Math.random() ** 2) * 2 * Math.PI / sr;
    const volume = 0.065 + 0.72 * Math.random() ** 5;
    const fall = Math.exp(-1 / (sr * decay * (0.5 + Math.random())));
    let splash = 0;
    for (let i = 0, e = 1; e > 0.008; i++, e *= fall) {
      const knock = Math.sin(i * w) + 0.42 * Math.sin(i * w * 1.68);
      const noise = Math.random() * 2 - 1;
      splash += (noise - splash) * 0.3;
      const sample = volume * e * (0.09 * knock + splash * 0.95 + e * noise * 0.53);
      const j = (at + i) % b.length;
      l[j] += sample * (1 - side); r[j] += sample * (1 + side);
    }
  }
  return b;
}

export class RainAudio {
  constructor(ctx, noise, out) { Object.assign(this, { ctx, noise, out, flips: 0 }); }

  build() {
    const { ctx, noise, out } = this;
    this.roofTone = filter(ctx, 'lowpass', 1500);
    this.roof = loop(ctx, drops(ctx, 4.7, 350, 145, 390, 0.007), out, 1, this.roofTone);
    this.glass = loop(ctx, drops(ctx, 3.3, 630, 1170, 4140, 0.0025), out, 1, filter(ctx, 'highpass', 920));
    this.drips = loop(ctx, drops(ctx, 6.7, 18, 370, 1680, 0.006), out, 1);
    this.ambient = [-0.82, 0.82].map(side => {
      const air = filter(ctx, 'lowpass', 7000);
      const rush = loop(ctx, noise, pan(ctx, out, side), 0.89, filter(ctx, 'highpass', 660, 0.4), air);
      return { rush, air };
    });
    this.wipeTone = filter(ctx, 'bandpass', 1200, 1.1);
    this.wipe = loop(ctx, noise, out, 0.8, this.wipeTone);
    this.lip = filter(ctx, 'bandpass', 710, 18);
    this.judder = loop(ctx, noise, out, 0.63, this.lip);
    const motor = hz => {
      const osc = ctx.createOscillator(), g = gain(ctx, 0, out);
      osc.type = 'triangle'; osc.frequency.value = hz; osc.connect(g); osc.start();
      return { level: g.gain, freq: osc.frequency };
    };
    this.drive = motor(106); this.pump = motor(323);
    this.jet = loop(ctx, noise, out, 1.1, filter(ctx, 'bandpass', 4200, 0.8));
  }

  update(l, inside, closed, distance, speed) {
    if (!l || (!this.roof && !(l.roof || l.sweep || l.pump))) return;
    if (!this.roof) this.build();
    const t = this.ctx.currentTime, shut = inside ? closed : 0;
    const v = Math.min(1.2, l.sweep), near = inside ? 1 : 0.4 * distance;
    const rush = Math.min(1, Math.abs(speed) / 42);
    target(this.roof.level, l.roof * (inside ? 0.22 : 0.09 * distance), t, 0.3);
    target(this.roofTone.frequency, inside ? 1420 : 3600, t);
    target(this.glass.level, l.glass * (inside ? 0.14 : 0.095 * distance) * (1 + rush), t, 0.2);
    target(this.glass.rate, 0.93 + 0.24 * rush, t, 0.2);
    target(this.drips.level, Math.sqrt(l.roof) * 0.22 * distance, t, 0.55);
    this.ambient.forEach(({ air, rush }, i) => {
      target(rush.level, l.ambient * (0.092 - 0.028 * shut) * (1 + 0.17 * Math.sin(t * 1.78 + i)), t, 0.22);
      target(air.frequency, 9100 - 7200 * shut, t, 0.15);
    });
    target(this.drive.level, near * Math.min(1, 4 * v) * 0.016, t, 0.065);
    target(this.drive.freq, 83 + 32 * v, t, 0.08);
    target(this.wipe.level, v * near * (0.046 + 0.062 * l.wet), t, 0.026);
    target(this.wipeTone.frequency, 390 + 1200 * v, t, 0.03);
    target(this.judder.level, v * near * 0.24 * (1 - l.wet) * (0.7 + 0.3 * Math.sin(t * 85)), t, 0.018);
    target(this.lip.frequency, 370 + 495 * v + Math.sin(t * 63) * 79, t, 0.019);
    target(this.pump.level, l.pump * near * 0.047, t, 0.035);
    target(this.pump.freq, 187 + 184 * l.pump, t, 0.067);
    target(this.jet.level, l.pump * near * 0.088, t, 0.048);
    if (l.flips !== this.flips) { this.flips = l.flips; this.flop(near); }
  }

  flop(level) {
    const c = this.ctx, t = c.currentTime, s = c.createBufferSource(), g = gain(c, 0, this.out);
    s.buffer = this.noise;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.35 * level, t + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.082);
    s.connect(filter(c, 'lowpass', 460)).connect(g); s.start(t, Math.random()); s.stop(t + 0.09);
  }
}
