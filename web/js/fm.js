// The three in-car compositions. Each band has its own instruments, feel and
// arrangement. The tuner can join a broadcast in progress at any bar.
import { filter, gain, gate, loop, jitter, target } from './foley.js';

export const STATIONS = [
  { mhz: 88.5, bpm: 104, root: 45, chords: [[0, 3, 7], [8, 12, 15], [3, 7, 10], [10, 14, 17]], bass: [0, 0, 12, 0, 0, 12, 0, 7], lead: [12, null, 15, 19, null, 17, 15, null] },
  { mhz: 98.5, bpm: 118, root: 41, chords: [[0, 4, 7], [7, 11, 14], [9, 12, 16], [5, 9, 12]], bass: [0, 12, 0, 12, 0, 12, 0, 12], lead: [19, 16, null, 12, 14, null, 16, null] },
  { mhz: 105.1, bpm: 86, root: 38, chords: [[0, 3, 7, 10], [5, 8, 12, 15], [10, 14, 17, 20], [3, 7, 10, 14]], bass: [0, null, 7, 0, null, 10, 12, null], lead: [null, 22, 19, null, 17, null, 15, 14] },
];

const next = mhz => (STATIONS.find(s => s.mhz > mhz + 0.05) || STATIONS[0]).mhz;
const BAND = 20.2; // 87.9 ... 107.9 in steps of 0.2 MHz

export function tune(r, command, value) {
  if (command === 'volume') { r.volume = Math.max(0, Math.min(1, r.volume + value)); return; }
  if (command === 'power') {
    r.on = !r.on;
    if (r.on && r.played) { r.mhz = next(r.mhz); r.turn += 0.9; }
    if (r.on) r.played = true;
    r.scan = null;
  } else if (command === 'tune') {
    r.scan = null; r.turn += value * 0.3;
    r.mhz = +Math.max(87.9, Math.min(107.9, r.mhz + value * 0.2)).toFixed(1);
    if (!r.on) r.played = false;
  } else if (command === 'scan') {
    const to = next(r.scan?.to ?? r.mhz), distance = to > r.mhz ? to - r.mhz : to - r.mhz + BAND;
    r.on = r.played = true;
    r.scan = { from: r.mhz, to, distance, elapsed: 0, duration: 0.36 + distance * 0.055 };
    r.turn += 0.9;
  }
}

// Advance in simulation time so the knob, VFD, panel and sound agree even
// on a slow frame. A manual detent takes over immediately from auto seek.
export function stepDial(r, dt) {
  const s = r.scan;
  if (!s) return false;
  s.elapsed += dt;
  if (s.elapsed >= s.duration) { r.mhz = s.to; r.scan = null; }
  else {
    const f = s.from + Math.round(5 * s.distance * s.elapsed / s.duration) / 5;
    r.mhz = +(f > 108 ? f - BAND : f).toFixed(1);
  }
  return true;
}

const BANDS = [
  { bass: 'pick', chords: 'organ', lead: 'tine', swing: 0.04, kicks: [0, 3, 5], snare: [2, 6] },
  { bass: 'synth', chords: 'strings', lead: 'reed', swing: 0, kicks: [0, 2, 4, 6], snare: [2, 6] },
  { bass: 'upright', chords: 'tine', lead: 'organ', swing: 0.27, kicks: [0, 5], snare: [4, 7] },
];

