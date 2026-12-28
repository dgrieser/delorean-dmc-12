// Every hand and foot control in the cabin, moved the way a driver would move the real one, and
// operable in 3D: tap, hold or drag the part itself. The poses mirror the vehicle's state each
// frame, so the on-screen buttons, the keyboard and a tap on the part all animate the same control.
//
// What does what on a DMC-12 (1981 owner's manual and the DeLorean owners' knowledge base):
//   left stalk    up/down = indicators, away = main beam, pull = flash, tip pushed in = horn
//   right stalk   one/two notches up = slow/fast wipe, down (sprung) = single or delayed wipe,
//                 tip pushed in = washer
//   light switch  round push button left of the mode knob: parking lamps, headlamps, off
//   hazards       its twin on the right; handbrake: beside the door sill, not on the tunnel
//   gear lever    R | 1 2 | 3 4 | 5 planes from left to right; lift it over the stop into reverse
import * as THREE from 'three';
import { tr } from './language.js';
import { Car } from './car.js';

const DEG = Math.PI / 180;
const X = [1, 0, 0], Y = [0, 1, 0], Z = [0, 0, 1];           // car frame: front, up, right

// A sprung degree of freedom. `target` is where it is latched; pulses run first, then it returns.
class Dof {
  constructor(axis, kind, { w = 48, z = 0.8, max = Infinity } = {}) {
    this.axis = new THREE.Vector3(...axis); this.kind = kind;
    this.w = w; this.z = z; this.max = max; this.x = 0; this.v = 0; this.target = 0; this.queue = [];
  }
  pulse(...steps) { this.queue = steps.map(([value, time]) => ({ value, time })); }
  step(dt) {
    let goal = this.target;
    if (this.queue.length) {
      const q = this.queue[0];
      goal = q.value; q.time -= dt;
      if (q.time <= 0) this.queue.shift();
    }
    for (let left = dt; left > 0; left -= 0.004) {
      const h = Math.min(left, 0.004);
      this.v += (this.w * this.w * (goal - this.x) - 2 * this.z * this.w * this.v) * h;
      this.v = Math.max(-this.max, Math.min(this.max, this.v));            // no faster than a hand turns it
      this.x += this.v * h;
    }
    if (Math.abs(goal - this.x) < 1e-6 && Math.abs(this.v) < 1e-5) { this.x = goal; this.v = 0; }
  }
}

const HVAC_MODES = ['Off', 'Max A/C', 'Norm A/C', 'Bi-level', 'Vent', 'Heater', 'Defrost'];
const MODE_ANGLE = [0, 17.5, 35, 53, 70.5, 86, 103];                  // measured on the printed legend
const FAN_ANGLE = [-6, 18, 45, 87, 115];
const IGNITION = ['Locked, key in', 'Accessory', 'Run', 'Start'];
const KEY_ANGLE = [0, 0.70, 1.40, 2.18];

