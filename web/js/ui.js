// Control rack + keyboard bindings. Smooths pedal inputs, auto-clutch, hold-to-crank key.
import { tr, changeLanguage, loadingText } from './language.js';
import { buildRack, translateGarage } from './rack.js';
import { initPanel } from './panel.js';
import { Car } from './car.js';
import { bindControls3D, makeTip } from './controls.js';
import { stepDial, tune } from './fm.js';

export function bindUI(ctx) {
  buildRack();
  const { car, sim, lamps, audio, rig, env, state, controls } = ctx;
  const $ = s => document.querySelector(s);
  const $$ = s => [...document.querySelectorAll(s)];
  const held = { throttle: false, brake: false, start: false, flash: false, wash: false, horn: false, clutch: false };
  const ui = { steer: 0, steerHeld: false };
  let thrWas = false, keyHold = 0, kDown = false, shiftT = 0, flashT = 0, turned = 0;

  let noteT = 0;
  function flashNote(msg) {
    const n = $('#note'); if (!n) return;
    n.textContent = msg; n.hidden = false; clearTimeout(noteT); noteT = setTimeout(() => { n.hidden = true; }, 2200);
  }
  const press = (sel, on) => $$(sel).forEach(b => b.setAttribute('aria-pressed', on ? 'true' : 'false'));
  const group = (name, val, attr) => $$(`[data-group="${name}"] [data-${attr}]`).forEach(b => b.setAttribute('aria-pressed', String(b.dataset[attr] === String(val))));

  function refresh() {
    $('#rack').classList.toggle('seated', rig.mode === 'driver' || rig.mode === 'passenger');
    group('cam', rig.mode, 'cam');
    $('#free-touch-help').hidden = rig.mode !== 'free' || !navigator.maxTouchPoints;
    $('#cam-name').textContent = { orbit: 'Orbit', free: tr('Free roam','Freie Kamera'), driver: tr('Driver seat','Fahrersitz'), passenger: tr('Passenger seat','Beifahrersitz'), cinematic: tr('Cinematic','Kino') }[rig.mode];
    group('env', state.env, 'env');
    const grey = state.trim === 'grey';
    $('#trim').setAttribute('aria-checked', String(grey));
    $('#trim b').textContent = grey ? tr('Grey', 'Grau') : tr('Black', 'Schwarz');
    group('rain', state.rain, 'rain');
    group('ign', sim.ignition, 'ign');
    group('gear', sim.gear, 'gear');
    group('lights', lamps.state.headlights, 'lights');
    $('#illum').value = Math.round(lamps.state.dimmer * 100);
    group('cabin', lamps.state.interior, 'cabin');
    group('wipe', car.wipers.mode, 'wipe');
    for (const [k, p] of Object.entries(car.panels)) press(`[data-panel="${k}"]`, !p.latched && p.intent >= 0);
    press('[data-toll="L"]', car.toll.L?.target > 0.5);
    press('[data-toll="R"]', car.toll.R?.target > 0.5);
    press('#hbrake', sim.handbrake > 0.5);
    press('#snd', state.sound);
    press('#hazard', lamps.state.hazard);
    press('#turnL', lamps.state.turn < 0);
    press('#turnR', lamps.state.turn > 0);
    group('fan', controls.hvac.mode ? controls.hvac.fan : 0, 'fan');
    press('#radio', state.radio.on);
    press('#defrost', controls.defrost);
    press('[data-flap="glove"]', controls.open.glove);
    press('[data-flap="visor"]', controls.open.visorL && controls.open.visorR);
    $('#mhz').textContent = state.radio.mhz.toFixed(1).replace('.', tr('.', ','));
  }

  // ---- actions
  // like the toll windows: a tap on the control also turns the key far enough
  // see the key turn. `eyes`: the driver is looking at some other control, or at the key already
  const look = (s, eyes) => { if (rig.mode === 'driver' && (!eyes || rig.leaning.time > 0)) rig.lean(s); };
  const wiperPower = () => { if (!sim.electrics) { A.ign(2, true); flashNote(tr('Ignition switched on for the wipers', 'Zündung für die Scheibenwischer eingeschaltet')); } };
  const A = {
    cam: m => { rig.setMode(m); refresh(); },
    panel: k => { if (k.startsWith('door') && controls.locked && car.panels[k].latched) A.lock(); car.panels[k].toggle(); refresh(); },
    ign: (v, eyes) => {
      v = +v;
      if (v === 3) return;                    // start is hold-only
      if (v !== sim.ignition) { audio.key(); look(2.2, eyes); }
      sim.setIgnition(v); refresh();
    },
    gear: g => {
      if (g === sim.gear) return;
      // auto clutch: dip for the shift
      sim.clutch = 1; shiftT = Car.shiftTime(sim.gear, g);
      sim.gear = g; lamps.state.reverse = g === 'R'; refresh();
    },
    toll: k => {
      const t = car.toll[k]; if (!t) return;
      if (!sim.accessory) {
        A.ign(2, true);
        flashNote(tr('Ignition switched on for toll windows', 'Zündung für die Fensterheber eingeschaltet'));
      }
      car.setToll(k, t.target < 0.5); rig.glance('window' + k);
      audio.switchClick(); refresh();
    },
    lights: (v, view = 'lights') => {
      v = +v;
      // main beam sits on the left stalk, the other steps on the push button
      if (Math.min(v, 2) === Math.min(lamps.state.headlights, 2)) audio.stalk(); else audio.switchClick();
      lamps.state.headlights = v; rig.glance(view); refresh();
    },
    cabin: v => { lamps.state.interior = v; rig.glance('cabin'); audio.switchClick(); refresh(); },
    wipe: v => { if (v === car.wipers.mode) return; if (v !== 'off') { wiperPower(); rig.glance('wipe'); } car.wipers.setMode(v); audio.stalk(); refresh(); },
    wash: on => { if (held.wash === on) return; held.wash = on; if (on) { wiperPower(); rig.glance('wipe'); } car.wipers.wash(on); },
    env: async v => { await ctx.setEnv(v); refresh(); },
    rain: v => { state.rain = +v; refresh(); },
    trim: v => { ctx.setTrimColor(v); refresh(); },
    turn: d => {
      A.turnTo(lamps.state.turn === d ? 0 : d);
    },
    turnTo: d => {
      lamps.state.turn = d; turned = 0;
      if (lamps.state.turn && !sim.electrics && !lamps.state.hazard)
        flashNote(tr('Indicators need ignition On. Hazards work with ignition off.', 'Die Blinker brauchen Zündung. Das Warnblinklicht funktioniert auch ohne.'));
      audio.stalk(); refresh();
    },
    hazard: () => { lamps.state.hazard = !lamps.state.hazard; audio.switchClick(); refresh(); },
    handbrake: () => { sim.handbrake = sim.handbrake > 0.5 ? 0 : 1; if (!sim.handbrake) audio.hit('lever', 0.28, 0.85); refresh(); },
    start: (on, eyes, quiet) => startKey(on, eyes, quiet),
    flash: () => { flashT = 0.45; audio.stalk(); },
    horn: on => { held.horn = on; controls.horn = on; },
    dimmer: v => { rig.glance('lights'); lamps.state.dimmer = Math.max(0.05, Math.min(1, v)); refresh(); },
    hvac: (k, v) => {
      const h = controls.hvac, before = h[k];
      h[k] = k === 'temp' ? Math.max(0, Math.min(1, v)) : Math.max(0, Math.min(k === 'fan' ? 4 : 6, Math.round(v)));
      if (h[k] === before) return;
      if (k !== 'temp') audio.switchClick();
      refresh();
    },
    fan: v => {
      rig.glance('fan');
      if (+v && !controls.hvac.mode) controls.hvac.mode = 4;                 // the blower rests while the mode knob is off
      A.hvac('fan', +v); if (+v && !sim.accessory) flashNote(tr('The blower needs ignition Acc or On', 'Für das Gebläse den Schlüssel auf „Zünd“ oder „Ein“ stellen')); refresh();
    },
    defrost: () => {
      controls.defrost = !controls.defrost;
      if (controls.defrost && !sim.accessory) flashNote(tr('Rear window heating needs ignition Acc or On', 'Für die Heckscheibenheizung den Schlüssel auf „Zünd“ oder „Ein“ stellen'));
      audio.switchClick(); refresh();
    },
    flap: k => {
      rig.glance(k);
      const set = k === 'visor' ? ['visorL', 'visorR'] : [k], to = controls.open[set[0]] ? 0 : 1;
      for (const n of set) controls.open[n] = to;
      audio.hit('shut', 0.15, 1.55); refresh();
    },
    click: () => audio.switchClick(),
    lock: () => { controls.locked = !controls.locked; audio.lock(); refresh(); },
    tiltMirror: (side, dx, dy) => {
      const t = controls.mirrorTilt[side], lim = side === 'M' ? 0.3 : 0.16;
      t[0] = Math.max(-lim, Math.min(lim, t[0] + dx * 0.0016)); t[1] = Math.max(-lim, Math.min(lim, t[1] + dy * 0.0016));
      ctx.setMirror?.(side, t[0], t[1]);
    },
    dipMirror: () => { const t = controls.mirrorTilt.M; t[1] = Math.abs(t[1]) < 0.01 ? -0.07 : 0; ctx.setMirror?.('M', ...t); audio.hit('lever', 0.17, 1.5); },
    radio: (k, v) => {
      if (!state.drive) rig.glance('radio');
      const R = state.radio;
      tune(R, k, v);
      if (k === 'power' || k === 'scan') {
        if (R.on && !sim.ignition) A.ign(1, true);
        audio.hit('power', 0.28, R.on ? 1 : 0.88);
      } else if (k === 'tune') audio.click(0.12, 2100);
      refresh();
    },
    race: () => startRace(),
    sound: () => { const pending = ctx.toggleSound(!state.sound); refresh(); return pending; },
    shot: s => {
      const V = (x, y, z) => ({ x, y, z });
      const shots = {
        engine: [[-4.2, 2.6, 1.6], [-1.3, 0.75, 0], 34, () => { if (car.lid.latched) car.lid.toggle(); }],
        frunk: [[-0.5, 2.35, 2.5], [1.35, 0.66, 0], 36, () => { if (car.hood.latched) car.hood.toggle(); }],
        wheel: [[1.9, 0.55, 2.0], [1.2, 0.32, 0.8], 30],
        cockpit: [[1.2, 1.55, -2.1], [0.2, 0.75, -0.2], 40, () => { if (car.doorL.latched) car.doorL.toggle(); }],
      };
      if (s === 'key') { if (rig.mode !== 'driver') A.cam('driver'); rig.yaw = 0; rig.pitch = -0.12; rig.lean(8); return; }
      const [p, t, f, fn] = shots[s];
      fn?.();
      import('three').then(T => { rig.goto(new T.Vector3(...p), new T.Vector3(...t), f); refresh(); });
    },
  };

  // ---- the race: its parts are fetched when it is first entered
  const release = () => { for (const k in keys) keys[k] = false; kDown = false; for (const k in held) held[k] = false; controls.horn = false; car.wipers.wash(false); };
  async function startRace() {
    if (state.drive) return;
    release(); setHelp(false);
    $('#race').disabled = true;
    try { await ctx.setDrive(true); } catch (e) { console.warn('race:', e); } finally { $('#race').disabled = false; refresh(); }
  }
  // p: 0..1 while loading, 1 when done; or the error that ended it
  ui.raceProgress = (p, error) => {
    const box = $('#race-load');
    audio.setLoading(!error && p < 1);
    box.hidden = !error && p >= 1; $('#race-load-close').hidden = !error;
    if (error) { $('#race-load-msg').textContent = tr('The course could not be loaded. Check the connection and try again.', 'Strecke konnte nicht geladen werden. Prüfe deine Verbindung und versuche es erneut.'); $('#race-load-close').focus(); return; }
    box.style.setProperty('--p', p.toFixed(3)); $('#race-load-msg').textContent = loadingText(p);
  };

  let returnFocus;
  function setHelp(show) {
    if (show === !$('#help').hidden) return;
    if (show) returnFocus = document.activeElement;
    $('#garage').inert = show;
    $('#help').hidden = !show;
    if (show) $('#help-title').focus();
    else returnFocus?.focus({ preventScroll: true });
  }

  $('#illum').addEventListener('input', e => {
    const brightness = +e.target.value / 100;
    if (!lamps.state.headlights) A.lights(1);
    A.dimmer(brightness);
  });

  // ---- buttons
  document.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    const d = b.dataset;
    if (d.cam) A.cam(d.cam);
    else if (d.panel) { rig.glance(d.panel); A.panel(d.panel); }
    else if (d.toll) A.toll(d.toll);
    else if (d.ign !== undefined) A.ign(d.ign);
    else if (d.gear) { rig.glance('gear'); A.gear(d.gear); }
    else if (d.lights !== undefined) A.lights(d.lights, d.lights === '3' ? 'stalk' : 'lights');
    else if (d.cabin) A.cabin(d.cabin);
    else if (d.wipe) A.wipe(d.wipe);
    else if (d.fan !== undefined) A.fan(d.fan);
    else if (d.flap) A.flap(d.flap);
    else if (b.id === 'radio') A.radio('power');
    else if (b.id === 'scan') A.radio('scan');
    else if (b.id === 'defrost') A.defrost();
    else if (d.env) A.env(d.env);
    else if (b.id === 'trim') A.trim(state.trim === 'black' ? 'grey' : 'black');
    else if (d.rain !== undefined) A.rain(d.rain);
    else if (d.shot) A.shot(d.shot);
    else if (b.id === 'turnL' || b.id === 'turnR') { rig.glance('stalk'); A.turn(b.id === 'turnL' ? -1 : 1); }
    else if (b.id === 'hazard') { rig.glance('hazard'); A.hazard(); }
    else if (b.id === 'hbrake') { rig.glance('handbrake'); A.handbrake(); }
    else if (b.id === 'race') A.race();
    else if (b.id === 'race-load-close') $('#race-load').hidden = true;
    else if (b.id === 'snd') A.sound();
    else if (b.id === 'reset') {
      release(); ui.steer = shiftT = flashT = keyHold = turned = 0; ui.steerHeld = thrWas = false;
      panel.reset(); $('#rack-body').scrollTop = 0;
      changeLanguage(); translateGarage();
      $('#note').hidden = $('#tip').hidden = true;
      ctx.resetDemo(); refresh(); hudT = 0; ui.hud();
    }
    else if (d.lang) {
      changeLanguage(d.lang); translateGarage(); refresh(); hudT = 0; ui.hud();
      $('#note').hidden = true; $('#tip').hidden = true;
    }
    else if (b.id === 'help-btn') setHelp(true);
    else if (b.id === 'help-close') setHelp(false);
    else if (b.id === 'ui-toggle' || b.id === 'ui-show') {
      const hidden = b.id === 'ui-toggle';
      document.body.classList.toggle('ui-hidden', hidden);
      $('#ui-toggle').setAttribute('aria-expanded', String(!hidden));
      if (!hidden) panel.resize();
      $(hidden ? '#ui-show' : '#ui-toggle').focus({ preventScroll: true });
    }
  });
  const panel = initPanel($('#rack'), $('#grip'));
  function toggleRack() {
    if (document.body.classList.contains('ui-hidden')) $('#ui-show').click();
    else panel.toggle();
  }
  $('#help').addEventListener('click', e => { if (e.target.id === 'help') setHelp(false); });
  // Hold buttons respond to a pointer or a held activation key.
  const holdMap = { throttle: '#throttle', brake: '#brake', flash: '#flash', horn: '#horn', wash: '#wash', start: '[data-ign="3"]' };
  for (const [k, sel] of Object.entries(holdMap)) {
    const b = $(sel);
    if (!b) continue;
    const on = e => {
      e.preventDefault(); b.classList.add('active');
      if (k === 'wash') { A.wash(true); return; }
      held[k] = true;
      if (k === 'start') startKey(true);
      if (k === 'horn' || k === 'flash') rig.glance('stalk');
      if (k === 'horn') A.horn(true);
      if (k === 'flash') audio.stalk();
    };
    const off = () => { if (!held[k]) return; if (k === 'wash') A.wash(false); held[k] = false; b.classList.remove('active'); if (k === 'start') startKey(false); if (k === 'horn') A.horn(false); };
    b.addEventListener('pointerdown', on);
    b.addEventListener('pointerup', off); b.addEventListener('pointerleave', off); b.addEventListener('pointercancel', off);
    b.addEventListener('keydown', e => { if (!e.repeat && (e.key === ' ' || e.key === 'Enter')) on(e); });
    b.addEventListener('keyup', e => { if (e.key === ' ' || e.key === 'Enter') off(); });
    b.addEventListener('blur', off);
  }
  function startKey(on, eyes, quiet) {
    if (on) { if (sim.ignition < 2) { sim.setIgnition(2); } audio.key(); sim.setIgnition(3); look(3, eyes); }
    else if (sim.ignition === 3) {
      if (!sim.running && !quiet) flashNote(tr('Hold Start until the engine runs', 'Start gedrückt halten, bis der Motor läuft'));
      sim.setIgnition(2);
    }
    refresh();
  }

  // ---- keyboard
  const keys = {};
  addEventListener('keydown', e => {
    if (state.drive && e.code === 'KeyM' && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey) {
      A.sound(); return;
    }
    if (state.drive && e.code === 'KeyY' && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey) {
      A.radio(e.shiftKey ? 'scan' : 'power'); return;
    }
    if (state.drive || e.target.closest?.('input,select,textarea')) return;      // the race has its own keys
    if (e.key === '?') { if (!e.repeat) setHelp($('#help').hidden); return; }
    if (!$('#help').hidden) {
      if (e.code === 'Escape') setHelp(false);
      return;
    }
    if (e.code === 'Space' && e.target.closest?.('button')) return;
    if (e.repeat && !['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) { keys[e.code] = true; return; }
    keys[e.code] = true;
    const free = rig.mode === 'free';
    switch (e.code) {
      case 'Digit1': A.cam('orbit'); break;
      case 'Digit2': A.cam('free'); break;
      case 'Digit3': A.cam('driver'); break;
      case 'Digit4': A.cam('passenger'); break;
      case 'Digit5': A.cam('cinematic'); break;
      case 'KeyO': A.panel('doorL'); break;
      case 'KeyP': A.panel('doorR'); break;
      case 'KeyH': A.panel('hood'); break;
      case 'KeyT': A.panel('lid'); break;
      case 'BracketLeft': A.toll('L'); break;
      case 'BracketRight': A.toll('R'); break;
      case 'KeyK':
        if (e.shiftKey) { A.ign(0); break; }
        kDown = true; keyHold = 0;
        if (sim.ignition < 2) A.ign(sim.ignition + 1);
        break;
      case 'KeyX': stepGear(1); break;
      case 'KeyZ': stepGear(-1); break;
      case 'KeyN': A.gear('N'); break;
      case 'KeyR': A.gear('R'); break;
      case 'KeyV': A.handbrake(); break;
      case 'KeyG': A.race(); break;
      case 'KeyL': A.lights((lamps.state.headlights + 1) % 4); break;
      case 'KeyJ': held.flash = true; audio.stalk(); break;
      case 'KeyF': A.horn(true); break;
      case 'KeyC': if (!free) A.fan((controls.hvac.fan + 1) % 5); break;
      case 'KeyY': A.radio(e.shiftKey ? 'scan' : 'power'); break;
      case 'Minus': A.dimmer(lamps.state.dimmer - 0.1); break;
      case 'Equal': A.dimmer(lamps.state.dimmer + 0.1); break;
      case 'Comma': A.turn(-1); break;
      case 'Period': A.turn(1); break;
      case 'Slash': A.hazard(); break;
      case 'KeyI': A.wipe({ off: 'int', int: 'low', low: 'high', high: 'off' }[car.wipers.mode]); break;
      case 'KeyU': A.wash(true); break;
      case 'KeyB':
        if (e.shiftKey) { A.rain({ 0: 0.5, 0.5: 1 }[state.rain] ?? 0); break; }
        A.env(SCENES[(SCENES.indexOf(state.env) + 1) % SCENES.length]); break;
      case 'KeyM': A.sound(); break;
      case 'Tab':
        if (!e.shiftKey && !e.target.closest?.('#rack, #ui-show')) {
          e.preventDefault(); toggleRack(); $('#grip').focus({ preventScroll: true });
        }
        break;
      case 'ArrowUp': case 'ArrowDown': case 'ArrowLeft': case 'ArrowRight': e.preventDefault(); break;
    }
    if (free && ['KeyW', 'KeyA', 'KeyS', 'KeyD'].includes(e.code)) e.preventDefault();
  });
  addEventListener('keyup', e => {
    keys[e.code] = false;
    if (e.code === 'KeyK') { kDown = false; startKey(false); }
    if (e.code === 'KeyJ') held.flash = false;
    if (e.code === 'KeyU') A.wash(false);
    if (e.code === 'KeyF') A.horn(false);
  });
  addEventListener('blur', () => { for (const k in keys) keys[k] = false; A.horn(false); A.wash(false); held.flash = held.throttle = held.brake = held.clutch = false; });
  const SCENES = $$('[data-env]').map(b => b.dataset.env);
  const ORDER = ['R', 'N', '1', '2', '3', '4', '5'];
  function stepGear(d) { const i = ORDER.indexOf(String(sim.gear)); A.gear(ORDER[Math.max(0, Math.min(ORDER.length - 1, i + d))]); }

  // ---- per-frame input integration
  ui.dial = dt => {
    if (sim.accessory && stepDial(state.radio, dt)) $('#mhz').textContent = state.radio.mhz.toFixed(1).replace('.', tr('.', ','));
  };
  ui.input = dt => {
    if (kDown) { keyHold += dt; if (keyHold > 0.35 && sim.ignition === 2 && !sim.running) startKey(true); }
    const thr = held.throttle || keys.ArrowUp;
    const brk = held.brake || keys.ArrowDown || (keys.Space && rig.mode !== 'free');
    if (thr && !thrWas) {
      if (sim.running && sim.gear !== 'N' && sim.handbrake > 0.5) flashNote(tr('Handbrake is on', 'Handbremse angezogen'));
    }
    thrWas = thr;
    sim.throttle += ((thr ? 1 : 0) - sim.throttle) * Math.min(1, dt * (thr ? 5 : 9));
    sim.brake += ((brk ? 1 : 0) - sim.brake) * Math.min(1, dt * (brk ? 7 : 10));
    lamps.state.brake = sim.brake > 0.08;
    flashT = Math.max(0, flashT - dt);
    lamps.state.flash = held.flash || flashT > 0;
    // steering: ~1.2 turns each way (2.4 turns lock to lock), self-centres with speed
    const sl = keys.ArrowLeft, sr = keys.ArrowRight;
    const maxA = 1.2 * 2 * Math.PI;
    const rate = 4.5;
    if (sl || sr) ui.steer += (sl ? 1 : -1) * rate * dt;
    else if (Math.abs(sim.speed) > 0.5 && !ui.steerHeld) ui.steer -= ui.steer * Math.min(1, dt * Math.min(3, Math.abs(sim.speed) * 0.3));
    ui.steer = Math.max(-maxA, Math.min(maxA, ui.steer));
    // the cancelling cam: once the wheel has been turned into the corner, unwinding it trips the stalk
    const T = lamps.state.turn;
    if (T) {
      turned = Math.max(turned, -T * ui.steer);
      if (turned > 1.6 && -T * ui.steer < turned - 1.3) A.turnTo(0);
    } else turned = 0;
    // auto clutch: dips for the shift
    if (shiftT > 0) { shiftT -= dt; sim.clutch = 1; }
    else if (held.clutch) sim.clutch += (1 - sim.clutch) * Math.min(1, dt * 14);
    else sim.clutch += (0 - sim.clutch) * Math.min(1, dt * 6);
  };
  ui.steer = 0;

  // ---- Switch illumination and engine state
  let hudT = 0, lastEng = '';
  ui.hud = () => {
    const now = performance.now();
    if (now - hudT < 100) return;
    hudT = now;
    const es = sim.engine === 'running' ? tr('Running', 'Motor läuft') :
      sim.engine === 'cranking' ? tr('Cranking…', 'Startet…') : tr('Engine off', 'Motor aus');
    if (es !== lastEng) { $('#eng-state').textContent = es; lastEng = es; }
    // flasher feedback on the turn buttons
    $('#turnL').classList.toggle('blink', lamps.flasher.on && (lamps.state.turn < 0 || lamps.state.hazard));
    $('#turnR').classList.toggle('blink', lamps.flasher.on && (lamps.state.turn > 0 || lamps.state.hazard));
    $('#hazard').classList.toggle('blink', lamps.flasher.on && lamps.state.hazard);
    group('ign', sim.ignition, 'ign');
  };
  ui.refresh = refresh;
  ui.actions = A;
  ui.controls3d = bindControls3D(controls, { camera: rig.camera, dom: rig.dom, rig, actions: A, ui, held, tip: makeTip($('#tip')) });
  refresh(); ui.hud();
  return ui;
}