export class Radio {
  constructor(ctx, noise, out) {
    this.ctx = ctx; this.noise = noise; this.next = 0;
    this.out = gate(ctx, out);
    const hp = filter(ctx, 'highpass', 86), speaker = filter(ctx, 'peaking', 1350, 0.8);
    speaker.gain.value = 2.8;
    this.lp = filter(ctx, 'lowpass', 6900);
    hp.connect(speaker).connect(this.lp).connect(this.out);
    this.input = hp;
    // Short, diffuse studio reflections behind the instruments. The static
    // originates in the receiver and takes the direct path to the speaker.
    const response = ctx.createBuffer(1, Math.round(ctx.sampleRate * 0.55), ctx.sampleRate);
    const d = response.getChannelData(0);
    for (let i = Math.floor(ctx.sampleRate * 0.023); i < d.length; i++) d[i] = (2 * Math.random() - 1) * Math.exp(-6 * i / d.length);
    this.room = ctx.createConvolver(); this.room.buffer = response;
    this.room.connect(gain(ctx, 0.42, hp));
    this.hiss = loop(ctx, noise, hp, 1.17, filter(ctx, 'highpass', 850, 0.45));
    this.tuner = filter(ctx, 'bandpass', 1500, 3.8);
    this.hash = loop(ctx, noise, hp, 0.84, this.tuner);
    // Relative amplitudes of the harmonics, starting at the fundamental.
    this.waves = {};
    for (const [name, partials] of Object.entries({
      pick: [1, 0.55, 0.24, 0.13, 0.33, 0.16, 0.06, 0.14],
      synth: [1, 0.64, 0.45, 0.22, 0.12, 0.09, 0.06],
      upright: [1, 0.75, 0.22, 0.13, 0.035],
      organ: [1, 0.2, 0.5, 0.24, 0.06, 0.12],
      strings: [1, 0.5, 0.32, 0.25, 0.2, 0.14, 0.13, 0.12, 0.1],
      reed: [1, 0.12, 0.53, 0.08, 0.29, 0.02, 0.14], tine: [1, 0.08, 0.25, 0.02, 0.06],
    })) this.waves[name] = ctx.createPeriodicWave(new Float32Array(partials.length + 1), new Float32Array([0, ...partials]));
  }

  note(type, midi, t, dur, level) {
    const c = this.ctx, f = 440 * 2 ** ((midi - 69) / 12), g = gain(c, 0, this.bus);
    const sustained = ['strings', 'organ', 'reed'].includes(type);
    const attack = type === 'strings' ? 0.085 : sustained ? 0.015 : 0.004;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(level * jitter(0.09), t + attack);
    if (sustained) g.gain.linearRampToValueAtTime(level * 0.72, t + dur * 0.78);
    else g.gain.exponentialRampToValueAtTime(level * 0.19, t + dur * 0.85);
    g.gain.exponentialRampToValueAtTime(0.00001, t + dur + 0.05);
    const o = c.createOscillator(); o.setPeriodicWave(this.waves[type]);
    o.frequency.setValueAtTime(f * (sustained ? 0.98 : 1.029), t);
    o.frequency.exponentialRampToValueAtTime(f, t + (sustained ? 0.048 : 0.016));
    o.connect(g); o.start(t); o.stop(t + dur + 0.06);
    if (type === 'reed' || type === 'organ') {
      const vibrato = c.createOscillator(), depth = gain(c, 0, o.detune);
      vibrato.frequency.value = type === 'reed' ? 5.4 : 6.7;
      depth.gain.setTargetAtTime(type === 'reed' ? 13 : 5, t + 0.076, 0.08);
      vibrato.connect(depth); vibrato.start(t); vibrato.stop(t + dur + 0.06);
    }
    // A struck tine starts bright and loses its high partials before the note dies.
    if (type === 'tine') {
      const m = c.createOscillator(), index = gain(c, 0, o.frequency);
      index.gain.setValueAtTime(f * 1.4, t); index.gain.exponentialRampToValueAtTime(0.01, t + 0.38);
      m.frequency.value = f * 3.01; m.connect(index); m.start(t); m.stop(t + 0.39);
    }
    if (type === 'strings') {
      const second = c.createOscillator(); second.setPeriodicWave(this.waves[type]); second.frequency.value = f * 1.005;
      second.connect(g); second.start(t); second.stop(t + dur + 0.06);
    }
  }