export class Controls {
  constructor({ car, sim, lamps, audio, config = {} }) {
    Object.assign(this, { car, sim, lamps, audio, config });
    this.reset();
    this.parts = {};
    this.last = {};
    const body = car.body;
    body.updateWorldMatrix(true, true);
    const bodyInv = body.getWorldQuaternion(new THREE.Quaternion()).invert();

    // name, node, degrees of freedom {key: [axis, 'turn' | 'move', spring]}; axes in the car frame,
    // or in the part's own frame for the console pieces (their +Z points out of the panel)
    const add = (name, nodeName, dofs, { local = false } = {}) => {
      const node = body.getObjectByName(nodeName) || car.root.getObjectByName(nodeName);
      if (!node) return;
      const spec = config[nodeName] || {};
      const toParent = node.parent.getWorldQuaternion(new THREE.Quaternion()).premultiply(bodyInv).invert();
      const part = { name, node, dof: {}, pos: node.position.clone(), quat: node.quaternion.clone(), box: null };
      for (const [k, [axis, kind, spring]] of Object.entries(dofs)) {
        const d = new Dof(spec[k]?.axis || axis, kind, spring);
        d.axis.normalize().applyQuaternion(local ? node.quaternion : toParent);
        part.dof[k] = d;
      }
      this.parts[name] = part;
    };
    this.add = add;
    const soft = { w: 26, z: 0.95 }, lazy = { w: 11, z: 0.9 }, knob = { w: 34, z: 0.8, max: 5.5 };
    // these pivots are laid along their part (tools/model/donor_controls.py): stalks and handbrake have
    // +X along the arm and +Y up, the key turns about the lock's axis, lids and visors about their hinge
    const own = { local: true }, pushed = { w: 70, z: 0.8 };
    add('stalkL', 'Stalk_L_Pivot', { turn: [Z, 'turn'], beam: [Y, 'turn'], push: [X, 'move', pushed] }, own);
    add('stalkR', 'Stalk_R_Pivot', { turn: [Z, 'turn'], push: [X, 'move', pushed] }, own);
    add('key', 'IgnitionKey_Pivot', { turn: [Z, 'turn', { w: 30, z: 0.9, max: 4.5 }] }, own);
    add('fob', 'KeyFob_Pivot', { turn: [Z, 'turn', { w: 11, z: 0.12 }] }, own);
    add('handbrakeButton', 'HandbrakeButton_Pivot', { push: [X, 'move', { w: 60, z: 0.9 }] }, own);
    add('handbrake', 'Handbrake_Pivot', { turn: [Z, 'turn', { w: 17, z: 0.95 }] }, own);
    add('trip', 'TripReset_Pivot', { push: [X, 'move', { w: 60, z: 0.9 }] }, own);
    add('glove', 'GloveLid_Pivot', { turn: [X, 'turn', lazy] }, own);
    add('visorL', 'SunVisor_L_Pivot', { turn: [X, 'turn', lazy] }, own);
    add('visorR', 'SunVisor_R_Pivot', { turn: [X, 'turn', lazy] }, own);
    add('dome', 'DomeSwitch_Pivot', { turn: [X, 'turn'] }, own);
    add('mirror', 'RearMirror_Pivot', { yaw: [Y, 'turn', soft], pitch: [X, 'turn', soft] }, own);
    add('bonnetRelease', 'HoodRelease_Pivot', { turn: [X, 'turn', soft] }, own);
    add('engineRelease', 'EngineRelease_Pivot', { turn: [X, 'turn', soft] }, own);
    // door furniture, in the car frame with the doors shut
    add('mirrorStick', 'MirrorSwitch_L_Pivot', { x: [X, 'turn'], z: [Z, 'turn'] });
    for (const s of ['L', 'R']) {
      add('release' + s, `DoorRelease_${s}_Pivot`, { turn: [X, 'turn', soft] });
      add('lock' + s, `DoorLock_${s}_Pivot`, { push: [Y, 'move'] });
    }
    add('lights', 'Ctl_Headlamp', { push: [Z, 'move', { w: 62, z: 0.7 }] }, own);
    add('hazard', 'Ctl_Hazard', { push: [Z, 'move', { w: 62, z: 0.7 }] }, own);
    add('hvacMode', 'Ctl_HvacMode', { turn: [Z, 'turn', knob] }, own);
    add('hvacTemp', 'Ctl_HvacTemp', { turn: [Z, 'turn', knob] }, own);
    add('hvacFan', 'Ctl_HvacFan', { turn: [Z, 'turn', knob] }, own);
    add('windowL', 'Ctl_WindowL', { turn: [X, 'turn'] }, own);
    add('windowR', 'Ctl_WindowR', { turn: [X, 'turn'] }, own);
    add('defrost', 'Ctl_RearDefrost', { turn: [X, 'turn'] }, own);
    add('dimmer', 'Ctl_Dimmer', { turn: [Z, 'turn', knob] }, own);
    add('lighter', 'Ctl_Lighter', { push: [Z, 'move', { w: 40, z: 0.7 }] }, own);
    add('ashtray', 'Ctl_Ashtray', { slide: [Y, 'move', lazy] }, own);
    add('volume', 'Ctl_RadioVolume', { turn: [Z, 'turn', knob] }, own);
    add('tune', 'Ctl_RadioTune', { turn: [Z, 'turn', knob] }, own);
    // the console dials are modelled part-way round: angles are absolute from "pointer up"
    for (const n of ['hvacMode', 'hvacTemp', 'hvacFan']) if (this.parts[n]) this.parts[n].quat.identity();
    this.snap();
  }

  dof(part, key) { return this.parts[part]?.dof[key]; }
  set(part, key, value) { const d = this.dof(part, key); if (d) d.target = value; }
  pulse(part, key, ...steps) { this.dof(part, key)?.pulse(...steps); }

  // did a piece of state change since the last frame?
  changed(key, value) { const was = this.last[key]; this.last[key] = value; return was !== undefined && was !== value; }

