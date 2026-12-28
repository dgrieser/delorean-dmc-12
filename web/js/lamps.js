// Exterior + interior lamps: bulbs with thermal rise / fall times, the switches that feed them, and
// the light they give. How the lenses look and where the beams land is in lamp-optics.js.
import * as THREE from 'three';
import { LAMP, beamMap, beamHaze, glare, installLampShading, lensMaterial, plateLight, receiveBeams, sealedBeamMaterial } from './lamp-optics.js';

// split a mesh whose geometry contains both sides into L (three -Z) / R (+Z) meshes
export function splitBySide(mesh) {
  const parent = mesh.parent;
  const L = cut(mesh, p => p.z < 0, mesh.material.clone()), R = cut(mesh, p => p.z >= 0, mesh.material.clone());
  for (const [m, s] of [[L, '_L'], [R, '_R']]) { m.name = mesh.name + s; m.material.name = mesh.material.name + s; parent.add(m); }
  parent.remove(mesh);
  return [L, R];
}

// the triangles of a mesh whose centres pass `keep`, as a new mesh in the same place
function cut(mesh, keep, material) {
  const pos = mesh.geometry.attributes.position, idx = mesh.geometry.index.array, out = [], p = new THREE.Vector3(), q = new THREE.Vector3();
  for (let i = 0; i < idx.length; i += 3) {
    p.set(0, 0, 0);
    for (let k = 0; k < 3; k++) p.add(q.fromBufferAttribute(pos, idx[i + k]));
    if (keep(p.multiplyScalar(1 / 3))) out.push(idx[i], idx[i + 1], idx[i + 2]);
  }
  const g = mesh.geometry.clone();
  g.setIndex(out);
  const m = new THREE.Mesh(g, material);
  m.position.copy(mesh.position); m.quaternion.copy(mesh.quaternion); m.scale.copy(mesh.scale);
  m.castShadow = mesh.castShadow; m.receiveShadow = mesh.receiveShadow;
  m.userData = { ...mesh.userData };
  return m;
}

// Which way a lens faces (its open-backed shell: the side walls cancel out) and its outline in the
// lens shader's own axes: along the car's width (or length, for side markers) and up the lens.
function lensFrame(mesh) {
  const g = mesh.geometry, P = g.attributes.position, idx = g.index.array, n = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  for (let i = 0; i < idx.length; i += 3) {
    a.fromBufferAttribute(P, idx[i]); b.fromBufferAttribute(P, idx[i + 1]).sub(a); c.fromBufferAttribute(P, idx[i + 2]).sub(a);
    n.add(b.cross(c));
  }
  n.normalize();
  const U = Math.abs(n.z) > 0.5 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 0, 1);
  U.addScaledVector(n, -U.dot(n)).normalize();
  const W = new THREE.Vector3().crossVectors(n, U); if (W.y < 0) W.negate();
  const box = [Infinity, Infinity, -Infinity, -Infinity], mid = new THREE.Vector3();
  const all = new THREE.Box3();
  for (const i of idx) {
    a.fromBufferAttribute(P, i); all.expandByPoint(a);
    const u = Math.abs(a.dot(U)), w = a.dot(W);
    box[0] = Math.min(box[0], u); box[1] = Math.min(box[1], w); box[2] = Math.max(box[2], u); box[3] = Math.max(box[3], w);
  }
  all.getCenter(mid);
  return { axis: n.toArray(), box, centre: mid, size: all.getSize(new THREE.Vector3()) };
}

class Bulb {
  constructor(rise = 0.06, fall = 0.10) { this.v = 0; this.rise = rise; this.fall = fall; }
  step(target, dt) {
    const tau = target > this.v ? this.rise : this.fall;
    this.v += (target - this.v) * Math.min(1, dt / tau);
    if (Math.abs(target - this.v) < 1e-6) this.v = target;
    return this.v;
  }
}

const RED = { tint: [0.37, 0.045, 0.058], emissive: [1.6, 0.034, 0.001], hot: [2.3, 0.50, 0.05] };
const AMBER = { tint: [0.86, 0.385, 0.075], emissive: [2.0, 0.48, 0.018], hot: [2.8, 1.35, 0.35] };
const CLEAR = { tint: [0.90, 0.91, 0.90], emissive: [1.7, 1.45, 1.10], hot: [3.2, 2.7, 2.0] };

