// Pictures of the surroundings along the lap for the reflections in the cars (web/js/race/reflections.js).
// Run again whenever the scenery has changed: every face is drawn by the game itself, with its level of
// detail and light. Radiance c is stored as (c / range)^(1/3).
// usage: node tools/course/probes.mjs [url]     (playwright-core, Chrome; a web server on the repository)
import { chromium } from 'playwright-core';
import { writeFileSync } from 'fs';
import { fileURLToPath } from 'url';

const OUT = fileURLToPath(new URL('../../web/assets/course/car/probes', import.meta.url)), url = process.argv[2] || 'http://localhost:8123/web/index.html?still=1&race=1';
const SIZE = 64, STEP = 20, COLUMNS = 8, RANGE = 12;
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--headless=new', '--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=vulkan', '--enable-features=Vulkan'] });
try {
  const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
  page.on('pageerror', e => console.log(e.message));
  await page.goto(url); await page.waitForFunction(() => document.title === 'READY', null, { timeout: 100000 });
  const count = await page.evaluate(({ SIZE, STEP, COLUMNS, RANGE }) => {
    const A = window.app, T = window.THREE, R = A.race, r = A.renderer, course = R.course, count = Math.round(course.length / STEP), big = SIZE * 2;
    const rt = new T.WebGLCubeRenderTarget(big, { type: T.HalfFloatType, samples: 0 }), cube = new T.CubeCamera(0.2, 12000, rt);
    cube.coordinateSystem = r.coordinateSystem; cube.updateCoordinateSystem();
    const flat = new T.WebGLRenderTarget(big, big, { type: T.HalfFloatType }), px = new Uint16Array(big * big * 4), at = new T.Vector3(), c = document.createElement('canvas');
    c.width = COLUMNS * 6 * SIZE; c.height = Math.ceil(count / COLUMNS) * SIZE;
    const g = c.getContext('2d'), tile = g.createImageData(SIZE, SIZE), garage = R.garage.group, root = A.carRoot || A.car.root.parent;
    const cam = A.camera, keep = { fov: cam.fov, aspect: cam.aspect, near: cam.near };
    window.probe = i => {
      const s = i * course.length / count; course.point(s, 0, 1.0, at);
      R.free = true; garage.visible = root.visible = false; cube.position.copy(at); cube.updateMatrixWorld(true);
      for (let f = 0; f < 6; f++) {
        // the parts of the world choose what to draw by the race's own camera
        const e = cube.children[f]; cam.fov = 90; cam.aspect = 1; cam.near = 0.2; cam.far = 12000; cam.scale.set(1, 1, 1);
        e.matrixWorld.decompose(cam.position, cam.quaternion, cam.scale); cam.projectionMatrix.copy(e.projectionMatrix); cam.projectionMatrixInverse.copy(e.projectionMatrixInverse);
        cam.updateMatrixWorld();
        A.env.focusSun(at, cam);
        const view = { camera: cam, s, speed: 0, inside: false, free: true, view: 'probe' };
        for (let k = 0; k < (i ? 1 : 3); k++) R.world.update(view, 0.016);
        r.shadowMap.needsUpdate = true;
        r.setRenderTarget(flat); r.clear(); r.render(A.scene, cam);
        r.readRenderTargetPixels(flat, 0, 0, big, big, px); r.setRenderTarget(null);
        const half = T.DataUtils.fromHalfFloat;
        for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) for (let k = 0; k < 3; k++) {
          let v = 0; for (const [a, b] of [[0, 0], [1, 0], [0, 1], [1, 1]]) v += Math.min(RANGE, Math.max(0, half(px[((y * 2 + b) * big + x * 2 + a) * 4 + k]) || 0));
          tile.data[(y * SIZE + x) * 4 + k] = 255 * Math.cbrt(v / 4 / RANGE) + 0.5; tile.data[(y * SIZE + x) * 4 + 3] = 255;
        }
        g.putImageData(tile, (i % COLUMNS * 6 + f) * SIZE, Math.floor(i / COLUMNS) * SIZE);
      }
    };
    window.sheet = c;
    return count;
  }, { SIZE, STEP, COLUMNS, RANGE });
  const t0 = Date.now();
  for (let i = 0; i < count; i += 10) await page.evaluate(([a, b]) => { for (let k = a; k < b; k++) window.probe(k); }, [i, Math.min(count, i + 10)]);
  const { data, width, height, length } = await page.evaluate(() => ({ data: window.sheet.toDataURL('image/webp', 0.9), width: window.sheet.width, height: window.sheet.height, length: window.app.race.course.length }));
  const bytes = Buffer.from(data.split(',')[1], 'base64');
  writeFileSync(OUT + '.webp', bytes); writeFileSync(OUT + '.json', JSON.stringify({ count, size: SIZE, columns: COLUMNS, width, height, range: RANGE, length }));
  console.log(count, 'probes,', width, 'x', height, (bytes.length / 1e6).toFixed(2), 'MB,', ((Date.now() - t0) / 1000).toFixed(0), 's');
} finally { await browser.close(); }