  drum(kind, t, velocity) {
    const c = this.ctx, g = gain(c, 0, this.bus), kick = kind === 'kick', snare = kind === 'snare';
    const d = kick ? 0.24 : snare ? 0.18 : kind === 'open' ? 0.21 : 0.064;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(velocity, t + 0.001);
    g.gain.exponentialRampToValueAtTime(velocity * 0.085, t + d * 0.64);
    g.gain.exponentialRampToValueAtTime(0.00001, t + d);
    const s = c.createBufferSource(); s.buffer = this.noise;
    s.connect(filter(c, kick ? 'lowpass' : 'highpass', kick ? 260 : snare ? 1200 : 4900)).connect(g);
    s.start(t, Math.random()); s.stop(t + d);
    if (kick || snare) {
      const o = c.createOscillator(); o.frequency.setValueAtTime(kick ? 165 : 247, t);
      o.frequency.exponentialRampToValueAtTime(kick ? 52 : 161, t + 0.057);
      o.connect(gain(c, kick ? 1 : 0.5, g)); o.start(t); o.stop(t + d);
    }
  }

  play(station, t, step, beat) {
    const band = BANDS[STATIONS.indexOf(station)], bar = Math.floor(step / 8), k = step % 8;
    const phrase = Math.floor(bar / 4) % 4;
    const chord = station.chords[bar % 4], root = station.root;
    t += (k % 2) * band.swing * beat;
    const stab = band.chords === 'organ';
    if (stab ? k === 1 || k === 4 || k === 7 : k === 0 || (phrase === 2 && k === 5)) {
      chord.forEach((v, i) => this.note(band.chords, root + 12 + v, t + i * 0.006, beat * (stab ? 0.73 : 6.7), stab ? 0.087 : 0.052));
    }
    const bass = station.bass[k], lead = station.lead[k];
    if (bass !== null) this.note(band.bass, root - 12 + chord[0] + bass, t, beat * (band.swing > 0.2 ? 1.72 : 1.17), 0.46);
    if (phrase !== 3 && lead !== null) {
      const note = phrase === 1 ? 12 + chord[(bar + k) % chord.length] : lead;
      this.note(band.lead, root + 12 + note, t, beat * (phrase === 2 ? 0.76 : 1.54), 0.118);
    }
    if (band.kicks.includes(k)) this.drum('kick', t, 0.53);
    if (band.snare.includes(k)) this.drum('snare', t, 0.25);
    if (bar % 4 === 3 && k === 7) this.drum('snare', t + beat * 0.46, 0.15);
    this.drum(k === 7 ? 'open' : 'hat', t, k % 2 ? 0.12 : 0.077);
  }

  update(state, room) {
    const t = this.ctx.currentTime, on = !!state?.on;
    if (on && !this.on) this.lock = t + 0.12;
    this.on = on;
    target(this.out.gain, on ? state.volume ** 2 * 1.35 * room : 0, t, 0.018);
    let station = null, offset = Infinity;
    if (on && !state.scan && t >= this.lock) {
      for (const s of STATIONS) {
        const d = Math.abs(s.mhz - state.mhz);
        if (d < 0.36 && d < offset) { station = s; offset = d; }
      }
    }
    const signal = Math.max(0, 1 - offset / 0.32), staticLevel = 1 - signal;
    if (station !== this.station) {
      if (this.bus) target(this.bus.gain, 0, t, 0.008); // silence even notes already scheduled
      this.station = station; this.next = 0;
      this.bus = station ? gain(this.ctx, 0, this.input) : null;
      this.bus?.connect(this.room);
    }
    if (!on) return;
    const sweep = 0.5 + 0.5 * Math.sin(22 * t + state.mhz * 4.7);
    target(this.lp.frequency, 3900 + signal * 3200, t);
    target(this.tuner.frequency, 460 + 2900 * sweep, t, 0.012);
    target(this.hash.level, staticLevel * (state.scan ? 0.29 : 0.09), t, 0.012);
    target(this.hiss.level, 0.002 + staticLevel * (0.13 + 0.044 * sweep), t, 0.015);
    if (!station) return;
    target(this.bus.gain, signal, t, 0.024);
    const beat = 30 / station.bpm;
    if (!this.next || this.next < t - 0.1) {
      this.next = t + 0.008;
      this.step = 8 * Math.floor(t / (beat * 8));
    }
    while (this.next < t + 0.35) {
      this.play(station, this.next, this.step++, beat);
      this.next += beat;
    }
  }
}