// Peak intensity of a beam in scene units per candela of `lights.low* / high*`. The night photo's
// street lighting is worth about 12 cd/m2 per unit of radiance; the beams are drawn several
// times stronger than that so they still read next to shop windows. In brighter scenes the camera's
// exposure would hide them almost completely.
const BEAM = 8;
const SCENE = { night: [1, 1, 1], dusk: [0.9, 0.9, 0.8], sunset: [0.10, 0.4, 0.22], showroom: [0.42, 0.8, 0.46], studio: [0.10, 0.30, 0.32], day: [0.03, 0.22, 0.28] };      // [beams, glare, cabin lamps]

export class Lamps {
  constructor(car, scene) {
    installLampShading();
    this.car = car;
    const root = car.root, body = car.body, lite = LITE();
    const find = n => { let r = null; root.traverse(o => { if (!r && o.isMesh && o.name === n) r = o; }); return r || root.getObjectByName(n); };
    this.mats = {};
    const lens = {};
    for (const name of ['turn_front', 'marker_front', 'tl_turn', 'marker_rear', 'hl_bulb_Lo', 'hl_bulb_Hi', 'tl_tail', 'tl_rev', 'plate_lenses', 'cabin_lens', 'courtesy_L', 'courtesy_R', 'courtesy_rear_L', 'courtesy_rear_R']) {
      const m = find(name);
      if (!m || !m.isMesh) continue;
      if (name === 'cabin_lens' || name.startsWith('courtesy')) { m.material = m.material.clone(); this.mats[name] = m.material; continue; }
      const [L, R] = splitBySide(m);
      lens[name] = [L, R];
      this.mats[name + '_L'] = L.material; this.mats[name + '_R'] = R.material;
    }
    // The imported car's lenses are single moulded shells: give them real optics. The procedural car
    // (?model=original) models its bowls and bulbs behind clear lenses instead.
    const shells = lens.hl_bulb_Lo?.[0].material.name.startsWith('Donor_');
    if (shells) this.fitOptics(lens, find, lite);

    // Lamp intensities by name. The headlamps and cabin lamps are not three.js lights: the beam map
    // and the cabin shader use these numbers (lamp-optics.js). Lamps glowing onto the ground and the
    // bodywork share five small lights, one per corner plus the reversing lamps.
    const light = () => new THREE.PointLight(0xffffff, 0);
    this.lights = {};
    for (const k of ['lowL', 'lowR', 'highL', 'highR', 'tailL', 'tailR', 'revL', 'revR', 'turnFL', 'turnFR', 'turnRL', 'turnRR', 'cabin', 'dash']) this.lights[k] = light();
    const marker = n => { const o = find(n); return o ? body.worldToLocal(o.getWorldPosition(new THREE.Vector3())) : new THREE.Vector3(); };
    // The rain lights its drops from the headlamps' place, axis and cone. These are plain nodes with a
    // spot light's fields: real spots would light the car's surroundings a second time.
    for (const side of ['L', 'R']) for (const high of [false, true]) {
      const n = new THREE.Object3D(), p = marker(`LP_Head${high ? 'Hi' : 'Lo'}_${side}`);
      Object.assign(n, { name: `Beam_${high ? 'Hi' : 'Lo'}_${side}`, intensity: 0, angle: high ? 0.28 : 0.52, color: new THREE.Color(0xfff1dd), target: new THREE.Object3D() });
      n.position.copy(p).x += 0.02; n.target.position.set(p.x + 20, p.y - (high ? 0.15 : 0.65), p.z);
      body.add(n, n.target);
      this.lights[(high ? 'high' : 'low') + side] = n;
    }
    // A lens is a wide source that only shines outwards. A half-space spot a little way behind it does
    // the same: soft on the bumper right below, nothing on the wheels or under the floor.
    const spill = (x, y, z, distance) => {
      const l = new THREE.SpotLight(0xffffff, 0, distance, 1.45, 0.55, 2);
      l.position.set(x, y, z); l.target.position.set(x + Math.sign(x), y - 0.25, z);
      body.add(l, l.target);
      return l;
    };
    const T = marker('LP_Tail_R'), F = marker('LP_TurnF_R'), V = marker('LP_Rev_R');
    this.spill = {
      RL: spill(T.x + 0.13, T.y, -T.z, 6), RR: spill(T.x + 0.13, T.y, T.z, 6),
      FL: spill(F.x - 0.10, F.y, -F.z, 5), FR: spill(F.x - 0.10, F.y, F.z, 5),
      rev: spill(V.x + 0.12, V.y, 0, 8),
    };
    // headlamps: beam map, haze in the air, glare in the camera
    LAMP.tBeam.value ||= beamMap(lite ? 384 : 512);
    const H = marker('LP_HeadLo_R'), Hi = marker('LP_HeadHi_R');
    LAMP.uBeamPos.value.set(H.x + 0.02, H.y, (H.z + Hi.z) / 2 + 0.06);
    this.haze = beamHaze({ lite });
    body.add(this.haze);
    const pair = (key, p, axis, head) => ['L', 'R'].map(s => ({ key: key + s, head, axis, pos: [p.x, p.y, s === 'L' ? -Math.abs(p.z) : Math.abs(p.z)] }));
    const TR = marker('LP_TurnR_R');
    this.glows = [...pair('lo', H, [1, 0, 0], true), ...pair('hi', Hi, [1, 0, 0], true), ...pair('tail', T, [-1, 0, 0]), ...pair('turnR', TR, [-1, 0, 0]),
      ...pair('turnF', F, [1, 0, 0]), ...pair('rev', V, [-1, 0, 0])];
    this.glare = glare(this.glows);
    body.add(this.glare);
    // everything round the car that is lit like a surface catches the beams
    scene.traverse(o => {
      if (!o.isMesh || !o.material.isMeshStandardMaterial) return;
      for (let p = o; p; p = p.parent) if (p === root) return;
      receiveBeams(o.material);
    });
    // cabin: dome lamp, instrument glow on wheel and knees, radio glow on the shifter, footwells
    const dome = find('LP_Cabin') ? marker('LP_Cabin') : new THREE.Vector3(-0.1, 1.04, 0);
    const cab = (i, x, y, z, dir, w, r) => { LAMP.uCabPos.value[i].set(x, y, z, r * r); LAMP.uCabDir.value[i].set(...new THREE.Vector3(...dir).normalize().toArray(), w); };
    cab(0, dome.x, dome.y - 0.01, dome.z, [0, -1, 0], 0.80, 0.05);
    cab(1, 0.30, 0.76, -0.37, [-0.9, -0.15, 0], 0.85, 0.09);
    cab(2, 0.31, 0.62, 0.01, [-1, -0.1, 0], 0.80, 0.05);
    cab(3, 0.46, 0.53, 0.38, [0.1, -1, 0], 0.70, 0.05);

    this.b = {};
    for (const k of ['low', 'high', 'park', 'tail', 'brake', 'rev', 'tL', 'tR', 'cab', 'courtL', 'courtR']) this.b[k] = new Bulb(k === 'low' || k === 'high' ? 0.09 : 0.05, k === 'low' || k === 'high' ? 0.18 : 0.09);
    this.reset();
    this.onTick = null;
  }