  // state -> where each control sits
  mirrorState(dt) {
    const { car, sim, lamps } = this, L = lamps.state, W = car.wipers;
    this.set('stalkL', 'turn', L.turn * 0.13);                           // tip up = right
    this.set('stalkL', 'beam', L.flash ? 0.10 : L.headlights === 3 ? -0.10 : 0);      // pull / push away
    this.set('stalkL', 'push', this.horn ? -0.004 : 0);
    const notch = { off: 0, int: 0, low: 1, high: 2 }[W.mode] ?? 0;
    this.set('stalkR', 'turn', notch * 0.065);
    if (this.changed('wipe', W.mode) && W.mode === 'int') this.pulse('stalkR', 'turn', [-0.13, 0.28]);
    this.set('stalkR', 'push', W.washing ? -0.004 : 0);
    this.set('key', 'turn', KEY_ANGLE[sim.ignition]);
    this.set('fob', 'turn', -(this.dof('key', 'turn')?.x || 0));         // hangs from the turning key and swings

    const stage = L.headlights >= 2 ? 2 : L.headlights;
    this.set('lights', 'push', -[0, 0.0028, 0.0050][stage]);
    if (this.changed('stage', stage)) this.pulse('lights', 'push', [-0.0068, 0.11]);
    this.set('hazard', 'push', L.hazard ? -0.0040 : 0);
    if (this.changed('hazard', L.hazard)) this.pulse('hazard', 'push', [-0.0066, 0.11]);
    this.set('dimmer', 'turn', -(L.dimmer - 0.5) * 240 * DEG);
    this.set('dome', 'turn', { on: -0.16, off: 0, door: 0.16 }[L.interior]);

    this.set('hvacMode', 'turn', -MODE_ANGLE[this.hvac.mode] * DEG);
    this.set('hvacFan', 'turn', -FAN_ANGLE[this.hvac.fan] * DEG);
    this.set('hvacTemp', 'turn', (112 - 225 * this.hvac.temp) * DEG);    // anticlockwise = hotter

    // window rockers are sprung to the middle: held only while the glass travels
    for (const s of ['L', 'R']) {
      const t = car.toll[s], way = t && Math.abs(t.target - t.pos) > 1e-3 ? Math.sign(t.target - t.pos) : 0;
      this.set('window' + s, 'turn', way * 8 * DEG);                     // rear end pressed = glass down
    }
    this.set('defrost', 'turn', (this.defrost ? 4.5 : -4.5) * DEG);
    this.set('ashtray', 'slide', this.open.ashtray ? -0.072 : 0);

    // handbrake: up on its ratchet; to release it lifts a little, the thumb button goes in, down it goes
    const hb = sim.handbrake > 0.5;
    this.set('handbrake', 'turn', hb ? 24 * DEG : 0);
    if (this.changed('handbrake', hb)) {
      if (hb) this.audio?.ratchet?.();
      else {
        this.pulse('handbrake', 'turn', [26.5 * DEG, 0.14]);
        this.pulse('handbrakeButton', 'push', [-0.006, 0.55]);
      }
    }
    // central locking: either plunger works both doors
    for (const s of ['L', 'R']) this.set('lock' + s, 'push', this.locked ? -0.008 : 0);
    // releases: the lever or handle is pulled when its panel comes off the latch
    for (const [part, panel, key, amount] of [['releaseL', car.doorL, 'turn', -32 * DEG], ['releaseR', car.doorR, 'turn', 32 * DEG],
      ['bonnetRelease', car.hood, 'turn', 0.55], ['engineRelease', car.lid, 'turn', 0.60]])
      if (this.changed(part, panel.latched) && !panel.latched) this.pulse(part, key, [amount, 0.32]);
    for (const [k, angle] of [['visorL', 1.75], ['visorR', 1.75], ['glove', 0.72]]) this.set(k, 'turn', (this.open[k] || 0) * angle);
    if (this.lighter > 0) { this.lighter -= dt; if (this.lighter <= 0) { this.lighter = 0; this.audio?.hit?.('latch', 0.3, 1.45); } }
    this.set('lighter', 'push', this.lighter > 0 ? -0.007 : 0);
    this.set('mirror', 'yaw', this.mirrorTilt.M[0]); this.set('mirror', 'pitch', this.mirrorTilt.M[1]);
  }

  update(dt) {
    this.mirrorState(dt);
    this.moving = false;
    for (const p of Object.values(this.parts)) {
      for (const d of Object.values(p.dof)) { d.step(dt); if (Math.abs(d.v) > 0.01) this.moving = true; }
      this.pose(p);
    }
  }
  // jump to the current state without animating (start-up)
  snap() {
    this.mirrorState(0);
    for (const p of Object.values(this.parts)) { for (const d of Object.values(p.dof)) { d.queue = []; d.x = d.target; d.v = 0; } this.pose(p); }
  }
  pose(p) {
    p.node.position.copy(p.pos); p.node.quaternion.copy(p.quat);
    for (const d of Object.values(p.dof)) {
      if (d.kind === 'move') p.node.position.addScaledVector(d.axis, d.x);
      else p.node.quaternion.premultiply(Q.setFromAxisAngle(d.axis, d.x));
    }
  }

