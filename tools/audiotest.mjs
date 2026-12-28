// Run with the repository served on :8123. Measure the live Web Audio graph,
// including AudioWorklet execution, not just the controls driving it.
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { EngineSynth } from '../web/js/prv.js';
import { stepDial, tune } from '../web/js/fm.js';
import { target } from '../web/js/foley.js';

// Thousands of simulation steps must leave only the current glide scheduled.
let pending = 0, scheduled = 0;
const param = {
  cancelScheduledValues(time) { assert.equal(time, 0); pending = 0; },
  setTargetAtTime() { pending++; scheduled++; },
};
for (let i = 0; i < 36000; i++) target(param, Math.floor(i / 60) % 2, i / 60);
assert.equal(pending, 1);
assert.equal(scheduled, 600, 'An unchanged control keeps rescheduling automation');

const dial = { on: false, mhz: 98.5, turn: 0 };
tune(dial, 'power');
tune(dial, 'scan'); stepDial(dial, 0.3);
assert(dial.mhz > 98.5 && dial.mhz < 105.1);
stepDial(dial, 1); assert.equal(dial.mhz, 105.1);
tune(dial, 'scan'); stepDial(dial, 1); assert.equal(dial.mhz, 88.5);
tune(dial, 'scan'); stepDial(dial, 0.2); tune(dial, 'tune', -1);
assert(!stepDial(dial, 2), 'Manual tuning cancels the sweep');
tune(dial, 'power'); tune(dial, 'power'); assert.equal(dial.mhz, 98.5);

for (const rate of [44100, 48000, 96000]) {
  const synth = new EngineSynth(rate, true), a = new Float32Array(rate), b = new Float32Array(rate);
  synth.render(a, b, rate); assert(!a.some(Boolean) && !b.some(Boolean));
  for (const [rpm, load, crank] of [[190, 0, 1], [775, 0, 0], [3500, 0.65, 0], [6100, 1, 0]]) {
    Object.assign(synth.to, { rpm, load, crank, on: 1 - crank }); synth.render(a, b, rate);
    for (const buffer of [a, b]) {
      assert(buffer.every(Number.isFinite));
      const rms = Math.sqrt(buffer.reduce((s, x) => s + x * x, 0) / rate);
      assert(rms > 0.002 && rms < 0.55, `Bad level at ${rpm} rpm: ${rms}`);
    }
  }
}

const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome',
  args: ['--headless=new', '--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=vulkan', '--enable-features=Vulkan', '--autoplay-policy=no-user-gesture-required'] });
