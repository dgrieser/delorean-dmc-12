// The village, the viaduct and the walls along the road (built by tools/course/village.py).
//
// Houses, bridge spans, walls and street furniture are items with up to three levels of detail. All of
// them share one vertex format and one texture array, so the whole village is two draw calls: one batch
// for solid surfaces, one for flowers and leaves. Windows, railings, doors and the like are stored once
// and copied into each house while loading.
import * as THREE from 'three';
import { fetchBinary, fetchPicture } from '../fetchbin.js';
import { courseLit } from './light.js';

const BASE = 'assets/course/village/', LAYERS = 14, RELIEFS = 11;
// distance (m, from the item's outline) up to which level 0 and level 1 are drawn: desktop, phone
const REACH = { house: [[76, 240], [44, 140]], bridge: [[150, 1e9], [60, 1e9]], wall: [[112, 1e9], [70, 1e9]], street: [[86, 310], [50, 165]] };

async function unpack(url) {
  const raw = await fetchBinary(url), head = new Uint8Array(raw, 0, 2);
  // some hosts unpack .gz files on the way
  if (head[0] !== 0x1f || head[1] !== 0x8b) return raw;
  return new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}

// Streams are stored component by component, byte by byte, some as differences.
function readStreams(buf) {
  const n = new DataView(buf).getUint32(0, true), head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, n))), base = 4 + n;
  const types = { i2: Int16Array, u2: Uint16Array, i1: Int8Array, u1: Uint8Array }, out = {};
  for (const [name, s] of Object.entries(head.streams)) {
    const T = types[s.kind], size = T.BYTES_PER_ELEMENT, count = s.n * s.c, src = new Uint8Array(buf, base + s.at, count * size), a = new T(count);
    for (let c = 0; c < s.c; c++) {
      let last = 0;
      for (let i = 0, k = c * s.n, o = c; i < s.n; i++, k++, o += s.c) {
        let v = size === 2 ? src[k] | src[k + count] << 8 : src[k];
        if (s.delta) { v = (v + last) & (size === 2 ? 0xffff : 0xff); last = v; }
        a[o] = v;
      }
    }
    out[name] = a;
  }
  return { head, streams: out };
}

async function picture(url) {
  return createImageBitmap(await fetchPicture(BASE + url), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
}

// Sheets of square pictures, one below the other, into one texture array.
async function textureArray(urls, layers, srgb, anisotropy) {
  const sheets = await Promise.all(urls.map(picture)), size = sheets[0].width, data = new Uint8Array(size * size * 4 * layers);
  const canvas = new OffscreenCanvas(size, size), g = canvas.getContext('2d', { willReadFrequently: true });
  let layer = 0;
  for (const s of sheets) {
    for (let y = 0; y < s.height && layer < layers; y += size, layer++) { g.drawImage(s, 0, -y); data.set(g.getImageData(0, 0, size, size).data, layer * size * size * 4); }
    s.close();
  }
  const t = new THREE.DataArrayTexture(data, size, size, layers);
  t.format = THREE.RGBAFormat; t.type = THREE.UnsignedByteType; t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true; t.anisotropy = anisotropy;
  t.needsUpdate = true; t.onUpdate = () => { t.image.data = null; t.onUpdate = null; };
  return t;
}

// --- geometry ----------------------------------------------------------------------------------------
const PARTS = [['position', 'pos', 3, false], ['normal', 'nrm', 4, true], ['aUv', 'uv', 2, false], ['aMat', 'mat', 4, false], ['aTint', 'tint', 4, true]];

function geometry(arrays, index, radius) {
  const g = new THREE.BufferGeometry();
  PARTS.forEach(([name, , size, norm], i) => g.setAttribute(name, new THREE.BufferAttribute(arrays[i], size, norm)));
  g.setIndex(new THREE.BufferAttribute(index, 1));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), radius); g.boundingBox = new THREE.Box3(new THREE.Vector3(-radius, -radius, -radius), new THREE.Vector3(radius, radius, radius));
  return g;
}

