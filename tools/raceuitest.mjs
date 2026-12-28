// The race's controls, cameras, display and menus, driven through real key and touch events and a faked
// gamepad. Time is advanced with app.tick(), so the frame rate does not matter.
//   node tools/raceuitest.mjs [desktop] [language] [pad] [touch] [layout] [rotate] [load]      env: URL, CHROME, SHOTS=<folder for pictures>
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const parts = process.argv.slice(2), wants = p => !parts.length || parts.includes(p);
const url = new URL(process.env.URL || 'http://localhost:8123/web/index.html');
url.searchParams.set('still', '1'); url.searchParams.set('lite', '1');
const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome',
  args: ['--headless=new', '--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=vulkan', '--enable-features=Vulkan', '--autoplay-policy=no-user-gesture-required'] });
const errors = [];

async function open(options, live = false) {
  const context = await browser.newContext(options), page = await context.newPage();
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.text().startsWith('race:')) errors.push(m.text()); });        // the race could not be loaded
  // scenery this test does not need: stubs keep it fast and independent of the assets
  if (!process.env.FULL) for (const part of ['forest', 'village', 'roadside']) await page.route(`**/js/race/${part}.js`, r => r.fulfill({ contentType: 'text/javascript',
    body: "import * as THREE from 'three';\nexport async function build() { return { group: new THREE.Group() }; }" }));
  for (const [name, body] of Object.entries(process.env.STUB ? JSON.parse(fs.readFileSync(process.env.STUB, 'utf8')) : {})) await page.route(`**/js/race/${name}.js`, r => r.fulfill({ contentType: 'text/javascript', body }));
  const to = new URL(url); if (live) to.searchParams.delete('still');                             // the page draws by itself, as for a visitor
  await page.goto(to.href);
  await page.waitForFunction(() => window.app?.ready, null, { timeout: 90000 });
  assert.match(await page.title(), /DeLorean DMC-12/);
  const P = { page, context,
    tick: (n = 1) => page.evaluate(n => window.app.tick(n), n),
    state: () => page.evaluate(() => {
      const a = window.app, R = a.race, g = R.game, c = g.player, d = a.camera.getWorldDirection(new window.THREE.Vector3()), q = c.pose;
      return { phase: g.phase, paused: R.paused, time: g.time, speed: c.speed, s: c.s, lateral: c.lateral, yaw: q.yaw, input: { ...R.input.state }, view: R.cams.view, inside: R.cams.inside,
        near: a.camera.near, fov: a.camera.fov, eye: a.camera.position.toArray(), forward: d.x * Math.cos(q.yaw) - d.z * Math.sin(q.yaw), away: Math.hypot(a.camera.position.x - q.x, a.camera.position.z - q.z),
        above: a.camera.position.y - Math.max(g.course.ground(a.camera.position.x, a.camera.position.z), -99), menu: document.querySelector('#race-ui')?.dataset.menu || '', device: document.querySelector('#race-ui')?.dataset.device,
        laps: g.options.laps, rivals: g.options.rivals, racing: document.body.classList.contains('racing') };
    }),
    place: (s, lateral = 0, speed = 0) => page.evaluate(([s, l, v]) => { const R = window.app.race; R.game.player.reset(s, l, v); R.cams.cut(); }, [s, lateral, speed]),
    // past the lights
    green: async () => { for (let i = 0; i < 12 && (await P.state()).phase === 'countdown'; i++) await P.tick(30); assert.equal((await P.state()).phase, 'race', 'The start lights never went green'); },
    shot: async name => { if (!process.env.SHOTS) return; fs.mkdirSync(process.env.SHOTS, { recursive: true }); await page.evaluate(() => { for (let i = 0; i < 6; i++) window.app.frame(); }); await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }); },
  };
  return P;
}
const entered = async P => { await P.page.waitForFunction(() => window.app.race.active, null, { timeout: 90000 }).catch(async e => { throw new Error(`The race does not start: ${errors.join('; ') || e.message} ${await P.page.locator('#race-load-msg').textContent()}`); }); await P.tick(3); await P.page.waitForFunction(() => document.querySelector('#race-load').hidden, null, { timeout: 20000 }); };
const near = (v, to, text) => assert(Math.abs(v - to) < 1e-3, `${text || 'Steering'}: ${v}, not ${to}`);
const shown = (P, sel) => P.page.locator(sel).isVisible();

