import * as THREE from 'three';
import { installShading, bindShade, SHADE, steelStreaks } from './shading.js';
import { Pipeline } from './post.js';
import { loadPacked } from './loader.js';
import { loadDonorMaterials } from './donor.js';
import { createLibrary, materialFor, setTrim, enhance, AO, KEY } from './materials.js';
import { Environment } from './env.js';
import { Car, Wipers } from './car.js';
import { WheelBlur } from './wheel-blur.js';
import { Lamps } from './lamps.js';
import { Cluster, ConsoleDisplays } from './dash.js';
import { createConsole } from './console.js';
import { applyPrints } from './prints.js';
import { VehicleSim } from './sim.js';
import { CarAudio } from './audio.js';
import { CameraRig } from './cameras.js';
import { Controls } from './controls.js';
import { bindUI } from './ui.js';
import { Rain } from './rain.js';
import { Mirrors } from './mirrors.js';

const q = new URLSearchParams(location.search);
const STILL = q.has('still');
const MODEL = q.get('model') === 'original' ? 'original' : 'donor';
// phones / small GPUs: lower resolution, no planar reflection, smaller shadow maps
const LITE = q.has('lite') || (matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 900);
const canvas = document.getElementById('view');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', preserveDrawingBuffer: STILL });
const DPR = Math.min(devicePixelRatio || 1, 2);
renderer.setPixelRatio(DPR);
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;      // the kernel itself is replaced in shading.js
installShading({ lite: LITE });
SHADE.uSteelStreak.value = steelStreaks(LITE ? 512 : 1024);
renderer.shadowMap.autoUpdate = false;
renderer.shadowMap.needsUpdate = true;
if ('transmissionResolutionScale' in renderer) renderer.transmissionResolutionScale = 0.6;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(35, innerWidth / innerHeight, 0.03, 600);
camera.position.set(5.0, 1.32, 4.15);

const lib = createLibrary();
window.lib = lib;
const env = new Environment(renderer, scene, { lite: LITE });

// --- post ---------------------------------------------------------------------------------
const pipeline = new Pipeline(renderer, scene, camera, { lite: LITE, still: STILL });
pipeline.setSize(innerWidth, innerHeight, DPR);
const bloom = pipeline.bloom;

// --- world ----------------------------------------------------------------------------------
const world = new THREE.Group();
scene.add(world);
const carRoot = new THREE.Group();
carRoot.name = 'CarRoot';
world.add(carRoot);
const ROAD = 24;                                   // metres per repeat of the lane markings
const road = makeRoad();
road.visible = false;
scene.add(road);

// black hide, as on the reference car (ref/studio)
const state = { model: MODEL, env: 'showroom', trim: 'black', drive: false, sound: false, cameraMode: 'orbit', rain: 0,
  radio: { on: false, volume: 0.6, mhz: 98.5, turn: 0 } };
let controls, mirrors, car, rain, lamps, cluster, displays, rig, ui, donor, wheelBlur, doorSteel = [];
const sim = new VehicleSim();
const audio = new CarAudio();

function setLoad(p, msg) {
  document.getElementById('progress').style.setProperty('--p', p.toFixed(3));
  if (msg) document.getElementById('load-msg').textContent = msg;
}

// Keep the car in the part of the window that the control panel leaves free, and widen the view on an
// upright phone, where the vertical field of view alone would crop the car at both ends.
const free = { x: 0, y: 0, wantX: 0, wantY: 0, zoom: 1, next: 0 };
function frameView(dt) {
  if (STILL) return;
  if (clock.elapsedTime > free.next) {
    free.next = clock.elapsedTime + 0.2;
    const rack = document.getElementById('rack').getBoundingClientRect(), w = innerWidth, h = innerHeight;
    const sheet = rack.width > w * 0.7, shown = rack.width > 0 && !document.body.classList.contains('ui-hidden');
    free.wantY = shown && sheet ? Math.max(0, h - rack.top - 90) / 2 : 0;
    free.wantX = shown && !sheet && !rig.inside && rack.height > h * 0.3 ? (w - rack.left) / 2 : 0;
    free.zoom = Math.min(1, camera.aspect / (rig.inside ? 0.62 : 0.80));
  }
  const k = Math.min(1, dt * 5), dx = free.wantX - free.x, dy = free.wantY - free.y, dz = free.zoom - camera.zoom;
  if (Math.abs(dx) + Math.abs(dy) < 0.5 && Math.abs(dz) < 1e-3) return;
  free.x += dx * k; free.y += dy * k; camera.zoom += dz * k;
  camera.setViewOffset(innerWidth, innerHeight, free.x, free.y, innerWidth, innerHeight);
  pipeline.nudge();
}