// One level of an item: its own mesh plus copies of the fittings.
function assemble(S, own, src, item, fits, kits, kitName, lite, q) {
  const list = [];
  let nv = own[1], ni = own[3];
  for (let i = fits[0]; i < fits[0] + fits[1]; i++) { const r = kits[S.fkit[i]][kitName === 'k_' ? 'l' : 'g'][lite ? 1 : 0]; if (r[3]) { list.push(i, r); nv += r[1]; ni += r[3]; } }
  if (!ni) return null;
  const arrays = PARTS.map(([, key, size]) => { const a = S[src + key]; const out = new a.constructor(nv * size); out.set(a.subarray(own[0] * size, (own[0] + own[1]) * size)); return out; });
  const index = new (nv > 65535 ? Uint32Array : Uint16Array)(ni); index.set(S[src + 'idx'].subarray(own[2], own[2] + own[3]));
  const [P, N, U, M, T] = arrays;
  let v = own[1], at = own[3];
  for (let l = 0; l < list.length; l += 2) {
    const i = list[l], r = list[l + 1], a = S.fyaw[i] / 32000 * Math.PI, c = Math.cos(a), s = Math.sin(a), sx = S.fmore[i * 4] / 100, vis = S.fmore[i * 4 + 1] / 255, variant = S.fmore[i * 4 + 2], shear = (S.fmore[i * 4 + 3] - 128) / 400;
    const kp = S[kitName + 'pos'], kn = S[kitName + 'nrm'], ku = S[kitName + 'uv'], km = S[kitName + 'mat'], kt = S[kitName + 'tint'], ki = S[kitName + 'idx'];
    const ox = S.fpos[i * 3], oy = S.fpos[i * 3 + 1], oz = S.fpos[i * 3 + 2];
    for (let k = 0; k < r[1]; k++) {
      const f = r[0] + k, d = v + k, x = kp[f * 3] * sx, z = kp[f * 3 + 2], slot = kn[f * 4 + 3];
      P[d * 3] = Math.round(ox + c * x + s * z); P[d * 3 + 1] = Math.round(oy + kp[f * 3 + 1] + kp[f * 3] * shear); P[d * 3 + 2] = Math.round(oz - s * x + c * z);
      const nx = kn[f * 4], nz = kn[f * 4 + 2];
      N[d * 4] = Math.round(c * nx + s * nz); N[d * 4 + 1] = kn[f * 4 + 1]; N[d * 4 + 2] = Math.round(-s * nx + c * nz);
      U[d * 2] = ku[f * 2]; U[d * 2 + 1] = ku[f * 2 + 1];
      M[d * 4] = km[f * 4]; const gloss = M[d * 4 + 1] = km[f * 4 + 1]; M[d * 4 + 2] = km[f * 4 + 2] * vis; M[d * 4 + 3] = 255;
      // each pane shows one of eight rooms
      if (gloss === 255) { U[d * 2] += (variant & 3) * 256; U[d * 2 + 1] += (variant >> 2) * 320; }
      const from = slot === 1 ? S.fa : slot === 2 ? S.fb : null;
      for (let j = 0; j < 3; j++) T[d * 4 + j] = from ? from[i * 3 + j] : kt[f * 4 + j];
      T[d * 4 + 3] = kt[f * 4 + 3];
    }
    for (let k = 0; k < r[3]; k++) index[at + k] = ki[r[2] + k] + v;
    v += r[1]; at += r[3];
  }
  return geometry(arrays, index, item.r * q);
}