try {
  const page = await browser.newPage({ viewport: { width: 900, height: 540 } }), errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => {
    if (/^(Race sound:|Using synthesized sounds|Station unavailable)/.test(m.text()) || m.type() === 'error' && !m.text().includes('404')) errors.push(m.text());
  });
  const url = new URL(process.env.URL || 'http://localhost:8123/web/');
  url.searchParams.set('still', '1'); url.searchParams.set('lite', '1');
  await page.goto(url.href);
  await page.waitForFunction(() => window.app?.ready, null, { timeout: 60000 });
  const fallback = await page.evaluate(async () => {
    const { createEngines } = await import('./js/prv.js');
    const c = new OfflineAudioContext(7, 24000, 48000);
    Object.defineProperty(c, 'audioWorklet', { value: undefined });
    const group = await createEngines(c, 5), mix = c.createChannelMerger(7);
    group.msg.forEach((v, i) => Object.assign(v, { on: 1, rpm: 780 + 320 * i, load: 0.6 }));
    group.post();
    for (let i = 0; i < 7; i++) group.split.connect(mix, i, i);
    mix.connect(c.destination);
    const result = await c.startRendering();
    return Array.from({ length: 7 }, (_, i) => result.getChannelData(i).some(x => Math.abs(x) > 0.01));
  });
  assert(fallback.every(Boolean), 'All engine channels work without AudioWorklet');
  assert.equal(await page.locator('.rail #snd').getAttribute('aria-pressed'), 'true');
  await page.locator('[data-cam="orbit"]').click();
  await page.waitForFunction(() => app.controls.audio.ctx?.state === 'running');
  await page.locator('#snd').click();
  assert.equal(await page.locator('#snd').getAttribute('aria-pressed'), 'false');
  await page.locator('#snd').click();
  assert.equal(await page.locator('#snd').getAttribute('aria-pressed'), 'true');
  await page.keyboard.press('y');
  const levels = await page.evaluate(async () => {
    const a = window.app, audio = a.controls.audio, A = a.ui.actions;
    await audio.ready;
    const { CAR } = await import('./js/samples.js');
    for (const name of Object.keys(CAR)) {
      const clip = audio.foley.samples[name];
      if (!clip?.getChannelData(0).some(x => Math.abs(x) > 0.02)) throw Error('Empty car sample ' + name);
    }
    const c = audio.ctx, meter = c.createAnalyser(), values = new Float32Array(4096);
    meter.fftSize = values.length; audio.master.connect(meter);
    const measure = async (label, duration = 450) => {
      const start = c.currentTime, deadline = performance.now() + 5000;
      do {
        if (performance.now() > deadline) throw Error('Audio clock stopped during ' + label);
        a.tick(); await new Promise(resolve => setTimeout(resolve, 16));
      } while (c.currentTime - start < duration / 1000);
      meter.getFloatTimeDomainData(values);
      const rms = Math.sqrt(values.reduce((sum, v) => sum + v * v, 0) / values.length);
      levels[label] = rms;
    };
    const levels = {};
    await measure('music');
    const station = mhz => {
      const radio = audio.radio;
      if (radio.station?.mhz !== mhz || !radio.source?.loop || radio.source.buffer.duration < 15) {
        throw Error('No broadcast at ' + mhz);
      }
      return radio.source.buffer;
    };
    const pop = station(98.5);
    A.radio('scan'); await measure('scan', 280);
    if (!a.state.radio.scan || audio.radio.source || !audio.radio.seek.level.value) throw Error('No static during scan');
    a.tick(90); await measure('tuned');
    const soul = station(105.1);
    A.radio('power'); await measure('off');
    A.radio('power'); await measure('restarted');
    const rock = station(88.5);
    if (new Set([rock, pop, soul]).size !== 3) throw Error('Stations share music');
    A.radio('power'); await measure('off');
    A.horn(true); await measure('horn');
    if (audio.horn.level.value < 0.01 || audio.hornHigh.level.value < 0.01 ||
        audio.hornHigh.rate.value / audio.horn.rate.value < 1.2) throw Error('Horn pair not sounding');
    A.horn(false); await measure('off');
    A.start(true); await measure('starter'); a.tick(125); A.start(false); await measure('running');
    A.ign(0); a.tick(160); A.rain(1); a.tick(100); await measure('rain');
    return levels;
  });
  console.log('Demo RMS', levels);
  for (const [k, v] of Object.entries(levels)) assert(k === 'off' ? v < 0.001 : v > 0.0007 && v < 0.5, k);
  // Hold the first course request while the showroom is still running in rain.
  let loading;
  await page.route('**/js/race/race.js', async route => {
    try {
      loading = await page.evaluate(async () => {
        const a = window.app, audio = a.controls.audio, meter = audio.ctx.createAnalyser();
        audio.master.connect(meter);
        a.tick(3); await new Promise(resolve => setTimeout(resolve, 200));
        const samples = new Float32Array(meter.fftSize);
        meter.getFloatTimeDomainData(samples); audio.master.disconnect(meter);
        return { visible: !document.querySelector('#race-load').hidden, enabled: audio.enabled, silent: !samples.some(Boolean) };
      });
    } finally { await route.continue(); }
  }, { times: 1 });
  const parkedBlades = await page.evaluate(async () => {
    const a = window.app;
    const root = a.car.root.parent, blades = a.car.wipers.group;
    blades.updateWorldMatrix(true, false);
    const local = blades.matrix.toArray();
    const alignment = root.matrixWorld.clone().invert().multiply(blades.matrixWorld);
    await a.setDrive(true);
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    blades.updateMatrix();
    if (blades.parent !== root || !alignment.elements.every((v, i) => Math.abs(blades.matrix.elements[i] - v) < 1e-6)) throw Error('Wipers moved away from the glass');
    if (a.car.wipers.mode !== 'high') throw Error('Rain did not start the wipers');
    a.race.game.restart({ rivals: 5, laps: 1 }); a.tick(3);
    const sound = a.race.garage.sound;
    await sound.building;
    if (!sound.ready) throw Error('Race sound failed to build');
    const { RACE } = await import('./js/samples.js');
    for (const name of Object.keys(RACE)) {
      const clip = sound.audio.foley.samples[name];
      if (!clip?.getChannelData(0).some(x => Math.abs(x) > 0.02)) throw Error('Empty race sample ' + name);
    }
    a.race.game.phase = 'race';
    a.race.game.player.reset(3765, 0, 22); a.race.cams.set('chase'); a.race.cams.cut(); a.tick(3); a.frame();
    return local;
  });
  assert.deepEqual(loading, { visible: true, enabled: true, silent: true });
  if (process.env.SHOTS) await page.screenshot({ path: process.env.SHOTS + '/chase.png' });
  const pasture = await page.evaluate(async () => {
    const { RaceSound } = await import('./js/race/sound.js');
    const { course, garage } = app.race, ctx = new OfflineAudioContext(2, 96000, 48000);
    const s = new RaceSound({ course, audio: garage.sound.audio });
    Object.assign(s, { ctx, world: ctx.destination, send: ctx.createGain() });
    const camera = new THREE.PerspectiveCamera(), cow = course.cattle[0];
    const player = { pose: cow.clone(), speed: 0 };
    const game = { player, phase: 'race', round: 1 };
    function listen(offset) {
      camera.position.copy(player.pose); camera.position.x += offset; camera.updateMatrixWorld();
      s.cattle(game, camera, 1 / 60);
    }
    listen(10);
    if (s.call) throw Error('A parked car triggered a cattle call');
    player.speed = 25; listen(10);
    const first = s.call;
    if (!first || first.pan > -.7) throw Error('Missing call on the left');
    s.stopCall(); listen(10);
    if (s.call) throw Error('Call repeated in the same pasture');
    player.pose.x += 110; listen(0);
    if (s.call) throw Error('Call triggered far from the herd');
    player.pose.copy(course.cattle[1]); listen(-10);
    if (!s.call || s.call.source.buffer === first.source.buffer) throw Error('Missing second cattle call');
    const clip = await ctx.startRendering();
    return [0, 1].map(i => Math.sqrt(clip.getChannelData(i).reduce((sum, v) => sum + v * v, 0) / clip.length));
  });
  assert(pasture[1] > .02 && pasture[1] > 3 * pasture[0], 'The second herd should be audible on the right');
  const selector = await page.evaluate(async () => {
    // At rest and without an engine, only moving the lever should reach
    // the cabin. Render the output, including the final bus connection.
    const [{ Foley }, { RoadAudio }] = await Promise.all([import('./js/foley.js'), import('./js/race/road-audio.js')]);
    const ctx = new OfflineAudioContext(1, 9600, 48000), noise = ctx.createBuffer(1, 96000, ctx.sampleRate);
    const road = new RoadAudio({ ctx, noise, foley: new Foley(ctx, noise) }, ctx.destination, ctx.createGain(), ctx.createGain(), ctx.destination, ctx.createGain());
    const car = { speed: 0, gear: '1', resets: 1, brake: 0, scrape: 0, wheels: Array(4).fill({ kind: 'road', load: 3200, slip: 0, travel: 0, s: 50 }) };
    const step = () => road.update(car, { d: 1, pan: 0, doppler: 1 }, 1 / 60, 1, true, 0);
    step(); car.gear = 'R'; step();
    return (await ctx.startRendering()).getChannelData(0).some(v => Math.abs(v) > 0.02);
  });
  assert(selector, 'Selecting reverse in the cockpit is audible');
  // Check decoded attacks independently of the continuous engine. A
  // delayed material recording can hide behind a prompt chassis thump.
  const attacks = await page.evaluate(() => {
    const s = app.race.garage.sound, samples = s.audio.foley.samples;
    return Object.fromEntries(['tire', 'grit', 'strutStop', 'roofSlam', 'roofSnap', 'chassis', 'bump', 'metal', 'stone', 'car', 'straw', 'earth', 'wood', 'hedge', 'crush'].map(name => {
      const buf = samples[name], i = buf.getChannelData(0).findIndex(v => Math.abs(v) > 0.1);
      return [name, i / buf.sampleRate];
    }));
  });
  for (const [name, t] of Object.entries(attacks)) assert(t >= 0 && t < 0.018, name + ' attack at ' + t);
  // Drive the real contact path, including the road mixer just after a
  // jump. The suspension may lag the tire, but no curb hits should stack.
  const touchdown = await page.evaluate(async () => {
    const [{ Foley }, { RoadAudio }, { RaceSound }] = await Promise.all([import('./js/foley.js'), import('./js/race/road-audio.js'), import('./js/race/sound.js')]);
    const ctx = new OfflineAudioContext(1, 9600, 48000), noise = ctx.createBuffer(1, 96000, ctx.sampleRate);
    const foley = new Foley(ctx, noise), hits = [], car = app.race.game.player;
    foley.samples = app.race.garage.sound.audio.foley.samples;
    foley.hit = (_, name, level, pitch, delay = 0) => hits.push({ name, level, delay });
    const road = new RoadAudio({ ctx, noise, foley }, ctx.destination, ctx.createGain(), ctx.createGain(), ctx.destination, ctx.createGain());
    const step = wheels => road.update({ ...car, speed: 15, wheels }, { d: 5, pan: 0, doppler: 1 }, 1 / 60, 1, false, 0);
    step(car.wheels);
    const drop = (surface, rate) => RaceSound.prototype.tell.call({ road }, { events: [{ ...car.pose, type: 'landing', surface, rate }] }, app.camera);
    drop('road', 1.1); drop('ground', 5.2);
    step(car.wheels.map(w => ({ ...w, air: false, travel: 0.1 })));
    road.crash({ ...car.pose, material: 'stone', strength: 0.66, roof: true }, app.camera);
    return hits;
  });
  assert.deepEqual(touchdown.map(h => h.name), ['tire', 'grit', 'strutStop', 'roofSlam', 'roofSnap', 'thud']);
  assert(touchdown[1].level > touchdown[0].level && touchdown[0].delay === 0 && touchdown[1].delay === 0);
  assert(touchdown[2].delay > 0 && touchdown[2].delay < 0.05);
  const race = await page.evaluate(async () => {
    const a = window.app, r = a.race, s = r.garage.sound, c = s.ctx, meter = c.createAnalyser();
    s.out.connect(meter);
    const data = new Float32Array(meter.fftSize);
    const read = async () => {
      await new Promise(resolve => setTimeout(resolve, 500)); meter.getFloatTimeDomainData(data);
      return Math.sqrt(data.reduce((sum, v) => sum + v * v, 0) / data.length);
    };
    const road = await read(), wet = s.road.sides[0].spray.level.value;
    for (const material of ['metal', 'stone', 'car', 'straw', 'earth', 'wood', 'hedge']) {
      s.road.crash({ ...r.game.player.pose, material, strength: 0.4 }, a.camera);
    }
    s.chirp(0.02, 0.5, 'blackbird');
    r.cams.set('cockpit'); r.cams.cut(); a.tick(3); a.frame();
    const cockpit = await read();
    const phase = a.car.wipers.phase, flips = a.car.wipers.flips, time = a.rain.time;
    r.pause(true); a.tick(40); const paused = await read();
    if (phase !== a.car.wipers.phase || flips !== a.car.wipers.flips || time !== a.rain.time) throw Error('Rain or blades advanced on pause');
    const audio = a.controls.audio;
    s.out.disconnect(meter); audio.master.connect(meter);
    r.pause(false); a.tick(3); const resumed = await read();
    audio.master.disconnect(meter);
    return { road, cockpit, wet, paused, resumed, engines: s.engines.msg.length, worklet: s.engines.node instanceof AudioWorkletNode };
  });
  if (process.env.SHOTS) await page.screenshot({ path: process.env.SHOTS + '/cockpit.png' });
  console.log('Race', race);
  assert(race.worklet && race.engines === 6 && race.road > 0.003 && race.cockpit > 0.003 && race.wet > 0 && race.paused < 0.001 && race.resumed > 0.003);
  const raceSound = page.locator('.rh-buttons [data-act="sound"]');
  assert.equal(await raceSound.getAttribute('aria-pressed'), 'true');
  await raceSound.click();
  assert.equal(await page.evaluate(() => window.app.controls.audio.enabled), false);
  await page.keyboard.press('m');
  assert.equal(await raceSound.getAttribute('aria-pressed'), 'true');
  await page.keyboard.press('m');
  await page.evaluate(async local => {
    const a = window.app;
    await a.setDrive(false); a.tick(2);
    if (a.car.wipers.mode !== 'off' || !a.car.wipers.parked) throw Error('The parked wipers moved during the race');
    const blades = a.car.wipers.group;
    blades.updateMatrix();
    if (blades.parent !== a.car.body || !local.every((v, i) => Math.abs(blades.matrix.elements[i] - v) < 1e-6)) throw Error('Wiper transform changed on race exit');
  }, parkedBlades);
  assert.equal(await page.locator('#snd').getAttribute('aria-pressed'), 'false', 'Race mute survived the return to the showroom');
  assert.deepEqual(errors, []);
} finally { await browser.close(); }