// The lens is focused where the line of sight meets the car. Its aperture grows with the distance, so a
// close-up and a full view blur what is behind the car alike. It shows only in the resting image.
const carBox = new THREE.Box3(new THREE.Vector3(-2.1, 0.1, -0.93), new THREE.Vector3(2.1, 1.14, 0.93));
const sight = new THREE.Ray(), sightHit = new THREE.Vector3(), toCar = new THREE.Matrix4();
function focusLens() {
  const L = pipeline.lens;
  if (rig.inside) { L.aperture = 0; return; }
  camera.getWorldDirection(sight.direction); sight.origin.copy(camera.position);
  sight.applyMatrix4(toCar.copy(carRoot.matrixWorld).invert());
  const origin = sightHit.copy(sight.origin), inBox = carBox.containsPoint(origin);
  const d = !inBox && sight.intersectBox(carBox, sightHit) ? sightHit.distanceTo(sight.origin) + 0.25 : 0;
  L.focus = Math.max(d, 0.6);
  L.aperture = d ? 0.0030 * L.focus : 0;
}

// Knobs, legends and screws in the cabin get their own layer, drawn only when the camera is near.
const FINE = 2, FINE_RANGE = 3.4;
// The floor's reflection leaves out what cannot be seen in it: small parts, and what is in the cabin.
const INTERIOR = /^(seat|dash|stack|end_vents|console|column|door_card|door_liner|body_trim|carpet|sills|sill_plates|parcel|bulkhead|rear_mirror|visor|buckles|belt|door_strap|steering|pedal|shift|handbrake|rear_window)/;
function markInterior() {
  carRoot.updateMatrixWorld(true);
  const box = new THREE.Box3(), size = new THREE.Vector3(), toBody = carRoot.matrixWorld.clone().invert();
  const cabin = new THREE.Box3(new THREE.Vector3(-1.05, 0.2, -0.75), new THREE.Vector3(0.95, 1.12, 0.75));
  carRoot.traverse(o => {
    if (!o.isMesh) return;
    if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
    box.copy(o.geometry.boundingBox).applyMatrix4(o.matrixWorld).applyMatrix4(toBody);
    const length = box.getSize(size).length(), inCabin = cabin.containsBox(box);
    if (INTERIOR.test(o.name) || inCabin || length < 0.12) o.userData.interior = true;
    if (inCabin && length < 0.08) o.layers.set(FINE);
  });
}

