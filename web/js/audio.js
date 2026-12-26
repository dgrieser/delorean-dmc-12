// The show car and race share the powertrain, cabin equipment and master bus.
import { RainAudio } from './rain-audio.js';
import { createEngines } from './prv.js';
import { Foley, filter, gain, gate, loop, pan, target } from './foley.js';
import { Radio } from './fm.js';

const MASTER = 0.8;

export class CarAudio {
  constructor() { this.ctx = null; this.enabled = false; this.loading = false; }

  // Both scenes feed this bus. Keep the clock running through the transition so
  // queued sounds expire, even while the renderer is busy compiling the course.
  setLoading(loading) {
    if (this.loading === loading) return;
    this.loading = loading;
    if (!this.master) return;
    const level = this.master.gain;
    level.cancelScheduledValues(0);
    if (loading) level.value = 0;
    else level.setTargetAtTime(MASTER, this.ctx.currentTime, 0.018);
  }

  async start() {
    if (!this.ctx) {
      // Give the mixer about one frame of headroom during heavy course rendering.
      this.ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 0.02 });
      this.build();
    }
    this.enabled = true;
    await this.ctx.resume();
  }

  build() {
    const ctx = this.ctx;
    this.master = gain(ctx, this.loading ? 0 : MASTER);
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -7; limiter.ratio.value = 12; limiter.knee.value = 4;
    limiter.attack.value = 0.002; limiter.release.value = 0.16;
    this.master.connect(limiter).connect(ctx.destination);
    this.cabin = gain(ctx, 1, this.master);
    this.shell = filter(ctx, 'lowpass', 17000); this.shell.connect(this.cabin);
    this.noise = ctx.createBuffer(1, ctx.sampleRate * 4, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    this.foley = new Foley(ctx, this.noise);
    this.enginePan = pan(ctx, this.shell);
    this.exhaust = gain(ctx, 0, this.enginePan);
    this.mechanical = gain(ctx, 0, this.enginePan);
    this.ready = createEngines(ctx).then(engine => {
      this.engine = engine;
      engine.split.connect(this.exhaust, 0);
      engine.split.connect(this.mechanical, 1);
    });
    this.hiss = loop(ctx, this.noise, this.shell, 0.78, filter(ctx, 'bandpass', 2300, 0.65));
    this.blowerLP = filter(ctx, 'lowpass', 800);
    this.blower = loop(ctx, this.noise, this.cabin, 0.6, this.blowerLP);
    this.fan = this.motor(148, this.cabin);
    this.windows = [-0.73, 0.73].map(side => this.motor(158, pan(ctx, this.cabin, side)));
    this.air = loop(ctx, this.noise, this.shell, 0.48, filter(ctx, 'bandpass', 420, 0.45));
    this.cooling = loop(ctx, this.noise, this.shell, 0.81, filter(ctx, 'lowpass', 760));
    this.horns = [408, 507].map((f, i) => {
      const bell = filter(ctx, 'bandpass', i ? 1430 : 1210, 1.2);
      bell.connect(this.shell);
      return this.motor(f, bell, 'sawtooth');
    });
    this.radio = new Radio(ctx, this.noise, this.cabin);
    this.rain = new RainAudio(ctx, this.noise, this.cabin);
  }

  motor(hz, out, type = 'triangle') {
    const c = this.ctx, osc = c.createOscillator(), g = gate(c, out);
    osc.frequency.value = hz; osc.type = type; osc.connect(g); osc.start();
    target(loop(c, this.noise, g, 0.73, filter(c, 'bandpass', hz * 4, 1.2)).level, 1.2, c.currentTime, 0);
    return { level: g.gain, freq: osc.frequency, hz };
  }

  stop() { this.enabled = false; this.ctx?.suspend(); }

  update(sim, opts) {
    if (!this.enabled) return;
    const t = this.ctx.currentTime, inside = opts.inside;
    const open = Math.min(1, opts.doorOpen * 3 + opts.windowOpen * 0.38);
    const closed = 1 - open, shut = inside ? closed : 0;
    const distance = inside ? 1 : 1 / (1 + Math.max(0, opts.distance - 3) * 0.22);
    const near = inside ? 1 : distance * (0.32 + open * 0.56);
    target(this.cabin.gain, opts.paused ? 0 : 1, t, 0.025);
    target(this.shell.frequency, 1550 + (1 - shut) * 14900, t);
    // Send the showroom engine its stop once. Race engines have their own worklet.
    if (this.engine && (!sim.external || this.engine.msg[0].on || this.engine.msg[0].crank)) {
      const running = sim.running || (sim.engine === 'stalling' && sim.rpm > 100);
      const m = this.engine.msg[0];
      m.on = !sim.external && running ? 1 : 0;
      m.crank = !sim.external && sim.engine === 'cranking' ? 1 : 0;
      m.rpm = sim.rpm; m.load = sim.throttle; m.cut = +sim.limiterCut;
      this.engine.post();
    }
    // Rear deck and exhaust outlets are much closer to a camera behind the car.
    const rear = opts.rear, scale = sim.external ? 0 : distance;
    target(this.exhaust.gain, (inside ? 0.49 + open * 0.21 : 0.54 + 0.55 * rear) * scale, t);
    target(this.mechanical.gain, (inside ? 0.56 : 0.6 + 0.45 * opts.lid + 0.23 * rear) * scale, t);
    if (this.enginePan.pan) target(this.enginePan.pan, inside ? 0 : opts.pan, t);
    target(this.hiss.level, opts.strut * distance * 0.049, t, 0.028);
    target(this.cooling.level, sim.electrics && sim.coolant > 98 ? 0.13 * distance : 0, t, 0.4);
    target(this.air.level, sim.external || opts.indoor ? 0 : (0.021 + 0.009 * Math.sin(t * 0.84)) * (1 - shut * 0.66), t, 0.45);
    const blow = opts.blower;
    target(this.blower.level, blow * near * 0.16, t, 0.24);
    target(this.blowerLP.frequency, 230 + blow * 1150, t, 0.25);
    target(this.fan.freq, 48 + 146 * blow, t, 0.26);
    target(this.fan.level, blow * near * 0.014, t, 0.25);
    for (let i = 0; i < 2; i++) {
      const h = this.horns[i], window = this.windows[i], moving = sim.accessory && opts.windowMotion[i];
      target(h.level, opts.horn ? (inside ? 0.19 : 0.32) * distance : 0, t, opts.horn ? 0.009 + i * 0.008 : 0.025);
      target(h.freq, h.hz * (opts.horn ? 1 + 0.002 * Math.sin(t * 37) : 0.924), t, 0.018);
      target(window.level, moving ? near * 0.032 : 0, t, 0.035);
      target(window.freq, moving ? (moving > 0 ? 179 : 148) + Math.sin(t * 32) * 3 : 92, t, 0.082);
      if (!moving && window.moving) this.foley.hit(this.cabin, 'lever', near * 0.17, 1.2);
      window.moving = moving;
    }
    this.rain.update(opts.rain, inside, closed, distance, sim.speed);
    this.radio.update(opts.radio, inside ? 1 : (0.36 + 0.52 * open) * distance);
  }

  click(level = 0.3, freq = 3200, dur = 0.012, delay = 0) {
    if (this.enabled) this.foley.burst(this.cabin, level, freq, 1.7, dur, delay);
  }
  hit(name, level, rate = 1, delay = 0) {
    if (this.enabled) this.foley.hit(this.cabin, name, level, rate, delay);
  }
  relay(on) {
    this.hit('switch', on ? 0.19 : 0.13, on ? 1 : 0.75);
    this.hit('lever', on ? 0.075 : 0.05, 2.4, 0.006);
  }
  lock() { this.hit('lever', 0.28); this.hit('latch', 0.17, 0.68, 0.054); }
  latch(strength, panel) {
    const body = panel.startsWith('door') ? 'door' : panel;
    const level = 0.28 + strength * 0.49;
    this.hit('latch', level * 0.6);
    this.hit(body, level, 1, 0.013);
    this.hit('shell', level * 0.53, 0.9, 0.021);
    this.hit('latch', level * 0.28, 0.74, body === 'door' ? 0.026 : 0.05);
    this.click(level * 0.31, 370, 0.24);
  }
  unlatch() { this.hit('latch', 0.3); this.hit('lever', 0.23, 1.32, 0.038); }
  key() { this.hit('switch', 0.21, 1.13); this.hit('latch', 0.13, 1.64, 0.049); }
  switchClick() { this.hit('switch', 0.165); this.hit('switch', 0.085, 0.72, 0.019); }
  stalk() { this.hit('lever', 0.11, 2.5); this.hit('switch', 0.17, 0.86, 0.024); }
  gate(gear) { if (this.enabled) this.foley.gear(this.cabin, 0.32, gear); }
  ratchet() {
    for (let i = 0; i < 6; i++) this.hit('latch', 0.13, 1.18 + i * 0.054, 0.047 * i - 0.002 * i * i);
    this.hit('lever', 0.19, 1, 0.23);
  }
}
