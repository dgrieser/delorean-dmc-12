// Verify that every cabin control follows its function, and works by pointer in 3D.
// Serve the repository on :8123, then: node tools/controltest.mjs
import { chromium } from 'playwright-core';

const URL = process.env.URL || 'http://localhost:8123/web/';
const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', headless: true,
  args: ['--headless=new', '--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=vulkan', '--enable-features=Vulkan'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
const errors = [];
page.on('pageerror', e => errors.push(e.message));
await page.goto(URL + '?still');
await page.waitForFunction(() => document.title === 'READY', null, { timeout: 60000 });

const result = await page.evaluate(() => {
  const a = window.app, C = a.controls, A = a.ui.actions, S = a.sim, L = a.lamps.state, W = a.car.wipers;
  const x = (part, dof) => C.parts[part]?.dof[dof].x;
  const run = s => a.tick(Math.round(s * 60));
  const out = {}, rest = { missing: ['stalkL', 'stalkR', 'key', 'handbrake', 'handbrakeButton', 'lights', 'hazard', 'dimmer', 'hvacMode', 'hvacTemp', 'hvacFan',
    'windowL', 'windowR', 'defrost', 'lighter', 'ashtray', 'mirrorStick', 'mirror', 'glove', 'visorL', 'visorR', 'dome', 'trip', 'volume', 'tune',
    'releaseL', 'releaseR', 'lockL', 'lockR', 'bonnetRelease', 'engineRelease'].filter(k => !C.parts[k]) };
  const check = (name, ok, got) => { out[name] = ok ? 'ok' : `FAILED (${got})`; };
  // does the control move by at least `min` between two states?
  const moves = (name, part, dof, act, min, t = 0.6) => {
    if (!C.parts[part]) { act(); run(t); return; }
    run(1); const before = x(part, dof); act(); run(t); const after = x(part, dof);
    check(name, Math.abs(after - before) >= min && Number.isFinite(after), `${before} to ${after}`);
  };
  // which way does the part really go? height and longitudinal position of its middle, in metres
  const T = window.THREE, box = new T.Box3(), mid = new T.Vector3();
  const where = part => { const n = C.parts[part].node; n.updateWorldMatrix(true, true); box.setFromObject(n, true).getCenter(mid); return [mid.x, mid.y, mid.z]; };
  const goes = (name, part, act, axis, sign, min, t = 0.6) => {
    if (!C.parts[part]) { act(); run(t); return; }
    run(1); const p = where(part)[axis]; act(); run(t); const q = where(part)[axis];
    check(name, (q - p) * sign >= min, `moved ${(q - p).toFixed(4)} m`);
  };
  A.ign(2); run(1);
  moves('key to off', 'key', 'turn', () => A.ign(0), 1.4); moves('key to run', 'key', 'turn', () => A.ign(2), 1.4);
  goes('indicator right, tip up', 'stalkL', () => A.turnTo(1), 1, 1, 0.008); A.turnTo(0); goes('indicator left, tip down', 'stalkL', () => A.turnTo(-1), 1, -1, 0.008); A.turnTo(0); run(0.5); A.turnTo(1);
  a.ui.steer = -4; run(0.3); a.ui.steer = 0; run(0.3); check('indicator cancels after the turn', L.turn === 0, L.turn);
  goes('main beam, stalk away', 'stalkL', () => A.lights(3), 0, 1, 0.004); goes('dipped beam, stalk back', 'stalkL', () => A.lights(2), 0, -1, 0.004);
  moves('horn', 'stalkL', 'push', () => A.horn(true), 0.0035); A.horn(false); A.lights(2);
  moves('lights off', 'lights', 'push', () => A.lights(0), 0.004); moves('parking lamps', 'lights', 'push', () => A.lights(1), 0.002); A.lights(0);
  moves('hazards', 'hazard', 'push', () => A.hazard(), 0.003); A.hazard();
  goes('slow wipe, one notch up', 'stalkR', () => A.wipe('low'), 1, 1, 0.003); goes('fast wipe, two notches up', 'stalkR', () => A.wipe('high'), 1, 1, 0.003); A.wipe('off');
  moves('washer', 'stalkR', 'push', () => A.wash(true), 0.0035); A.wash(false); run(8);
  moves('mode knob', 'hvacMode', 'turn', () => A.hvac('mode', 5), 1); moves('fan knob', 'hvacFan', 'turn', () => A.fan(4), 1);
  moves('temperature knob', 'hvacTemp', 'turn', () => A.hvac('temp', 0), 1); moves('dimmer', 'dimmer', 'turn', () => A.dimmer(0.2), 1);
  moves('window rocker', 'windowL', 'turn', () => A.toll('L'), 0.1); run(3); check('rocker springs back', !C.parts.windowL || Math.abs(x('windowL', 'turn')) < 0.01, x('windowL', 'turn'));
  A.toll('L'); run(3);
  moves('rear window rocker', 'defrost', 'turn', () => A.defrost(), 0.05, 0.12); check('rear window heating on', C.defrost, C.defrost); A.defrost();
  goes('handbrake down', 'handbrake', () => A.handbrake(), 1, -1, 0.03, 1.5); goes('handbrake up', 'handbrake', () => A.handbrake(), 1, 1, 0.03, 1);
  moves('ashtray cover', 'ashtray', 'slide', () => A.flap('ashtray'), 0.06, 1.5); A.flap('ashtray');
  goes('glovebox lid up', 'glove', () => A.flap('glove'), 1, 1, 0.03, 1.5); A.flap('glove');
  for (const f of ['visorL', 'visorR']) { goes(f + ' down', f, () => A.flap(f), 1, -1, 0.03, 1.5); A.flap(f); }
  goes('door locks down', 'lockL', () => A.lock(), 1, -1, 0.006); goes('door locks up', 'lockL', () => A.lock(), 1, 1, 0.006);
  moves('radio volume knob', 'volume', 'turn', () => A.radio('power'), 0.5); moves('radio tuning knob', 'tune', 'turn', () => A.radio('tune', 5), 0.5); A.radio('power');
  for (const [part, panel] of [['releaseL', 'doorL'], ['releaseR', 'doorR'], ['bonnetRelease', 'hood'], ['engineRelease', 'lid']]) {
    moves(part, part, 'turn', () => A.panel(panel), 0.2, 0.2); run(4); check(panel + ' open', !a.car.panels[panel].latched, 'latched'); A.panel(panel); run(6);
  }
  // the lever goes through neutral and is lifted for reverse
  const path = (from, to) => { A.gear(from); run(2); A.gear(to); let lift = 0, crossed = true, last = [...a.car.shift.p];
    for (let i = 0; i < 90; i++) { a.tick(1); const p = a.car.shift.p; lift = Math.max(lift, p[2]); if (Math.abs(p[0] - last[0]) > 0.02 && Math.abs(p[1]) > 0.35 && Math.abs(last[1]) > 0.35) crossed = false; last = [...p]; }
    return { lift, crossed, end: [...a.car.shift.p] }; };
  for (const [f, t, end] of [['1', '2', [-1, -1]], ['2', '3', [0, 1]], ['3', '4', [0, -1]], ['4', '5', [1, 1]], ['5', 'R', [-2, -1]], ['R', 'N', [0, 0]]]) {
    const p = path(f, t);
    check(`shift ${f} to ${t}`, p.crossed && Math.hypot(p.end[0] - end[0], p.end[1] - end[1]) < 0.02 && (t === 'R' ? p.lift > 0.7 : p.lift < 0.05), JSON.stringify(p));
  }
  // the trip meter's print follows the reset at a standstill
  S.trip = 12.3; run(0.1); const odo = a.cluster.odo; S.trip = 0; run(0.1); check('trip reset shows', a.cluster.odo !== odo, odo);
  // power cut in mid-wipe: the blades stand still and the picture may come to rest
  A.ign(2); A.wipe('low'); run(0.7); A.ign(0); run(1); check('wipers stop with the ignition', W.running && !W.moving && W.phase > 0, W.phase);
  A.ign(2); A.wipe('off'); run(4); check('wipers park', !W.moving && W.phase === 0, W.phase);
  // moving trim takes its shadow along
  A.flap('visorL'); run(0.1); check('visor moves', C.moving, C.moving); A.flap('visorL'); run(3); check('controls at rest', !C.moving, C.moving);
  check('clutch released', S.clutch < 0.05, S.clutch);
  for (const p of Object.values(C.parts)) if (![...p.node.position.toArray(), ...p.node.quaternion.toArray()].every(Number.isFinite)) check(p.name + ' pose', false, 'not finite');
  A.ign(0); A.gear('N'); run(2);
  return { out, rest };
});

// by pointer from the driver's seat: press each control where it appears on screen
const pointer = await page.evaluate(() => {
  const a = window.app; a.ui.actions.cam('driver'); a.tick(120); a.rig.pitch = -0.5; a.rig.yaw = -0.35; a.tick(2); a.frame();
  const T = window.THREE, list = [];
  for (const t of a.ui.controls3d.targets) {
    if (!t.box) continue;
    const p = t.box.getCenter(new T.Vector3()).applyMatrix4(t.node.matrixWorld).project(a.camera);
    if (Math.abs(p.x) < 0.95 && Math.abs(p.y) < 0.95 && p.z < 1) list.push([t.name, (p.x * 0.5 + 0.5) * innerWidth, (0.5 - p.y * 0.5) * innerHeight]);
  }
  return list;
});
const reach = [];
for (const [name, px, py] of pointer) {
  const hit = await page.evaluate(([x, y]) => window.app.ui.controls3d.pick({ clientX: x, clientY: y }, true)?.t.name, [px, py]);
  if (hit === name) reach.push(name);
}
const act = async (name, read) => {
  const p = pointer.find(q => q[0] === name);
  if (!p || !reach.includes(name)) return;
  const before = await page.evaluate(read);
  await page.mouse.move(p[1], p[2]); await page.mouse.down(); await page.waitForTimeout(40); await page.mouse.up();
  await page.evaluate(() => window.app.tick(60));
  const after = await page.evaluate(read);
  result.out['pointer: ' + name] = before !== after ? 'ok' : `FAILED (${before})`;
};
await act('key', () => window.app.sim.ignition);
await act('lights', () => window.app.lamps.state.headlights);
await act('hazard', () => window.app.lamps.state.hazard);
await act('hvacMode', () => window.app.controls.hvac.mode);
await act('hvacFan', () => window.app.controls.hvac.fan);
await act('stalkR', () => window.app.car.wipers.mode);
await act('handbrake', () => window.app.sim.handbrake);
await act('shifter', () => window.app.sim.gear);

// the gear lever follows the hand through the gate; the steering wheel stays where it is held
if (reach.includes('shifter')) {
  const at = () => page.evaluate(() => { const a = window.app, t = a.ui.controls3d.targets.find(q => q.name === 'shifter'); a.frame();
    const p = t.box.getCenter(new window.THREE.Vector3()).applyMatrix4(t.node.matrixWorld).project(a.camera); return [(p.x * 0.5 + 0.5) * innerWidth, (0.5 - p.y * 0.5) * innerHeight]; });
  for (const [gear, dx, dy] of [['1', -40, -45], ['2', -40, 45], ['5', 45, -45], ['R', -80, 45]]) {
    await page.evaluate(() => { window.app.ui.actions.gear('N'); window.app.tick(90); });
    const [x, y] = await at();
    await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + dx, y, { steps: 6 }); await page.mouse.move(x + dx, y + dy, { steps: 6 }); await page.mouse.up();
    const got = await page.evaluate(() => String(window.app.sim.gear));
    result.out['lever dragged to ' + gear] = got === gear ? 'ok' : `FAILED (${got})`;
  }
  await page.evaluate(() => { window.app.ui.actions.gear('N'); window.app.tick(60); });
}
result.out['wheel stays held'] = await page.evaluate(() => {
  const a = window.app, held = on => { a.ui.steerHeld = on; a.ui.steer = 2; a.sim.speed = 10; a.ui.input(0.5); return a.ui.steer; };
  const kept = held(true), freed = held(false); a.ui.steer = 0; a.sim.speed = 0;
  return kept === 2 && freed < 2 ? 'ok' : `FAILED (${kept}, ${freed})`;
});

