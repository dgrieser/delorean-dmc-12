import { Wildlife } from './wildlife.js';
// The forests of the course: 90,000 real trees, found in the surface model of the state survey
// (tools/course/forest.py), and what grows on the ground between them (forest-ground.js).
//
// Within 100 m a tree is built from photographed branches, in two levels of detail (forest-models.js);
// further away it is a picture of the same tree, taken from 24 directions when the race loads, with its
// slopes, so that sun and sky light it like the real one; a painted tile of leaves and needles adds what the
// pictures are too coarse for, and no two trees bulge alike. Which tree is drawn how is decided per frame for
// the trees around the camera, by chunk for the rest; all lists live in buffers that are allocated once.
import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { fetchBinary, fetchPicture } from '../fetchbin.js';
import { SUN, shadowRange } from './light.js';
import { KINDS, model, SAPLING, BEECH, MAPLE, HAZEL } from './forest-models.js';
import { treeMaterial, treeShadow, captureMaterial, farMaterial, foliage, WIND, VIEWS, HIGH, LOW } from './forest-shade.js';
import { buildGround } from './forest-ground.js';

const BASE = 'assets/course/forest/', STRIDE = 12, ROW = 512, CHUNK = 100;
const breathe = () => new Promise(r => setTimeout(r));

export async function picture(name, { srgb = false, aniso = 4 } = {}) {
  const b = await createImageBitmap(await fetchPicture(BASE + name), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  const t = new THREE.Texture(b); t.flipY = false; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.anisotropy = aniso;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace; t.onUpdate = () => { b.close(); t.onUpdate = null; }; t.needsUpdate = true;
  return t;
}

/** A list of instances that is filled anew whenever needed, without allocating. */
export class Flock {
  constructor(shape, material, capacity, stride, layout) {
    this.data = new Float32Array(capacity * stride); this.capacity = capacity; this.stride = stride; this.count = 0;
    const g = this.geometry = new THREE.InstancedBufferGeometry(); g.setIndex(shape.index);
    for (const n in shape.attributes) g.setAttribute(n, shape.attributes[n]);
    this.buffer = new THREE.InstancedInterleavedBuffer(this.data, stride, 1); this.buffer.setUsage(THREE.DynamicDrawUsage);
    for (const [n, size, offset] of layout) g.setAttribute(n, new THREE.InterleavedBufferAttribute(this.buffer, size, offset));
    g.instanceCount = 0; this.range = { start: 0, count: 0 };
    this.mesh = new THREE.Mesh(g, material); this.mesh.frustumCulled = false; this.mesh.matrixAutoUpdate = false; this.mesh.visible = false;
  }
  clear() { this.count = 0; }
  take(all, i) { if (this.count >= this.capacity) return; const s = this.stride, d = this.data; for (let k = 0, a = i * s, b = this.count * s; k < s; k++) d[b + k] = all[a + k]; this.count++; }
  takeRun(all, from, n) { n = Math.min(n, this.capacity - this.count); if (n <= 0) return; const d = this.data, s = this.stride; for (let a = from * s, b = this.count * s, e = a + n * s; a < e; a++, b++) d[b] = all[a]; this.count += n; }
  // send what is in the list to the graphics card
  done(first = 0) {
    this.geometry.instanceCount = this.count; this.mesh.visible = this.count > 0;
    if (first >= this.count * this.stride) return;
    const u = this.buffer.updateRanges;
    // Another update may still be waiting for its first draw.
    const pending = u.length ? this.range.start + this.range.count : 0;
    this.range.start = u.length ? Math.min(first, this.range.start) : first;
    this.range.count = Math.max(this.count * this.stride, pending) - this.range.start;
    u.length = 0; u.push(this.range); this.buffer.needsUpdate = true;
  }
}
// Trees only change when the list of visible instances changes. Keep
// the previous order for each view and skip uploading identical prefixes.
class Trees extends Flock {
  constructor(...args) {
    super(...args);
    this.ids = new Int32Array(this.capacity).fill(-1);
  }
  clear() { super.clear(); this.first = this.capacity; }
  take(all, i) {
    if (this.count === this.capacity) return;
    if (this.ids[this.count] === i) { this.count++; return; }
    this.first = Math.min(this.first, this.count);
    this.ids[this.count] = i;
    super.take(all, i);
  }
  done() { super.done(this.first * this.stride); }
}

export const TREE_LAYOUT = [['aSpot', 4, 0], ['aForm', 4, 4], ['aRoom', 1, 8]], FAR_LAYOUT = [['aTree', 1, 0]];

// All trees as instance data: foot, size | turn, width, tint, shaded part | neighbours, kind
function unpack(bin, meta, course, kinds) {
  const n = meta.count, U = new Uint16Array(bin, 0, n * 3), B = new Uint8Array(bin, n * 6), all = new Float32Array(Math.ceil(n / ROW) * ROW * STRIDE), g = course.grid;
  let s = 4711; const rnd = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
  // cells of 20 m that lie by the road
  const by = new Uint8Array(150 * 150), v = new THREE.Vector3();
  for (let m = 0; m < course.length; m += 10) { course.point(m, 0, 0, v); const cx = Math.floor((v.x + 1500) / 20), cz = Math.floor((v.z + 1500) / 20); for (let a = -2; a <= 2; a++) for (let b = -2; b <= 2; b++) if (cx + a >= 0 && cx + a < 150 && cz + b >= 0 && cz + b < 150) by[(cz + b) * 150 + cx + a] = 1; }
  // on a slope as low as the lower side of the stem, or it would hang in the air there
  const foot = (x, z, h) => { const r = Math.min(0.8, Math.max(0.15, 0.1 + 0.024 * h)) * 0.71; return Math.min(course.ground(x - r, z - r), course.ground(x + r, z - r), course.ground(x - r, z + r), course.ground(x + r, z + r)) - 0.05; };
  for (let i = 0; i < n; i++) {
    const x = U[i] / 20 - 1500, z = U[n + i] / 20 - 1500, h = B[i] / 5, o = i * STRIDE; let kind = B[2 * n + i], wide = B[n + i] / 128;
    // a bush of more than man's height is a young tree: its leaves do not grow with it
    if (kind === HAZEL && h > 3.6) { kind = i % 3 ? BEECH : MAPLE; wide = Math.min(1.5, wide * kinds[HAZEL].r / kinds[kind].r * 0.8); }
    // From above and from afar a wood is a closed cover of crowns, with no stems to be seen; the state's surface model
    // only shows the tops of the crowns, so they come out too narrow.
    else if (kind < HAZEL && kind !== SAPLING && h > 8 && !by[Math.floor((z + 1500) / 20) * 150 + Math.floor((x + 1500) / 20)]) {
      if (kind < SAPLING) wide = Math.min(1.7, wide * 1.22);
      else { const r = kinds[kind].r * wide; if (i % 4) kind = BEECH; wide = Math.min(1.45, r / kinds[kind].r * 1.3); }
    }
    const inside = x > g.x0 + 2 && z > g.z0 + 2 && x < g.x0 + (g.nx - 3) * g.step && z < g.z0 + (g.nz - 3) * g.step;
    all[o] = x; all[o + 1] = inside ? foot(x, z, h) : U[2 * n + i] / 50 - 100; all[o + 2] = z; all[o + 3] = h / kinds[kind].h;
    all[o + 4] = rnd() * Math.PI * 2; all[o + 5] = wide; all[o + 6] = B[3 * n + i] / 255; all[o + 7] = B[4 * n + i] / 200; all[o + 8] = B[5 * n + i] / 200; all[o + 9] = kind;
  }
  return all.subarray(0, n * STRIDE);
}

// Photograph every kind of tree from all sides, into one atlas of 16 pictures by 12 or 8.
function photograph(renderer, shapes, atlases, rounds, lite) {
  const { rings: RINGS, low: RING0, step: RING_STEP } = rounds, cw = 128, ch = cw * 2, W = cw * VIEWS * 2, BAND = ch * RINGS, H = BAND * 4, up = new THREE.Vector3(0, 1, 0);
  const scene = new THREE.Scene(), cam = new THREE.OrthographicCamera(0, W, BAND, 0, -100, 100), kinds = [], M = new THREE.Matrix4(), T = new THREE.Matrix4(), to = new THREE.Vector3(), mats = {};
  for (const a of ['conifer', 'broad']) mats[a] = captureMaterial(atlases[a]);
  shapes.forEach((shape, k) => {
    const K = KINDS[k]; shape.computeBoundingBox(); const b = shape.boundingBox, half = Math.max(-b.min.x, b.max.x, -b.min.z, b.max.z) * 1.02, tall = K.h * 0.5 + half * 0.36;
    kinds.push(new THREE.Vector4(K.h, half, tall, 1));
    for (let r = 0; r < RINGS; r++) for (let v = 0; v < VIEWS; v++) {
      const el = (RING0 + RING_STEP * r) * Math.PI / 180, az = v / VIEWS * Math.PI * 2; to.set(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el));
      const mesh = new THREE.Mesh(shape, mats[K.atlas]); mesh.frustumCulled = false; mesh.matrixAutoUpdate = false; mesh.userData.band = k >> 1;
      // into the camera's frame, then to the size and place of its cell
      M.lookAt(to, new THREE.Vector3(), up).transpose();
      mesh.matrix.makeTranslation(((k % 2) * VIEWS + v + 0.5) * cw, ((k >> 1) * RINGS + r + 0.5) * ch, 0).multiply(T.makeScale(cw / 2 / half, ch / 2 / tall, 1)).multiply(M).multiply(T.makeTranslation(0, -K.h / 2, 0));
      scene.add(mesh);
    }
  });
  const keep = { rt: renderer.getRenderTarget(), auto: renderer.autoClear, sm: renderer.shadowMap.needsUpdate, colour: renderer.getClearColor(new THREE.Color()), alpha: renderer.getClearAlpha() };
  renderer.shadowMap.needsUpdate = false; renderer.setClearColor(0x000000, 0); renderer.autoClear = true;
  // two kinds at a time: the whole atlas with four samples would take 130 MB for a moment, too much for a phone
  const raw = new THREE.WebGLRenderTarget(W, BAND, { samples: 4, generateMipmaps: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter }), out = [];
  const copy = new FullScreenQuad(new THREE.ShaderMaterial({ uniforms: { t: { value: raw.texture } }, depthTest: false, depthWrite: false, blending: THREE.NoBlending,
    vertexShader: 'varying vec2 v; void main() { v = uv; gl_Position = vec4( position.xy, 0.0, 1.0 ); }', fragmentShader: 'varying vec2 v; uniform sampler2D t; void main() { gl_FragColor = texture2D( t, v ); }' }));
  for (let what = 0; what < 2; what++) {
    for (const m of Object.values(mats)) m.uniforms.uWhat.value = what;
    const q = what && lite ? 2 : 1, rt = new THREE.WebGLRenderTarget(W / q, H / q, { depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter });
    rt.scissorTest = true;
    for (let band = 0; band < 4; band++) {
      for (const m of scene.children) m.visible = m.userData.band === band;
      cam.bottom = band * BAND; cam.top = cam.bottom + BAND; cam.updateProjectionMatrix(); renderer.setRenderTarget(raw); renderer.render(scene, cam);
      rt.viewport.set(0, cam.bottom / q, W / q, BAND / q); rt.scissor.copy(rt.viewport); renderer.setRenderTarget(rt); copy.render(renderer);
    }
    out.push(rt);
  }
  renderer.setRenderTarget(keep.rt); renderer.autoClear = keep.auto; renderer.shadowMap.needsUpdate = keep.sm; renderer.setClearColor(keep.colour, keep.alpha);
  raw.dispose(); copy.material.dispose(); copy.dispose(); for (const m of Object.values(mats)) m.dispose();
  return { colour: out[0].texture, slope: out[1].texture, targets: out, kinds };
}