  reset() {
    this.hvac = { mode: 0, temp: 0.5, fan: 0 };
    this.defrost = false; this.locked = false;
    this.horn = false; this.moving = false;
    this.mirrorSide = 'L';
    this.mirrorTilt = { L: [0, 0], R: [0, 0], M: [0, 0] };
    this.lighter = 0;
    this.open = {};                        // visors, glovebox, ashtray: 0 / 1
  }

  // electrical load of the cabin equipment (amps) and what the blower sounds like
  load() { return this.sim.accessory ? this.hvac.fan * 3.2 * (this.hvac.mode ? 1 : 0) + (this.defrost ? 14 : 0) : 0; }
  get blower() { return this.sim.accessory && this.hvac.mode ? this.hvac.fan / 4 : 0; }
}
const Q = new THREE.Quaternion();

// ------------------------------------------------------------------------------------------------
// Pointer operation. A control owns the pointer from the press on (the camera does not move);
// everything else falls through to the camera rig.
export function bindControls3D(controls, { camera, dom, rig, actions: A, ui, held, tip }) {
  const { car, sim, lamps } = controls;
  const L = lamps.state, W = car.wipers;
  const inv = new THREE.Matrix4(), ray = new THREE.Raycaster(), ndc = new THREE.Vector2(), hit = new THREE.Vector3(), lr = new THREE.Ray();
  ray.layers.enableAll();                          // knobs and other small parts are drawn on a layer of their own
  const step = (list, v, d) => list[Math.max(0, Math.min(list.length - 1, list.indexOf(v) + d))];
  const next = (list, v) => list[(list.indexOf(v) + 1) % list.length];
  const WIPE = ['int', 'off', 'low', 'high'];
  const pct = v => Math.round(v * 100) + ' %';

  // label: what the part is and how the driver uses it. tap / notch(dx, dy) / hold(on, point) / turn
  const DEF = {
    stalkL: { label: () => tr('Left stalk · up/down: indicators, tap: main beam, push tip in: horn',
      `Linker Hebel · zum Blinken auf oder ab bewegen, für Fernlicht tippen, zum Hupen das Ende drücken`),
      tap: () => (L.headlights >= 2 ? A.lights(L.headlights === 3 ? 2 : 3) : A.flash()),
      notch: (x, y) => { if (y) { const t = Math.max(-1, Math.min(1, L.turn + y)); if (t !== L.turn) A.turnTo(t); } else if (x > 0) A.horn(true); }, end: () => A.horn(false) },
    stalkR: { label: () => tr(`Right stalk · wipers ${W.mode === 'int' ? 'delayed' : W.mode} · up: slow, fast, down: delayed, push tip in: washer`,
      `Rechter Hebel · Wischer ${{off:'aus',int:'Intervall',low:'langsam',high:'schnell'}[W.mode]} · hoch für langsam oder schnell, runter für Intervall, Ende für Waschanlage drücken`),
      tap: () => A.wipe(next(['off', 'low', 'high'], W.mode === 'int' ? 'high' : W.mode)),
      notch: (x, y) => { if (y) A.wipe(step(WIPE, W.mode, y)); else if (x < 0) A.wash(true); }, end: () => A.wash(false) },
    // Off, Acc, On with one tap each; held at On it cranks, a short tap there turns it back
    key: { label: () => tr(`Ignition key · ${IGNITION[sim.ignition]}${sim.running ? ' · tap: engine off' : sim.ignition >= 2 ? ' · hold: start, tap: off' : ' · tap: turn'}`,
      `Zündschlüssel · ${['Schlüssel steckt','Zünd (Zubehör)','Zündung ein','Start'][sim.ignition]}${sim.running ? ' · zum Abstellen tippen' : sim.ignition >= 2 ? ' · zum Starten halten, zum Ausschalten tippen' : ' · zum Drehen tippen'}`), hold: (on, _, ms) => {
      if (!on) { const back = sim.ignition === 3 && !sim.running && ms < 300; A.start(false, true, back); if (back) A.ign(0, true); return; }
      if (sim.running) A.ign(0, true); else if (sim.ignition >= 2) A.start(true, true); else A.ign(sim.ignition + 1, true); } },
    lights: { label: () => tr(`Light switch · ${['off', 'parking lamps', 'headlamps', 'headlamps, main beam'][L.headlights]} · push`,
      `Lichtschalter · ${['aus','Standlicht','Abblendlicht','Fernlicht'][L.headlights]} · drücken`), tap: () => A.lights(L.headlights >= 2 ? 0 : L.headlights + 1) },
    hazard: { label: () => tr(`Hazard warning · ${L.hazard ? 'on' : 'off'} · push`,
      `Warnblinker · ${L.hazard ? 'an' : 'aus'} · drücken`), tap: () => A.hazard() },
    dimmer: { label: () => tr(`Instrument lighting · ${pct(L.dimmer)} · turn`,
      `Instrumentenbeleuchtung · ${pct(L.dimmer)} · drehen`), tap: () => A.dimmer(L.dimmer > 0.9 ? 0.2 : L.dimmer + 0.2), turn: d => A.dimmer(L.dimmer + d / 180) },
    hvacMode: { label: () => tr(`Air distribution · ${HVAC_MODES[controls.hvac.mode]} · turn`,
      `Luftverteilung · ${['Aus','Max. Klima','Klima','Kopf und Fußraum','Lüftung','Heizung','Scheibe'][controls.hvac.mode]} · drehen`), tap: () => A.hvac('mode', (controls.hvac.mode + 1) % 7), detent: d => A.hvac('mode', controls.hvac.mode + d) },
    hvacFan: { label: () => tr(`Fan · ${controls.hvac.fan} · turn`,
      `Gebläse · ${controls.hvac.fan} · drehen`), tap: () => A.hvac('fan', (controls.hvac.fan + 1) % 5), detent: d => A.hvac('fan', controls.hvac.fan + d) },
    hvacTemp: { label: () => tr(`Temperature · ${controls.hvac.temp < 0.4 ? 'warm' : controls.hvac.temp > 0.6 ? 'cool' : 'middle'} · turn`,
      `Temperatur · ${controls.hvac.temp < .4 ? 'warm' : controls.hvac.temp > .6 ? 'kühl' : 'Mitte'} · drehen`), tap: () => A.hvac('temp', controls.hvac.temp > 0.95 ? 0 : controls.hvac.temp + 0.25), turn: d => A.hvac('temp', controls.hvac.temp + d / 225) },
    defrost: { label: () => tr(`Heated rear window · ${controls.defrost ? 'on' : 'off'} · press`,
      `Heckscheibenheizung · ${controls.defrost ? 'an' : 'aus'} · drücken`), tap: () => A.defrost() },
    mirrorStick: { label: () => tr(`Door mirrors · ${controls.mirrorSide === 'L' ? 'left' : 'right'} · drag to aim, tap to change side`,
      `Außenspiegel · ${controls.mirrorSide === 'L' ? 'links' : 'rechts'} · zum Einstellen ziehen, zum Wechseln tippen`),
      tap: () => { controls.mirrorSide = controls.mirrorSide === 'L' ? 'R' : 'L'; A.click(); },
      drag: (dx, dy) => { A.tiltMirror(controls.mirrorSide, dx, dy); controls.set('mirrorStick', 'x', Math.max(-0.11, Math.min(0.11, dx * 0.03))); controls.set('mirrorStick', 'z', Math.max(-0.11, Math.min(0.11, dy * 0.03))); },
      end: () => { controls.set('mirrorStick', 'x', 0); controls.set('mirrorStick', 'z', 0); } },
    mirror: { label: () => tr('Rear-view mirror · drag to aim, tap to dip',
      `Rückspiegel · zum Einstellen ziehen, zum Abblenden tippen`), drag: (dx, dy) => A.tiltMirror('M', dx, dy), tap: () => A.dipMirror() },
    lighter: { label: () => tr('Cigar lighter · push in, it pops out when hot',
      `Zigarettenanzünder · eindrücken, springt heraus, wenn er heiß ist`), tap: () => { if (!controls.lighter) controls.lighter = 12; A.click(); } },
    ashtray: { label: () => tr('Ashtray · slide',
      `Aschenbecher · schieben`), tap: () => A.flap('ashtray') },
    glove: { label: () => tr('Glovebox · open or shut',
      `Handschuhfach · öffnen oder schließen`), tap: () => A.flap('glove') },
    visorL: { label: () => tr('Sun visor · fold',
      `Sonnenblende · klappen`), tap: () => A.flap('visorL') },
    visorR: { label: () => tr('Sun visor · fold',
      `Sonnenblende · klappen`), tap: () => A.flap('visorR') },
    dome: { label: () => tr(`Interior lamp · ${{ on: 'on', off: 'off', door: 'with the doors' }[L.interior]} · rock`,
      `Innenlicht · ${{on:'an',off:'aus',door:'Türkontakt'}[L.interior]} · kippen`), tap: () => A.cabin(next(['door', 'on', 'off'], L.interior)) },
    trip: { label: () => tr('Trip meter · push to reset',
      `Tageskilometerzähler · zum Zurücksetzen drücken`), tap: () => { sim.trip = 0; controls.pulse('trip', 'push', [-0.004, 0.16]); A.click(); } },
    handbrake: { label: () => tr(`Handbrake · ${sim.handbrake > 0.5 ? 'on, press the button and lower' : 'off, pull up'}`,
      `Handbremse · ${sim.handbrake > .5 ? 'angezogen, Knopf drücken und absenken' : 'gelöst, zum Anziehen hochziehen'}`), tap: () => A.handbrake() },
    bonnetRelease: { label: () => tr('Luggage compartment release · pull',
      `Kofferraum entriegeln · ziehen`), tap: () => A.panel('hood') },
    engineRelease: { label: () => tr('Engine cover release · pull',
      `Motorhaube entriegeln · ziehen`), tap: () => A.panel('lid') },
    volume: { label: () => tr('Radio · tap: power, drag: volume',
      `Radio · zum Einschalten tippen, für Lautstärke ziehen`), tap: () => A.radio?.('power'), turn: d => A.radio?.('volume', d / 270) },
    tune: { label: () => tr('Radio · turn to tune',
      `Radio · zur Senderwahl drehen`), tap: () => A.radio?.('scan'), detent: d => A.radio?.('tune', d) },
  };
  for (const s of ['L', 'R']) {
    const side = s === 'L' ? 'left' : 'right';
    DEF['release' + s] = { label: () => tr(`Door release · lift`,
      `Türöffner · anheben`), tap: () => A.panel('door' + s) };
    DEF['lock' + s] = { label: () => tr(`Door locks · ${controls.locked ? 'locked, pull up to unlock' : 'open, push down to lock'}`,
      `Türverriegelung · ${controls.locked ? 'verriegelt, zum Öffnen hochziehen' : 'offen, zum Verriegeln drücken'}`), tap: () => A.lock() };
    // held: moves while pressed, like the real switch; a short tap runs the window all the way
    DEF['window' + s] = { label: () => tr(`Toll window ${side} · hold to move, tap: full travel`,
      `Fenster ${s === 'L' ? 'links' : 'rechts'} · zum Bewegen halten, für den ganzen Weg tippen`),
      hold: (on, p, ms) => { const t = car.toll[s]; if (!t) return; if (on) A.toll(s); else if (ms > 450) t.target = t.pos; } };
  }
  // parts driven elsewhere (car.js): steering wheel, gear lever, pedals
  const extra = {
    wheel: { node: car.nodes.wheel, label: () => tr('Steering wheel · drag',
      `Lenkrad · ziehen`), hold: on => { ui.steerHeld = on; }, drag: (dx, dy, p) => { ui.steer = THREE.MathUtils.clamp(ui.steer - (dx * p.above - dy * p.right) * 0.055, -7.5, 7.5); } },
    shifter: { node: car.nodes.shifter, label: () => tr(`Gear lever · ${sim.gear} · drag through the gate, tap: next`,
      `Schalthebel · ${sim.gear} · durch die Schaltgasse ziehen oder für den nächsten Gang tippen`),
      tap: () => A.gear(next(['N', '1', '2', '3', '4', '5'], String(sim.gear))),
      // the lever follows the finger through the gate: sideways only in neutral, then into the slot
      drag: (dx, dy, p) => {
        if (!p.gate) { const g = Car.GATE[sim.gear]; p.gate = { x0: g[0], y0: g[1], x: g[0], y: g[1] }; }
        const g = p.gate, wantX = g.x0 + (p.lx - p.x) / 36, wantY = Math.max(-1, Math.min(1, g.y0 - (p.ly - p.y) / 36));
        if (Math.abs(g.y) < 0.5) g.x = Math.max(-2, Math.min(1, Math.round(wantX)));
        g.y = Math.abs(wantY) > 0.6 ? Math.sign(wantY) : Math.abs(wantY) < 0.4 ? 0 : g.y;
        const to = g.y ? Object.keys(Car.GATE).find(k => Car.GATE[k][0] === g.x && Car.GATE[k][1] === g.y) : 'N';
        if (to && to !== String(sim.gear)) A.gear(to);
      } },
    clutch: { node: car.nodes.clutch, label: () => tr('Clutch · hold',
      `Kupplung · halten`), hold: on => { held.clutch = on; } },
    brake: { node: car.nodes.brake, label: () => tr('Brake · hold',
      `Bremse · halten`), hold: on => { held.brake = on; } },
    gas: { node: car.nodes.gas, label: () => tr('Accelerator · hold',
      `Gas · halten`), hold: on => { held.throttle = on; } },
  };
  const targets = [];
  for (const [k, d] of Object.entries(DEF)) if (controls.parts[k]) targets.push({ name: k, node: controls.parts[k].node, def: d });
  for (const [k, d] of Object.entries(extra)) if (d.node) targets.push({ name: k, node: d.node, def: d });
  // bounding box in the part's own frame, padded to a finger-friendly size
  for (const t of targets) {
    const b = new THREE.Box3(), m = new THREE.Matrix4();
    t.node.updateWorldMatrix(true, true);
    inv.copy(t.node.matrixWorld).invert();
    t.node.traverse(o => {
      if (!o.isMesh || o.name.startsWith('gear_boot')) return;
      o.geometry.computeBoundingBox();
      b.union(o.geometry.boundingBox.clone().applyMatrix4(m.multiplyMatrices(inv, o.matrixWorld)));
    });
    if (b.isEmpty()) continue;
    b.expandByScalar(t.name.startsWith('release') ? 0.022 : 0.004);      // the door handles sit in a recess: its rim counts too
    const size = b.getSize(new THREE.Vector3());
    for (const a of ['x', 'y', 'z']) if (size[a] < 0.022) { b.min[a] -= (0.022 - size[a]) / 2; b.max[a] += (0.022 - size[a]) / 2; }
    t.box = b;
  }

  function aim(e) {
    const r = dom.getBoundingClientRect();
    ndc.set((e.clientX - r.left) / r.width * 2 - 1, -(e.clientY - r.top) / r.height * 2 + 1);
    ray.setFromCamera(ndc, camera);
  }
  // nearest control under the pointer, unless something solid is in front of it
  function at(e, exact, meshOnly) {
    aim(e);
    let best = null;
    const near = [];
    for (const t of targets) {
      if (!t.box) continue;
      inv.copy(t.node.matrixWorld).invert();
      lr.copy(ray.ray).applyMatrix4(inv);
      if (!lr.intersectBox(t.box, hit)) continue;
      const local = hit.clone(), d = hit.applyMatrix4(t.node.matrixWorld).distanceTo(ray.ray.origin);
      if (d > 2.6) continue;
      // the part itself under the finger always wins; the padded boxes only catch a near miss, and there
      // the one whose middle is closest to the line of sight counts (a stalk's box covers the light switch)
      const m = meshHit(t.node);
      if (m < (best ? best.d : Infinity)) best = { t, d: m, dist: d, local };
      if (t.name !== 'wheel') near.push({ t, d, dist: d, local, off: ray.ray.distanceToPoint(t.box.getCenter(hit).applyMatrix4(t.node.matrixWorld)) / d });
    }
    if (best) return !exact || best.t.name === 'wheel' || !blocked(best) ? best : null;
    if (meshOnly) return null;
    near.sort((a, b) => a.off - b.off);
    return near.find(n => !exact || !blocked(n)) || null;
  }
  function blocked(c) {
    ray.far = c.dist - 0.03;
    const solid = [];
    car.root.traverseVisible(o => { if (o.isMesh && !o.material.transparent && !isIn(o, c.t.node)) solid.push(o); });
    const is = ray.intersectObjects(solid, false).length > 0;
    ray.far = Infinity;
    return is;
  }
  // a fingertip is wider than a key: if it misses, look around it
  function pick(e, exact) {
    let c = at(e, exact);
    if (!c && e.pointerType === 'touch') for (const r of [9, 17]) for (let k = 0; k < 8 && !c; k++) {
      c = at({ clientX: e.clientX + r * Math.cos(k * Math.PI / 4), clientY: e.clientY + r * Math.sin(k * Math.PI / 4) }, exact, true);
    }
    return c;
  }
  const isIn = (o, node) => { for (; o; o = o.parent) if (o === node) return true; return false; };
  function meshHit(node) { ray.far = 3; const h = ray.intersectObject(node, true).find(i => !i.object.name.startsWith('gear_boot')); ray.far = Infinity; return h ? h.distance : Infinity; }

  // doors, bonnet and engine cover from outside: a tap opens or shuts them
  const panels = [['doorL', 'Door'], ['doorR', 'Door'], ['hood', 'Bonnet'], ['lid', 'Engine cover']];
  function pickPanel(e) {
    if (rig.inside) return null;
    aim(e);
    const h = ray.intersectObject(car.root, true).find(i => i.object.visible);
    if (!h || h.distance > 9) return null;
    for (const [k] of panels) if (isIn(h.object, car.nodes[k])) return k;
    return null;
  }

  let active = null, downOutside = null;
  const cursor = c => { if (dom.style.cursor !== c) dom.style.cursor = c; };
  const usable = () => rig.mode !== 'cinematic' && camera.position.distanceTo(car.body.getWorldPosition(hit)) < 4.5;
  addEventListener('pointerdown', e => {
    // a second finger straight after the first is a pinch, not a control that happens to lie under it
    if (active && e.target === dom && e.pointerType === 'touch' && !active.moved && performance.now() - active.t < 250) {
      active.def.hold?.(false, null, 1e4); active.def.end?.(); tip.hide();
      rig.pointers.set(active.id, [active.lx, active.ly]); active = null;
      return;
    }
    if (e.target !== dom || active || e.button > 0) return;
    downOutside = { x: e.clientX, y: e.clientY, t: performance.now() };
    const p = usable() && pick(e, true);
    if (!p) return;
    downOutside = null;
    e.stopImmediatePropagation(); e.preventDefault();
    dom.setPointerCapture?.(e.pointerId);
    active = { id: e.pointerId, def: p.t.def, name: p.t.name, x: e.clientX, y: e.clientY, lx: e.clientX, ly: e.clientY, t: performance.now(), moved: false, nx: 0, ny: 0, acc: 0 };
    if (p.t.name === 'wheel') {
      const c = car.nodes.wheel.getWorldPosition(new THREE.Vector3()).project(camera);
      const dx = ndc.x - c.x, dy = ndc.y - c.y, l = Math.hypot(dx, dy) || 1;
      active.above = dy / l; active.right = dx / l;
    }
    clearTimeout(tip.timer);
    p.t.def.hold?.(true, p.local, 0);
    tip.show(p.t.def.label(), e.clientX, e.clientY, true);
  }, true);
  addEventListener('pointermove', e => {
    if (active && e.pointerId === active.id) {
      e.stopImmediatePropagation();
      const dx = e.clientX - active.lx, dy = e.clientY - active.ly, tx = e.clientX - active.x, ty = e.clientY - active.y;
      active.lx = e.clientX; active.ly = e.clientY;
      if (Math.hypot(tx, ty) > (e.pointerType === 'mouse' ? 5 : 11)) active.moved = true;
      const d = active.def;
      if (active.moved) {
        d.drag?.(dx, dy, active);
        d.turn?.((dx - dy) * 0.9);
        if (d.detent) { active.acc += (dx - dy); while (Math.abs(active.acc) > 22) { const s = Math.sign(active.acc); active.acc -= 22 * s; d.detent(s); } }
        if (d.notch) {
          const nx = Math.trunc(tx / 30), ny = Math.trunc(-ty / 30);
          const sx = nx - active.nx, sy = ny - active.ny;
          if (sy) { d.notch(active.name === 'shifter' ? nx : 0, Math.sign(sy)); active.ny = ny; }
          else if (sx) { if (active.name !== 'shifter') d.notch(Math.sign(sx), 0); active.nx = nx; }
        }
      }
      tip.show(d.label(), e.clientX, e.clientY, true);
      return;
    }
    if (e.pointerType !== 'mouse' || e.target !== dom || e.buttons) return;
    const now = performance.now();
    if (now - (tip.t || 0) < 60) return;
    tip.t = now;
    const p = usable() && pick(e, false);
    if (p) { cursor('pointer'); tip.show(p.t.def.label(), e.clientX, e.clientY); } else { cursor(''); tip.hide(); }
  }, true);
  const release = e => {
    if (active && e.pointerId === active.id) {
      e.stopImmediatePropagation();
      const ms = performance.now() - active.t, a = active;
      active = null;
      a.def.hold?.(false, null, ms);
      // parts that only tap also answer to a pull, a push or an unsteady finger
      const drags = a.def.drag || a.def.turn || a.def.detent || a.def.notch;
      if ((!a.moved || !drags) && e.type === 'pointerup') a.def.tap?.();
      a.def.end?.();
      tip.show(a.def.label(), e.clientX, e.clientY);                       // say what it is set to now
      clearTimeout(tip.timer);
      if (e.pointerType !== 'mouse') tip.timer = setTimeout(() => tip.hide(), 1400);
      return;
    }
    if (downOutside && e.type === 'pointerup' && e.target === dom && performance.now() - downOutside.t < 300 && Math.hypot(e.clientX - downOutside.x, e.clientY - downOutside.y) < 5) {
      const k = rig.mode === 'orbit' && pickPanel(e);
      if (k) A.panel(k);
    }
    downOutside = null;
  };
  addEventListener('pointerup', release, true);
  addEventListener('pointercancel', release, true);
  // a lifted finger also 'leaves': its label stays up for release() to clear
  dom.addEventListener('pointerleave', e => { if (!active && e.pointerType === 'mouse') tip.hide(); });
  return { targets, pick };
}

// Small label that follows the pointer.
export function makeTip(el) {
  return { t: 0, show(text, x, y) {
    if (el.textContent !== text) el.textContent = text;
    el.hidden = false;
    const w = el.offsetWidth, h = el.offsetHeight;
    el.style.transform = `translate(${Math.round(Math.max(8, Math.min(innerWidth - w - 8, x - w / 2)))}px, ${Math.round(y - h - 22 < 8 ? y + 28 : y - h - 22)}px)`;
  }, hide() { el.hidden = true; } };
}