  reset() {
    this.domeHold = 0;
    for (const bulb of Object.values(this.b)) bulb.v = 0;
    this.state ||= {};
    Object.assign(this.state, { headlights: 0, flash: false, turn: 0, hazard: false, brake: false, reverse: false, interior: 'door', dimmer: 0.8 });
    this.flasher = { t: 0, on: false };
  }

  // lens shaders for the imported car
  fitOptics(lens, find, lite) {
    const M = this.mats;
    const put = (name, make) => lens[name]?.forEach((mesh, i) => {
      const m = make(lensFrame(mesh), i ? 'R' : 'L');
      mesh.material.dispose(); mesh.material = m; M[name + (i ? '_R' : '_L')] = m;
    });
    for (const [name, high] of [['hl_bulb_Lo', false], ['hl_bulb_Hi', true]])
      put(name, f => sealedBeamMaterial({ high, lite, centre: f.centre, half: new THREE.Vector2(f.size.z / 2, f.size.y / 2) }));
    // the lamps' retaining rings share a mesh and a painted texture with the tail lamps' housings
    const housings = find('donor_M_LBucket_Max_Body');
    if (housings) {
      const ring = p => p.x > 1.9 && p.y > 0.545;
      const rings = cut(housings, p => ring(p), new THREE.MeshStandardMaterial({ name: 'HeadlampRing', color: 0x9b9b99, metalness: 1, roughness: 0.14 }));
      rings.name = 'headlamp_rings';
      const rest = cut(housings, p => !ring(p), housings.material);
      housings.geometry = rest.geometry;
      housings.parent.add(rings);
    }
    const mid = (a, b, t = 0.5) => a + (b - a) * t;
    put('tl_tail', f => lensMaterial({ name: 'Lens_Tail', ...RED, ...f, bulb: [mid(f.box[0], f.box[2]), mid(f.box[1], f.box[3], 0.55), 0.052, 0.13], mid: [mid(f.box[0], f.box[2], 0.51), 0.177 * (f.box[2] - f.box[0])], pitch: 0.0050, deep: 0.05, flat: true }));
    put('tl_turn', f => lensMaterial({ name: 'Lens_TurnRear', ...AMBER, ...f, bulb: [mid(f.box[0], f.box[2], 0.38), mid(f.box[1], f.box[3], 0.45), 0.048, 0.20], pitch: 0.0042, deep: 0.045, flat: true }));
    put('tl_rev', f => lensMaterial({ name: 'Lens_Reverse', ...CLEAR, ...f, bulb: [mid(f.box[0], f.box[2]), mid(f.box[1], f.box[3]), 0.045, 0.22], pitch: 0.0042, deep: 0.045, flat: true }));
    // bumper lamps: ribbed window between two plain ends that carry the screws
    put('turn_front', f => lensMaterial({ name: 'Lens_TurnFront', ...AMBER, ...f, box: [f.box[0] + 0.016, f.box[1] + 0.002, f.box[2] - 0.016, f.box[3] - 0.002],
      bulb: [mid(f.box[0], f.box[2]), mid(f.box[1], f.box[3]), 0.034, 0.16], optic: 2, pitch: 0.0056, deep: 0.034 }));
    for (const [name, c] of [['marker_front', AMBER], ['marker_rear', RED]])
      put(name, f => lensMaterial({ name: 'Lens_' + name, ...c, ...f, bulb: [mid(f.box[0], f.box[2]), mid(f.box[1], f.box[3]), 0.042, 0.10], optic: 3, pitch: 0.0042, deep: 0.018 }));
    const plate = find('rear_plate_plate');
    if (plate) this.plate = plateLight(plate.material);
    put('plate_lenses', f => lensMaterial({ name: 'Lens_Plate', ...CLEAR, emissive: [1.5, 1.05, 0.58], ...f, bulb: [mid(f.box[0], f.box[2]), mid(f.box[1], f.box[3]), 0.03, 0.4], deep: 0.012 }));
  }

