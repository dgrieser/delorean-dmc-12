// The tyre contact patches drive two independent sides of the stereo image.
// Loose material excites the wheel wells. Load, slip and speed set the energy.
import { filter, gain, gate, loop, pan, target } from '../foley.js';

const clamp = x => Math.max(0, Math.min(1, x));
const rise = (x, a, b) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };

// Impact modes are in foley.js. Here we set the spectrum of the continuing
// abrasion, the length of the initial crunch and how much the surface yields.
const CONTACT = {
  metal: { hz: 2120, q: 7, decay: 0.21, hard: 0.91, debris: 3 },
  car:   { hz: 1240, q: 3, decay: 0.36, hard: 0.84, debris: 6 },
  stone: { hz: 820, q: 0.9, decay: 0.19, hard: 1, debris: 8 },
  wood:  { hz: 580, q: 1.6, decay: 0.16, hard: 0.72, debris: 4 },
  earth: { hz: 290, q: 0.6, decay: 0.38, hard: 0.44, debris: 5 },
  straw: { hz: 3310, q: 0.5, decay: 0.49, hard: 0.28, debris: 0 },
  hedge: { hz: 1780, q: 0.65, decay: 0.56, hard: 0.31, debris: 5 },
};

function gravel(ctx) {
  const b = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 3.7), ctx.sampleRate);
  const d = b.getChannelData(0);
  // Fine grit grinding under the tread, punctuated by larger stones thrown
  // against the same wheel arch. The arch rings at a fixed frequency.
  for (let k = 0; k < 3500; k++) {
    const stone = k % 11 === 0;
    const start = Math.floor(Math.random() * d.length), a = Math.random() ** 3 * (stone ? 0.65 : 0.27) + 0.016;
    const w = 470 * 2 * Math.PI / ctx.sampleRate;
    const decay = Math.exp(-1 / (ctx.sampleRate * (stone ? 0.0045 : 0.0004 + Math.random() * 0.003)));
    let lp = 0;
    for (let i = 0, e = a; e > 0.001; i++, e *= decay) {
      lp += (Math.random() * 2 - 1 - lp) * 0.47;
      d[(start + i) % d.length] += e * (lp + (stone ? 0.22 * Math.sin(i * w) : 0));
    }
  }
  return b;
}

export class RoadAudio {
  constructor(audio, out, shell, send) {
    const { ctx, noise, foley } = audio;
    Object.assign(this, { ctx, out, shell, send, foley });
    const stones = gravel(ctx);
    this.wheels = Array.from({ length: 4 }, () => ({ cooldown: 0 }));
    this.sides = [-1, 1].map(side => {
      const axle = pan(ctx, shell, side * 0.48);
      const tread = filter(ctx, 'bandpass', 470, 0.8), wind = filter(ctx, 'bandpass', 660, 0.48);
      const sing = gate(ctx, axle, send);
      const bands = [[750, 24], [1160, 29], [1750, 25]].map(([hz, q], i) => {
        const f = filter(ctx, 'bandpass', hz, q);
        target(loop(ctx, noise, sing, 0.95, f).level, [5.4, 3.7, 1.8][i], ctx.currentTime, 0);
        return { f, hz };
      });
      return {
        axle, tread, wind, bands, sing,
        spray: loop(ctx, noise, axle, 1, filter(ctx, 'bandpass', 2950, 0.56)),
        asphalt: loop(ctx, noise, axle, 0.8, tread),
        rumble: loop(ctx, noise, axle, 0.7, filter(ctx, 'bandpass', 112, 1.25)),
        gravel: loop(ctx, stones, axle, 1),
        grass: loop(ctx, noise, axle, 0.42, filter(ctx, 'bandpass', 1280, 0.53)),
        air: loop(ctx, noise, pan(ctx, out, side * 0.68), 0.85, wind),
        buffeting: loop(ctx, noise, axle, 0.34, filter(ctx, 'lowpass', 160)),
      };
    });
    this.rub = filter(ctx, 'bandpass', 1000, 1);
    this.scrape = loop(ctx, noise, shell, 0.73, this.rub);
    const gear = ctx.createOscillator();
    gear.type = 'triangle'; this.whine = gain(ctx, 0, out);
    gear.connect(this.whine); gear.start(); this.mesh = gear.frequency;
    this.brake = filter(ctx, 'bandpass', 3100, 44);
    this.pads = loop(ctx, noise, shell, 1, this.brake);
  }