async function init() {
  setLoad(0.02, 'Loading environment…');
  state.env = q.get('env') || 'showroom';
  const envReady = env.set(state.env);
  if (MODEL === 'donor') { setLoad(.03, 'Loading imported car materials…'); donor = await loadDonorMaterials(); }
  const make = name => donor?.materials[name] || materialFor(lib, name);
  const body = await loadPacked(MODEL === 'donor' ? 'assets/donor/car' : 'assets/car', make, p => setLoad(0.05 + p * 0.75, 'Loading body shell & cabin…'));
  setLoad(0.82, 'Loading wheels…');
  const wheels = await loadPacked(MODEL === 'donor' ? 'assets/donor/wheels' : 'assets/wheels', make, p => setLoad(0.82 + p * 0.1));
  carRoot.add(body);
  const manifest = donor?.config || { windshield: { bx: 0.700, bz: 0.858, nx: 0.35754824, nz: 0.93389467, wrap: 0.15 } };  // tools/model/body.py WS_*
  sim.tyreRadius = manifest.tyreRadius?.R ?? .299;
  sim.wheelbase = manifest.wheelbase ?? 2.413;
  car = new Car(body, wheels, manifest, lib);
  wheelBlur = new WheelBlur(car);
  car.wipers = new Wipers(car.body, manifest.windshield, lib);
  carRoot.traverse(o => {
    if (o.isMesh) {
      const tr = o.material.transparent || o.material.transmission > 0;
      // Tiny plate housings use baked contact shadows; shadow-map texels turn them into
      // oversized black blocks across the lettering.
      o.castShadow = !tr && !(o.material.name || '').startsWith('Lamp') && o.name !== 'plate_lights';
      o.receiveShadow = true;
    }
  });
  // Open gull-wing doors expose both sides of their glass; keep the inner face visible.
  const doorGlass = lib.Glass.clone();
  doorGlass.side = THREE.DoubleSide;
  doorGlass.onBeforeCompile = lib.Glass.onBeforeCompile;
  doorGlass.customProgramCacheKey = lib.Glass.customProgramCacheKey;
  body.traverse(o => { if (!donor && o.isMesh && /^(glass_door_|glass_toll_)/.test(o.name)) o.material = doorGlass; });
  renderer.localClippingEnabled = true;
  car.clipTollWindows();
  // decals: normalise their (metre) box UVs into 0..1
  for (const nm of (donor ? [] : ['eng_decal', 'bay_panel', 'plate'])) {
    let mesh = null; body.traverse(o => { if (o.isMesh && o.name === nm) mesh = o; });
    const uv = mesh?.geometry.attributes.uv;
    if (!uv) continue;
    if (nm === 'plate') {
      // the plate's box UVs mix in its thin edge faces: project it straight from behind instead
      // (glTF frame: z = car right, y = up; reads left to right seen from behind)
      const P = mesh.geometry.attributes.position;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, P.getZ(i), P.getY(i));
    }
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (let i = 0; i < uv.count; i++) { u0 = Math.min(u0, uv.getX(i)); u1 = Math.max(u1, uv.getX(i)); v0 = Math.min(v0, uv.getY(i)); v1 = Math.max(v1, uv.getY(i)); }
    for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) - u0) / (u1 - u0), (uv.getY(i) - v0) / (v1 - v0));
    uv.needsUpdate = true;
  }
  // brushed stainless: U and the tangent follow the car's length (DMC panels are brushed
  // front-to-back), V runs round the body's section (the angle about a line along the car at
  // mid height, scaled to about metres; the seam lies under the car). Its lines stay level on
  // faces that also lean forward or back, like the sail panels, where a plain height + width
  // coordinate tilts the grain. Faces that look forward or back (nose, tail, lamp surrounds) are
  // brushed across the car instead.
  body.updateMatrixWorld(true);
  body.traverse(o => {
    if (!o.isMesh || (!o.material.userData.brushedSteel && !['Stainless', 'BadgeAlu'].includes(o.material.name))) return;
    const g = o.geometry, P = g.attributes.position, N = g.attributes.normal, n = P.count;
    const M = o.matrixWorld, Mi = new THREE.Matrix4().copy(M).invert();
    const ax = new THREE.Vector3(1, 0, 0).transformDirection(Mi), az = new THREE.Vector3(0, 0, 1).transformDirection(Mi);
    // The nose uses a finish mask; the rear fascia has its own smooth painted material.
    const fascia = new Float32Array(n).fill(o.name === 'nose' ? 1 : 0);
    const uv = new Float32Array(n * 2), tan = new Float32Array(n * 4);
    const p = new THREE.Vector3(), nn = new THREE.Vector3(), nw = new THREE.Vector3(), t = new THREE.Vector3();
    for (let i = 0; i < n; i++) {
      p.fromBufferAttribute(P, i).applyMatrix4(M);
      nn.fromBufferAttribute(N, i);
      nw.copy(nn).transformDirection(M);
      const across = Math.abs(nw.x) > 0.72;
      uv[i * 2] = across ? p.z : p.x; uv[i * 2 + 1] = across ? p.y : 0.8 * Math.atan2(p.z, p.y - 0.55);
      t.copy(across ? az : ax).addScaledVector(nn, -nn.dot(across ? az : ax));
      if (t.lengthSq() < 1e-6) t.set(0, 1, 0).addScaledVector(nn, -nn.y);
      t.normalize();
      tan[i * 4] = t.x; tan[i * 4 + 1] = t.y; tan[i * 4 + 2] = t.z; tan[i * 4 + 3] = 1;
    }
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setAttribute('tangent', new THREE.BufferAttribute(tan, 4));
    g.setAttribute('fascia', new THREE.BufferAttribute(fascia, 1));
  });
  // meshes without baked AO get neutral attributes (the AO shader patch reads `ao`/`ao2`)
  carRoot.traverse(o => {
    if (!o.isMesh) return;
    const g = o.geometry, n = g.attributes.position.count;
    if (!g.attributes.ao) g.setAttribute('ao', new THREE.BufferAttribute(new Uint8Array(n).fill(255), 1, true));
    if (!g.attributes.ao2) g.setAttribute('ao2', g.attributes.ao);
  });
  lamps = new Lamps(car, scene);
  cluster = new Cluster(car.nodes.gauge, lib, manifest.dashboard);
  displays = new ConsoleDisplays(car.nodes.clock, car.nodes.radio, manifest.radio);
  applyPrints(car.body);
  if (manifest.radio?.detailed) displays.controls = createConsole(car.body, car.nodes.shifter);
  rig = new CameraRig(camera, canvas, car);
  state.rain = Math.min(1, Math.max(0, +q.get('rain') || 0));
  rain = new Rain({ renderer, car, carRoot, lamps, env, rig, sim, state, scene, camera, lite: LITE });
  pipeline.overlay = (p, cam) => rain.overlay(p, cam);
  extraActivity.push(() => rain.activity());
  // before Controls, which takes the glasses' aimed pose as the interior mirror's rest pose
  mirrors = new Mirrors({ renderer, scene, pipeline, car, floor: env.floor, lite: LITE, still: STILL });
  extraActivity.push(() => mirrors.activity());
  controls = new Controls({ car, sim, lamps, audio, config: manifest.controls });
  car.onGearHome = () => audio.gate();
  // instruments, radio, switches and wipers came after the shadow flags were set above
  car.body.traverse(o => {
    if (!o.isMesh || o.receiveShadow) return;
    o.receiveShadow = true;
    o.castShadow = !(o.material.transparent || o.material.transmission > 0 || (o.material.name || '').startsWith('Lamp'));
  });
  markCabin(car.body);
  doorSteel = ['L', 'R'].map(side => {
    const list = [];
    car.body.traverse(o => {
      if (!o.isMesh || !/^(door_box|door_steel|jamb_flange)_/.test(o.name) || !o.name.endsWith(side)) return;
      const m = o.material = enhance(o.material.clone());        // clones lose their shader hooks
      list.push({ m, color: m.color.clone() });
    });
    return { door: car['door' + side], list };
  });
  carRoot.userData.revision = 1;                  // bump when nodes or materials are added later
  env.contact.attach(carRoot);
  wirePanelEvents();
  lamps.onTick = on => audio.relay(on);
  await envReady;
  setLoad(0.96, 'Compiling shaders…');
  await new Promise(r => {
    const M = THREE.DefaultLoadingManager;
    const t = setTimeout(r, 15000);
    if (!M.itemsTotal || M.itemsTotal <= M.itemsLoaded) { clearTimeout(t); r(); } else M.onLoad = () => { clearTimeout(t); r(); };
  });
  setTrimColor(state.trim);
  ui = bindUI({ car, sim, lamps, audio, rig, env, state, controls, setEnv, setTrimColor, setDrive, toggleSound, setMirror: (...a) => mirrors.setTilt(...a) });
  markInterior();
  applyEnvPreset();
  env.contact.update(scene, carRoot);
  renderer.compile(scene, camera);
  setLoad(1, 'Ready');
  document.getElementById('loader').classList.add('done');
  setTimeout(() => { document.title = 'READY'; }, 200);
}

