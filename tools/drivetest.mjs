// Into the race and back, from three views: afterwards car, light, camera, picture settings and sound are as before.
// Only doors, lids and side windows stay shut.
// Driving itself: racetest.mjs (without a browser) and raceuitest.mjs (with keys, touch and gamepad).
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--headless=new', '--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=vulkan', '--enable-features=Vulkan', '--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: 800, height: 450 } }), errors = [];
page.on('pageerror', e => errors.push('pageerror: ' + e.message));
page.on('console', m => { if (m.type() === 'error' && !m.text().includes('404')) errors.push('console: ' + m.text().slice(0, 200)); });
await page.goto(process.env.URL || 'http://localhost:8123/web/index.html?lite&still=1');
await page.waitForFunction(() => document.title === 'READY', null, { timeout: 60000 });

const state = () => page.evaluate(() => {
  const a = window.app, S = a.scene, L = a.env.sun, C = L.shadow.camera, R = v => +v.toFixed(3), V = v => v.toArray().filter(Number.isFinite).map(R);
  a.tick(150); a.frame();
  let hidden = 0, layers = 0; a.car.root.traverse(o => { if (o.isMesh) { hidden += !o.visible; layers += o.layers.mask; } });
  return { env: a.state.env, view: a.rig.mode, car: [...V(a.car.root.parent.position), ...V(a.car.root.parent.quaternion)], wheel: R(a.car.steerWheelAngle),
    sim: { ignition: a.sim.ignition, engine: a.sim.engine, gear: a.sim.gear, speed: a.sim.speed, external: !!a.sim.external },
    lamps: a.lamps.state.headlights,
    sun: [...L.color.toArray().map(R), R(L.intensity), ...V(L.position), ...V(a.env.sunTarget.position)], shadow: [C.left, C.right, C.top, C.bottom, C.far, L.shadow.radius, L.shadow.normalBias].map(R),
    light: [R(S.environmentIntensity), S.environment.uuid, S.background?.uuid ?? null, !!S.fog], grade: a.pipeline.grade, exposure: R(a.renderer.toneMappingExposure),
    lens: [a.camera.near, a.camera.far, a.camera.fov, a.camera.zoom].map(R), away: R(a.camera.position.distanceTo(a.car.root.parent.position)), sound: a.state.sound,
    children: S.children.length, hidden, layers, racing: document.body.classList.contains('racing') };
});
const go = on => page.evaluate(async on => { await window.app.setDrive(on); window.app.tick(30); }, on);

for (const [env, prepare] of [['showroom', () => {}], ['sunset', () => page.evaluate(() => { const a = window.app; a.sim.setIgnition(2); a.lamps.state.headlights = 1; a.car.doorL.openUp(); a.tick(240); })],
  ['night', () => page.evaluate(() => { window.app.rig.setMode('driver', true); window.app.tick(60); })]]) {
  if (await page.evaluate(() => window.app.state.env) !== env) await page.evaluate(e => window.app.setEnv(e), env);
  await prepare();
  const before = await state();
  await go(true);
  const race = await page.evaluate(() => { const a = window.app; a.race.game.restart({ laps: 1, rivals: 2 }); a.tick(60); return { active: a.race.active, engine: a.sim.engine, doors: a.car.doorL.theta + a.car.doorR.theta, far: a.camera.far }; });
  assert.deepEqual([race.active, race.engine, race.far], [true, 'running', 16000]); assert(race.doors < 0.02, 'the doors are shut in the race');
  await go(false);
  const after = await state();
  for (const k of Object.keys(before)) assert.deepEqual(after[k], before[k], `${env}: ${k} is not what it was before the race`);
  console.log(`${env}: everything stands as before the race.`);
}
assert.deepEqual(errors, []);
await browser.close();
