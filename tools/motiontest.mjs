// The picture while the camera moves must look like the finished still from the same place, also when the
// governor has lowered the resolution, and also while the car drives.
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
const backend = process.argv.includes('--gl') ? ['--use-angle=gl'] : ['--use-angle=vulkan', '--enable-features=Vulkan'];
const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome',
  args: ['--headless=new', '--enable-gpu', '--ignore-gpu-blocklist', ...backend] });
const url = new URL(process.env.URL || 'http://localhost:8123/web/'); url.searchParams.set('still', '1');
try {
  const page = await browser.newPage({ viewport: { width: 960, height: 600 } }), errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error' && /shader|webgl|program/i.test(m.text())) errors.push(m.text()); });
  await page.goto(url.href);
  await page.waitForFunction(() => window.app?.ready, null, { timeout: 90000 });
  const r = await page.evaluate(async () => {
    const a = window.app, P = a.pipeline, gl = a.renderer.getContext(), W = gl.drawingBufferWidth, H = gl.drawingBufferHeight, out = {};
    const read = () => { const b = new Uint8Array(W * H * 4); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, b); return b; };
    // mean difference in the middle of the picture, and stray dots per 10,000 pixels: those much brighter or
    // darker than anything next to them in the still picture (broken seams, crawling edges)
    const compare = (p, q, from = 0.25, to = 0.75) => { let sum = 0, stray = 0, n = 0; for (let y = H * from | 0; y < H * to; y++) for (let x = W * 0.15 | 0; x < W * 0.85; x++, n++) {
      const i = (y * W + x) * 4 + 1, v = p[i]; let lo = 255, hi = 0; sum += Math.abs(v - q[i]);
      for (let b = -2; b <= 2; b++) for (let a = -2; a <= 2; a++) { const u = q[i + (b * W + a) * 4]; if (u < lo) lo = u; if (u > hi) hi = u; }
      if (v > hi + 14 || v < lo - 14) stray++; } return { mean: +(sum / n).toFixed(2), stray: +(1e4 * stray / n).toFixed(1) }; };
    const size = q => { P.quality = q; P.setSize(innerWidth, innerHeight, devicePixelRatio); };
    // Sample the visibility channel before lighting and temporal averaging can hide
    // false shadows. Odd dimensions put the half-size pass off the depth grid.
    const visibility = (x0, x1, y0, y1) => [0.895, 0.896].map(q => {  // 859 x 537 and 860 x 538
      size(q); P.cut(); a.frame();
      P.copy.material.uniforms.tSrc.value = P.ao[0].texture; P.draw(P.copy, null);
      const pixels = read(); let sum = 0, n = 0;
      for (let y = H * y0 | 0; y < H * y1; y++) for (let x = W * x0 | 0; x < W * x1; x++, n++)
        sum += pixels[(y * W + x) * 4];
      return +(sum / n).toFixed(1);
    });
    a.rig.orbit.enabled = false;
    // Fix the field of view before comparing sizes. It eases open at startup.
    window.view([-4.16, 3.8, -3.89], [0, 0.64, 0], 50, 'orbit');
    P.temporal = true;
    out.wall = visibility(0.65, 0.85, 0.88, 0.95);
    P.temporal = false; P.tick = 0; size(1);
    const aperture = Object.getOwnPropertyDescriptor(P.lens, 'aperture');
    Object.defineProperty(P.lens, 'aperture', { get: () => 0, set() {}, configurable: true });      // the still has depth of field, motion has not
    const run = (temporal, quality, step) => {
      P.temporal = temporal; P.maxFrames = 48; size(quality); P.cut();
      for (let i = 0; i < 30; i++) { step(i); a.frame(); }
      return read();
    };
    const still = () => { P.temporal = true; size(1); P.cut(); for (let i = 0; i < 48; i++) a.frame(); return read(); };
    // a turn that always ends at the same place
    const turn = i => { const w = 0.6 + (i - 29) * 0.012; a.camera.position.set(Math.cos(w) * 6.4, 1.5, Math.sin(w) * 6.4); a.camera.lookAt(0, 0.6, 0); };
    window.view([Math.cos(0.6) * 6.4, 1.5, Math.sin(0.6) * 6.4], [0, 0.6, 0], 35, 'orbit');
    const merged = run(true, 1, turn), half = run(true, 0.67, turn), plain = run(false, 0.67, turn), calm = still();
    out.full = compare(merged, calm); out.half = compare(half, calm); out.plainHalf = compare(plain, calm);
    // Two single exposures of a stationary scene. Advancing time alone must not put
    // a new layer of grain on the walls. Keep all of the production grade settings.
    P.temporal = false; P.maxFrames = 1; P.cut(); a.frame();
    const first = read(); a.frame(); out.noise = compare(first, read(), 0.7, 0.96).mean;
    // the houses and trees of a photo scene write no depth, yet have to stay sharp while the camera moves
    await a.setEnv('day'); a.tick(4);
    const photo = run(true, 1, turn), photoStill = still();
    out.photo = compare(photo, photoStill, 0.7, 0.96); P.measureBackdrop = () => { P.combine.material.uniforms.uFar.value = 0; };
    out.photoBlind = compare(run(true, 1, turn), photoStill, 0.7, 0.96); delete P.measureBackdrop;
    out.black = calm.reduce((s, v) => s + v, 0) / calm.length;
    Object.defineProperty(P.lens, 'aperture', aperture);
    // the race at 90 mph and about 25 frames a second: the camera follows, so the frames before still count
    a.rig.orbit.enabled = true; await a.setDrive(true);
    const R = a.race, car = R.game.player, s0 = 3700; R.game.options.rivals = 0; R.game.restart(); R.game.phase = 'race'; R.cams.set('chase');
    P.temporal = true; P.maxFrames = 48; size(1); car.reset(s0, 0, 40); R.cams.cut(); a.tick(2); a.frame();
    out.kept = 0; for (let i = 0; i < 8; i++) { a.tick(2); a.frame(); if (P.combine.material.uniforms.uBlend.value < 1) out.kept++; }
    out.driven = +(car.s - s0).toFixed(1);
    // Let the renderer see the whole elapsed time for each exposure, at a repeatable speed.
    const clock = window.THREE.Clock.prototype, delta = clock.getDelta;
    clock.getDelta = () => 1 / 25;
    car.reset(s0, 0, 40); R.cams.cut(); P.cut();
    for (let i = 0; i < 12; i++) a.frame();
    clock.getDelta = delta;
    // Compare the road and verge to the very same frame with the shutter closed.
    // Horizontal differences measure how well vertical lines (e.g. posts) survive.
    const detail = pixels => {
      let sum = 0;
      for (let y = 0; y < H * 0.55; y++) for (let x = 1; x < W; x++) {
        if (x > W * 0.3 && x < W * 0.7) continue;
        const i = (y * W + x) * 4 + 1; sum += Math.abs(pixels[i] - pixels[i - 4]);
      }
      return sum;
    };
    const driving = detail(read());
    P.final.material.uniforms.uShutter.value = 0; P.draw(P.final, null);
    out.road = +(driving / detail(read())).toFixed(3);
    // The open slope above the cross, just before the left bend.
    R.place(788, -0.8);
    out.hill = visibility(0.46, 0.76, 0.56, 0.83);
    await a.setDrive(false);
    return out;
  });
  console.log(JSON.stringify(r));
  assert(r.black > 70, 'The still picture is dark');
  assert(Math.min(...r.wall) > 220, 'The showroom wall casts shadows on itself');
  assert(Math.min(...r.hill) > 205, 'Dark bands cross the hillside ahead of the car');
  for (const [odd, even] of [r.wall, r.hill]) assert(Math.abs(odd - even) < 10, 'Shading jumps as the resolution changes');
  assert(r.noise < 0.2, 'The frozen showroom shimmers');
  assert(r.road > 0.65, 'Too much roadside detail is lost to motion blur');
  assert(r.full.mean < 4 && r.full.stray < 12, 'The moving picture differs from the still one');
  assert(r.half.mean < 6 && r.half.stray < 12, 'The moving picture falls apart at low resolution');
  assert(r.half.stray < r.plainHalf.stray * 0.4, 'Merging frames brings nothing');
  assert(r.photo.mean < r.photoBlind.mean * 0.7, 'The photographed surroundings smear while the camera moves');
  assert(r.driven > 8, 'The car does not drive'); assert(r.kept >= 7, 'Driving fast throws the earlier frames away');
  assert.deepEqual(errors, []);
  console.log('Motion: turning looks like standing still, at full and at lowered resolution.');
  // Compare the phone's precomputed filter to the general filter on exactly
  // the same moving frames, including a non-integer resolution scale.
  await page.close();
  const phone = await browser.newPage({ viewport: { width: 667, height: 375 }, hasTouch: true, isMobile: true });
  phone.on('pageerror', e => errors.push(e.message));
  phone.on('console', m => { if (m.type() === 'error' && /shader|webgl|program/i.test(m.text())) errors.push(m.text()); });
  await phone.goto(url.href);
  await phone.waitForFunction(() => window.app?.ready, null, { timeout: 90000 });
  const parity = await phone.evaluate(async () => {
    const a = window.app, P = a.pipeline, gl = a.renderer.getContext(), material = P.combine.material;
    window.THREE.Clock.prototype.getDelta = () => 1 / 60;
    P.temporal = true; P.maxFrames = 48;
    await a.setDrive(true);
    const R = a.race, result = [];
    if (P.scenePass.samples !== 0) throw new Error('Phone race still multisamples the scene');
    R.game.restart({ rivals: 3 }); R.game.phase = 'race'; R.cams.set('chase');
    const capture = () => {
      P.draw(P.final, null);
      const pixels = new Uint8Array(innerWidth * innerHeight * 4);
      gl.readPixels(0, 0, innerWidth, innerHeight, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      return pixels;
    };
    for (const q of [1, 0.67]) {
      P.quality = q; P.setSize(innerWidth, innerHeight, 1); P.cut();
      if (P.scenePass.samples !== 0) throw new Error('Resizing changed the mobile race target');
      R.game.player.reset(4350, 0, 26); R.cams.cut();
      for (let i = 0; i < 8; i++) a.frame();
      if (!material.defines.NATIVE_SIZE || material.uniforms.uBlend.value >= 1) throw new Error('Mobile history filter inactive');
      const native = capture();
      delete material.defines.NATIVE_SIZE; material.needsUpdate = true;
      P.draw(P.combine, P.accum[0]);
      const general = capture();
      let sum = 0;
      for (let i = 0; i < native.length; i++) sum += Math.abs(native[i] - general[i]);
      result.push(sum / native.length);
      material.defines.NATIVE_SIZE = 1; material.needsUpdate = true;
    }
    await a.setDrive(false);
    if (P.scenePass.samples !== 4) throw new Error('Lost showroom antialiasing on return');
    return result;
  });
  assert.deepEqual(errors, []);
  assert(Math.max(...parity) < 0.1, `Phone temporal filter differs from the general filter: ${parity}`);
  console.log('Mobile filter: mean channel differences', parity);
} finally { await browser.close(); }