  get lampsOn() { return this.state.headlights >= 1; }

  // electrical load in amps (for voltage sag)
  load() {
    const s = this.state;
    return (s.headlights === 2 ? 9 : 0) + (s.headlights === 3 || s.flash ? 18 : 0) + (s.headlights >= 1 ? 3.5 : 0) + (s.brake ? 4 : 0);
  }

  // where: { scene, rain } sets how strongly beams, haze and glare show (optional)
  update(dt, sim, where = {}) {
    const s = this.state, b = this.b;
    const ign = sim.electrics;
    const batt = sim.ignition >= 0;       // lighting circuit is live without ignition on the DMC-12
    const vScale = Math.min(1.15, Math.max(0.55, (sim.ignition >= 2 ? sim.volts : 12.4) / 13.5)) ** 1.6;
    // flasher relay ~ 85 flashes / min, 50% duty; hazards run without ignition
    const flashing = s.hazard || (ign && s.turn !== 0);
    if (flashing) {
      this.flasher.t += dt;
      const period = 60 / 85;
      const on = (this.flasher.t % period) < period * 0.5;
      if (on !== this.flasher.on) { this.flasher.on = on; this.onTick?.(on); }
    } else { if (this.flasher.on) this.onTick?.(false); this.flasher.t = 0; this.flasher.on = false; }
    const fl = this.flasher.on;
    // four-lamp system: main beam drops the low coils and lights the high coils of all four lamps
    const lowOn = batt && s.headlights === 2;
    const highOn = batt && (s.headlights === 3 || s.flash);        // the flash contact is always live
    const parkOn = batt && s.headlights >= 1;
    const low = b.low.step(lowOn ? vScale : 0, dt);
    const high = b.high.step(highOn ? vScale : 0, dt);
    const park = b.park.step(parkOn ? 1 : 0, dt);
    const brk = b.brake.step(ign && s.brake ? 1 : 0, dt);
    const rev = b.rev.step(ign && s.reverse ? 1 : 0, dt);
    const tL = b.tL.step(fl && (s.hazard || s.turn < 0) ? 1 : 0, dt);
    const tR = b.tR.step(fl && (s.hazard || s.turn > 0) ? 1 : 0, dt);
    const M = this.mats, L = this.lights;
    const set = (k, v) => { if (M[k]) M[k].emissiveIntensity = v; };
    // headlamp filaments: the outer lamps hold a low and a high coil, the inner ones only a high
    set('hl_bulb_Lo_L', Math.max(low, high) * 60); set('hl_bulb_Lo_R', Math.max(low, high) * 60);
    set('hl_bulb_Hi_L', high * 60 + low * 4); set('hl_bulb_Hi_R', high * 60 + low * 4);
    for (const k of ['L', 'R']) {
      M['hl_bulb_Lo_' + k]?.userData.fil?.set(low, high * 0.9);
      M['hl_bulb_Hi_' + k]?.userData.fil?.set(0, high * 1.25);
    }
    L.lowL.intensity = L.lowR.intensity = low * 2600;
    L.highL.intensity = L.highR.intensity = high * 7000;
    // front amber: parking (dim) + turn (bright) share the bulb (dual filament)
    set('turn_front_L', Math.max(park * 0.6, tL * 4)); set('turn_front_R', Math.max(park * 0.6, tR * 4));
    set('marker_front_L', Math.max(park * 1.2, tL * 4)); set('marker_front_R', Math.max(park * 1.2, tR * 4));
    set('marker_rear_L', park * 2.0); set('marker_rear_R', park * 2.0);
    set('tl_turn_L', tL * 4); set('tl_turn_R', tR * 4);
    const tail = park * 0.7 + brk * 3.2;
    set('tl_tail_L', tail); set('tl_tail_R', tail);
    set('tl_rev_L', rev * 4); set('tl_rev_R', rev * 4);
    set('plate_lenses_L', park * 3); set('plate_lenses_R', park * 3);
    if (this.plate) this.plate.value = park * 0.026;
    L.tailL.intensity = L.tailR.intensity = park * 0.25 + brk * 1.6;
    L.revL.intensity = L.revR.intensity = rev * 3.5;
    L.turnFL.intensity = tL * 1.6 + park * 0.08; L.turnFR.intensity = tR * 1.6 + park * 0.08;
    L.turnRL.intensity = tL * 1.4; L.turnRR.intensity = tR * 1.4;
    // interior: courtesy light follows doors (or forced on / off)
    const doorOpen = this.car.doorL.theta > 0.05 || this.car.doorR.theta > 0.05;
    this.domeHold = doorOpen ? 10 : Math.max(0, (this.domeHold || 0) - dt);        // stays on for a while after the door closes
    const cabOn = s.interior === 'on' || (s.interior === 'door' && this.domeHold > 0);
    b.cab.fall = s.interior === 'door' ? 0.5 : 0.09;        // the door timer fades it, the switch cuts it
    const cabin = b.cab.step(cabOn ? 1 : 0, dt);
    L.cabin.intensity = cabin * 0.8;
    set('cabin_lens', cabin * 3);
    set('courtesy_L', b.courtL.step(this.car.doorL.theta > 0.05 ? 1 : 0, dt) * 5);
    set('courtesy_R', b.courtR.step(this.car.doorR.theta > 0.05 ? 1 : 0, dt) * 5);
    set('courtesy_rear_L', this.car.doorL.theta > 0.05 ? 3 : 0);
    set('courtesy_rear_R', this.car.doorR.theta > 0.05 ? 3 : 0);
    L.dash.intensity = parkOn ? 0.004 * s.dimmer : 0;
    this.shine(where, { low, high, park, brk, rev, tL, tR, cabin });
    return { panel: parkOn, dimmer: s.dimmer, turnL: tL > 0.5, turnR: tR > 0.5, high: highOn };
  }

