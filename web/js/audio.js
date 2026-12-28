// The show car and race share the powertrain, cabin equipment and master bus.
import { RainAudio } from './rain-audio.js';
import { createEngines } from './prv.js';
import { CAR, loadSamples } from './samples.js';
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
    this.radio = new Radio(ctx, this.noise, this.cabin);
    this.ready = this.install();
  }

  async install() {
    const { ctx, noise, foley, cabin, shell } = this;
    const samples = await loadSamples(ctx, CAR);
    Object.assign(foley.samples, samples);
    this.radio.install(samples);
    const engine = await createEngines(ctx, 0, samples);
    engine.split.connect(this.exhaust, 0);
    engine.split.connect(this.mechanical, 1);
    this.engine = engine;
    this.hiss = loop(ctx, samples.strut || noise, shell, 1);
    this.blowerLP = filter(ctx, 'lowpass', 800);
    this.blower = loop(ctx, samples.fan || noise, cabin, 1, this.blowerLP);
    this.windows = [-0.73, 0.73].map(side => loop(ctx, samples.window || noise, pan(ctx, cabin, side), 1));
    this.air = loop(ctx, samples.leaves || noise, shell, 0.86);
    this.room = loop(ctx, samples.room || noise, shell, 1);
    // Two short, dark returns off the showroom walls. Disconnected outdoors.
    this.reflections = gate(ctx, this.master);
    const walls = filter(ctx, 'lowpass', 3700);
    cabin.connect(walls);
    for (const side of [-1, 1]) {
      const wall = ctx.createDelay(0.06);
      wall.delayTime.value = side < 0 ? 0.019 : 0.034;
      walls.connect(wall).connect(pan(ctx, this.reflections, side * 0.83));
    }
    this.cooling = loop(ctx, samples.fan || noise, shell, 1.3, filter(ctx, 'lowpass', 760));
    // The sampled low note measures 404 Hz. Pair it with a brighter
    // diaphragm, with its own attack and release.
    this.horn = loop(ctx, samples.horn || noise, shell, 1);
    this.hornHigh = loop(ctx, samples.horn || noise, shell, 500 / 404);
    this.rain = new RainAudio(ctx, foley, cabin);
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
    this.radio.update(opts.radio, inside ? 1 : (0.36 + 0.52 * open) * distance);
    if (!this.engine) return;
    target(this.shell.frequency, 1550 + (1 - shut) * 14900, t);
    // Send the showroom engine its stop once. Race engines have their own worklet.
    if (!sim.external || this.engine.msg[0].on || this.engine.msg[0].crank) {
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
    target(this.hiss.level, Math.min(1.3, opts.strut) * distance * 0.094, t, 0.028);
    target(this.cooling.level, sim.electrics && sim.coolant > 98 ? 0.13 * distance : 0, t, 0.4);
    const indoor = !sim.external && opts.indoor;
    target(this.reflections.gain, indoor ? 0.126 - shut * 0.094 : 0, t, 0.035);
    target(this.room.level, indoor ? 0.0033 : 0, t, 0.25);
    target(this.air.level, sim.external || opts.indoor ? 0 : (0.055 + 0.013 * Math.sin(t * 0.84)) * (1 - shut * 0.66), t, 0.45);
    if (!sim.external && !opts.indoor && t >= (this.nextBird || 0)) {
      this.nextBird = t + 4 + Math.random() * 8;
      if (!opts.rain?.ambient) this.foley.bird(this.shell, 0.052);
    }
    const blow = opts.blower;
    target(this.blower.level, blow * near * 0.16, t, 0.24);
    target(this.blowerLP.frequency, 230 + blow * 1150, t, 0.25);
    target(this.blower.rate, 0.57 + blow * 0.72, t, 0.26);
    const horn = opts.horn ? (inside ? 0.51 : 0.85) * distance : 0;
    target(this.horn.level, horn * 0.82, t, opts.horn ? 0.005 : 0.021);
    target(this.hornHigh.level, horn * 0.68, t, opts.horn ? 0.012 : 0.031);
    for (let i = 0; i < 2; i++) {
      const window = this.windows[i], moving = sim.accessory && opts.windowMotion[i];
      target(window.level, moving ? near * 0.19 : 0, t, 0.035);
      target(window.rate, moving ? (moving > 0 ? 1.05 : 0.91) : 0.72, t, 0.082);
      if (!moving && window.moving) this.foley.hit(this.cabin, 'shut', near * 0.24);
      window.moving = moving;
    }
    this.rain.update(opts.rain, inside, closed, distance, sim.speed);
  }

  click(level = 0.3, freq = 1500) { this.hit('dial', level, Math.sqrt(freq / 1500)); }
  hit(name, level, rate = 1, delay = 0) {
    if (!this.enabled) return;
    const motor = name === 'engage' || name === 'catch' || name === 'stop';
    this.foley.hit(motor ? this.enginePan : this.cabin, name, level, rate, delay);
  }
  relay(on) { this.hit('relay', on ? 0.21 : 0.15, on ? 1 : 0.8); }
  lock() { this.hit('lock', 0.35); }
  latch(strength, panel) {
    const body = panel.startsWith('door') ? 'door' : panel;
    const level = 0.28 + strength * 0.49;
    this.hit('latch', level * 0.35);
    this.hit(body, level, 1, 0.012);
    this.hit('shell', level * 0.25, 0.83, 0.021);
  }
  unlatch() { this.hit('release', 0.37); }
  key() { this.hit('key', 0.28); }
  switchClick() { this.hit('switch', 0.21); }
  stalk() { this.hit('stalk', 0.22); }
  gate(gear) { if (this.enabled) this.foley.gear(this.cabin, 0.38, gear); }
  ratchet() { this.hit('ratchet', 0.29, 1.3); }
}