// Trim inside the passenger cell is lit through the windows (CABIN in shading.js).
function markCabin(root) {
  const p = new THREE.Vector3();
  root.traverse(o => {
    const m = o.material;
    if (!o.isMesh || !m.isMeshStandardMaterial || m.userData.brushedSteel || m.userData.thin || m.defines.CABIN !== undefined) return;
    const P = o.geometry.attributes.position, step = Math.max(1, Math.floor(P.count / 400));
    let inside = 0, n = 0;
    for (let i = 0; i < P.count; i += step, n++) {
      p.fromBufferAttribute(P, i).applyMatrix4(o.matrixWorld);
      if (p.x > -1.05 && p.x < 0.82 && p.y > 0.22 && p.y < 1.1 && Math.abs(p.z) < 0.7) inside++;
    }
    if (inside > n * 0.3) { m.defines = { ...m.defines, CABIN: '' }; m.needsUpdate = true; }
  });
}

function wirePanelEvents() {
  for (const p of Object.values(car.panels)) {
    p.onEvent = (ev, v) => {
      if (ev === 'unlatch') audio.unlatch();
      if (ev === 'latch') { audio.latch(Math.min(1, (v || 0) / 1.5)); contactDirty = true; }
      ui?.refresh();
    };
  }
}

async function setEnv(name) {
  state.env = name;
  await env.set(name);
  shadowFrames = 4;
  applyEnvPreset();
  contactDirty = true;
}
const GRADE = { ...pipeline.grade };
function applyEnvPreset() {
  const P = env.preset;
  Object.assign(pipeline.grade, GRADE, P.grade);
  bloom.strength = 1;
  if (rig) rig.orbit.maxDistance = P.maxDistance ?? 18;
  pipeline.invalidate();
  KEY.spec.value = P.keySpec ?? 1;
}
function setTrimColor(name) { state.trim = name; setTrim(lib, name); donor?.setTrim(name); mirrors?.invalidate(); pipeline.invalidate(); }
function setDrive(on) {
  state.drive = on;
  sim.drive = on;
  env.setDriving(on);
  if (on && (env.preset.room || env.preset.cyc)) { setEnv('day').then(() => ui?.refresh()); }
  if (!on) {
    // the car goes back to its place: take the camera along, or it is left kilometres down the road
    const back = carRoot.matrixWorld.clone().invert();
    camera.position.applyMatrix4(back); rig.orbit.target.applyMatrix4(back); rig.tween = null;
    sim.x = sim.z = sim.yaw = 0; sim.speed = 0; followed.set(0, 0, 0);
    camera.quaternion.premultiply(new THREE.Quaternion().setFromRotationMatrix(back));
    if (rig.mode === 'free') { const e = new THREE.Euler().setFromQuaternion(camera.quaternion, 'YXZ'); rig.yaw = e.y; rig.pitch = e.x; }
  }
}
async function toggleSound(on) {
  state.sound = on;
  if (on) await audio.start(); else audio.stop();
}

