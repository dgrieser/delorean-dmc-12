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
import { VehicleSim, IDLE_HOT } from './sim.js';
import { CarAudio } from './audio.js';
import { CameraRig } from './cameras.js';
import { Controls } from './controls.js';
import { tr } from './language.js';
import { bindUI } from './ui.js';
import { Rain } from './rain.js';
import { Mirrors } from './mirrors.js';

const q = new URLSearchParams(location.search);
const STILL = q.has('still');
const MODEL = q.get('model') === 'original' ? 'original' : 'donor';
// phones / small GPUs: lower resolution, no planar reflection, smaller shadow maps
const LITE = q.has('lite') || (matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 900);
const canvas = document.getElementById('view');
let renderer;
try { renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', preserveDrawingBuffer: STILL }); }
catch (e) { document.getElementById('load-msg').textContent = tr('This page needs WebGL 2. Turn on hardware acceleration or try another browser.', 'Diese Seite benötigt WebGL 2. Aktiviere die Hardwarebeschleunigung oder verwende einen anderen Browser.'); throw e; }
function loadAgain(racing) {
  const u = new URL(location.href); if (racing) u.searchParams.set('race', '1'); else u.searchParams.delete('race');
  if (u.href === location.href) location.reload(); else location.href = u.href;
}
// Phones take the graphics memory away from pages in the background, and everything drawn so far is lost with
// it. Say so instead of showing a black page; loading again is the only way back.
canvas.addEventListener('webglcontextlost', e => {
  e.preventDefault(); renderer.setAnimationLoop(null);
  if (document.getElementById('lost')) return;
  const box = document.createElement('div'), text = document.createElement('p'), again = document.createElement('button'), racing = race?.active;
  box.id = 'lost'; box.setAttribute('role', 'alertdialog'); box.setAttribute('aria-labelledby', 'lost-text');
  box.style.cssText = 'position:fixed;inset:0;z-index:60;display:grid;place-content:center;justify-items:center;gap:20px;padding:24px;text-align:center;background:#0b0d0ef2;color:#eceee8;font:500 18px/1.45 var(--font-data, sans-serif)';
  text.id = 'lost-text'; text.style.cssText = 'margin:0;max-width:26em'; text.textContent = tr('The device has freed the graphics memory of this page. Load it again to go on.', 'Der Grafikspeicher wurde freigegeben. Lade die Seite neu, um fortzufahren.');
  again.type = 'button'; again.textContent = racing ? tr('Load the race again', 'Rennen neu laden') : tr('Load again', 'Neu laden');
  again.style.cssText = 'padding:14px 24px;border:0;border-radius:6px;background:#f2c200;color:#111;font:600 17px/1 var(--font-data, sans-serif);cursor:pointer';
  again.onclick = () => loadAgain(racing);
  box.append(text, again); document.body.append(box); again.focus();
});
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

// black hide, as on the reference car (ref/studio)
const defaultRadio = () => ({ on: false, volume: 0.6, mhz: 98.5, turn: 0 });
const state = { model: MODEL, env: 'showroom', trim: 'black', drive: false, sound: true, cameraMode: 'orbit', rain: 0,
  radio: defaultRadio() };
let controls, mirrors, car, rain, lamps, cluster, displays, rig, ui, donor, wheelBlur, doorSteel = [];
let race = { active: false };                      // stands in until the race is first entered (js/race/race.js)
const sim = new VehicleSim();
const audio = new CarAudio();
// Browser autoplay policies can defer Web Audio until a tap or key press.
// An explicit mute, including the first click on the speaker, always wins.
function unlockAudio(e) {
  if (!state.sound || audio.ctx?.state === 'running' || e.target.closest?.('#snd,[data-act="sound"]') || e.code === 'KeyM') return;
  toggleSound(true);
}
for (const event of ['pointerdown', 'pointerup', 'keydown', 'click']) addEventListener(event, unlockAudio, true);

function setLoad(p, msg) {
  document.getElementById('progress').style.setProperty('--p', p.toFixed(3));
  if (msg) document.getElementById('load-msg').textContent = msg;
}

// Keep the car in the part of the window that the control panel leaves free, and widen the view on an
// upright phone, where the vertical field of view alone would crop the car at both ends.
const free = { x: 0, y: 0, wantX: 0, wantY: 0, zoom: 1, next: 0 };
function frameView(dt) {
  // The showroom keeps drawing during the async course load. Its panel must
  // never move the race lens, even before race.active becomes true.
  if (STILL || state.drive) return;
  if (clock.elapsedTime > free.next) {
    free.next = clock.elapsedTime + 0.2;
    const rack = document.getElementById('rack').getBoundingClientRect(), w = innerWidth, h = innerHeight;
    const sheet = rack.width > w * 0.7, shown = rack.width > 0 && !document.body.classList.contains('ui-hidden');
    free.wantY = shown && sheet ? Math.max(0, h - rack.top - 90) / 2 : 0;
    free.wantX = shown && !sheet && rack.height > h * 0.3 ? (w - rack.left) * (rig.inside && !rig.glancing ? .28 : .5) : 0;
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
  // Keep distant defocus within one output pixel even with a long lens.
  L.aperture = d ? L.focus * Math.min(0.001, 2 / (pipeline.OH * camera.projectionMatrix.elements[5])) : 0;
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
  setLoad(0.02, tr('Loading environment…', 'Umgebung wird geladen…'));
  state.env = q.get('env') || 'showroom';
  const envReady = env.set(state.env);
  if (MODEL === 'donor') { setLoad(.03, tr('Loading imported car materials…', 'Materialien werden geladen…')); donor = await loadDonorMaterials(); }
  const make = name => donor?.materials[name] || materialFor(lib, name);
  const body = await loadPacked(MODEL === 'donor' ? 'assets/donor/car' : 'assets/car', make, p => setLoad(0.05 + p * 0.75, tr('Loading body shell & cabin…', 'Karosserie und Innenraum werden geladen…')));
  setLoad(0.82, tr('Loading wheels…', 'Räder werden geladen…'));
  const wheels = await loadPacked(MODEL === 'donor' ? 'assets/donor/wheels' : 'assets/wheels', make, p => setLoad(0.82 + p * 0.1));
  carRoot.add(body);
  const manifest = donor?.config || { windshield: { bx: 0.700, bz: 0.858, nx: 0.35754824, nz: 0.93389467, wrap: 0.15 } };  // tools/model/body.py WS_*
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
  pipeline.overlay = (p, cam) => rain.overlay(p, cam, race.active ? race.cams.inside : rig.inside);
  extraActivity.push(() => rain.activity());
  // before Controls, which takes the glasses' aimed pose as the interior mirror's rest pose
  mirrors = new Mirrors({ renderer, scene, pipeline, car, floor: env.floor, lite: LITE, still: STILL });
  extraActivity.push(() => mirrors.activity());
  controls = new Controls({ car, sim, lamps, audio, config: manifest.controls });
  car.onGearHome = gear => { if (!sim.external) audio.gate(gear); };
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
  setLoad(0.96, tr('Compiling shaders…', 'Shader werden kompiliert…'));
  await new Promise(r => {
    const M = THREE.DefaultLoadingManager;
    const t = setTimeout(r, 15000);
    if (!M.itemsTotal || M.itemsTotal <= M.itemsLoaded) { clearTimeout(t); r(); } else M.onLoad = () => { clearTimeout(t); r(); };
  });
  setTrimColor(state.trim);
  ui = bindUI({ car, sim, lamps, audio, rig, env, state, controls, setEnv, setTrimColor, setDrive, toggleSound, resetDemo, setMirror: (...a) => mirrors.setTilt(...a) });
  markInterior();
  applyEnvPreset();
  env.contact.update(scene, carRoot);
  renderer.compile(scene, camera);
  setLoad(1, tr('Ready', 'Bereit'));
  document.getElementById('loader').classList.add('done');
  if (q.has('race')) await setDrive(true).catch(e => console.error(e));          // the car can still be looked at, and the page says what is wrong
  setTimeout(() => { window.app.ready = true; }, 200);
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
  for (const [name, p] of Object.entries(car.panels)) {
    p.onEvent = (ev, v) => {
      if (ev === 'unlatch') audio.unlatch();
      if (ev === 'latch') { audio.latch(Math.min(1, (v || 0) / 1.5), name); contactDirty = true; }
      ui?.refresh();
    };
  }
}

async function setEnv(name) {
  state.env = name;
  if (!await env.set(name)) return;
  shadowFrames = 4;
  applyEnvPreset();
  contactDirty = true;
}
const GRADE = { ...pipeline.grade };
function applyEnvPreset() {
  const P = env.preset;
  Object.assign(pipeline.grade, GRADE, P.grade);
  bloom.strength = 1;
  if (rig) rig.orbit.maxDistance = P.maxDistance;     // further out, the room ends or the photographed ground smears
  pipeline.cut();
  KEY.spec.value = P.keySpec ?? 1;
}
function setTrimColor(name) { state.trim = name; setTrim(lib, name); donor?.setTrim(name); mirrors?.invalidate(); pipeline.invalidate(); }
// The code of the race comes with its first start. Chrome never asks again for a module that once failed to
// load; when the server answers again, only a new page helps, which then goes straight into the race.
async function raceCode() {
  try { return (await import('./race/race.js')).Race; } catch (e) {
    const back = raceCode.failed && await fetch(new URL('./race/race.js', import.meta.url), { cache: 'no-store' }).then(r => r.ok, () => false);
    raceCode.failed = true; if (!back) throw e;
    loadAgain(true); return new Promise(() => {});
  }
}
function closeCar() {
  for (const p of Object.values(car.panels)) { p.theta = p.omega = 0; p.latched = true; p.intent = p.handTime = 0; p.moving = false; p.apply(); }
  for (const k in car.toll) car.setToll(k, false);
  rain.dry();
}

function resetDemo() {
  closeCar();
  for (const pane of Object.values(car.toll)) pane.pos = 0;
  Object.assign(sim, new VehicleSim(), { flare: 0 });
  controls.reset(); lamps.reset(); car.wipers.reset(); controls.snap();
  for (const side in controls.mirrorTilt) mirrors.setTilt(side, 0, 0);
  state.radio = defaultRadio(); state.rain = 0;
  setTrimColor('black');
  rig.setMode('orbit', true);
  rig.orbit.reset(); rig.orbit.target.set(0, 0.6, 0);
  camera.position.set(5, 1.32, 4.15); camera.fov = rig.fov = 50;
  rig.orbit.update(); camera.updateProjectionMatrix();
  if (!state.sound) toggleSound(true);
  setEnv('showroom');
}

// The race and back. The car is made ready to drive; afterwards it is parked again, shut and dry-wiped, seen as before.
let parked = null, seen = null;
function readyCar(on) {
  if (on) {
    parked = { ignition: Math.min(2, sim.ignition), running: sim.running, handbrake: sim.handbrake, headlights: lamps.state.headlights };
    closeCar();
    if (state.rain && !rain.glass) rain.build();  // collect panes before the cockpit geometry is cut down
    parked.restoreWipers = car.wipers.borrow(state.rain > 0.7 ? 'high' : state.rain ? 'low' : 'off');
    Object.assign(lamps.state, { turn: 0, hazard: false, reverse: false, headlights: 2 });
    sim.setIgnition(2); sim.engine = 'running'; sim.rpm = Math.max(sim.rpm, IDLE_HOT); sim.handbrake = 0; sim.clutch = 0;
  } else if (parked) {
    sim.speed = sim.steer = sim.throttle = sim.brake = 0; sim.gear = 'N'; sim.clutch = 0; sim.handbrake = parked.handbrake;
    if (!parked.running) { sim.engine = 'off'; sim.rpm = 0; }
    sim.setIgnition(parked.ignition); parked.restoreWipers();
    Object.assign(lamps.state, { headlights: parked.headlights, reverse: false, brake: false });
    parked = null;
  }
}
const garageTitle = document.title;
async function setDrive(on) {
  if (on === state.drive) return;
  state.drive = on;
  if (on) {
    seen = { mode: rig.mode, target: rig.orbit.target.clone(), yaw: rig.yaw, pitch: rig.pitch, fov: rig.fov };
    free.x = free.y = free.next = 0;
    camera.zoom = 1;
    camera.clearViewOffset();
    try {
      ui?.raceProgress(0);
      if (!race.enter) race = new (await raceCode())({ renderer, scene, camera, mirrors, pipeline, env, car, carRoot, sim, audio, lamps, rig, state, lite: LITE, canvas, wheelBlur, lib, toggleSound, leave: () => setDrive(false) });
      await race.enter(p => ui?.raceProgress(p * 0.98));
    } catch (e) { state.drive = false; ui?.raceProgress(0, e); ui?.refresh(); throw e; }
    document.title = tr('DeLorean DMC-12 · Jochpass Race', 'DeLorean DMC-12 · Jochpass-Rennen');
    readyCar(true); KEY.spec.value = 1;                         // the course's reflections hold no sun, so the highlights come from its light
    if (LITE) switchPace(true);
    if (LITE) await lighten(true).catch(e => console.warn('Pictures stay large:', e.message));
    await race.warm(rehearse).catch(e => console.warn('Not everything is ready:', e.message));
  } else {
    document.title = garageTitle;
    rain.dry(); race.leave?.(); readyCar(false); rest(false);
    if (LITE) switchPace(false);
    await setEnv(state.env);
    rig.setMode(seen.mode, true);
    Object.assign(rig, { yaw: seen.yaw, pitch: seen.pitch, fov: seen.fov }); rig.orbit.target.copy(seen.target); camera.fov = seen.fov; camera.updateProjectionMatrix();
  }
  mirrors.enabled = true;
  watched.n = -1; pipeline.cut();
  ui?.refresh();
  if (!on && LITE) lighten(false);
  // the first frame compiles the shaders of the course: keep the loading display up until it is there
  if (on) requestAnimationFrame(() => requestAnimationFrame(() => ui?.raceProgress(1)));
}
// one picture that nobody sees, for race.warm()
function rehearse(inside) {
  rest(!inside); carRoot.updateMatrixWorld(true);
  if (inside) camera.layers.enable(FINE); else camera.layers.disable(FINE);
  pipeline.rider = car.body; pipeline.backdrop = null; pipeline.cut(); mirrors.enabled = inside;
  for (let i = 0; i < (inside ? 3 : 1); i++) mirrors.update(camera, true, 2, 1);
  pipeline.render(1 / 60);
}
// Outside the cockpit the race shows a simpler car. The show car then stands by: its 700 parts need no places
// and its gear lever no leather folds, which is a fifth of a phone's work per frame.
let resting = false; const still = () => {};
function rest(on) {
  if (on === resting) return;
  resting = on;
  const parts = [...car.root.children.filter(o => o !== car.body), ...car.body.children];
  for (const o of parts) if (on) o.updateMatrixWorld = still; else delete o.updateMatrixWorld;
  if (on) { rest.boot = car.updateGearBoot; car.updateGearBoot = null; } else { car.updateGearBoot = rest.boot; car.updateGearBoot?.(0); carRoot.updateMatrixWorld(true); }
}
// The show car's pictures alone fill 300 MB of a phone's graphics memory, and with the course on top the
// browser may throw the page out. During the race small copies stand in: half the size for the largest in
// the cabin, a quarter for what the race never shows. Afterwards the originals come back one by one.
const lightened = new Map();                      // texture -> its own picture
async function lighten(on) {
  const swap = (t, source) => { t.dispose(); t.source = source; t.needsUpdate = true; }, breathe = () => new Promise(r => setTimeout(r, on ? 0 : 60));
  if (!on) {
    for (const [t, source] of lightened) {
      await source.data.decode?.().catch(() => {});             // unpacked beside the page's own work
      if (state.drive) return;                                  // the next race has begun: leave the rest small
      swap(t, source); lightened.delete(t); renderer.initTexture(t); mirrors.invalidate(); pipeline.invalidate(); await breathe();
    }
    return;
  }
  const seen = new Set(), unseen = new Set(), live = new Set([displays?.clock?.t, displays?.radio?.t, cluster?.glowTex]);      // still being drawn
  const collect = (m, into) => { for (const v of [...Object.values(m), ...Object.values(m.uniforms || {}).map(u => u.value), ...Object.values(m.userData.tri || {})]) if (v?.isTexture) into.add(v); };
  for (const { o, hide } of race.garage.seat) for (const m of [].concat(o.material)) collect(m, hide ? unseen : seen);
  race.garage.group.traverse(o => { if (o.isMesh) collect(o.material, seen); });
  env.group.traverse(o => { if (o.isMesh) for (const m of [].concat(o.material)) collect(m, unseen); });
  for (const t of new Set([...seen, ...unseen])) {
    const d = t.source.data, k = seen.has(t) ? 2 : 4;
    if (!(d instanceof HTMLImageElement || d instanceof HTMLCanvasElement) || live.has(t) || lightened.has(t) || Math.max(d.width, d.height) < (k === 2 ? 1500 : 500)) continue;
    await d.decode?.().catch(() => {});
    const c = document.createElement('canvas'); c.width = Math.max(1, d.width / k | 0); c.height = Math.max(1, d.height / k | 0); c.getContext('2d').drawImage(d, 0, 0, c.width, c.height);
    lightened.set(t, t.source); swap(t, new THREE.Source(c)); await breathe();
  }
}
async function toggleSound(on) {
  state.sound = on;
  race?.hud?.syncSound(on);
  if (on) {
    try { await audio.start(); }
    catch (e) {
      console.warn('Audio unavailable', e);
      state.sound = false; audio.stop(); race?.hud?.syncSound(false); ui?.refresh();
    }
  } else audio.stop();
}

// --- loop -------------------------------------------------------------------------------------
let mirrorTick = 0, contactDirty = true, lastContact = 0, shadowFrames = 8, sceneMoving = true;
const clock = new THREE.Clock();
function frame() {
  if (race?.preparing) { clock.getDelta(); return; }
  // keep real time on slow GPUs: sub-step long frames (up to 0.25 s per rendered frame)
  const total = Math.min(Math.max(clock.getDelta(), 1 / 240), 0.25);
  const n = Math.ceil(total / 0.034);
  update.skipRender = true;
  for (let i = 0; i < n - 1; i++) update(total / n);
  update.skipRender = false;
  update(total / n);
  if (!car || !ui) return;
  env.follow(camera, carRoot);
  // the car has moved since the last picture: mirrors and motion filter need its place now, not a frame late
  if (race.active) { rest(!race.cams.inside); if (resting) car.body.updateWorldMatrix(true, false); else carRoot.updateMatrixWorld(); }
  const act = race.active ? 2 : activity();
  if (act === 1) pipeline.nudge();
  // the eye (or the camera) opens up inside the darker cabin
  const inside = race.active ? race.cams.inside : rig.inside;
  const fine = inside || camera.position.distanceTo(carRoot.position) < FINE_RANGE;
  if (fine !== camera.layers.isEnabled(FINE)) { camera.layers.toggle(FINE); shadowFrames = Math.max(shadowFrames, 2); }   // small parts cast shadows too
  if (race.active) pipeline.lens.aperture = 0; else { frameView(total); focusLens(); }
  // the eye opens up inside the car, and sees into the shadows better than a camera set for outside
  const want = inside ? (race.active ? 1.35 : env.preset.cabinExposure ?? 1.8) : 1, d = want - pipeline.adapt;
  const ease = STILL ? 1 : Math.min(1, total * (race.active ? 8 : 2.5));                    // a cut between cameras is quicker than getting in
  pipeline.shadowLift += ((inside ? 1 : 0) - pipeline.shadowLift) * ease;
  if (Math.abs(d) > 0.002) { pipeline.adapt += d * ease; pipeline.nudge(); }
  if (!pipeline.wake(sceneMoving || act === 2)) return;            // the finished still image stays on screen
  if (!STILL) govern(total);
  // moving parts and falling water are where the picture of a moment ago is wrong: trust it less
  pipeline.fresh = Math.max(0.10, (sceneMoving || act === 2) && !race.active ? 0.2 : 0, rain.level > 0.01 ? 0.45 : 0);
  pipeline.rider = car.body; pipeline.backdrop = race.active ? null : env.skybox;
  mirrors.enabled = !race.active || race.cams.inside;
  // on a phone the mirrors get every fourth frame of the race
  if (!(race.active && LITE && ++mirrorTick & 3)) mirrors.update(camera, sceneMoving, act, race.active && LITE ? total * 4 : total);
  if (pipeline.count < 6 && !race.active) env.floor.update(scene, camera, rig.inside ? carRoot : null);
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
  let level = car.bootMoving ? 1 : 0;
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
// It must not seesaw: a finer picture that turned out too slow is tried again only after a wait that grows.
const pacing = frames => ({ ms: new Float32Array(frames), n: 0, quality: 1, hold: 0, wait: 12, raised: 99, from: 1, rest: 0, idle: 20, was: null, odd: 0, cap: 0 });
// Remember separate sustainable sizes. A capped showroom must not lock
// the course out of adapting, or leave it waiting 40 slow frames to react.
const showroomPace = pacing(40), racePace = pacing(20);
let pace = showroomPace;
function switchPace(racing) {
  pace = racing ? racePace : showroomPace;
  pace.n = pace.odd = 0;
  pace.was = null;
  pipeline.racing = racing;
  pipeline.quality = pace.quality;
  pipeline.setSize(innerWidth, innerHeight, DPR);
}
function govern(dt) {
  const resize = q => { pipeline.quality = q; pipeline.setSize(innerWidth, innerHeight, DPR); }, set = q => { pace.quality = q; pace.hold = pace.wait; resize(q); };
  if (pipeline.count >= 4 && pipeline.quality < 1) { resize(1); pipeline.count = 1; return; }     // at rest: every pixel
  if (pipeline.count > 0) { pace.n = 0; return; }
  if (pipeline.quality !== pace.quality) { resize(pace.quality); return; }
  // a page that comes back from the background, or a moment of loading, says nothing about the resolution
  if (dt > 0.12 && ++pace.odd < 5) return;
  if (dt <= 0.12) pace.odd = 0;
  pace.ms[pace.n++] = dt * 1000; pace.hold -= dt; pace.rest -= dt; pace.raised += dt;
  if (pace.n < pace.ms.length) return;
  // the mean without the slowest tenth: single hitches do not come from the number of pixels
  pace.ms.sort(); let ms = 0; const n = pace.n * 0.9; for (let i = 0; i < n; i++) ms += pace.ms[i] / n;
  pace.n = 0;
  const least = race?.active && ms > 30 ? (LITE ? 0.45 : 0.5) : LITE ? 0.55 : 0.67;       // rather a softer picture than under 30 a second
  if (ms <= 20.5) pace.was = null;
  if (ms > 20.5 && pace.quality > least) {
    // A cap at 30 Hz says nothing about a new stretch running much slower.
    if (pace.rest > 0) {
      if (pace !== racePace || ms <= pace.cap * 1.25) return;
      pace.rest = 0;
    }
    if (pace.raised < 10) { pace.raised = 99; pace.wait = Math.min(180, pace.wait * 2.5); set(pace.from); return; }      // the last step up was one too many
    pace.was ||= { ms, quality: pace.quality };
    set(Math.max(least, pace.quality * Math.min(0.9, Math.max(0.65, Math.sqrt(17 / ms)))));
  } else if (pace.was && ms > pace.was.ms * 0.93) {
    // Even the fewest pixels brought no speed, so something else is the brake (a phone that saves its battery
    // shows 30 a second, whatever it draws): take the sharpness back, and do not ask again soon.
    // Judged only at the end, since a display shows whole steps of 16.7 ms and hides a gain in between.
    const q = pace.was.quality; pace.cap = ms; pace.was = null; pace.rest = pace.idle; pace.idle = Math.min(600, pace.idle * 3); set(q);
  } else if (ms < 17.4 && pace.quality < 1 && pace.hold < 0) { pace.from = pace.quality; pace.raised = 0; set(Math.min(1, pace.quality * 1.12)); }
}

function update(dt) {
  if (car && ui) {
    if (race.active) race.step(dt, !update.skipRender); else ui.input(dt);
    const replaying = race.active && race.replay.active;
    const paused = race.active && (race.paused || replaying && race.replay.paused);
    if (replaying) dt *= race.replay.rate;
    sim.loadAmps = lamps.load() + controls.load();
    if (!paused && !replaying) sim.step(dt);
    if (race.active) car.steerWheelAngle = sim.steer * car.steerRatio;               // the race turns the wheel
    else { car.steerWheelAngle = ui.steer; sim.steer = car.steerWheelAngle / car.steerRatio; }
    car.gear = sim.gear; car.handbrake = sim.handbrake;
    car.pedal.gas = sim.throttle; car.pedal.brake = sim.brake; car.pedal.clutch = sim.clutch;
    // At 8× the tape may cross a quarter second in one frame. Give the
    // suspension, wiper arms and instrument springs their usual time step.
    const steps = Math.max(1, Math.ceil(dt / 0.034));
    if (!paused) for (let i = 0; i < steps; i++) {
      car.update(dt / steps, sim);
      // Clear the wet glass before the next step replaces the previous blade positions.
      rain.update(dt / steps);
    }
    AO.open.value = Math.max(car.doorL.amount, car.doorR.amount);
    wheelBlur.update(sim.speed);
    if (!paused) ui.dial(dt);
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
    }, lst.panel ? lst.dimmer : 0);
    for (let i = 0; i < steps; i++) cluster.update(dt / steps, sim, lst);
    displays.update(sim, state.radio.on, state.radio.mhz);
    displays.controls?.update(sim, lst, controls);
    if (!race.active) rig.update(dt);
    const strut = Object.values(car.panels).reduce((a, p) => a + (p.moving ? Math.min(1, Math.abs(p.omega)) : 0), 0);
    const doorOpen = Math.max(car.doorL.amount, car.doorR.amount);
    if (audio.enabled) {
      const t = car.toll, motion = pane => pane && Math.abs(pane.target - pane.pos) > 0.001 ? Math.sign(pane.target - pane.pos) : 0;
      const e = camera.matrixWorld.elements, distance = camera.position.distanceTo(carRoot.position);
      const dx = camera.position.x + 1.45, dz = camera.position.z;
      audio.update(sim, {
        inside: race.active ? race.cams.inside : rig.inside, paused,
        doorOpen, windowOpen: Math.max(t.L?.pos || 0, t.R?.pos || 0), windowMotion: [motion(t.L), motion(t.R)],
        lid: car.lid.amount, strut, distance, rear: THREE.MathUtils.clamp(0.5 - camera.position.x * 0.5 / Math.max(1, distance), 0, 1),
        pan: -(dx * e[0] + dz * e[2]) / Math.max(2, Math.hypot(dx, dz)),
        indoor: state.env === 'showroom' || state.env === 'studio', rain: rain.levels,
        horn: race.active ? race.input.state.horn : controls.horn, blower: controls.blower, radio: { ...state.radio, on: live },
      });
    }
    for (const e of sim.events.splice(0)) {
      if (e === 'crank') audio.hit('engage', 0.37, 0.97);
      if (e === 'fire') audio.hit('catch', 0.42);
      if (e === 'crankStop') audio.hit('lever', 0.21, 1.4);
      if (e === 'stop' || e === 'stall') audio.hit('stop', 0.26, 1, 0.035);
      if (e === 'ignOn') audio.relay(true);
    }
    const panelsMoving = Object.values(car.panels).some(p => p.moving) || car.tollMoving;
    const moving = panelsMoving || car.bootMoving || Math.abs(sim.speed) > 0.01;
    // shadows only re-render when something moves (or a few frames after)
    if (moving || shadowFrames > 0 || car.wipers.moving || controls.moving) renderer.shadowMap.needsUpdate = true;
    sceneMoving = moving || shadowFrames > 0 || car.wipers.moving || race.active;
    shadowFrames = moving ? 4 : Math.max(0, shadowFrames - 1);
    if (race.active) car.body.updateWorldMatrix(true, false);
    SHADE.uCarInv.value.copy(car.body.matrixWorld).invert();
    SHADE.uDoors.value.set(car.doorL.amount, car.doorR.amount);
    // a shut door's inner steel lies in a sealed gap: no sky reaches it
    for (const { door, list } of doorSteel) {
      const k = 0.03 + 0.97 * THREE.MathUtils.smoothstep(door.amount, 0, 0.12);
      for (const { m, color } of list) { m.color.copy(color).multiplyScalar(k); m.envMapIntensity = k; }
    }
    const now = performance.now();
    if (!race.active && (panelsMoving || contactDirty) && now - lastContact > 120 && !update.skipRender) { env.contact.update(scene, carRoot); lastContact = now; contactDirty = panelsMoving; }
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
window.app = { ready: false, tick, activity, watched, get cluster() { return cluster; }, get displays() { return displays; }, pipeline, bloom, SHADE, extraActivity, get car() { return car; }, get race() { return race; }, get rain() { return rain; }, get mirrors() { return mirrors; }, get controls() { return controls; }, sim, get lamps() { return lamps; }, get rig() { return rig; }, get ui() { return ui; }, setEnv, frame, get pace() { return pace; }, state, setTrimColor, setDrive, env, scene, camera, renderer };

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  if (camera.view?.enabled) camera.setViewOffset(innerWidth, innerHeight, free.x, free.y, innerWidth, innerHeight);
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight); pipeline.setSize(innerWidth, innerHeight, DPR);
});

init().catch(e => { console.error(e); document.getElementById('err').textContent = tr('Could not load the car. ', 'Auto konnte nicht geladen werden. ') + e.message; });
if (!STILL) renderer.setAnimationLoop(frame);
