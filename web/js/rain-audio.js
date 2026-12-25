// The sound of rain (levels come from rain.js): drops drumming on the roof, ticking on the glass,
// the hiss of the open ground outside, the squeegees and the washer pump. Synthesised, no samples.
export class RainAudio {
  constructor(ctx, noise, out) { Object.assign(this, { ctx, noise, out, flips: 0 }); }

  // made when the first drop falls or the blades first move: the loops take a moment to compute
  build() {
    const { ctx, noise, out } = this;
    const loop = (buffer, rate, ...chain) => {
      const s = ctx.createBufferSource(), g = ctx.createGain(); s.buffer = buffer; s.loop = true; s.playbackRate.value = rate; g.gain.value = 0;
      chain.concat(g, out).reduce((a, b) => { a.connect(b); return b; }, s); s.start(0, Math.random()); return g;
    };
    const filter = (type, f, q = 0.7) => { const b = ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; return b; };
    // Each drop on thin steel is a short, damped knock; thousands of them at random times and
    // strengths make the drumming. Two loops of different length never line up.
    const drops = (sec, perSec, f0, f1, decay) => {
      const sr = ctx.sampleRate, b = ctx.createBuffer(1, Math.floor(sec * sr), sr), d = b.getChannelData(0), n = d.length;
      for (let k = 0; k < sec * perSec; k++) {
        const at = Math.floor(Math.random() * n), f = (f0 + (f1 - f0) * Math.random() ** 2) * 2 * Math.PI / sr, a = 0.05 + 0.6 * Math.random() ** 5, fall = Math.exp(-1 / (sr * decay * (0.5 + Math.random())));
        for (let i = 0, e = a; e > a * 0.01; i++, e *= fall) d[(at + i) % n] += Math.sin(f * i) * e;
      }
      return b;
    };
    this.roofTone = filter('lowpass', 1500);
    this.roof = loop(drops(3.1, 520, 170, 900, 0.010), 1, this.roofTone);
    this.glass = loop(drops(2.3, 260, 1400, 4200, 0.0022), 1, filter('highpass', 900));
    this.air = filter('lowpass', 7000);
    this.ambient = loop(noise, 0.9, filter('highpass', 700, 0.4), this.air);
    // rubber on glass: a band of noise that rises with the blade's speed, squeaky when dry
    this.wipeTone = filter('bandpass', 1200, 1.1);
    this.wipe = loop(noise, 0.8, this.wipeTone);
    this.squeal = ctx.createOscillator(); this.squeal.type = 'triangle'; this.squeal.frequency.value = 620;
    this.squealGain = ctx.createGain(); this.squealGain.gain.value = 0; this.squeal.connect(this.squealGain).connect(out); this.squeal.start();
    // washer pump: small whining motor, and the jets hitting the glass
    this.pump = ctx.createOscillator(); this.pump.type = 'sawtooth'; this.pump.frequency.value = 190;
    this.pumpGain = ctx.createGain(); this.pumpGain.gain.value = 0; this.pump.connect(filter('bandpass', 760, 1.4)).connect(this.pumpGain).connect(out); this.pump.start();
    this.jet = loop(noise, 1.1, filter('bandpass', 4200, 0.8));
  }

  // l: levels from rain.js; inside: listening from a seat; closed: 1 with both doors shut
  update(l, inside, closed) {
    if (!l || (!this.roof && !(l.roof || l.sweep || l.pump))) return;
    if (!this.roof) this.build();
    const t = this.ctx.currentTime, set = (p, v, k = 0.08) => p.setTargetAtTime(v, t, k), shut = inside ? closed : 0;
    set(this.roof.gain, l.roof * (inside ? 0.30 : 0.08), 0.3);
    set(this.roofTone.frequency, inside ? 1500 : 3200);
    set(this.glass.gain, l.glass * (inside ? 0.20 : 0.09), 0.3);
    set(this.ambient.gain, l.ambient * (0.105 - 0.075 * shut), 0.3);
    set(this.air.frequency, 7000 - 5600 * shut, 0.2);
    // the blades: louder and lower on wet glass, a thin squeal on a dry one
    const v = Math.min(1.2, l.sweep), near = inside ? 1 : 0.4;
    set(this.wipe.gain, v * near * (0.030 + 0.045 * l.wet), 0.03);
    set(this.wipeTone.frequency, 420 + 1100 * v, 0.03);
    set(this.squealGain.gain, v * near * 0.010 * (1 - l.wet), 0.04);
    set(this.squeal.frequency, 480 + 260 * v, 0.05);
    set(this.pumpGain.gain, l.pump * (inside ? 0.05 : 0.07), 0.03);
    set(this.pump.frequency, 150 + 70 * l.pump, 0.06);
    set(this.jet.gain, l.pump * near * 0.05, 0.05);
    if (l.flips !== this.flips) { this.flips = l.flips; this.flop(near); }
  }

  // the rubber lip turning over at each end of the stroke
  flop(level) {
    const c = this.ctx, t = c.currentTime, s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
    s.buffer = this.noise; f.type = 'lowpass'; f.frequency.value = 340; g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.16 * level, t + 0.008); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.09);
    s.connect(f).connect(g).connect(this.out); s.start(t, Math.random()); s.stop(t + 0.1);
  }
}