// --- lane markings for drive mode: worn paint on the asphalt, the car keeps to the right of them -------
function makeRoad() {
  const c = document.createElement('canvas');
  c.width = 2048; c.height = 512;                 // 24 m along, 6 m across
  const g = c.getContext('2d'), M = 2048 / ROAD, H = 512 / 6;
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  g.fillStyle = 'rgba(226, 222, 210, 0.80)';
  for (let x = 0; x < 24; x += 8) g.fillRect(x * M, 0.9 * H, 3.2 * M, 0.12 * H);        // broken centre line
  g.fillRect(0, 4.75 * H, c.width, 0.12 * H);                                              // edge line
  g.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < 26000; i++) {
    g.fillStyle = `rgba(0,0,0,${0.25 + 0.6 * rnd()})`;
    g.fillRect(rnd() * 2048, rnd() * 512, 1 + rnd() * 3, 1 + rnd() * 2);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.wrapS = THREE.RepeatWrapping; t.repeat.set(10, 1); t.anisotropy = 16;
  const m = new THREE.MeshStandardMaterial({ map: t, roughness: 0.8, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  m.onBeforeCompile = bindShade;
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(ROAD * 10, 6), m);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.set(0, 0.002, 0.75);              // centre line 1.3 m left of the car, edge 2.55 m right
  mesh.receiveShadow = true;
  return mesh;
}

// --- loop -------------------------------------------------------------------------------------
let contactDirty = true, lastContact = 0, shadowFrames = 8, sceneMoving = true;
const clock = new THREE.Clock();
const sunDir = new THREE.Vector3(), followed = new THREE.Vector3();
function frame() {
  // keep real time on slow GPUs: sub-step long frames (up to 0.25 s per rendered frame)
  const total = Math.min(Math.max(clock.getDelta(), 1 / 240), 0.25);
  const n = Math.ceil(total / 0.034);
  update.skipRender = true;
  for (let i = 0; i < n - 1; i++) update(total / n);
  update.skipRender = false;
  update(total / n);
  if (!car || !ui) return;
  env.follow(camera, carRoot);
  const act = activity();
  if (act === 1) pipeline.nudge();
  // the eye (or the camera) opens up inside the darker cabin
  const fine = rig.inside || camera.position.distanceTo(carRoot.position) < FINE_RANGE;
  if (fine !== camera.layers.isEnabled(FINE)) { camera.layers.toggle(FINE); shadowFrames = Math.max(shadowFrames, 2); }   // small parts cast shadows too
  frameView(total);
  focusLens();
  // the eye opens up inside the car, and sees into the shadows better than a camera set for outside
  const want = rig.inside ? env.preset.cabinExposure ?? 1.8 : 1, d = want - pipeline.adapt;
  pipeline.shadowLift += ((rig.inside ? 1 : 0) - pipeline.shadowLift) * (STILL ? 1 : Math.min(1, total * 2.5));
  if (Math.abs(d) > 0.002) { pipeline.adapt += STILL ? d : d * Math.min(1, total * 2.5); pipeline.nudge(); }
  if (!pipeline.wake(sceneMoving || act === 2)) return;            // the finished still image stays on screen
  if (!STILL) govern(total);
  mirrors.update(camera, sceneMoving, act, total);
  if (pipeline.count < 6) env.floor.update(scene, camera, rig.inside ? carRoot : null);
  pipeline.render(total);
}

// What changed since the last frame? 0 nothing, 1 a glow, needle or display, 2 something moves.
// Watches every node of the car, its lamps and its live textures, so no control has to report in.
const watched = { nodes: [], mats: [], lights: [], n: -1 };
const extraActivity = [];                       // callbacks returning 0..2 (rain, spray)
function activity() {
  carRoot.updateMatrixWorld();
  if (watched.n !== carRoot.userData.revision) {
    watched.n = carRoot.userData.revision;
    const mats = new Set();
    watched.nodes = []; watched.lights = [];
    carRoot.traverse(o => {
      watched.nodes.push([o, new Float32Array(17)]);
      if (o.isLight) watched.lights.push([o, -1]);
      if (o.isMesh) for (const m of [].concat(o.material)) mats.add(m);
    });
    watched.mats = [...mats].map(m => [m, -1, 0]);
  }
  let level = 0;
  for (const w of watched.nodes) {
    const e = w[0].matrixWorld.elements, p = w[1];
    let d = p[16] === (w[0].visible ? 1 : 0) ? 0 : 1;
    p[16] = w[0].visible ? 1 : 0;
    for (let i = 0; i < 16; i++) { const k = Math.abs(e[i] - p[i]); if (k > d) d = k; }
    if (d > 2e-4) { for (let i = 0; i < 16; i++) p[i] = e[i]; level = Math.max(level, d > 1.5e-3 ? 2 : 1); }
  }
  for (const w of watched.lights) if (Math.abs(w[0].intensity - w[1]) > 0.004 * Math.max(1, w[1])) { w[1] = w[0].intensity; level = Math.max(level, 1); }
  for (const w of watched.mats) {
    const m = w[0], v = (m.map?.version || 0) + (m.emissiveMap?.version || 0);
    if (Math.abs((m.emissiveIntensity || 0) - w[1]) > 0.01 || v !== w[2]) { w[1] = m.emissiveIntensity || 0; w[2] = v; level = Math.max(level, 1); }
  }
  for (const f of extraActivity) level = Math.max(level, f());
  return level;
}

// Resolution governor: hold the display's frame rate while things move; stills refine at full size.
const pace = { t: 0, n: 0, quality: 1, hold: 0 };
function govern(dt) {
  const resize = q => { pipeline.quality = q; pipeline.setSize(innerWidth, innerHeight, DPR); };
  if (pipeline.count === 12 && pipeline.quality < 1) { resize(1); return; }
  if (pipeline.count > 0) { pace.t = pace.n = 0; return; }
  if (pipeline.quality !== pace.quality) { resize(pace.quality); return; }
  pace.t += dt; pace.n++; pace.hold -= dt;
  if (pace.n < 45) return;
  const ms = pace.t / pace.n * 1000;
  pace.t = pace.n = 0;
  if (ms > 20.5 && pace.quality > 0.55) { pace.quality = Math.max(0.55, pace.quality * (ms > 30 ? 0.75 : 0.87)); pace.hold = 12; resize(pace.quality); }
  else if (ms < 17.4 && pace.quality < 1 && pace.hold < 0) { pace.quality = Math.min(1, pace.quality * 1.12); pace.hold = 12; resize(pace.quality); }
}

function update(dt) {
  if (car && ui) {
    ui.input(dt);
    sim.loadAmps = lamps.load() + controls.load();
    sim.step(dt);
    car.steerWheelAngle = ui.steer;
    sim.steer = car.steerWheelAngle / car.steerRatio;
    car.gear = sim.gear; car.handbrake = sim.handbrake;
    car.pedal.gas = sim.throttle; car.pedal.brake = sim.brake; car.pedal.clutch = sim.clutch;
    car.update(dt, sim);
    AO.open.value = Math.max(car.doorL.amount, car.doorR.amount);
    // drive mode: move the car; keep backdrop helpers centred on it
    carRoot.position.set(sim.x, 0, sim.z);
    carRoot.rotation.y = sim.yaw;
    env.floor.mesh.position.set(sim.x, 0, sim.z);
    env.catcher.position.set(sim.x, 0.001, sim.z);
    env.sunTarget.position.set(sim.x, 0, sim.z);
    sunDir.set(...env.preset.sun.dir).normalize();
    env.sun.position.copy(env.sunTarget.position).addScaledVector(sunDir, 15);
    road.visible = state.drive && !env.preset.room && !env.preset.cyc;
    if (road.visible) road.position.x = Math.round(sim.x / ROAD) * ROAD;
    wheelBlur.update(sim.speed);
    if (state.drive) {
      const d = carRoot.position.clone().sub(followed);              // ride along; keep what is being looked at
      if (rig.mode === 'orbit' || rig.mode === 'free') { rig.orbit.target.add(d); camera.position.add(d); }
      if (rig.tween) { rig.tween.from.p.add(d); rig.tween.to?.p.add(d); }
    }
    followed.copy(carRoot.position);
    const live = state.radio.on && sim.accessory;
    controls.set('volume', 'turn', -(live ? 0.6 + state.radio.volume * 4 : 0));
    controls.set('tune', 'turn', -state.radio.turn);
    controls.update(dt);
    const lst = lamps.update(dt, sim, { scene: state.env, rain: +state.rain || 0 });
    const beamsOn = lamps.lights.lowL.intensity > 1 || lamps.lights.highL.intensity > 1;
    if (beamsOn !== update.beamsOn) { update.beamsOn = beamsOn; shadowFrames = Math.max(shadowFrames, 3); }
    const doorAjar = !car.doorL.latched || !car.doorR.latched;
    const bulb = sim.bulbCheck > 0;
    const on = sim.electrics;
    cluster.setLamps({
      brake: on && (bulb || sim.handbrake > 0.5), oil: on && (bulb || sim.oil < 0.35), charge: on && (bulb || !sim.running),
      door: on && (bulb || doorAjar), turnL: lst.turnL, turnR: lst.turnR, high: lst.high, fuel: on && (bulb || sim.fuel < 0.12),
    }, lst.panel);
    cluster.update(dt, sim, lst);
    displays.update(sim, state.radio.on, state.radio.mhz);
    displays.controls?.update(sim, lst, controls);
    rig.update(dt);
    rain.update(dt);
    const strut = Object.values(car.panels).reduce((a, p) => a + (p.moving ? Math.min(1, Math.abs(p.omega)) : 0), 0);
    const doorOpen = Math.max(car.doorL.amount, car.doorR.amount);
    audio.update(sim, { inside: rig.inside, doorOpen, wiper: car.wipers.motorLoad, rain: rain.levels, strut, engineDistance: 1,
      horn: controls.horn, blower: controls.blower, radio: { ...state.radio, on: live } });
    for (const e of sim.events.splice(0)) { if (e === 'crank') audio.key(); if (e === 'ignOn') audio.switchClick(); }
    const panelsMoving = Object.values(car.panels).some(p => p.moving) || car.tollMoving;
    const moving = panelsMoving || Math.abs(sim.speed) > 0.01;
    // shadows only re-render when something moves (or a few frames after)
    if (moving || shadowFrames > 0 || car.wipers.moving || controls.moving) renderer.shadowMap.needsUpdate = true;
    sceneMoving = moving || shadowFrames > 0 || car.wipers.moving;
    shadowFrames = moving ? 4 : Math.max(0, shadowFrames - 1);
    SHADE.uCarInv.value.copy(car.body.matrixWorld).invert();
    SHADE.uDoors.value.set(car.doorL.amount, car.doorR.amount);
    // a shut door's inner steel lies in a sealed gap: no sky reaches it
    for (const { door, list } of doorSteel) {
      const k = 0.03 + 0.97 * THREE.MathUtils.smoothstep(door.amount, 0, 0.12);
      for (const { m, color } of list) { m.color.copy(color).multiplyScalar(k); m.envMapIntensity = k; }
    }
    const now = performance.now();
    if ((panelsMoving || contactDirty) && now - lastContact > 120 && !update.skipRender) { env.contact.update(scene, carRoot); lastContact = now; contactDirty = panelsMoving; }
    ui.hud();
  }
}
// advance the simulation without rendering (used by tests / screenshots)
function tick(n = 1, dt = 1 / 60) { update.skipRender = true; for (let i = 0; i < n; i++) update(dt); update.skipRender = false; }

window.view = (c, t, f, mode) => {
  if (mode && rig) rig.setMode(mode, true);
  if (rig && rig.mode === 'orbit') { rig.orbit.target.set(...t); camera.position.set(...c); rig.fov = f; camera.fov = f; rig.tween = null; }
  camera.updateProjectionMatrix();
  frame();
};
window.THREE = THREE;
window.app = { tick, activity, watched, get cluster() { return cluster; }, get displays() { return displays; }, pipeline, bloom, SHADE, extraActivity, get car() { return car; }, get rain() { return rain; }, get mirrors() { return mirrors; }, get controls() { return controls; }, sim, get lamps() { return lamps; }, get rig() { return rig; }, get ui() { return ui; }, setEnv, frame, state, setTrimColor, setDrive, env, scene, camera, renderer };

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  if (camera.view) camera.setViewOffset(innerWidth, innerHeight, free.x, free.y, innerWidth, innerHeight);
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight); pipeline.setSize(innerWidth, innerHeight, DPR);
});

init().catch(e => { console.error(e); document.getElementById('err').textContent = 'Could not load the car: ' + e.message; });
if (!STILL) renderer.setAnimationLoop(frame);