function batch(entries, material) {
  const nv = entries.reduce((a, e) => a + e.g.attributes.position.count, 0), ni = entries.reduce((a, e) => a + e.g.index.count, 0);
  const mesh = new THREE.BatchedMesh(entries.length, nv, ni, material);
  const cells = new Map(), matrix = new THREE.Matrix4(), frustum = new THREE.Frustum(), bounds = new THREE.Box3();
  for (const e of entries) {
    const id = mesh.addGeometry(e.g);
    e.id = mesh.addInstance(id); mesh.setMatrixAt(e.id, e.matrix); mesh.setVisibleAt(e.id, false);
    // Nothing in the village moves. Transform each bounding sphere just once, with
    // the same float precision as the instance matrix used for drawing.
    e.sphere = mesh.getBoundingSphereAt(id, new THREE.Sphere()).applyMatrix4(mesh.getMatrixAt(e.id, matrix));
    e.active = e.visible = false;
    const p = e.sphere.center, key = Math.floor(p.x / 96) + ',' + Math.floor(p.z / 96);
    if (!cells.has(key)) cells.set(key, { box: new THREE.Box3(), parts: [], seen: false });
    const cell = cells.get(key);
    cell.box.union(e.sphere.getBoundingBox(bounds));
    cell.parts.push(e);
    e.n = e.g.index.count / 3; e.g.dispose(); e.g = null;
  }
  // BatchedMesh calls onBeforeRender with the shadow camera too. Each pass gets
  // its own culling, including the oblique frusta of the mirrors.
  const prepare = mesh.onBeforeRender;
  mesh.perObjectFrustumCulled = false;
  mesh.onBeforeRender = function (renderer, scene, camera, geometry, material) {
    frustum.setFromProjectionMatrix(matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(mesh.matrixWorld));
    for (const cell of cells.values()) {
      const seen = frustum.intersectsBox(cell.box);
      if (!seen && !cell.seen) continue;
      cell.seen = seen;
      for (const e of cell.parts) {
        const visible = seen && e.active && frustum.intersectsSphere(e.sphere);
        if (visible !== e.visible) { e.visible = visible; mesh.setVisibleAt(e.id, visible); }
      }
    }
    prepare.call(mesh, renderer, scene, camera, geometry, material);
  };
  return mesh;
}

// --- surfaces ----------------------------------------------------------------------------------------
const VERTEX = /* glsl */`
attribute vec2 aUv; attribute vec4 aMat, aTint;
varying vec2 vUvA; varying vec4 vTint; varying vec3 vLight; flat varying float vLayer;
`;
const FRAGMENT = /* glsl */`
precision highp sampler2DArray;
uniform sampler2DArray tSurface, tRelief;
varying vec2 vUvA; varying vec4 vTint; varying vec3 vLight; flat varying float vLayer;
vec4 vilRelief; vec2 vilUv; float vilKind;
// slow variation over many metres: weather, old repairs, shadows of damp
float vilPatch( vec3 p ) {
  vec3 i = floor( p ), f = fract( p ); f = f * f * ( 3.0 - 2.0 * f );
  vec4 h = fract( sin( vec4( 0.0, 57.0, 113.0, 170.0 ) + dot( i, vec3( 1.0, 57.0, 113.0 ) ) ) * 43758.5453 ), k = fract( sin( vec4( 1.0, 58.0, 114.0, 171.0 ) + dot( i, vec3( 1.0, 57.0, 113.0 ) ) ) * 43758.5453 );
  vec4 a = mix( h, k, f.x ); vec2 b = mix( a.xz, a.yw, f.y ); return mix( b.x, b.y, f.z );
}
`;

