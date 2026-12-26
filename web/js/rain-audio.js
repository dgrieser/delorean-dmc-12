// The glass simulation drives rain intensity, blade speed and rubber reversals.
import { filter, loop, pan, target } from './foley.js';

export class RainAudio {
  constructor(ctx, foley, out) { Object.assign(this, { ctx, foley, out, flips: 0 }); }

  build() {
    const { ctx, foley: { samples, noise }, out } = this;
    this.roofTone = filter(ctx, 'lowpass', 1500);
    this.roof = loop(ctx, samples.roof || noise, out, 1, this.roofTone);
    this.glass = loop(ctx, samples.glass || noise, out, 1, filter(ctx, 'highpass', 620));
    this.ambient = [-0.82, 0.82].map(side => {
      const air = filter(ctx, 'lowpass', 7000);
      const rush = loop(ctx, samples.rain || noise, pan(ctx, out, side), 1 + side * 0.04, air);
      return { rush, air };
    });
    this.wipe = loop(ctx, samples.sweep || noise, out, 1);
    this.pump = loop(ctx, samples.pump || noise, out, 1);
    this.jet = loop(ctx, samples.jet || noise, out, 1);
  }

  update(l, inside, closed, distance, speed) {
    if (!l || (!this.roof && !(l.roof || l.sweep || l.pump))) return;
    if (!this.roof) this.build();
    const t = this.ctx.currentTime, shut = inside ? closed : 0;
    const v = Math.min(1.2, l.sweep), near = inside ? 1 : 0.4 * distance;
    const speedRatio = Math.min(1, Math.abs(speed) / 42);
    target(this.roof.level, l.roof * (inside ? 0.26 : 0.12 * distance), t, 0.3);
    target(this.roofTone.frequency, inside ? 1420 : 3600, t);
    target(this.glass.level, l.glass * (inside ? 0.086 : 0.11 * distance) * (1 + speedRatio), t, 0.2);
    target(this.glass.rate, 0.93 + 0.24 * speedRatio, t, 0.2);
    this.ambient.forEach(({ air, rush }, i) => {
      target(rush.level, l.ambient * (0.157 - 0.075 * shut) * (1 + 0.12 * Math.sin(t * 1.78 + i)), t, 0.22);
      target(air.frequency, 9100 - 7200 * shut, t, 0.15);
    });
    target(this.wipe.level, v * near * (0.048 + 0.037 * l.wet), t, 0.026);
    target(this.wipe.rate, 0.65 + 0.43 * v, t, 0.05);
    target(this.pump.level, l.pump * near * 0.145, t, 0.035);
    target(this.pump.rate, 0.7 + 0.3 * l.pump, t, 0.067);
    target(this.jet.level, l.pump * near * 0.112, t, 0.048);
    if (l.flips !== this.flips) {
      this.flips = l.flips;
      if (v) this.foley.hit(this.out, l.flips % 2 ? 'rubber' : 'returnStroke', near * (0.125 - 0.061 * l.wet));
    }
  }
}