  update(car, own, dt, near, inside, rain) {
    const t = this.ctx.currentTime, v = Math.abs(car.speed), fast = clamp(v / 55);
    const reset = this.resets !== car.resets;
    const audible = near + (1 - near) / (1 + own.d / 8);
    const rolling = rise(v, 0.2, 8) * (0.29 + fast * 0.71) * audible;
    for (let i = 0; i < 2; i++) {
      const side = this.sides[i];
      let road = 0, verge = 0, grass = 0, slip = 0, load = 0;
      for (let k = i; k < 4; k += 2) {
        const w = car.wheels[k], last = this.wheels[k];
        const weight = w.air ? 0 : 0.5 * Math.sqrt(clamp(w.load / (k < 2 ? 3000 : 5000)) * 1.25);
        load += weight;
        if (w.kind === 'road') { road += weight; if (weight) slip = Math.max(slip, w.slip); }
        else if (w.kind === 'verge') {
          if (w.paved) road += weight; // paved walkways
          else verge += weight;
        }
        else grass += weight;

        // The deck in road.js has a joint every 20 m. Each axle crosses
        // separately, with steel end seals and quieter poured joints.
        const pier = Math.floor((w.s - 3755) / 20);
        if (!reset && weight && pier !== last.pier && Math.abs(pier - last.pier) === 1) {
          const joint = Math.max(last.pier, pier);
          if (joint >= 0 && joint <= 11) {
            const steel = joint === 0 || joint === 11;
            this.foley.hit(side.axle, 'shell', rolling * (steel ? 0.34 : 0.16), 1.4);
            if (steel) this.foley.hit(side.axle, 'latch', rolling * 0.11, 0.56, 0.014);
          }
        }
        last.pier = pier;
        const velocity = (w.travel - last.travel) / Math.max(dt, 0.005);
        last.cooldown -= dt;
        if (!reset && !w.air && v > 1 && last.cooldown <= 0) {
          const edge = last.kind !== w.kind;
          if (edge || velocity > 1.05 || last.air) {
            const amount = clamp(0.13 + Math.max(0, velocity) * 0.18 + (last.air ? 0.27 : 0));
            this.foley.hit(side.axle, 'shell', amount * audible, 1.2 - k * 0.06);
            this.foley.hit(side.axle, 'lever', amount * 0.34 * audible, 1, 0.023);
            last.cooldown = 0.08;
          }
        }
        last.travel = w.travel; last.air = w.air; last.kind = w.kind;
      }
      const wobble = Math.sin(t * 17 + 3 * i) * Math.sin(t * 7.3);
      const gust = 1 + 0.16 * Math.sin(t * 3.4 + i) + 0.1 * Math.sin(t * 8.6);
      const wind = fast ** 1.8 * near * gust;
      target(side.air.level, wind * (inside ? 0.13 : 0.31), t, 0.1);
      target(side.wind.frequency, 360 + fast * 750, t);
      target(side.buffeting.level, wind * (inside ? 0.41 : 0.28), t);
      if (side.axle.pan) target(side.axle.pan, (i ? 1 : -1) * 0.47 * near + own.pan * (1 - near), t);
      target(side.rumble.level, (load + verge * 1.3 + grass * 1.8) * rolling * 0.41, t);
      target(side.rumble.rate, 0.36 + fast * 0.58, t);
      target(side.tread.frequency, (230 + v * 13) * own.doppler, t);
      target(side.spray.level, Math.sqrt(rain) * road * rolling * 0.31, t);
      target(side.asphalt.level, road * rolling * (0.26 + 0.09 * slip), t);
      target(side.asphalt.rate, 0.39 + fast * 0.65, t);
      target(side.gravel.level, (verge + grass * 0.11) * rise(v, 0.3, 10) * audible * 0.68, t);
      target(side.gravel.rate, (0.67 + 0.66 * fast) * own.doppler, t);
      target(side.grass.level, (grass * (0.29 + 0.09 * wobble) + verge * 0.19) * rolling, t);
      target(side.grass.rate, 0.21 + fast * 0.46, t);
      const sing = rise(slip, 0.18, 0.92) * rise(v, 1.6, 6);
      target(side.sing.gain, sing * audible * (1 - 0.51 * rain) * (0.47 + 0.09 * wobble), t, 0.028);
      if (sing) for (const { f, hz } of side.bands) {
        target(f.frequency, hz * (0.84 + 0.17 * sing + 0.05 * wobble + i * 0.02) * own.doppler, t, 0.019);
      }
    }

    // Final drive follows road speed even on a closed throttle. Straight-cut
    // reverse is louder. The selector and clutch are separate events.
    const reverse = car.gear === 'R';
    target(this.mesh, Math.max(40, v * (reverse ? 84 : 21) * own.doppler), t, 0.03);
    target(this.whine.gain, rise(v, 0.1, 6) * near * (reverse ? 0.048 : 0.009) * (inside ? 1 : 0.56) * (car.shifting ? 0.1 : 1), t);
    if (!reset && car.gear !== this.gear) {
      this.foley.gear(this.out, (inside ? 0.49 : 0.27) * audible, car.gear);
    }
    if (!reset && !car.shifting && this.shifting) this.foley.hit(this.shell, 'shell', 0.23 * audible, 1.18);
    this.gear = car.gear; this.shifting = car.shifting; this.resets = car.resets;
    target(this.pads.level, car.brake * rise(v, 0.2, 1.5) * (1 - rise(v, 4, 11)) * audible * 0.2, t);
    target(this.brake.frequency, 2400 + 420 * Math.sin(2.9 * t) + 12 * v, t);
    const contact = CONTACT[car.scrapeMaterial] || CONTACT.stone;
    target(this.rub.frequency, contact.hz * (0.8 + 0.6 * fast), t);
    target(this.rub.Q, contact.q, t);
    target(this.scrape.level, car.scrape * rise(v, 0.4, 7) * audible * contact.hard * Math.sqrt(contact.q) * 0.93, t, 0.025);
  }

