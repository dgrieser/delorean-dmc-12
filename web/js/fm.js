import { filter, gain, gate, loop, target } from './foley.js';
import { decode } from './samples.js';

export const STATIONS = [
  { mhz: 88.5, track: 'rock.mp3', offset: 4 },
  { mhz: 98.5, track: 'pop.mp3', offset: 0 },
  { mhz: 105.1, track: 'soul.mp3', offset: 14 },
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

export class Radio {
  constructor(ctx, noise, out) {
    this.ctx = ctx;
    this.tracks = new Map();
    this.out = gate(ctx, out);
    const hp = this.input = filter(ctx, 'highpass', 95);
    const speaker = filter(ctx, 'peaking', 1350, 0.8);
    speaker.gain.value = 2.8;
    this.lp = filter(ctx, 'lowpass', 6900);
    hp.connect(speaker).connect(this.lp).connect(this.out);
    // White noise from the receiver is available even while sounds load.
    this.hiss = loop(ctx, noise, hp, 1, filter(ctx, 'highpass', 850, 0.45));
  }

  install(samples) {
    if (!samples.seek) return;
    this.static = loop(this.ctx, samples.staticFM, this.input, 1);
    this.seek = loop(this.ctx, samples.seek, this.input, 1);
  }

  // Fetch music only when the radio is in use. No decoded file can start
  // playback by itself, so a late download can't override a subsequent tune.
  async fetch(station) {
    this.tracks.set(station, null);
    try {
      this.tracks.set(station, await decode(this.ctx, station.track));
    } catch (error) {
      this.tracks.delete(station);
      console.warn('Station unavailable', error);
    }
  }

  tune(station, buffer, t) {
    if (this.source) {
      target(this.bus.gain, 0, t, 0.008);
      this.source.stop(t + 0.06);
      this.source = null;
    }
    this.station = station;
    if (!station) return;
    const source = this.source = this.ctx.createBufferSource();
    this.bus = gain(this.ctx, 0, this.input);
    source.buffer = buffer; source.loop = true; source.connect(this.bus);
    // All broadcasts keep their place while the listener is tuned away.
    source.start(t, (t + station.offset) % buffer.duration);
  }

  update(state, room) {
    const t = this.ctx.currentTime, on = !!state?.on;
    if (on && !this.on) {
      this.lock = t + 0.12;
      for (const s of STATIONS) if (!this.tracks.has(s)) this.fetch(s);
    }
    this.on = on;
    target(this.out.gain, on ? state.volume ** 2 * 1.35 * room : 0, t, 0.018);
    let station = null, offset = Infinity;
    if (on && !state.scan && t >= this.lock) {
      for (const s of STATIONS) {
        const d = Math.abs(s.mhz - state.mhz);
        if (d < 0.36 && d < offset && this.tracks.get(s)) { station = s; offset = d; }
      }
    }
    if (station !== this.station) this.tune(station, this.tracks.get(station), t);
    const signal = Math.max(0, 1 - offset / 0.32), hash = on ? 1 - signal : 0;
    const sweep = on ? 0.5 + 0.5 * Math.sin(22 * t + state.mhz * 4.7) : 0;
    target(this.lp.frequency, 3900 + signal * 3200, t);
    target(this.hiss.level, hash * (this.static ? 0.08 : 0.24), t, 0.012);
    if (this.static) {
      target(this.static.level, hash * (0.51 + 0.17 * sweep), t, 0.012);
      target(this.seek.level, hash * (state?.scan ? 0.58 : 0.08), t, 0.018);
      if (hash) target(this.seek.rate, 0.71 + sweep * 0.62, t, 0.022);
    }
    if (station) target(this.bus.gain, signal * 1.28, t, 0.024);
  }
}
