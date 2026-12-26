// Which meshes of the show car does the driver see, from the seat and in the mirrors? Paints every mesh in a
// colour of its own and counts pixels. Input for `race_car.py --seat`, needed again when the cabin changes.
// usage: node tools/model/seat_view.mjs out.json [url]        (playwright-core, Chrome; a web server on the repository)
import { chromium } from 'playwright-core';
import { writeFileSync } from 'fs';

const [,, out, url = 'http://localhost:8123/web/index.html?still=1'] = process.argv;
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--headless=new', '--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=vulkan', '--enable-features=Vulkan'] });
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  await page.goto(url);
  await page.waitForFunction(() => document.title === 'READY', null, { timeout: 100000 });
  const seen = await page.evaluate(() => {
    const A = window.app, T = window.THREE, r = A.renderer, car = A.car, render = r.render, first = o => [].concat(o.material)[0];
    A.rig.setMode('driver', true); for (let i = 0; i < 20; i++) A.frame();
    const list = [], n = {};
    // the key garage.js uses: a name, and which one of that name in the order of the scene graph
    car.root.traverse(o => { if (!o.isMesh) return; const k = n[o.name] = (n[o.name] ?? -1) + 1; let v = true; for (let p = o; p && p !== A.scene; p = p.parent) v &&= p.visible; if (v) list.push({ o, key: `${o.name}#${k}`, seat: 0, mirror: 0 }); });
    const paint = list.map(({ o }, i) => { const m = new T.MeshBasicMaterial({ color: new T.Color().setRGB((i + 1 & 15) / 15, (i + 1 >> 4 & 15) / 15, (i + 1 >> 8) / 15), side: first(o).side, toneMapped: false }); m.onBeforeCompile = s => { s.fragmentShader = s.fragmentShader.replace('#include <colorspace_fragment>', ''); }; return m; });
    const clear = list.map(({ o }) => first(o).transparent), W = 2600, H = 840, rt = new T.WebGLRenderTarget(W, H), px = new Uint8Array(W * H * 4);
    const pass = (cam, into) => {
      const mats = list.map(({ o }) => o.material), away = A.scene.children.filter(c => c.visible && !c.getObjectById(car.root.id)), bg = A.scene.background, rt0 = r.getRenderTarget(), auto = r.shadowMap.autoUpdate;
      away.forEach(c => { c.visible = false; }); A.scene.background = null; r.shadowMap.autoUpdate = false;
      for (const glass of [false, true]) {                      // glass hides nothing, but may be seen itself
        list.forEach(({ o }, i) => { o.material = paint[i]; o.visible = glass || !clear[i]; });
        r.setRenderTarget(rt); r.setClearColor(0, 1); r.clear(); render.call(r, A.scene, cam); r.readRenderTargetPixels(rt, 0, 0, W, H, px);
        for (let k = 0; k < px.length; k += 4) { const i = Math.round(px[k] / 17) + Math.round(px[k + 1] / 17) * 16 + Math.round(px[k + 2] / 17) * 256 - 1; if (i >= 0 && (!glass || clear[i])) list[i][into]++; }
      }
      list.forEach(({ o }, i) => { o.material = mats[i]; o.visible = true; }); away.forEach(c => { c.visible = true; }); A.scene.background = bg; r.setRenderTarget(rt0); r.shadowMap.autoUpdate = auto;
    };
    const deg = Math.PI / 180, cam = new T.PerspectiveCamera(100, Math.tan(75 * deg) / Math.tan(50 * deg), 0.03, 200), M = car.body.matrixWorld, eye = car.cameraEyes.driver;
    cam.layers.enableAll();
    // the head moves with bends and brakes (cams.js), and turns a little
    for (const [x, y, z] of [[0, 0, 0], [0.035, -0.02, 0], [-0.02, 0, 0.055], [0, -0.012, -0.055], [0.03, -0.02, 0.05]]) for (const yaw of [-0.12, 0.12]) {
      cam.position.set(eye[0] + x, eye[1] + y, eye[2] + z).applyMatrix4(M); cam.up.set(0, 1, 0).transformDirection(M);
      cam.lookAt(new T.Vector3(Math.cos(yaw), -0.08, Math.sin(yaw)).transformDirection(M).add(cam.position)); cam.updateMatrixWorld(); pass(cam, 'seat');
    }
    r.render = function (s, c) { render.call(r, s, c); if (c === A.mirrors.camera && s === A.scene) pass(c, 'mirror'); };
    A.mirrors.invalidate(); for (let i = 0; i < 12; i++) A.frame();
    r.render = render;
    return { eye: [...eye], meshes: list.map(l => ({ key: l.key, seat: l.seat, mirror: l.mirror, tris: (l.o.geometry.index?.count ?? l.o.geometry.attributes.position.count) / 3 })) };
  });
  writeFileSync(out, JSON.stringify(seen));
  console.log(seen.meshes.length, 'meshes,', seen.meshes.reduce((a, m) => a + m.tris, 0), 'triangles, seen:', seen.meshes.filter(m => m.seat || m.mirror).length);
} finally { await browser.close(); }