  // hand the bulbs' state to the light on the surroundings
  shine({ scene = 'night', rain = 0 }, { low, high, brk, rev, tL, tR, cabin }) {
    const [beam, glow, room] = SCENE[scene] || SCENE.showroom, L = this.lights, S = this.spill;
    // the high beam's extra candela are only partly shown: the camera would stop down for them
    LAMP.uBeamI.value.set(L.lowL.intensity, L.highL.intensity * 0.42).multiplyScalar(BEAM * beam);
    // corner lights mix the lamps behind them: red tail and brake, amber indicator
    const mix = (l, red, amber) => {
      l.intensity = red + amber;
      // Normalizing by the reciprocal overflows for a bulb fading to zero.
      const a = l.intensity > 0 ? amber / l.intensity : 0;
      l.color.setRGB(1, 0.018 + 0.252 * a, 0.006 + 0.006 * a, THREE.LinearSRGBColorSpace);
    };
    mix(S.RL, L.tailL.intensity, L.turnRL.intensity); mix(S.RR, L.tailR.intensity, L.turnRR.intensity);
    mix(S.FL, 0, L.turnFL.intensity); mix(S.FR, 0, L.turnFR.intensity);
    S.rev.intensity = L.revL.intensity * 3; S.rev.color.setRGB(1, 0.88, 0.70, THREE.LinearSRGBColorSpace);
    const lit = low + high > 0.002;
    const haze = (scene === 'night' || scene === 'dusk' ? 0.00005 : scene === 'showroom' ? 0.00005 : 0) + (scene === 'day' || scene === 'sunset' || scene === 'studio' ? 0.4 : 1) * 0.00008 * rain;
    this.haze.visible = lit && haze > 0;
    this.haze.material.uniforms.uHaze.value = haze; this.haze.material.uniforms.uRain.value = rain;
    const G = this.glare.material.uniforms, amber = [1, 0.30, 0.012];
    G.uGain.value = glow * (1 + 0.5 * rain);
    this.glows.forEach(({ key }, i) => {
      const k = key.slice(0, -1), left = key.endsWith('L'), v = G.uGlow.value[i];
      if (k === 'lo') v.set(1, 0.88, 0.70).multiplyScalar(low + high > 0.01 ? 1.5 : 0);
      else if (k === 'hi') v.set(1, 0.88, 0.70).multiplyScalar(high > 0.01 ? 1.2 : 0);
      else if (k === 'tail') v.set(1, 0.03, 0.012).multiplyScalar(0.05 * this.b.park.v + 0.55 * brk);
      else if (k === 'rev') v.set(1, 0.88, 0.70).multiplyScalar(0.40 * rev);
      else v.set(...amber).multiplyScalar(0.45 * (left ? tL : tR));
    });
    // the same small lamps on the photographed ground (it is no three.js surface)
    Object.values(S).forEach((l, i) => {
      LAMP.uSpill.value[i].set(l.position.x, l.position.y, l.position.z, Math.sign(l.position.x));
      LAMP.uSpillCol.value[i].set(l.color.r, l.color.g, l.color.b).multiplyScalar(l.intensity);
    });
    LAMP.uSpillOn.value = Object.values(S).some(l => l.intensity > 0) ? 1 : 0;
    LAMP.uWet.value = rain;
    // cabin
    const C = LAMP.uCabCol.value, d = L.dash.intensity / 0.004 * room;
    C[0].set(1, 0.68, 0.36).multiplyScalar(L.cabin.intensity * 2.2 * room);
    C[1].set(0.62, 1, 0.86).multiplyScalar(d * 0.13);
    C[2].set(1, 0.46, 0.12).multiplyScalar(d * 0.09);
    C[3].set(1, 0.72, 0.42).multiplyScalar(cabin * 0.20 * room);
    cabin *= room;
    LAMP.uCabFill.value.set(cabin * 0.62 + d * 0.050, cabin * 0.38 + d * 0.066, cabin * 0.18 + d * 0.052);
    LAMP.uCabOn.value = cabin > 0.002 || d > 0 ? 1 : 0;
  }
}

// main.js decides about ?lite from the same signals; the optics only need smaller maps there
function LITE() { return new URLSearchParams(location.search).has('lite') || (matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 900); }