function surfaceMaterial(surface, relief) {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 1 });
  m.onBeforeCompile = sh => {
    sh.uniforms.tSurface = { value: surface }; sh.uniforms.tRelief = { value: relief };
    sh.vertexShader = VERTEX + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      vUvA = aUv / 1024.0; vTint = vec4( aTint.rgb * aTint.rgb, aTint.a ); vLight = vec3( aMat.w / 255.0, aMat.z / 255.0, aMat.y ); vLayer = aMat.x;`);
    sh.fragmentShader = FRAGMENT + sh.fragmentShader
      .replace('#include <map_fragment>', `
        vilKind = floor( vLight.z + 0.5 ); vilUv = vUvA;
        bool glass = vilKind > 254.5, metal = vilKind > 253.5 && ! glass, water = vilKind > 252.5 && ! metal && ! glass, leafy = vLayer > 9.5 && vLayer < 10.5;
        vec3 P0 = - vViewPosition, dPx = dFdx( P0 ), dPy = dFdy( P0 ); vec2 dUx = dFdx( vUvA ), dUy = dFdy( vUvA );
        vec3 N0 = normalize( vNormal ), Bx = cross( dPy, N0 ), By = cross( N0, dPx );
        vec3 Tu = Bx * dUx.x + By * dUy.x, Tv = Bx * dUx.y + By * dUy.y; float scl = inversesqrt( max( dot( Tu, Tu ), dot( Tv, Tv ) ) + 1e-20 );
        if ( glass ) {
          // the room lies a hand's breadth behind the pane
          vec3 E = normalize( vViewPosition ); float down = max( dot( E, N0 ), 0.25 );
          vec2 cell = floor( vUvA * vec2( 4.0, 3.2 ) ), lo = ( cell + vec2( 0.03, 0.02 ) ) / vec2( 4.0, 3.2 ), hi = ( cell + vec2( 0.93, 0.97 ) ) / vec2( 4.0, 3.2 );
          vec2 slide = - vec2( dot( E, normalize( Tu ) ), dot( E, normalize( Tv ) ) ) / down * vec2( 0.030, 0.034 );
          vilUv = clamp( vUvA + slide, lo, hi );
        }
        vec4 tex = textureGrad( tSurface, vec3( vilUv, vLayer ), dUx, dUy );
        vilRelief = vLayer < ${RELIEFS}.0 ? textureGrad( tRelief, vec3( vilUv, vLayer ), dUx, dUy ) : vec4( 0.5, 0.5, 0.8, 1.0 );
        vec3 base = tex.rgb * vTint.rgb * ( vLayer < 10.5 ? 4.0 : vLayer > 12.5 ? 4.0 : 1.0 );
        if ( leafy ) base = mix( vec3( dot( base, vec3( 0.25, 0.65, 0.1 ) ) ), base, 0.72 ) * vec3( 2.60, 2.35, 1.95 );      // a hedge lets light through
        if ( vilKind > 0.5 && vLayer < 10.5 ) base = vTint.rgb * mix( vec3( 1.0 ), tex.rgb * 4.0, 0.22 );
        if ( vLayer < 10.5 && vilKind < 0.5 ) {
          float a = vilPatch( vCourse * vec3( 0.45, 0.32, 0.45 ) ), b = vilPatch( vCourse * vec3( 3.1, 0.55, 3.1 ) + 7.0 );
          float old = a * 0.65 + b * 0.35;
          base *= mix( 1.10, 0.84, old );
          // walls: splashes and moss near the ground, streaks where the rain runs down
          vec3 grime = vLayer < 0.5 ? vec3( 0.46, 0.42, 0.34 ) : vec3( 0.52, 0.54, 0.42 );
          float d = vTint.a; d *= smoothstep( 0.15, 0.85, old + d * 0.45 );
          base *= mix( vec3( 1.0 ), grime, d * 0.85 );
        }
        diffuseColor.rgb = base;`)
      .replace('#include <roughnessmap_fragment>', `float roughnessFactor = glass ? 0.035 : water ? 0.04 : metal ? 0.42 : vilKind > 0.5 ? 1.0 - vilKind / 255.0 * 0.95 : vilRelief.b;`)
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = metal ? 0.85 : 0.0;')
      .replace('#include <normal_fragment_maps>', `
        if ( ! glass && ! water ) {
          vec3 n = vec3( vilRelief.xy * 2.0 - 1.0, 0.0 ); if ( vilKind > 0.5 ) n *= 0.15;
          n.z = sqrt( max( 1.0 - dot( n.xy, n.xy ), 0.05 ) );
          normal = normalize( ( Tu * n.x - Tv * n.y ) * scl * faceDirection + normal * n.z );
        }`)
      .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>
        if ( glass ) material.specularColor = vec3( 0.13 );       // two panes, four faces
        if ( leafy ) { material.specularColor *= 0.3; material.specularF90 = 0.12; }`);
  };
  m.name = 'village'; courseLit(m, { key: 'village' });
  return own(m);
}