try {
  if (wants('language')) {
    const P = await open({ locale: 'de-DE', viewport: { width: 852, height: 393 }, hasTouch: true, isMobile: true });
    const { page } = P;
    const label = sel => page.locator(sel).textContent().then(s => s.trim());
    assert.equal(await page.locator('html').getAttribute('lang'), 'de');
    assert.equal(await label('#help-title'), 'Steuerung');
    assert.equal(await label('[data-ign="1"]'), 'Zünd');
    assert.equal(await label('#trim b'), 'Schwarz');
    await page.locator('#trim').tap();
    assert.equal(await label('#trim b'), 'Grau');
    await page.locator('[data-lang="en"]').tap();
    assert.equal(await label('#trim b'), 'Grey');
    assert.equal(await label('[data-ign="1"]'), 'Acc');
    await page.reload(); await page.waitForFunction(() => window.app?.ready, null, { timeout: 90000 });
    assert.equal(await label('#lang [aria-pressed=true]'), 'EN', 'The explicit choice must survive a reload');
    await page.locator('[data-lang="de"]').tap();
    assert.match(await page.evaluate(() => app.ui.controls3d.targets.find(t => t.name === 'shifter').def.label()), /Schalthebel/);
    await P.shot('garage-de');
    for (const de of [true, false]) {
      if (!de) await page.locator('[data-lang="en"]').tap();
      await page.locator('#race').tap(); await entered(P);
      assert.equal(await label('[data-act=start]'), de ? 'Rennen starten' : 'Start the race');
      assert.equal(await page.locator('[data-act=sound]').getAttribute('title'), de ? 'Ton (M)' : 'Sound (M)');
      assert.equal(await label('.rh-back'), de ? 'Zurück zur Straße' : 'Back to the road');
      assert.equal(await label('.rt-brake'), de ? 'Bremse' : 'Brake');
      assert.equal(await label('.rh-board dt:first-child >> nth=1'), de ? 'Zeit' : 'Time');
      if (de) await P.shot('start-de');
      await page.locator('.rm [data-act=quit]').tap();
      await page.waitForFunction(() => !window.app.race.active); await P.tick(3);
    }
    await P.context.close();
    console.log('Language: browser default, saved preference, cockpit tips, trim and both race languages passed.');
  }

  if (wants('desktop')) {
    const P = await open({ viewport: { width: 1280, height: 720 } }), { page } = P, K = page.keyboard;
    assert.equal(await page.locator('#drive').count(), 0, 'The old drive mode button is still there');
    assert(await shown(P, '#race'), 'No Race button');
    await K.press('g'); await entered(P);
    let S = await P.state();
    assert(S.racing && S.menu === 'start' && S.phase === 'grid', 'G does not lead to the start menu');
    for (const sel of ['.rack', '.brand', '#ui-show', '#ui-toggle', '#help']) assert(!await shown(P, sel), `${sel} shows during the race`);
    if (process.env.FULL) {
      // Use the rendered forest and village, well outside the old roadside strips.
      const contacts = await page.evaluate(() => {
        const { course, game } = app.race, { solids } = game;
        const car = new game.player.constructor(course, { solids });
        function driveInto(x, z, nx, nz, y) {
          car.reset(course.locate(x, z).s);
          Object.assign(car, { _x: x - nx * 2.35, _z: z - nz * 2.35, _y: y,
            _pitch: 0, _yaw: Math.atan2(-nz, nx), vx: nx * 16, vz: nz * 16 });
          car._bounds(1 / 120, nx, -nz, {});
          return car.impact && car.hit.material;
        }
        const tree = driveInto(691.8, 155.4, 1, 0, course.ground(691.8, 155.4));
        const [x, z, u, v, , , base] = course.houseWalls.find(([x, z, u, v]) =>
          Math.hypot(u-x, v-z) > 7 && course.locate(x, z).d > 100 && Math.hypot(x, z) < 800);
        const length = Math.hypot(u-x, v-z);
        return [tree, driveInto((x+u)/2, (z+v)/2, (v-z)/length, (x-u)/length, base + 1)];
      });
      assert.deepEqual(contacts, ['wood', 'stone']);
      // Scrubbing back into a clearing restores the poses without playing the intervening frames.
      const fields = await page.evaluate(() => {
        const { course, world, game } = app.race, part = world.parts.meadows, mesh = part.group;
        function sample(s, clock, phase = 'race', dt = 0) {
          const p = course.at(s), camera = { position: new THREE.Vector3(p.x, p.y + 2, p.z) };
          part.update({ camera, game: { player: game.player, clock, phase } }, dt);
          const poses = [];
          for (let id = 0; id < mesh.instanceCount; id++) if (mesh.getVisibleAt(id)) {
            const m = mesh.getMatrixAt(id, new THREE.Matrix4());
            if (camera.position.distanceTo(new THREE.Vector3().setFromMatrixPosition(m)) < 30) poses.push(m.toArray());
          }
          return poses;
        }
        const grid = sample(221, 0, 'grid', .35);
        const countdown = sample(221, 0, 'countdown');
        const lights = sample(221, 0, 'countdown', .2);
        const green = sample(221, 0);
        const herds = [221, 2046].map(s => {
          const first = sample(s, 1), later = sample(s, 5), back = sample(s, 1);
          // Watch the first animal in each field through a full walk and rest.
          // The batch stores the torso first, followed by neck, skull and jaw.
          const body = new THREE.Matrix4(), head = new THREE.Matrix4(), jaw = new THREE.Matrix4();
          const pos = new THREE.Vector3(), start = pos.clone();
          let travel = 0, low = Infinity, high = 0, closed = Infinity, open = -Infinity;
          for (let frame = 0; frame < 160; frame++) {
            const pose = sample(s, frame / 10);
            pos.setFromMatrixPosition(body.fromArray(pose[0]));
            if (!frame) start.copy(pos);
            travel = Math.max(travel, pos.distanceTo(start));
            const scale = body.getMaxScaleOnAxis();
            pos.setFromMatrixPosition(head.fromArray(pose[2]));
            const height = (pos.y - course.ground(pos.x, pos.z)) / scale;
            low = Math.min(low, height); high = Math.max(high, height);
            jaw.fromArray(pose[3]).premultiply(head.invert());
            closed = Math.min(closed, jaw.elements[1]); open = Math.max(open, jaw.elements[1]);
          }
          return { first, later, back, travel, low, high, chew: open - closed };
        });
        return { grid, countdown, lights, green, herds };
      });
      assert.deepEqual(fields.grid, fields.countdown);
      assert.notDeepEqual(fields.countdown, fields.lights);
      assert.deepEqual(fields.lights, fields.green);
      for (const { first, later, back, travel, low, high, chew } of fields.herds) {
        assert(first.length >= 2 && first.flat().every(Number.isFinite));
        assert.notDeepEqual(first, later);
        assert.deepEqual(first, back);
        assert(travel > 1, 'The animal must walk between grazing spots');
        assert(low < .78 && high > 1, 'The head should lower to graze and come back up');
        assert(chew > .04, 'The lower jaw should move independently of the skull');
      }
    }
    // the menu by keyboard alone
    assert.equal(await page.evaluate(() => document.activeElement.dataset.act), 'start', 'Start is not focused');
    const focus = () => page.evaluate(() => { const e = document.activeElement; return e.closest('.rm-row')?.dataset.row || e.dataset.act; });
    await K.press('ArrowDown'); assert.equal(await focus(), 'quit');
    await K.press('ArrowDown'); assert.equal(await focus(), 'laps', 'The arrow keys do not go round the menu');
    await K.press('ArrowLeft'); await K.press('ArrowLeft'); await K.press('ArrowDown'); assert.equal(await focus(), 'rivals');
    for (let i = 0; i < 6; i++) await K.press('ArrowLeft'); await K.press('ArrowRight'); await K.press('ArrowRight');
    assert.deepEqual(await page.evaluate(() => { const o = JSON.parse(localStorage.getItem('dmc12.race')); return [o.laps, o.rivals]; }), [1, 2], 'The choice is not kept');
    // the flight behind the menu keeps out of the ground
    const low = await page.evaluate(() => { const a = window.app, c = a.camera.position; let low = 99, away = 0; for (let i = 0; i < 66 * 15; i++) { a.tick(1, 1 / 15); low = Math.min(low, c.y - a.race.course.ground(c.x, c.z)); if (a.race.cams.focus) away++; } return [low, away]; });
    assert(low[0] > 0.5, `The menu's flight comes within ${low[0].toFixed(2)} m of the ground`); assert(low[1] > 200, 'The menu never flies over the course');
    await P.shot('menu');
    while (await focus() !== 'start') await K.press('ArrowUp');
    await K.press('Enter'); await P.tick(2); S = await P.state();
    assert(S.phase === 'countdown' && S.menu === '' && S.laps === 1 && S.rivals === 2, 'Enter on Start does not start the chosen race');
    await P.tick(80); assert(await shown(P, '.rh-lights'), 'No start lights'); await P.shot('lights');
    await P.green();

    const motionAt = async speed => {
      await P.place(20, 0, speed); await P.tick(2);
      return page.evaluate(() => app.pipeline.motion);
    };
    assert.equal(await motionAt(10), 0);
    const mid = await motionAt(28);
    assert(mid > 0 && await motionAt(45) > mid);
    for (const on of [false, true]) {
      await K.press('Escape'); await P.tick(1);
      await page.locator(`[data-row="motion"] [data-val="${on}"]`).click();
      await K.press('Escape'); await P.tick(1);
      assert.equal((await motionAt(45)) > 0, on);
    }
    // driving
    await P.place(20); await K.down('ArrowUp'); await P.tick(150); S = await P.state();
    assert(S.input.throttle === 1 && S.speed > 8, `Arrow up: ${S.speed.toFixed(1)} m/s after 2.5 s`);
    let yaw = S.yaw; await K.down('d'); await P.tick(4); S = await P.state(); assert(S.input.steer > 0.4 && S.input.steer < 0.6, 'D does not steer to the right, or a tap is full lock');
    await P.tick(20); S = await P.state(); assert(S.input.steer === 1 && S.yaw < yaw - 0.01, 'The car does not turn right'); await K.up('d');
    yaw = S.yaw; await K.down('ArrowLeft'); await P.tick(40); assert((await P.state()).yaw > yaw + 0.01, 'The car does not turn left'); await K.up('ArrowLeft'); await P.tick(12); assert.equal((await P.state()).input.steer, 0);
    await K.up('ArrowUp'); const fast = (await P.state()).speed; await K.down(' '); await P.tick(30); S = await P.state(); assert(S.input.brake === 1 && S.speed < fast - 2, 'Space does not brake'); await K.up(' ');
    // Slow motion has its own presentation clock. Both the race and the car's instruments wait.
    await K.down('f'); await P.tick(2); assert((await P.state()).input.drift); await K.up('f');
    const frozen = () => page.evaluate(() => [app.race.game.clock, app.sim.odometer, app.sim.fuel, app.race.game.player.pose.x]);
    assert.match(await page.title(), /Jochpass Race/);
    const liveBefore = await frozen(), viewBefore = (await P.state()).view;
    await K.press('v'); await P.tick(2);
    assert(await shown(P, '.rr'), 'No instant replay');
    await page.getByLabel('Replay speed').click(); await page.getByLabel('Replay speed').click();
    assert.equal((await P.state()).view, 'action');
    await page.getByLabel('Replay camera').click();
    assert.equal((await P.state()).view, 'free');
    const playhead = () => page.evaluate(() => app.race.replay.time);
    const startReplay = await playhead(); await P.tick(24);
    near(await playhead() - startReplay, 0.1, 'Quarter speed');
    await page.locator('.rr-play').click(); await P.tick(2);
    const orbit = () => page.evaluate(() => ({ ...app.race.replay.game.orbit }));
    const beforeOrbit = await orbit();
    await page.mouse.move(280, 220); await page.mouse.down(); await page.mouse.move(450, 160); await page.mouse.up();
    await page.mouse.wheel(0, -180);
    await page.waitForFunction(r => app.race.replay.game.orbit.radius < r, beforeOrbit.radius);
    const afterOrbit = await orbit();
    assert.notEqual(afterOrbit.angle, beforeOrbit.angle); assert.notEqual(afterOrbit.pitch, beforeOrbit.pitch);
    for (const speed of [0.125, 2, 8, 1]) {
      await page.getByLabel('Replay speed').click();
      assert.equal(await page.evaluate(() => app.race.replay.rate), speed);
    }
    await page.getByLabel('Replay camera').click();
    assert.equal((await P.state()).view, 'tv');
    const stopped = await playhead(); await P.tick(5); assert.equal(await playhead(), stopped);
    await page.getByLabel('Replay position').press('Home'); await P.tick(1);
    assert(await playhead() < stopped);
    const from = await playhead();
    await page.getByLabel('Fast forward 5 seconds').click(); await P.tick(1);
    near(await playhead(), Math.min(from + 5, await page.evaluate(() => app.race.replay.end)), 'Replay skip forward');
    await page.getByLabel('Rewind 5 seconds').click(); await P.tick(1); near(await playhead(), from, 'Replay skip back');
    assert.deepEqual(await frozen(), liveBefore);
    await K.press('Escape'); await P.tick(1);
    assert(!(await shown(P, '.rr')) && (await P.state()).view === viewBefore);
    // keys of the garage are asleep
    const garage = () => page.evaluate(() => { const a = window.app; return [a.lamps.state.hazard, a.state.rain, a.state.env, a.car.hood.latched, a.rig.mode, a.controls.hvac.fan].join(); });
    const before = await garage(); for (const k of ['t', '/', 'B', '2', 'i']) await K.press(k); await P.tick(3); assert.equal(await garage(), before, 'A key of the garage works during the race');

    // cameras
    await P.place(1900, 0, 18); const views = [];
    for (let i = 0; i < 6; i++) {
      await P.tick(50); S = await P.state(); views.push(S.view); await P.shot('view-' + S.view);
      assert(S.above > 0.25, `${S.view}: ${S.above.toFixed(2)} m above the ground`);
      assert(S.near >= (S.inside ? 0.04 : 0.25), `${S.view}: near plane ${S.near}`); assert.equal(S.inside, S.view === 'cockpit');
      if (S.view !== 'tv') {
        assert(S.forward > 0.8, `${S.view} does not look ahead`);
        await K.down('b'); await P.tick(2); const B = await P.state(); assert(B.forward < -0.5, `${S.view}: B does not look back`); await K.up('b'); await P.tick(2); assert((await P.state()).forward > 0.7, 'The view back stays');
      }
      await K.press('c'); await P.tick(1);
    }
    assert.deepEqual([...views].sort(), ['bonnet', 'bumper', 'chase', 'cockpit', 'far', 'tv'], 'C does not go through all views');
    assert.equal((await P.state()).view, views[0]);
    // the chase camera all round the lap: above the ground, over the road, car in the picture
    const lap = await page.evaluate(() => {
      const a = window.app, R = a.race, v = new window.THREE.Vector3(), bad = [];
      for (const view of ['chase', 'far', 'tv']) {
        R.cams.set(view);
        for (let s = 0; s < R.course.length; s += 97) {
          R.game.player.reset(s, 0, 16); R.cams.cut(); a.tick(24); const c = a.camera, q = R.game.player.pose, l = R.course.locate(c.position.x, c.position.z, R.game.player.s);
          v.set(q.x, q.y + 0.6, q.z).project(c);
          if (Math.abs(v.x) > 0.75 || Math.abs(v.y) > 0.9 || v.z > 1) bad.push(`${view} ${s}: car at ${v.x.toFixed(2)} ${v.y.toFixed(2)}`);
          if (c.position.y - R.course.surface(c.position.x, c.position.z, view === 'tv' ? undefined : R.game.player.s).y < 0.5) bad.push(`${view} ${s}: too low`);
          if (view !== 'tv' && Math.abs(l.lateral) > R.course.at(l.s).half + 0.7) bad.push(`${view} ${s}: ${l.lateral.toFixed(1)} m beside the road`);
        }
      }
      R.cams.set('chase'); return bad;
    });
    assert.deepEqual(lap, [], 'Cameras round the lap');

    // the modelled car goes along: wheels, steering wheel, pedal
    await P.place(3700, 0, 20); await K.down('ArrowUp'); await K.down('ArrowRight'); const turned = () => page.evaluate(() => { const c = window.app.car; return { wheels: Object.values(c.wheels).map(w => w.angle), steer: c.steerWheelAngle, gas: c.pedal.gas }; });
    const w0 = await turned(); await P.tick(12); const w1 = await turned(); await K.up('ArrowUp'); await K.up('ArrowRight');
    assert(w1.wheels.every((a, i) => Math.abs(a - w0.wheels[i]) > 0.5), 'The wheels of the car do not turn'); assert(w1.steer < -0.1, `The steering wheel does not turn right: ${w1.steer}`); assert(w1.gas > 0.9, 'The accelerator pedal does not move');

    // the sign for a sharp bend: in time, on the right side, and it says when it is too fast
    await P.place(3900, 0, 30); await P.tick(8); assert(!await shown(P, '.rh-bend'), 'A bend is announced on the viaduct');
    await P.place(4790, 0, 40); await P.tick(8); assert(await shown(P, '.rh-bend') && await page.evaluate(() => { const e = document.querySelector('.rh-bend'); return e.classList.contains('late') && !e.classList.contains('left') && e.textContent.trim() === '25'; }), 'No sign for the hairpin in the forest'); await P.shot('bend');
    // against the traffic: said loudly, and another message covers it for a moment only
    await page.evaluate(() => { const c = window.app.race.game.player; c.reset(1100, 1, 0); c._yaw += Math.PI; }); await K.down('ArrowUp'); await P.tick(130); await K.up('ArrowUp');
    const stop = () => page.evaluate(() => { const e = document.querySelector('.rh-note'); return !e.hidden && e.classList.contains('stop') && e.textContent; });
    assert.equal(await stop(), 'Wrong way: turn round'); await page.evaluate(() => window.app.race.hud.say('Trackside', 1)); assert(!await stop()); await page.waitForTimeout(20); await P.tick(2); assert(await stop(), 'The warning does not come back');
    await P.place(560, 0, 8); await P.tick(8); assert(await page.evaluate(() => { const e = document.querySelector('.rh-bend'); return !e.hidden && e.classList.contains('left') && !e.classList.contains('late'); }), 'The sign for a slow car before the first hairpin is wrong');

    // from the chase camera to the bonnet the camera travels: it turns all the way, not in one jerk at the end
    const jerk = await page.evaluate(() => { const a = window.app, R = a.race, q = a.camera.quaternion, last = q.clone(); let most = 0, all = 0; R.cams.set('chase'); R.game.player.reset(1500, 0, 0); R.cams.cut(); a.tick(3); last.copy(q); const from = q.clone();
      R.cams.set('bonnet'); for (let i = 0; i < 60; i++) { a.tick(1); most = Math.max(most, last.angleTo(q)); last.copy(q); } all = from.angleTo(q); R.cams.set('chase'); a.tick(3); return [most, all]; });
    assert(jerk[1] > 0.03 && jerk[0] < jerk[1] * 0.5, `The camera jerks on its way: ${jerk}`);

    // back to the road, pause
    await P.place(1000, 7, 0); await P.tick(5); await K.press('r'); await P.tick(2); S = await P.state(); assert(Math.abs(S.lateral) < 3, 'R does not lead back to the road');
    await K.press('Escape'); await P.tick(2); S = await P.state(); assert(S.paused && S.menu === 'pause', 'Esc does not pause'); await P.shot('pause');
    await page.locator('[data-act="replay"]').click(); await P.tick(3);
    await page.locator('.rr button').last().click(); await P.tick(2);
    assert.equal((await P.state()).menu, 'pause', 'Leaving the replay lost the pause menu');
    // The figures are written ten times a second, so they first catch up with the last step; notes run out by the clock on the wall.
    const writes = () => page.evaluate(() => { const list = [], add = l => { for (const m of l) list.push(`${m.type} ${(m.target.closest ? m.target : m.target.parentElement)?.className} ${m.attributeName || ''}`); }, o = new MutationObserver(add); o.observe(document.querySelector('#race-ui'), { subtree: true, childList: true, attributes: true, characterData: true }); window.app.tick(60); add(o.takeRecords()); o.disconnect(); return list; });
    await writes();
    await page.waitForTimeout(4200); await P.tick(2); assert.deepEqual(await writes(), [], 'The display writes to the page although nothing changes');
    const used = () => page.evaluate(() => [window.app.sim.odometer, window.app.sim.fuel]);
    const t = (await P.state()).time, u = await used(); await P.tick(30); assert.equal((await P.state()).time, t, 'The clock runs while paused'); assert.deepEqual(await used(), u, 'A paused car uses fuel or gains miles');
    await K.press('Escape'); await P.tick(2); S = await P.state(); assert(!S.paused && S.menu === '', 'Esc does not resume');
    await page.evaluate(() => dispatchEvent(new Event('blur'))); await P.tick(2); S = await P.state(); assert(S.paused && S.menu === 'pause', 'The race goes on while another window is in front'); await K.press('Escape'); await P.tick(2);
    await page.locator('[data-act="pause"]').click(); await P.tick(2); assert.equal((await P.state()).menu, 'pause', 'The pause button does nothing'); await page.locator('[data-act="resume"]').click(); await P.tick(2); assert(!(await P.state()).paused);

    // the finish
    await page.evaluate(() => { const g = window.app.race.game, e = g.entries[0], d = (g.options.laps - 1) * g.course.length; e.dist = e.at = d + 100; e.passed = (g.options.laps - 1) * 3 + 2; });
    await P.place(6700, 0, 20); await P.page.evaluate(() => { const e = window.app.race.game.entries[0]; e.resets = e.car.resets; e.s = e.car.s; e.dist = e.at = (window.app.race.game.options.laps - 1) * window.app.race.course.length + e.car.s; });
    await K.down('ArrowUp'); for (let i = 0; i < 9 && (await P.state()).menu !== 'finish'; i++) await P.tick(100); await K.up('ArrowUp'); S = await P.state();       // nobody steers: the wall costs time
    assert(S.phase === 'finished' && S.menu === 'finish', `No finish table: ${S.phase} ${S.menu}`); assert.equal(await page.locator('.rm tbody tr').count(), 3); await P.shot('finish');
    await K.press('Enter'); await P.tick(2); assert.equal((await P.state()).phase, 'countdown', 'Race again does not start again');

    // and out
    await K.press('Escape'); await P.tick(2); await page.locator('.rm [data-act="quit"]').click(); await page.waitForFunction(() => !window.app.race.active); await P.tick(3);
    assert.match(await page.title(), /Garage/);
    assert(await shown(P, '.rack') && await shown(P, '.rail #snd') && !await shown(P, '#race-ui') && !await shown(P, '#race-touch'), 'The panel does not come back');
    await K.press('h'); assert(await page.evaluate(() => !window.app.car.hood.latched), 'The garage keys stay asleep');
    await K.press('Escape'); await page.locator('#race').click(); await entered(P); assert.equal((await P.state()).menu, 'start', 'A second race does not start');
    console.log('Keyboard: menu, driving, six cameras round the lap, pause, finish and the way back passed.');
    await P.context.close();
  }

  if (wants('pad')) {
    const P = await open({ viewport: { width: 1280, height: 720 } }), { page } = P;
    await page.evaluate(() => {
      const pad = window.pad = { id: 'Test pad', index: 0, connected: true, mapping: 'standard', timestamp: 0, axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })), rumbles: 0, vibrationActuator: { playEffect: async () => { pad.rumbles++; } } };
      pad.buttons[7].value = 0.5;                                        // a trigger that hangs half pressed must not take over
      navigator.getGamepads = () => [window.unplugged ? null : { ...pad, buttons: pad.buttons.map(b => ({ ...b })), axes: [...pad.axes] }, null, null, null];
      window.button = (i, v) => { pad.buttons[i] = { pressed: v > 0.5, value: v }; };
    });
    const press = async i => { await page.evaluate(i => window.button(i, 1), i); await page.waitForTimeout(8); await P.tick(1); await page.evaluate(i => window.button(i, 0), i); await page.waitForTimeout(8); await P.tick(1); };
    const set = async (i, v) => { await page.evaluate(([i, v]) => window.button(i, v), [i, v]); await page.waitForTimeout(8); await P.tick(2); };
    const stick = async x => { await page.evaluate(x => { window.pad.axes[0] = x; }, x); await page.waitForTimeout(8); await P.tick(2); };
    await page.locator('#race').click(); await entered(P); assert.equal((await P.state()).device, 'keys', 'A resting pad takes over');
    await set(7, 0); await page.waitForTimeout(8); await P.tick(1);
    await press(13); assert.equal((await P.state()).device, 'pad', 'The d-pad does not wake the pad');
    await press(1); assert(!await page.evaluate(() => window.app.race.active || window.app.state.drive || window.app.env.onCourse), 'B in the start menu does not lead back to the car'); await P.tick(3);
    assert.equal(await page.evaluate(() => window.app.car.root.parent.position.length()), 0, 'The car is left on the course'); await page.locator('#race').click(); await entered(P); await press(13);
    const focus = () => page.evaluate(() => { const e = document.activeElement; return e.closest('.rm-row')?.dataset.row || e.dataset.act; });
    for (let i = 0; i < 12 && await focus() !== 'laps'; i++) await press(13);
    assert.equal(await focus(), 'laps'); await press(15); await press(15); await press(14); assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('dmc12.race')).laps), 2);
    for (let i = 0; i < 12 && await focus() !== 'start'; i++) await press(12);
    await press(0); assert.equal((await P.state()).phase, 'countdown', 'A does not start the race'); await P.green();
    await P.place(20); await set(7, 0.7); await P.tick(100); let S = await P.state(); assert(S.input.throttle > 0.6 && S.input.throttle < 0.8 && S.speed > 4, 'RT is not analogue');
    await stick(0.05); assert.equal((await P.state()).input.steer, 0, 'No dead zone'); await stick(0.5); const half = (await P.state()).input.steer; assert(half > 0.12 && half < 0.45, `Half stick steers ${half}`); await stick(1); near((await P.state()).input.steer, 1); await stick(-1); near((await P.state()).input.steer, -1); await stick(0);
    await set(14, 1); await P.tick(1); assert((await P.state()).input.steer > -0.6, 'A tap on the d-pad is full lock'); await P.tick(24); near((await P.state()).input.steer, -1, 'The d-pad does not steer'); await set(14, 0);
    await set(7, 0); await set(0, 1); assert.equal((await P.state()).input.throttle, 1, 'A does not accelerate'); await set(0, 0); await set(6, 0.5); assert((await P.state()).input.brake > 0.4); await set(6, 0); await set(2, 1); assert.equal((await P.state()).input.brake, 1, 'X does not brake'); await set(2, 0);
    const view = (await P.state()).view; await press(3); assert.notEqual((await P.state()).view, view, 'Y does not change the camera');
    await set(4, 1); assert((await P.state()).input.lookBack); await set(4, 0);
    await P.place(1000, 7, 14); await P.tick(30); assert(await page.evaluate(() => window.pad.rumbles) > 0, 'No rumble on the verge');
    await press(8); assert(Math.abs((await P.state()).lateral) < 3, 'View does not lead back to the road');
    await P.place(3765, 0);
    await page.evaluate(() => { const c = app.race.game.player; c._tip(0); c._roll = Math.PI; c._y += 0.6; });
    await P.tick(120);
    assert(await shown(P, '.rh-flip'), 'No flip available on gamepad');
    const overturned = await P.state();
    await press(12);
    assert(!await page.evaluate(() => app.race.game.player.tumbling) && Math.abs((await P.state()).s - overturned.s) < 1,
      'D-pad up did not flip the car in place');
    await press(9); S = await P.state(); assert(S.paused && S.menu === 'pause', 'Menu does not pause'); await press(1); assert(!(await P.state()).paused, 'B does not resume');
    // unplugged in the middle of the race: wait for the driver
    await page.evaluate(() => { window.unplugged = true; const e = new Event('gamepaddisconnected'); e.gamepad = { index: 0 }; dispatchEvent(e); }); await P.tick(2); S = await P.state();
    assert(S.paused && S.device === 'keys', 'Pulling the plug does not pause'); await page.keyboard.press('Escape'); await P.tick(1); await page.keyboard.down('w'); await P.tick(3); S = await P.state(); assert(S.input.throttle > 0 && S.device === 'keys', 'The keyboard does not take over'); await page.keyboard.up('w');
    console.log('Gamepad: menu, analogue pedals and steering, buttons, rumble and unplugging passed.');
    await P.context.close();
  }

  if (wants('touch')) {
    const P = await open({ viewport: { width: 667, height: 375 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 }), { page } = P;
    const cdp = await P.context.newCDPSession(page);
    const touch = (type, points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y, id]) => ({ id, x, y, radiusX: 8, radiusY: 8, force: 1 })) });
    await page.locator('#race').tap(); await entered(P);
    // large pictures make room for the course, but not those that are still being drawn
    assert(await page.evaluate(() => { const c = window.app.cluster; return c.glowTex.source.data === c.glow; }), 'The warning lamps are frozen during the race');
    assert.equal((await P.state()).device, 'touch'); assert(await shown(P, '[data-row="steering"]'), 'No choice of the steering on touch'); assert(!await shown(P, '.rt-pedals'), 'Pedals under the menu');
    await page.locator('[data-act="start"]').tap(); await P.tick(2); await P.green(); await P.place(20);
    assert(await shown(P, '.rt-track') && await shown(P, '.rt-gas') && await shown(P, '.rt-brake'), 'No touch controls');
    const box = async sel => { const b = await page.locator(sel).boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
    const gas = await box('.rt-gas'), brake = await box('.rt-brake');
    // two thumbs: the left one lands off the pad, that spot is the centre
    await touch('touchStart', [[...gas, 1]]); await P.tick(100); let S = await P.state(); assert(S.input.throttle === 1 && S.speed > 4, 'The accelerator does nothing');
    await touch('touchStart', [[...gas, 1], [170, 230, 2]]); await P.tick(2); assert.equal((await P.state()).input.steer, 0, 'The thumb\'s first place is not the centre');
    await touch('touchMove', [[...gas, 1], [200, 236, 2]]); await P.tick(2); S = await P.state(); assert(S.input.steer > 0.15 && S.input.steer < 0.8 && S.input.throttle === 1, `Slide: ${S.input.steer}`);
    await touch('touchMove', [[...gas, 1], [320, 236, 2]]); await P.tick(2); near((await P.state()).input.steer, 1); await P.shot('touch');
    await touch('touchMove', [[...gas, 1], [250, 236, 2]]); await P.tick(2); assert((await P.state()).input.steer < 0.2, 'Steering back does not work at once');
    await touch('touchMove', [[...brake, 1], [250, 236, 2]]); await P.tick(2); S = await P.state(); assert(S.input.brake === 1 && S.input.throttle === 0, 'The thumb cannot roll over to the brake');
    await touch('touchEnd', []); await P.tick(3); S = await P.state(); assert(S.input.steer === 0 && S.input.brake === 0 && S.input.throttle === 0, 'Lifting the thumbs does not let go');
    assert.deepEqual(await page.evaluate(() => [scrollX, scrollY, visualViewport.scale, String(getSelection())]), [0, 0, 1, ''], 'The page scrolled, zoomed or selected');
    // buttons
    await page.locator('[data-act="pause"]').tap(); await P.tick(2); assert.equal((await P.state()).menu, 'pause'); await page.locator('[data-row="steering"] [data-val="buttons"]').tap(); await page.locator('[data-row="auto"] [data-val="true"]').tap(); await page.locator('[data-act="resume"]').tap(); await P.tick(2);
    assert(await shown(P, '.rt-arrows') && !await shown(P, '.rt-track') && !await shown(P, '.rt-gas'), 'The steering buttons do not show'); assert.equal((await P.state()).input.throttle, 1, 'No automatic acceleration');
    const left = await box('.rt-arrow:first-child'), right = await box('.rt-arrow:last-child');
    await touch('touchStart', [[...left, 1]]); await P.tick(4); assert((await P.state()).input.steer > -0.6, 'A tap on the button is full lock'); await P.tick(24); near((await P.state()).input.steer, -1); await touch('touchMove', [[...right, 1]]); await P.tick(28); near((await P.state()).input.steer, 1, 'The thumb cannot roll from one button to the other');
    const pedal = await box('.rt-brake'); await touch('touchStart', [[...right, 1], [...pedal, 2]]); await P.tick(2); S = await P.state(); assert(S.input.brake === 1 && S.input.throttle === 0, 'The brake does not end automatic acceleration'); await touch('touchEnd', []);
    await P.place(3765, 0);
    await page.evaluate(() => { const c = app.race.game.player; c._tip(0); c._roll = Math.PI; c._y += 0.6; });
    await P.tick(120);
    assert(await shown(P, '.rh-flip') && await shown(P, '.rh-back'), 'Missing rollover recovery controls');
    await P.shot('flip');
    const beforeFlip = await P.state();
    await page.locator('.rh-flip').tap(); await P.tick(9);
    const afterFlip = await P.state();
    assert(!await shown(P, '.rh-flip') && Math.abs(afterFlip.s - beforeFlip.s) < 1 &&
      Math.abs(afterFlip.lateral - beforeFlip.lateral) < 1, 'Flip moved the car to the road');
    // tilt, held at an angle of 40 degrees in landscape
    await page.locator('[data-act="pause"]').tap(); await P.tick(2); await page.locator('[data-row="steering"] [data-val="tilt"]').tap(); await page.locator('[data-act="resume"]').tap(); await P.tick(2);
    const tilt = async roll => {                                         // the phone leans back 40 degrees and is turned like a wheel by `roll`, zero at 6
      await page.evaluate(roll => {
        const R = Math.PI / 180, screenAngle = (screen.orientation?.angle ?? 0) * R, back = 40 * R, r = roll * R;
        const sx = -Math.sin(r), sy = Math.cos(r) * Math.cos(back), z = Math.cos(r) * Math.sin(back);      // up, on the screen
        const ux = sx * Math.cos(screenAngle) + sy * Math.sin(screenAngle), uy = -sx * Math.sin(screenAngle) + sy * Math.cos(screenAngle);
        const beta = Math.asin(uy), gamma = Math.atan2(-ux, z);
        for (let i = 0; i < 3; i++) dispatchEvent(new DeviceOrientationEvent('deviceorientation', { alpha: 0, beta: beta / R, gamma: gamma / R }));
      }, roll); await P.tick(40);
    };
    await tilt(6); assert(Math.abs((await P.state()).input.steer) < 0.02, 'Tilt is not zeroed to how the phone is held'); await tilt(18); S = await P.state(); assert(S.input.steer > 0.15 && S.input.steer < 0.7, `Tilt right: ${S.input.steer}`); await tilt(-30); assert((await P.state()).input.steer < -0.95, 'Tilt left'); await P.shot('tilt');
    await page.locator('[data-act="pause"]').tap(); await P.tick(2);
    await page.locator('[data-act="replay"]').tap(); await P.tick(1);
    const track = await page.getByLabel('Replay position').boundingBox();
    assert(track.height >= 44 && track.width > 400, 'Replay track too small');
    const drag = f => [track.x + track.width * f, track.y + 22, 1];
    const tape = () => page.evaluate(() => { const r = app.race.replay; return { paused: r.paused, f: (r.time - r.from) / (r.end - r.from) }; });
    await touch('touchStart', [drag(0.8)]); await P.tick(2);
    assert((await tape()).paused, 'Scrubbing should hold the frame');
    await touch('touchMove', [drag(0.2)]); await P.tick(2);
    assert(Math.abs((await tape()).f - 0.2) < 0.04, 'Scrubbing lost the touch');
    await touch('touchEnd', []); await P.tick(2);
    assert(!(await tape()).paused, 'Replay did not resume');
    await page.locator('.rr-play').tap(); await P.tick(1);
    await touch('touchStart', [drag(0.6)]); await touch('touchEnd', []); await P.tick(1);
    assert((await tape()).paused, 'Paused replay started after seeking');
    await page.getByLabel('Replay camera').tap();
    const orbit = () => page.evaluate(() => ({ ...app.race.replay.game.orbit }));
    const first = await orbit();
    await touch('touchStart', [[200, 150, 1]]); await touch('touchMove', [[270, 110, 1]]);
    await touch('touchEnd', []); await P.tick(2);
    assert.notEqual((await orbit()).angle, first.angle);
    await touch('touchStart', [[200, 120, 1], [400, 120, 2]]);
    await touch('touchMove', [[150, 120, 1], [450, 120, 2]]);
    await touch('touchEnd', []); await P.tick(2);
    assert((await orbit()).radius < first.radius && (await tape()).paused);
    console.log('Touch: slide pad, pedals, buttons, tilt and automatic acceleration passed.');
    await P.context.close();
    // without a sensor tilt falls back to the pad
    const N = await open({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
    await N.page.locator('#race').tap(); await entered(N); assert(await shown(N, '.rm-turn'), 'No word about turning the phone'); await N.page.locator('[data-row="steering"] [data-val="tilt"]').tap(); await N.page.locator('[data-act="start"]').tap(); await N.green();
    await N.tick(150); assert.equal(await N.page.evaluate(() => JSON.parse(localStorage.getItem('dmc12.race')).steering), 'slide', 'Tilt without a sensor leaves the player without steering');
    console.log('Upright phone: hint, and the way out of missing tilt passed.');
    await N.context.close();
  }

  if (wants('layout')) {
    for (const [width, height, phone] of [[360, 640, 1], [667, 375, 1], [844, 390, 1], [390, 844, 1], [1024, 768, 1], [1600, 900, 0], [1280, 640, 0]]) {
      const P = await open({ viewport: { width, height }, ...(phone ? { hasTouch: true, isMobile: true } : {}) }), { page } = P, name = `${width}x${height}`;
      await page.locator('#race').click(); await entered(P);
      const cut = async () => page.evaluate(() => { const r = document.querySelector('.rm-panel').getBoundingClientRect(), m = document.querySelector('.rm'); return [Math.max(0, -r.left, r.right - innerWidth), m.scrollWidth > m.clientWidth, [...document.querySelectorAll('.rm button, .rm-row > span')].filter(b => b.offsetWidth && b.scrollWidth > b.clientWidth + 1).map(b => b.textContent)]; });
      assert.deepEqual(await cut(), [0, false, []], `${name}: start menu`); await P.shot(name + '-start');
      const reach = await page.evaluate(() => { const go = document.querySelector('.rm-go').getBoundingClientRect(); return go.bottom <= innerHeight && go.top >= 0; }); assert(reach, `${name}: Start is out of sight`);
      await page.locator('[data-act="start"]').click(); await P.tick(2); await P.green(); await P.place(560, 0, 20);                // a sharp bend is coming, so its sign is there as well
      await page.evaluate(() => { const h = window.app.race.hud; h.sign('Bad Oberdorf', '1:23.45, 0.31 s faster', 1e6); h.say('Trackside', 1e6); }); await P.tick(8); assert(await shown(P, '.rh-bend'), `${name}: no sign for the bend`);
      for (const steering of phone ? ['slide', 'buttons'] : ['slide']) {
        await page.evaluate(async s => { (await import(new URL('js/race/options.js', location.href).href)).setOption('steering', s); }, steering); await P.tick(2);
        const clash = await page.evaluate(() => {
          const list = ['.rh-board', '.rh-map', '.rh-dial', '.rh-buttons', '.rh-bend', '.rh-sign', '.rh-note', '.rt-track', '.rt-arrows', '.rt-brake', '.rt-gas'].map(s => [s, document.querySelector(s).getBoundingClientRect()]).filter(([, r]) => r.width > 0), bad = [];
          for (const [s, r] of list) if (r.left < 0 || r.top < 0 || r.right > innerWidth || r.bottom > innerHeight) bad.push(s + ' off the screen');
          for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) { const [a, p] = list[i], [b, q] = list[j]; if (p.left < q.right && q.left < p.right && p.top < q.bottom && q.top < p.bottom) bad.push(`${a} over ${b}`); }
          for (const e of document.querySelectorAll('.rh *')) if (e.offsetParent && e.children.length === 0 && e.textContent.trim() && parseFloat(getComputedStyle(e).fontSize) < 13) bad.push('small print: ' + e.textContent);
          return bad;
        });
        assert.deepEqual(clash, [], `${name}, ${steering}`);
      }
      if (phone) await page.evaluate(async () => { (await import(new URL('js/race/options.js', location.href).href)).setOption('steering', 'slide'); });
      await P.shot(name + '-drive');
      // Check the projected view at rest, approaching a bend and at speed in the forest.
      if (phone) {
        const framing = await page.evaluate(() => {
          const a = window.app, R = a.race, car = R.game.player, root = R.ctx.carRoot, v = new window.THREE.Vector3(), bad = [];
          const screenY = p => (1 - p.project(a.camera).y) / 2;
          const brake = document.querySelector('.rt-brake').getBoundingClientRect().top / innerHeight;
          for (const view of ['chase', 'far']) {
            R.cams.set(view);
            for (const [s, speed] of [[100, 0], [1000, 25], [4450, 35]]) {
              car.reset(s, 0, speed); R.cams.cut(); a.tick(8); a.camera.updateMatrixWorld();
              const q = car.pose, center = screenY(v.set(q.x, q.y + 0.6, q.z));
              const road = screenY(R.course.point(car.s + 18, 0, 0, v));
              const bumper = screenY(v.set(-2.1, 0.3, 0).applyQuaternion(root.quaternion).add(root.position));
              if (center < 0.60 || center > 0.72 || center - road < 0.10 || bumper > (innerWidth < innerHeight ? brake : 1))
                bad.push({ view, s, center, road, bumper, brake });
            }
          }
          return bad;
        });
        assert.deepEqual(framing, [], `${name}: mobile chase framing`);
      }
      await page.locator('.rh [data-act="pause"]').click(); await P.tick(2); assert.deepEqual(await cut(), [0, false, []], `${name}: pause menu`); await P.shot(name + '-pause');
      await P.context.close();
    }
    console.log('Layout: nothing overlaps, leaves the screen or gets too small on seven screens.');
  }
  if (wants('rotate')) {
    // Live rendering matters here. Still mode never offsets the lens for the showroom panel.
    const portrait = { width: 412, height: 808 }, landscape = { width: 924, height: 412 };
    const P = await open({ viewport: portrait, hasTouch: true, isMobile: true, deviceScaleFactor: 2.625 }, true), { page } = P;
    await page.waitForFunction(() => app.camera.view?.offsetY > 50 && app.camera.zoom < 0.9);
    await page.locator('#race').tap(); await entered(P);
    await page.locator('[data-act="start"]').tap();
    await page.waitForFunction(() => app.race.game.phase === 'race');
    const check = async size => {
      await page.setViewportSize(size);
      await page.waitForFunction(({ width, height }) => Math.abs(app.camera.aspect - width / height) < 0.001, size);
      await P.place(1000); await P.tick(3);
      const { zoom, shifted, center } = await page.evaluate(() => {
        const q = app.race.game.player.pose, camera = app.camera;
        const center = (1 - new THREE.Vector3(q.x, q.y + 0.6, q.z).project(camera).y) / 2;
        return { zoom: camera.zoom, shifted: !!camera.view?.enabled, center };
      });
      assert.equal(zoom, 1); assert(!shifted);
      assert(center >= 0.60 && center <= 0.72, `Chase center at ${size.width}px is ${center}`);
      assert(!(await P.state()).paused);
    };
    await check(portrait); await check(landscape);
    for (const full of [false, true, false]) {
      await page.getByRole('button', { name: full ? 'Enter fullscreen' : 'Exit fullscreen' }).tap();
      await page.waitForFunction(full => !!document.fullscreenElement === full, full);
      await check(full ? landscape : portrait);
    }
    await P.context.close();
    console.log('Live showroom to race, phone rotation and fullscreen toggle passed.');
  }
  // a file is missing: a readable message, a way back, and the next try goes on with what is there
  if (wants('load')) {
    const P = await open({ viewport: { width: 1000, height: 600 } }), { page } = P, asked = {};
    page.on('request', r => { const f = r.url().split('/').pop(); asked[f] = (asked[f] || 0) + 1; });
    assert.deepEqual(await page.evaluate(() => performance.getEntriesByType('resource').map(e => e.name).filter(n => n.includes('/race/') || n.includes('/course/'))), [], 'Something of the race is loaded with the page');
    const MISSING = ['js/race/race.js', 'js/race/terrain.js', 'ground.gz', 'far.gz', 'race.bin'];                 // one comes back after each try
    for (const f of MISSING) await page.route('**/' + f, r => r.fulfill({ status: 404, contentType: 'text/html', body: 'no' }));
    for (const missing of MISSING) {
      await page.keyboard.press('g'); await page.locator('#race-load-close').waitFor({ timeout: 30000 });
      assert.match(await page.locator('#race-load-msg').textContent(), /could not be loaded/, `${missing}: no message`);
      assert(!await page.evaluate(() => window.app.race.active || window.app.state.drive), `${missing}: half in the race`);
      await page.locator('#race-load-close').click(); assert(!await shown(P, '#race-load'), 'The message stays'); await page.unroute('**/' + missing);
      // the show car is untouched and still works
      assert(await page.evaluate(() => { const a = window.app; a.tick(2); return !a.sim.external && a.car.root.parent.position.length() === 0; }), `${missing}: the car is not where it was`);
    }
    await page.keyboard.press('g'); await entered(P); await page.keyboard.press('Enter'); await P.tick(5); await P.green();
    for (const f of ['sky_lite.jpg', 'far_lite.jpg']) assert.equal(asked[f], 1, `${f} was loaded ${asked[f]} times`);
    // the detailed cabin only stands in while the camera is in it
    await page.evaluate(() => window.app.race.cams.set('cockpit')); await P.tick(3); assert((await P.state()).inside);
    await page.keyboard.down('b'); await P.tick(3); assert(!(await P.state()).inside, 'Looking back shows the car without its outside'); await page.keyboard.up('b'); await P.tick(3); assert((await P.state()).inside);
    // a line that went dead: the next try asks again, and what comes in late is thrown away
    assert.deepEqual(await page.evaluate(async () => {
      const { World } = await import(new URL('js/race/world.js', location.href).href), w = new World({}), late = []; let arrive;
      const first = w.once('part', () => new Promise(r => { arrive = r; }), v => late.push(v)); w.abandon();
      const second = await w.once('part', async () => 'new'); arrive('old'); await first;
      return [second, late, await w.once('part', async () => 'again')];
    }), ['new', ['old'], 'new'], 'A dead line blocks the next try');
    const expected = errors.filter(e => /404|could not|Failed|race:/.test(e)); assert(expected.length >= 3 && expected.length === errors.length, 'Unexpected errors: ' + errors.join('; ')); errors.length = 0;
    // the graphics memory is taken away beside the car, on the page that had to start again: it comes back beside the car
    assert(new URL(page.url()).searchParams.has('race'), 'Code that failed to load did not start the page again');
    await page.evaluate(async () => { await window.app.setDrive(false); window.app.renderer.forceContextLoss(); });
    await page.locator('#lost button').click(); await page.waitForFunction(() => window.app?.ready && !document.getElementById('lost'), null, { timeout: 60000 });
    assert(!new URL(page.url()).searchParams.has('race') && !await page.evaluate(() => window.app.race.active), 'Loading the car again starts the race');
    await P.context.close();
    // into the race and out of it while the page draws by itself: the show car must be as it was
    const L = await open({ viewport: { width: 667, height: 375 }, hasTouch: true, isMobile: true }, true);
    const car = () => L.page.evaluate(() => { const out = []; window.app.car.root.traverse(o => { if (o.isMesh) out.push([o.name, o.visible, o.castShadow, o.layers.mask, o.geometry.index?.count, [].concat(o.material).map(m => !!m.envMap).join()].join(' ')); }); return out; });
    const before = await car();
    for (const wait of [0, 1200]) {                                            // left at once, and after a while
      await L.page.evaluate(() => { window.app.setDrive(true); }); await L.page.waitForFunction(() => window.app.race.active, null, { timeout: 60000 }); if (wait) await L.page.waitForFunction(() => !window.app.race.preparing, null, { timeout: 60000 });
      await L.page.waitForTimeout(wait); await L.page.evaluate(() => window.app.setDrive(false)); await L.page.waitForFunction(() => !window.app.race.preparing, null, { timeout: 60000 }); let changed;
      for (let i = 0; i < 20; i++) { changed = (await car()).filter((v, k) => v !== before[k]); if (!changed.length) break; await L.page.waitForTimeout(250); }      // the lamps fade
      assert.deepEqual(changed.slice(0, 5), [], `The race leaves the show car changed (${changed.length} parts)`);
    }
    await L.context.close();
    console.log('Loading: missing files end in a message, and the next try succeeds without starting over.');
  }
  assert.deepEqual(errors, []);
} finally { await browser.close(); }
