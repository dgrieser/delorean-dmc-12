// Clicks through the control rack in the live app and reports state + errors.
// Time is advanced with app.tick() so the test does not depend on the (software) frame rate.
import { chromium } from 'playwright-core';
const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--headless=new', '--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=vulkan', '--enable-features=Vulkan', '--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: 800, height: 450 } });
const errors = [];
page.on('pageerror', e => errors.push('pageerror: ' + e.message));
page.on('console', m => { if (m.type() === 'error' && !m.text().includes('404')) errors.push('console: ' + m.text().slice(0, 200)); });
await page.goto('http://localhost:8123/web/index.html?lite&still=1');
await page.waitForFunction(() => document.title === 'READY', null, { timeout: 300000 });
const snap = async (label) => {
  const s = await page.evaluate(() => {
    const a = window.app, c = a.car, s = a.sim, L = a.lamps;
    return { doorL: +(c.doorL.theta * 57.3).toFixed(0), hood: +(c.hood.theta * 57.3).toFixed(0), lid: +(c.lid.theta * 57.3).toFixed(0),
      ign: s.ignition, eng: s.engine, rpm: Math.round(s.rpm), mph: +s.speedMph.toFixed(1), gear: s.gear, lights: L.state.headlights,
      hazard: L.state.hazard, flash: L.flasher.on, wiper: c.wipers.mode, wphase: +c.wipers.phase.toFixed(2), cam: a.rig.mode, env: a.state.env,
      toll: +(c.toll.L?.pos ?? -1).toFixed(2), x: +s.x.toFixed(2), coolF: Math.round(s.coolantF), volts: +s.volts.toFixed(1) };
  });
  console.log(label.padEnd(16), JSON.stringify(s));
};
const tick = sec => page.evaluate(n => window.app.tick(n), Math.round(sec * 60));
const click = sel => page.evaluate(q => document.querySelector(q).click(), sel);
const hold = async (sel, sec) => {
  await page.evaluate(q => document.querySelector(q).dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })), sel);
  await tick(sec);
  await page.evaluate(q => document.querySelector(q).dispatchEvent(new PointerEvent('pointerup', { bubbles: true })), sel);
};
const key = async (code, sec = 0) => {
  await page.evaluate(c => dispatchEvent(new KeyboardEvent('keydown', { code: c })), code);
  if (sec) await tick(sec);
  await page.evaluate(c => dispatchEvent(new KeyboardEvent('keyup', { code: c })), code);
};
await snap('loaded');
await click('[data-ign="2"]'); await hold('[data-ign="3"]', 2.5); await tick(1); await snap('running');
await click('#hbrake'); await click('#drive'); await tick(1); await click('[data-gear="1"]');
await hold('#throttle', 4); await snap('accelerating');
await hold('#brake', 5); await snap('braked to stop');
await tick(3); await snap('idling in gear');
await click('[data-gear="R"]'); await hold('#throttle', 2); await snap('reversing');
await hold('#brake', 2); await click('[data-gear="N"]'); await tick(1); await snap('neutral');
const cam = await page.evaluate(() => window.app.camera.position.toArray().map(v => +v.toFixed(2)));
console.log('camera', cam);
// every exterior view rides along, and leaving drive mode brings camera and car back together
const near = () => page.evaluate(() => { window.app.tick(120); const a = window.app; return a.car.root.worldToLocal(a.camera.position.clone()).length(); });
await click('[data-gear="3"]'); await page.evaluate(() => { window.app.sim.speed = 20; }); await tick(3);
for (const [view, act] of [['orbit', () => click('[data-cam="orbit"]')], ['wheel shot', () => click('[data-shot="wheel"]')], ['cinematic', () => click('[data-cam="cinematic"]')],
  ['free', () => click('[data-cam="free"]')], ['drive off', () => click('#drive')]]) {
  await act(); const d = await near();
  if (!(d < 14)) errors.push(`${view}: camera is ${d.toFixed(0)} m from the car`);
}
console.log('ERRORS:', errors.length ? errors.join('\n') : 'none');
await browser.close();
if (errors.length) process.exit(1);