  crash(event, camera) {
    const { strength, material } = event, m = CONTACT[material] || CONTACT.stone;
    const e = camera.matrixWorld.elements, x = event.x - e[12], z = event.z - e[14];
    const d = Math.max(1, Math.hypot(x, event.y - e[13], z));
    const at = pan(this.ctx, this.shell, (x * e[0] + z * e[2]) / d);
    at.connect(this.send);
    const v = (0.14 + Math.sqrt(strength)) / (1 + Math.max(0, d - 6) / 11);
    this.foley.hit(at, 'shell', v * (0.35 + m.hard * 0.57), 1.2 - strength * 0.37);
    this.foley.hit(at, CONTACT[material] ? material : 'stone', v * m.hard * 0.78, 1, 0.008);
    this.foley.burst(at, v * 0.91, m.hz, m.q, m.decay, 0.014);
    this.foley.burst(at, v * 1.65, 107, 0.78, 0.52, 0.01);
    // Successive folds of the bodywork, then the rebound and loose pieces
    // settling. A glancing scrape or contact with a bale won't buckle a panel.
    const crush = strength * m.hard;
    if (crush > 0.17 && m.hard > 0.5) {
      for (let i = 0; i < 7 * crush; i++) {
        const delay = 0.019 + i * (0.014 + Math.random() * 0.016);
        this.foley.burst(at, v * crush * 1.46, 235 + Math.random() ** 2 * 1750, 0.83, 0.23, delay);
      }
      this.foley.hit(at, 'door', v * crush * 0.58, 0.8, 0.065);
      this.foley.hit(at, 'shell', v * crush * 0.42, 0.68, 0.17);
      this.foley.hit(at, 'latch', v * crush * 0.17, 0.8, 0.21);
    }
    for (let i = 0; i < m.debris * strength; i++) {
      const delay = 0.047 + Math.random() ** 2 * m.decay * 2;
      this.foley.burst(at, 0.43 * v, m.hz * (1 + 2 * Math.random()), 1.5, 0.094, delay);
    }
  }
}