// Far from the camera the sun and sky at a wall come from the mesh, not from the map of the ground.
function own(m) {
  const lit = m.onBeforeCompile;
  m.onBeforeCompile = (sh, r) => { lit(sh, r); sh.fragmentShader = sh.fragmentShader.replace('vec2 courseVis = courseBake( vCourse );', 'vec2 courseVis = vLight.xy;'); };
  return m;
}

function leafMaterial(map) {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.62, metalness: 0, side: THREE.DoubleSide, alphaTest: 0.45 });
  m.onBeforeCompile = sh => {
    sh.uniforms.tLeaf = { value: map };
    sh.vertexShader = VERTEX + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      vUvA = aUv / 1024.0; vTint = vec4( aTint.rgb * aTint.rgb, aTint.a ); vLight = vec3( aMat.w / 255.0, aMat.z / 255.0, aMat.y ); vLayer = 0.0;`);
    sh.fragmentShader = 'uniform sampler2D tLeaf; varying vec2 vUvA; varying vec4 vTint; varying vec3 vLight;\n' + sh.fragmentShader
      .replace('#include <map_fragment>', `
        vec4 tex = texture2D( tLeaf, vUvA );
        // keep the cards as full far away as they are close up
        vec2 px = vUvA * vec2( textureSize( tLeaf, 0 ) ); float lod = max( 0.0, 0.5 * log2( max( dot( dFdx( px ), dFdx( px ) ), dot( dFdy( px ), dFdy( px ) ) ) ) );
        vec3 leaf = tex.rgb * vTint.rgb; float petal = step( leaf.g, max( leaf.r, leaf.b ) );                         // as grey-green as the hedge below; flowers keep their colour
        diffuseColor = vec4( mix( mix( vec3( dot( leaf, vec3( 0.25, 0.65, 0.1 ) ) ), leaf, 0.72 ) * 0.85, leaf * 1.45, petal ), tex.a * ( 1.0 + lod * 0.25 ) );`)
      // leaves have no back: light them as a cushion, not as a card
      .replace('#include <normal_fragment_maps>', 'normal = normalize( vNormal );')
      // leaves face every way: no common glint against the sun
      .replace('#include <lights_physical_fragment>', '#include <lights_physical_fragment>\nmaterial.specularColor *= 0.3; material.specularF90 = 0.12;');
  };
  m.name = 'village leaves'; courseLit(m, { key: 'village-leaf' });
  return own(m);
}

// Only buildings beside the road have separate collision outlines. The
// distant mesh has one unbroken strip of masonry around each foundation.
// Read its bottom edges, preserving recesses, narrow alleys and courtyards.
function foundations(it, S, q, walls) {
  const [base, count, start, length] = it.l[2], P = S.s_pos;
  let low = Infinity, high = -Infinity;
  for (let v = base; v < base + count; v++) {
    low = Math.min(low, P[3 * v + 1]); high = Math.max(high, P[3 * v + 1]);
  }
  const [x, y, z] = it.o;
  for (let i = start; i < start + length; i += 3) {
    let a = -1, b = -1;
    for (let j = i; j < i + 3; j++) {
      const k = (base + S.s_idx[j]) * 3;
      if (P[k + 1] > low + 4) continue;
      if (a < 0) a = k; else if (b < 0) b = k; else b = -1;
    }
    if (b >= 0) walls.push([x + P[a] / q, z + P[a + 2] / q, x + P[b] / q, z + P[b + 2] / q,
      0.05, 'stone', y + low / q, y + high / q]);
  }
}

export async function build({ renderer, lite, progress, course }) {
  const tag = lite ? '_s' : '', group = new THREE.Group(), aniso = Math.min(renderer.capabilities.getMaxAnisotropy(), lite ? 4 : 8);
  const file = unpack(BASE + 'village.bin.gz').then(b => { progress(0.35); return readStreams(b); });
  const [{ head, streams: S }, surface, relief, leaves] = await Promise.all([file,
    textureArray([`surface${tag}_0.webp`, `surface${tag}_1.webp`], LAYERS, true, aniso), textureArray([`relief${tag}_0.webp`, `relief${tag}_1.webp`], RELIEFS, false, aniso), picture(`leaves${tag}.webp`)]);
  progress(0.6);
  const leafMap = new THREE.Texture(leaves); leafMap.colorSpace = THREE.SRGBColorSpace; leafMap.wrapS = THREE.RepeatWrapping; leafMap.flipY = false; leafMap.anisotropy = aniso; leafMap.needsUpdate = true;

  const q = head.q, solid = [], leafy = [], items = [];
  let t0 = performance.now();
  course.houseWalls = [];
  for (const it of head.items) {
    // Near distances are rounded to whole metres in the packed scene.
    if (it.k === 'house' && it.n >= 40) foundations(it, S, q, course.houseWalls);
    const matrix = new THREE.Matrix4().makeScale(1 / q, 1 / q, 1 / q).setPosition(it.o[0], it.o[1], it.o[2]), none = [0, 0];
    const make = (own, src, fits, kitName, list) => { const g = assemble(S, own, src, it, fits, head.kits, kitName, lite, q); if (!g) return null; const e = { g, matrix, id: 0 }; list.push(e); return e; };
    const near = REACH[it.k][lite ? 1 : 0], fine = !(it.n > near[0]);       // no camera comes near enough to see the rest
    const l = [0, 1, 2].map(k => k || fine || !it.l[1][3] ? make(it.l[k], 's_', k ? none : it.f, 'k_', solid) : null), f = [0, 1].map(k => make(it.g[k], 'l_', k ? none : it.f, 'm_', leafy));
    items.push({ x: it.o[0], y: it.o[1], z: it.o[2], r: it.r, near: near[0], mid: near[1], far: it.x || 1e9, l, f, level: -1 });
    if (performance.now() - t0 > 30) { await new Promise(r => setTimeout(r)); t0 = performance.now(); }      // let the page breathe
  }
  progress(0.85);
  const walls = batch(solid, surfaceMaterial(surface, relief)), green = leafy.length ? batch(leafy, leafMaterial(leafMap)) : null;
  walls.material.shadowSide = THREE.DoubleSide;                // else a bright seam runs along the foot of every wall and hedge
  walls.castShadow = walls.receiveShadow = true; walls.name = 'village'; walls.sortObjects = false; group.add(walls);
  if (green) { green.castShadow = !lite; green.receiveShadow = true; green.name = 'flowers'; green.sortObjects = false; group.add(green); }
  progress(1);

  // An item keeps its level until it is clearly past the border, so that it does not flicker between two.
  const show = (it, level) => {
    if (it.level === level) return;
    if (it.level >= 0) { const a = it.l[it.level], b = it.f[it.level]; if (a) a.active = false; if (b) b.active = false; }
    it.level = level;
    if (level >= 0) { const a = it.l[level], b = it.f[level]; if (a) a.active = true; if (b) b.active = true; }
  };
  const pick = (it, want) => { for (let k = want; k < 3; k++) if (it.l[k]) return k; for (let k = want; k >= 0; k--) if (it.l[k]) return k; return -1; };
  let turn = 0;
  function update({ camera }) {
    // a sixth of the items each frame is plenty: 12 m at top speed
    const p = camera.position, jump = update.x === undefined || Math.hypot(p.x - update.x, p.z - update.z) > 40, step = jump ? 1 : 6;
    update.x = p.x; update.z = p.z; turn = (turn + 1) % 6;
    for (let i = jump ? 0 : turn; i < items.length; i += step) {
      const it = items[i], dx = it.x - p.x, dy = it.y - p.y, dz = it.z - p.z, d = Math.sqrt(dx * dx + dy * dy + dz * dz) - it.r, k = it.level;
      const near = it.near * (k === 0 ? 1.08 : 1), mid = it.mid * (k >= 0 && k <= 1 ? 1.05 : 1);
      show(it, d > it.far ? -1 : pick(it, d < near ? 0 : d < mid ? 1 : 2));
    }
  }
  return { group, update, items, dispose() { walls.dispose(); green?.dispose(); surface.dispose(); relief.dispose(); leafMap.dispose(); } };
}