export async function build(ctx) {
  const { course, lite, renderer, progress } = ctx, tag = lite ? '_s' : '', group = new THREE.Group();
  let got = 0; const step = v => { progress(Math.min(0.95, ++got / 11)); return v; }, get = p => p.then(step), aniso = lite ? 2 : 4;
  const json = f => fetch(BASE + f).then(r => { if (!r.ok) throw new Error(`${f}: ${r.status}`); return r.json(); });
  const [rects, meta, bin, cm, cn, bm, bn, pm, pn] = await Promise.all([get(json('cards.json')), get(json('trees.json')), get(fetchBinary(BASE + 'trees.bin')),
    get(picture(`conifer${tag}.webp`, { srgb: true, aniso })), lite ? null : get(picture('conifer_n.webp', { aniso: 2 })), get(picture(`broad${tag}.webp`, { srgb: true, aniso })), lite ? null : get(picture('broad_n.webp', { aniso: 2 })),
    get(picture(`plants${tag}.webp`, { srgb: true, aniso })), lite ? null : get(picture('plants_n.webp', { aniso: 2 }))]);
  const barks = (a, b) => [new THREE.Vector4(...a), new THREE.Vector4(...b)];
  const atlases = { conifer: { map: cm, normals: cn, bark: barks(rects.conifer.bark, rects.conifer.bark) }, broad: { map: bm, normals: bn, bark: barks(rects.broad.bark, rects.broad.bark2) } }, gain = { conifer: [0.48, 0.61, 0.64], broad: [0.70, 0.73, 0.75] }, grain = foliage();

  // metres at which the levels take over from each other
  // Overlap the two branch meshes and the distant atlas well ahead of
  // the chase camera. Both sides of each fade share the same endpoints.
  const ranges = (a, b, c, d) => [[0, 0, a, b], [a, b, c, d], [c, d, lite ? 1500 : 2600, lite ? 1700 : 3000]];
  const SPAN = lite ? ranges(29, 36, 82, 98) : ranges(46, 56, 114, 136);
  const LEAFY = lite ? ranges(34, 41, 90, 106) : ranges(52, 62, 120, 144), span = {};
  for (const [a, S] of [['conifer', SPAN], ['broad', LEAFY]]) span[a] = S.map(s => new THREE.Vector4(s[0] - 1, s[1] - 0.999, s[2], s[3]));
  const CAP = lite ? [100, 480] : [320, 1250], RICH = a => lite ? { fine: 0.6, dense: a === 'broad' ? 1.35 : 1 } : { dense: 1.45 };
  // In the cockpit the mirrors draw the scene again. They only get the trees behind the car, all in the coarser
  // level, and the picture ahead does without those.
  const flocks = [], shades = [], near = [], behind = [], eye = { main: null, open: false, lens: 1 }, rear = {};
  const forward = f => { f.mesh.onBeforeRender = (r, s, camera) => { f.geometry.instanceCount = eye.open && camera !== eye.main ? 0 : f.count; }; };
  const astern = f => { f.mesh.onBeforeRender = (r, s, camera) => { f.geometry.instanceCount = camera === eye.main ? 0 : f.count; }; };
  for (const a in span) rear[a] = new THREE.Vector4(-1, -0.999, span[a][1].z, span[a][1].w);
  for (let k = 0; k < KINDS.length; k++) {
    const K = KINDS[k], A = atlases[K.atlas], row = [];
    for (let l = 0; l < 3; l++) {
      const shape = model(k, l, rects[K.atlas], l === 1 && !lite ? { dense: 1.15 } : RICH(K.atlas)); if (l === 0) near.push(shape);
      if (l === 2) {
        const f = new Trees(shape, new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }), lite ? 460 : 920, STRIDE, TREE_LAYOUT), g = f.geometry;
        // only for the sun: the list is empty again when the camera's turn comes
        f.mesh.castShadow = true; f.mesh.customDepthMaterial = treeShadow({ map: A.map, tall: K.h });
        f.mesh.onBeforeRender = () => { g.instanceCount = 0; };
        f.mesh.onBeforeShadow = () => { g.instanceCount = f.count; }; f.mesh.onAfterShadow = () => { g.instanceCount = 0; }; shades.push(f); group.add(f.mesh);
      }
      if (l === 2) continue;
      const f = new Trees(shape, treeMaterial({ ...A, grain, grainy: l === 1, tall: K.h, span: span[K.atlas][l], lite, gain: gain[K.atlas], thin: K.atlas === 'broad' ? 1 : 0.15 }), CAP[l], STRIDE, TREE_LAYOUT);
      f.mesh.renderOrder = l; f.mesh.name = `tree ${k}.${l}`; row.push(f); group.add(f.mesh); forward(f);
      if (l === 1) { const b = new Trees(lite ? shape : model(k, 1, rects[K.atlas], { dense: 0.8 }), treeMaterial({ ...A, grain, grainy: true, tall: K.h, span: rear[K.atlas], lite, gain: gain[K.atlas], thin: K.atlas === 'broad' ? 1 : 0.15 }), lite ? 120 : 400, STRIDE, TREE_LAYOUT); b.mesh.renderOrder = 1; b.mesh.name = `tree ${k} in mirrors`; astern(b); behind.push(b); group.add(b.mesh); }
    }
    flocks.push(row); await breathe();
  }
  const all = unpack(bin, meta, course, KINDS); await breathe();
  // Share the render instances with physics. Populate only the 100 m
  // forest tiles that a car (or a replay camera) actually reaches.
  const tileRanges = new Map(meta.ids.map((id, i) => [id, [meta.start[i], meta.start[i + 1] ?? meta.count]]));
  course.trunks = (solids, x, z) => {
    const cx = Math.floor((x + 1500) / CHUNK), cz = Math.floor((z + 1500) / CHUNK);
    for (let j = Math.max(0, cz - 1); j <= Math.min(29, cz + 1); j++) {
      for (let i = Math.max(0, cx - 1); i <= Math.min(29, cx + 1); i++) {
        const id = j * 30 + i, range = tileRanges.get(id);
        if (!range || solids.tiles.has(id)) continue;
        solids.tiles.add(id);
        for (let t = range[0]; t < range[1]; t++) {
          const o = t * STRIDE, kind = all[o + 9], h = all[o + 3] * KINDS[kind].h;
          if (kind >= HAZEL || h < 3.6) continue;
          const tx = all[o], y = all[o + 1], tz = all[o + 2];
          solids.add(tx, tz, tx, tz, 0.06 + 0.011 * h, 'wood', y - 0.3, y + h);
        }
      }
    }
  };
  const wildlife = course.wildlife = new Wildlife(course, all, STRIDE); group.add(wildlife.mesh);
  const rounds = lite ? LOW : HIGH, shots = photograph(renderer, near, atlases, rounds, lite); step(); await breathe();
  const quad = new THREE.BufferGeometry(); quad.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3)); quad.setIndex([0, 1, 2, 0, 2, 3]);
  // Share the static records with the vertex shader. Three RGBA texels
  // per tree, padded only at the end of the last row. For distant trees
  // both the main view and the mirrors now stream just one index per tree.
  const records = new THREE.DataTexture(new Float32Array(all.buffer), ROW * 3, Math.ceil(meta.count / ROW), THREE.RGBAFormat, THREE.FloatType);
  records.needsUpdate = true;
  const ids = Float32Array.from({ length: meta.count }, (_, i) => i);
  const wide = new Flock(quad, farMaterial({ ...shots, records, lite, rounds, grain, gain, span: span.conifer[2], leafy: span.broad[2], kinds: shots.kinds }), lite ? 26000 : meta.count, 1, FAR_LAYOUT); wide.mesh.renderOrder = 3; wide.mesh.name = 'far trees'; group.add(wide.mesh);
  // Each mirror has a much narrower field than the cockpit. Cull its
  // own rows just before drawing it, leaving the forward lists untouched.
  forward(wide);
  const distant = new Flock(quad, wide.mesh.material, lite ? 14000 : 40000, 1, FAR_LAYOUT);
  distant.mesh.layers.set(7); distant.mesh.renderOrder = 3; distant.mesh.name = 'far trees in mirrors'; group.add(distant.mesh);

  // chunks of 100 m: place, reach, their part of the list
  const corner = new THREE.Vector3();
  const chunks = meta.ids.map((id, c) => {
    const from = meta.start[c], to = meta.start[c + 1] ?? meta.count, x = (id % 30) * CHUNK - 1500, z = Math.floor(id / 30) * CHUNK - 1500;
    // Enclose even the corners of a leaning billboard (FAR_VERT), at any camera angle.
    const box = new THREE.Box3();
    for (let i = from; i < to; i++) {
      const o = i * STRIDE, K = shots.kinds[all[o + 9]], size = all[o + 3];
      const r = Math.hypot(K.y * all[o + 5], K.z, K.y * 0.35) * size + 1;
      const px = all[o], py = all[o + 1] + K.x * size / 2, pz = all[o + 2];
      box.expandByPoint(corner.set(px - r, py - r, pz - r));
      box.expandByPoint(corner.set(px + r, py + r, pz + r));
    }
    return { from, n: to - from, x: x + CHUNK / 2, z: z + CHUNK / 2, box, share: -1, run: null };
  });
  const ground = await buildGround({ ...ctx, grain, rects: rects.plants, map: pm, normals: pn, base: BASE, floor: rects.floor }); group.add(ground.group); step();

  // Test a tree and its projected shadow against each plane as a swept
  // sphere. A single sphere around the pair grows huge at low sun angles.
  const extent = new Float32Array(6);
  function casts(center, h) {
    for (let i = 0; i < 6; i++) {
      if (frustum.planes[i].distanceToPoint(center) < -extent[i] * h) return false;
    }
    return true;
  }
  const frustum = new THREE.Frustum(), M = new THREE.Matrix4(), ball = new THREE.Sphere(), focus = new THREE.Vector3();
  const sx = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), SUN).normalize(), sy = new THREE.Vector3().crossVectors(SUN, sx);
  const MOST = 4000, far2 = new Float32Array(MOST), which = new Int32Array(MOST), REACH1 = LEAFY[1][3] + 4, live = shadowRange(lite), SPARSE = lite ? 260 : 1100;
  return {
    group, trees: all, flocks, behind, shades, wide, shots, ground,
    mirror(cam) {
      frustum.setFromProjectionMatrix(M.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
      const e = ball.center.setFromMatrixPosition(cam.matrixWorld), ex = e.x, ez = e.z;
      distant.clear();
      for (const f of behind) f.clear();
      for (const c of chunks) {
        if (!frustum.intersectsBox(c.box)) continue;
        const d = Math.hypot(Math.max(0, Math.abs(c.x - ex) - CHUNK / 2), Math.max(0, Math.abs(c.z - ez) - CHUNK / 2));
        if (d >= SPAN[2][3]) continue;
        distant.takeRun(ids, c.from, d < SPARSE ? c.n : Math.ceil(c.n * Math.max(0.45, SPARSE / d)));
        if (d > REACH1) continue;
        for (let i = c.from; i < c.from + c.n; i++) {
          const o = i * STRIDE, x = all[o], z = all[o + 2], k = all[o + 9];
          if ((x - ex) ** 2 + (z - ez) ** 2 > rear[KINDS[k].atlas].w ** 2) continue;
          const h = all[o + 3] * KINDS[k].h;
          ball.center.set(x, all[o + 1] + h / 2, z); ball.radius = h * 0.55 + 0.5;
          if (frustum.intersectsSphere(ball)) behind[k].take(all, i);
        }
      }
      distant.done(); for (const f of behind) f.done();
    },
    update(view, dt) {
      WIND.uTime.value = (WIND.uTime.value + Math.min(dt, 0.1)) % 3600;
      const cam = view.camera, ex = cam.position.x, ez = cam.position.z, open = eye.open = !!view.inside;         // the mirrors look back
      eye.main = cam;
      frustum.setFromProjectionMatrix(M.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
      for (let i = 0; i < 6; i++) extent[i] = 0.6 + Math.max(0, -frustum.planes[i].normal.dot(SUN) / SUN.y);
      // the middle of the ground with live shadows
      focus.copy(ctx.env.sunTarget.position);
      // a long lens brings the trees nearer: every level reaches as much further, but the finest on a phone,
      // which could not draw so many
      const near = Math.max(1, Math.min(3.2, 0.466 / Math.tan(cam.fov * Math.PI / 360))), lens = near < 1.15 ? 1 : 1 / near, fine = lite ? 1 : lens, REACH = REACH1 / lens;
      if (lens !== eye.lens) { eye.lens = lens; for (const [a, S] of [['conifer', SPAN], ['broad', LEAFY]]) for (let l = 0; l < 3; l++) { const u = l === 1 ? fine : lens, v = l === 0 ? fine : lens; span[a][l].set((S[l][0] - 1) / u, (S[l][1] - 0.999) / u, S[l][2] / v, S[l][3] / v); } }
      const fx = focus.dot(sx), fy = focus.dot(sy);
      for (const r of flocks) for (const f of r) f?.clear(); for (const f of shades) f.clear();
      let dirty = -1, seen = 0, remaining = wide.capacity;
      for (let c = 0; c < chunks.length; c++) {
        const C = chunks[c], dx = Math.max(0, Math.abs(C.x - ex) - CHUNK / 2), dz = Math.max(0, Math.abs(C.z - ez) - CHUNK / 2), d = Math.sqrt(dx * dx + dz * dz);
        // far away a part of the trees will do, the biggest first
        const inView = frustum.intersectsBox(C.box);
        const share = d * lens > SPAN[2][3] || !inView ? 0 : Math.min(remaining, d < SPARSE ? C.n : Math.ceil(C.n * Math.max(0.45, SPARSE / d)));
        // The trees in each chunk are static. Only repack from the first changed
        // chunk, and keep a view of each run for native bulk copies.
        if (share !== C.share) {
          if (dirty < 0) dirty = wide.capacity - remaining;
          C.share = share;
          C.run = share ? ids.subarray(C.from, C.from + share) : null;
        }
        if (dirty >= 0 && share) wide.data.set(C.run, wide.capacity - remaining);
        remaining -= share;
        if (d > REACH) continue;
        for (let i = C.from, e = C.from + C.n; i < e; i++) {
          const o = i * STRIDE, x = all[o], z = all[o + 2], qx = x - ex, qz = z - ez, dd = qx * qx + qz * qz; if (dd > REACH * REACH) continue;
          const k = all[o + 9], h = all[o + 3] * KINDS[k].h, y = all[o + 1] + h / 2; ball.center.set(x, y, z);
          const px = ball.center.dot(sx) - fx, py = ball.center.dot(sy) - fy, r = h * 0.55;
          if (Math.abs(px) < live + h * 0.25 && Math.abs(py) < live + r * 0.9) {
            if (open || casts(ball.center, h)) shades[k].take(all, i);
          }
          ball.radius = r + 0.5;
          if (!frustum.intersectsSphere(ball)) continue;
          if (seen < MOST) { far2[seen] = dd; which[seen] = i; seen++; }
        }
      }
      // from near to far: what stands in front hides what is behind before it is shaded (shell sort, no garbage)
      for (let gap = seen >> 1; gap > 0; gap >>= 1) for (let a = gap; a < seen; a++) { const v = far2[a], w = which[a]; let b = a; for (; b >= gap && far2[b - gap] > v; b -= gap) { far2[b] = far2[b - gap]; which[b] = which[b - gap]; } far2[b] = v; which[b] = w; }
      for (let a = 0; a < seen; a++) {
        const i = which[a], d = Math.sqrt(far2[a]), at = d * lens, first = d * fine, k = all[i * STRIDE + 9], S = k < BEECH ? SPAN : LEAFY;
        if (first < S[0][3]) flocks[k][0].take(all, i);
        if (first >= S[1][0] - 1 && at < S[1][3]) flocks[k][1].take(all, i);
      }
      for (const r of flocks) for (const f of r) f?.done(); for (const f of shades) f.done();
      if (dirty >= 0) {
        wide.count = wide.capacity - remaining;
        wide.done(dirty);
      }
      ground.update(view, dt, frustum);
      wildlife.update(view);
    },
    dispose() {
      distant.geometry.dispose(); records.dispose();
      wildlife.dispose();
      for (const f of [...flocks.flat(), ...behind, ...shades, wide]) if (f) { f.geometry.dispose(); f.mesh.material.dispose(); f.mesh.customDepthMaterial?.dispose(); }
      for (const a of Object.values(atlases)) { a.map.dispose(); a.normals?.dispose(); } for (const t of shots.targets) t.dispose(); grain.dispose(); ground.dispose();
    },
  };
}