// free roam descends with C, which must not touch the fan
result.out['C in free roam'] = await page.evaluate(() => {
  const a = window.app, C = a.controls, press = () => { for (const t of ['keydown', 'keyup']) document.body.dispatchEvent(new KeyboardEvent(t, { code: 'KeyC', key: 'c', bubbles: true })); };
  a.ui.actions.cam('free'); const f = C.hvac.fan; press(); const free = C.hvac.fan; a.ui.actions.cam('orbit'); press();
  return free === f && C.hvac.fan !== f ? 'ok' : `FAILED (${f}, ${free}, ${C.hvac.fan})`;
});
// drops on the glass: no list of neighbours may run in a circle, whatever dries up, is wiped away or lands
result.out['drops on the glass'] = await page.evaluate(async () => {
  const a = window.app; a.ui.actions.ign(2); a.ui.actions.rain(1);
  for (let k = 0; k < 6; k++) {
    a.tick(60); a.ui.actions.wash(k % 2 === 0); if (k === 2) a.ui.actions.wipe('high'); if (k === 3) a.ui.actions.rain(0); a.tick(60);
    const g = a.rain.glass;
    if (!g) return 'FAILED (no drops)';
    const seen = new Uint8Array(g.next.length);
    for (let c = 0; c < g.head.length; c++) for (let i = g.head[c]; i >= 0; i = g.next[i]) { if (i >= g.n || seen[i]) return `FAILED (round ${k}, drop ${i} of ${g.n})`; seen[i] = 1; }
  }
  a.ui.actions.wash(false); a.ui.actions.wipe('off'); return 'ok';
});

const failed = Object.entries(result.out).filter(([, v]) => v !== 'ok');
console.log(JSON.stringify(result.out, null, 1));
console.log('Not in this model:', result.rest.missing.join(', ') || 'nothing');
console.log('Within the driver\'s reach on screen:', reach.join(', '));
await browser.close();
if (errors.length) { console.error('Page errors:', errors); process.exit(1); }
if (failed.length) { console.error('Failed:', failed); process.exit(1); }
console.log(`All ${Object.keys(result.out).length} control checks passed.`);
