// The tyre contact patches drive two independent sides of the stereo image.
// Loose material excites the wheel wells. Load, slip and speed set the energy.
import { filter, gain, loop, pan, target } from '../foley.js';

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

export class RoadAudio {
  constructor(audio, out, shell, send, impacts, bed) {
    const { ctx, noise, foley } = audio;
    Object.assign(this, { ctx, out, shell, send, foley, impacts, bed });
    this.driveLevel = bed.gain.value;
    const samples = foley.samples;
    this.wheels = Array.from({ length: 4 }, () => ({ cooldown: 0 }));
    this.sides = [-1, 1].map(side => {
      const axle = pan(ctx, shell, side * 0.48);
      const tread = filter(ctx, 'lowpass', 2400), wind = filter(ctx, 'lowpass', 1100);
      const slide = gain(ctx, 1, axle); slide.connect(send);
      return {
        axle, tread, wind,
        sing: loop(ctx, samples.skid || noise, slide, 1),
        spray: loop(ctx, samples.spray || noise, axle, 1),
        asphalt: loop(ctx, samples.asphalt || noise, axle, 0.8, tread),
        rumble: loop(ctx, samples.asphalt || noise, axle, 0.7, filter(ctx, 'lowpass', 138)),
        gravel: loop(ctx, samples.gravel || noise, axle, 1),
        grass: loop(ctx, samples.grass || noise, axle, 0.92),
        air: loop(ctx, samples.leaves || noise, pan(ctx, out, side * 0.68), 1.28, wind),
        buffeting: loop(ctx, samples.wind || noise, axle, 0.93, filter(ctx, 'lowpass', 285)),
      };
    });
    this.rub = filter(ctx, 'lowpass', 4000);
    this.scrape = loop(ctx, samples.scrape || noise, shell, 1, this.rub);
    this.brush = loop(ctx, samples.grass || noise, shell, 0.9);
    this.drive = loop(ctx, samples.gearbox || noise, out, 1);
    // Keep the tonal gear mesh locked to the actual wheel speed.
    const gear = ctx.createOscillator();
    gear.type = 'triangle'; this.whine = gain(ctx, 0, out);
    gear.connect(this.whine); gear.start(); this.mesh = gear.frequency;
    this.pads = loop(ctx, samples.pads || noise, shell, 0.67);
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
        if (!reset && !last.air && weight && pier !== last.pier && Math.abs(pier - last.pier) === 1) {
          const joint = Math.max(last.pier, pier);
          if (joint >= 0 && joint <= 11) {
            const steel = joint === 0 || joint === 11;
            this.foley.hit(side.axle, 'joint', rolling * (steel ? 0.34 : 0.16), 1.4);
            if (steel) this.foley.hit(side.axle, 'latch', rolling * 0.11, 0.56, 0.014);
          }
        }
        last.pier = pier;
        const velocity = (w.travel - last.travel) / Math.max(dt, 0.005);
        last.cooldown = reset ? 0 : last.cooldown - dt;
        if (!reset && !w.air && !last.air && v > 1 && last.cooldown <= 0) {
          const edge = last.kind !== w.kind;
          if (edge || velocity > 1.05) {
            const amount = clamp(0.13 + Math.max(0, velocity) * 0.18);
            this.foley.hit(side.axle, 'bump', amount * audible, 1.2 - k * 0.06);
            this.foley.hit(side.axle, 'shell', amount * 0.29 * audible, 1, 0.023);
            last.cooldown = 0.08;
          }
        }
        last.travel = w.travel; last.air = w.air; last.kind = w.kind;
      }
      const wobble = Math.sin(t * 17 + 3 * i) * Math.sin(t * 7.3);
      const gust = 1 + 0.16 * Math.sin(t * 3.4 + i) + 0.1 * Math.sin(t * 8.6);
      const wind = fast ** 1.8 * near * gust;
      target(side.air.level, wind * (inside ? 0.11 : 0.25), t, 0.1);
      target(side.wind.frequency, 1140 + fast * 4530, t);
      target(side.buffeting.level, wind * (inside ? 0.153 : 0.192), t);
      if (side.axle.pan) target(side.axle.pan, (i ? 1 : -1) * 0.47 * near + own.pan * (1 - near), t);
      target(side.rumble.level, (load + verge * 1.3 + grass * 1.8) * rolling * 0.21, t);
      target(side.rumble.rate, 0.49 + fast * 0.63, t);
      target(side.tread.frequency, (1240 + v * 74) * own.doppler, t);
      target(side.spray.level, Math.sqrt(rain) * road * rolling * 0.29, t);
      target(side.spray.rate, (0.65 + fast * 0.54) * own.doppler, t);
      target(side.asphalt.level, road * rolling * (0.26 + 0.09 * slip), t);
      target(side.asphalt.rate, (0.52 + fast * 0.81) * own.doppler, t);
      target(side.gravel.level, (verge + grass * 0.11) * rise(v, 0.3, 10) * audible * 0.35, t);
      target(side.gravel.rate, (0.67 + 0.66 * fast) * own.doppler, t);
      target(side.grass.level, (grass * (0.37 + 0.071 * wobble) + verge * 0.19) * rolling, t);
      target(side.grass.rate, (0.71 + fast * 0.78) * own.doppler, t);
      const sing = rise(slip, 0.18, 0.92) * rise(v, 1.6, 6);
      target(side.sing.level, sing * audible * (1 - 0.51 * rain) * (0.276 + 0.036 * wobble), t, 0.028);
      if (sing) target(side.sing.rate, (0.64 + 0.19 * sing + 0.035 * wobble + i * 0.02) * own.doppler, t, 0.019);
    }

    // Final drive follows road speed even on a closed throttle. Straight-cut
    // reverse is louder. The selector and clutch are separate events.
    const reverse = car.gear === 'R';
    target(this.mesh, Math.max(40, v * (reverse ? 84 : 21) * own.doppler), t, 0.03);
    const meshed = rise(v, 0.1, 6) * near * (inside ? 1 : 0.56) * (car.shifting ? 0.1 : 1);
    target(this.whine.gain, meshed * (reverse ? 0.023 : 0.004), t);
    target(this.drive.level, meshed * (reverse ? 0.24 : 0.055), t);
    target(this.drive.rate, (0.52 + v * (reverse ? 0.12 : 0.029)) * own.doppler, t);
    if (!reset && car.gear !== this.gear) {
      this.foley.gear(this.out, (inside ? 0.49 : 0.27) * audible, car.gear);
    }
    if (!reset && !car.shifting && this.shifting) this.foley.hit(this.shell, 'shell', 0.23 * audible, 1.18);
    this.gear = car.gear; this.shifting = car.shifting; this.resets = car.resets;
    target(this.pads.level, car.brake * rise(v, 0.2, 1.5) * (1 - rise(v, 4, 11)) * audible * 0.055, t);
    target(this.pads.rate, (0.55 + 0.014 * v) * own.doppler, t);
    const contact = CONTACT[car.scrapeMaterial] || CONTACT.stone;
    const abrasion = car.scrape * rise(v, 0.4, 7) * audible;
    target(this.rub.frequency, contact.hz * (2.1 + 1.3 * fast), t);
    target(this.scrape.rate, (0.54 + 0.71 * fast) * own.doppler, t);
    target(this.scrape.level, contact.hard > 0.5 ? abrasion * contact.hard * 1.22 : 0, t, 0.025);
    target(this.brush.level, contact.hard <= 0.5 ? abrasion * 0.89 : 0, t, 0.025);
  }

  contact(event, camera) {
    const e = camera.matrixWorld.elements, x = event.x - e[12], z = event.z - e[14];
    const d = Math.max(1, Math.hypot(x, event.y - e[13], z));
    const at = pan(this.ctx, this.impacts, (x * e[0] + z * e[2]) / d);
    at.connect(this.send);
    return { at, near: 1 / (1 + Math.max(0, d - 6) / 11) };
  }

  land(event, camera, inside, rain) {
    // Mute the ordinary road-edge bumps as the springs take up the load.
    for (const w of this.wheels) w.cooldown = 0.17;
    const { at, near } = this.contact(event, camera);
    const { rate, surface, rear } = event, road = surface === 'road';
    const heavy = rise(rate, 1.7, 5.8), hit = near * (0.13 + 0.86 * clamp(rate / 5.8));
    const pitch = (rear ? 1 : 1.09) - 0.19 * heavy;
    const samples = this.foley.samples;
    const tread = road ? 'tire' : 'grit';
    this.foley.hit(at, samples[tread] ? tread : 'thud', hit * (inside ? 0.62 : 0.91), pitch);
    if (!road || rain > 0) {
      const grit = surface === 'verge';
      this.foley.burst(at, hit * (road ? rain * 0.22 : grit ? 0.42 : 0.18), road ? 4300 : grit ? 2100 : 780, 0.6, 0.26);
    }
    // Time to the bump stops decreases with the suspension closing speed.
    if (heavy > 0) {
      this.foley.hit(at, samples.strutStop ? 'strutStop' : 'shell',
        hit * heavy * (inside ? 0.88 : 0.59), pitch * 1.16, Math.max(0.014, 0.16 / rate));
    }
  }

  crash(event, camera) {
    const { strength, material } = event, m = CONTACT[material] || CONTACT.stone;
    const { at, near } = this.contact(event, camera);
    const v = (0.18 + Math.sqrt(strength)) * near;
    // A short dip keeps the engine from masking the first few cycles. Hold
    // the current gain on repeated hits to avoid clicks in a pile-up.
    const t = this.ctx.currentTime, g = this.bed.gain;
    const depth = Math.min(0.73, v * (0.35 + m.hard * 0.45));
    const level = g.value;
    g.cancelScheduledValues(t); g.setValueAtTime(level, t);
    g.linearRampToValueAtTime(this.driveLevel * (1 - depth), t + 0.006);
    g.setTargetAtTime(this.driveLevel, t + 0.045, 0.08 + strength * 0.085);

    // A broad roof panel buckles once, then resonates. Let the scrape
    // loop follow the actual slide instead of adding crash debris.
    if (event.roof && this.foley.samples.roofSlam) {
      const soft = material === 'earth', pitch = 1.17 - 0.26 * strength;
      this.foley.hit(at, 'roofSlam', v * (soft ? 0.83 : 1.1), pitch * (soft ? 0.91 : 1));
      this.foley.hit(at, 'roofSnap', v * (soft ? 0.24 : 0.46), pitch * 0.86);
      this.foley.hit(at, 'thud', v * (0.28 + 0.39 * strength), 0.94);
      if (soft) this.foley.hit(at, 'grit', v * 0.49, 0.86);
      return;
    }
    // The attacks start on contact. Only the rebound and debris lag.
    this.foley.hit(at, 'chassis', v * (0.34 + m.hard * 0.48), 1.24 - 0.46 * strength);
    this.foley.hit(at, 'thud', v * (0.24 + 0.62 * strength), 1.18 - strength * 0.24);
    this.foley.hit(at, 'bump', v * (0.42 + m.hard * 0.39), 1.12 - strength * 0.39);
    this.foley.hit(at, CONTACT[material] ? material : 'stone', v * (0.79 + m.hard * 0.49), 1.05 - strength * 0.13);
    this.foley.burst(at, v * 0.49, m.hz, m.q, m.decay);
    this.foley.burst(at, v * 0.92, 107, 0.78, 0.52);
    // Successive folds of the bodywork, then the rebound and loose pieces
    // settling. A glancing scrape or contact with a bale won't buckle a panel.
    const crush = strength * m.hard;
    if (crush > 0.17 && m.hard > 0.5) {
      this.foley.hit(at, 'crush', v * crush * 1.11, 0.95 - 0.18 * strength, 0.016);
      this.foley.hit(at, 'shell', v * crush * 0.49, 0.68, 0.16);
      this.foley.hit(at, 'bump', v * crush * 0.41, 0.74, 0.23 + Math.random() * 0.1);
      this.foley.hit(at, 'latch', v * crush * 0.13, 0.8, 0.21);
    }
    for (let i = 0; i < m.debris * strength; i++) {
      const delay = 0.047 + Math.random() ** 2 * m.decay * 2;
      this.foley.burst(at, 0.16 * v, m.hz * (1 + 2 * Math.random()), 1.5, 0.094, delay);
    }
  }
}
