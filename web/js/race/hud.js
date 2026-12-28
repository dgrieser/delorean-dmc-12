import { tr, translate } from '../language.js';
// Race display and menus. The rev counter speaks the language of the car's own instruments, messages
// about the road come as the yellow signs of a German road. Nothing is written to the page unless it changed.
import { VIEWS, VIEW_NAMES } from './cams.js';
import { orbitControls } from './replay-camera.js';
import { options, setOption, onOption, live, calm } from './options.js';
import { raceLine } from './rivals.js';

const RPM_MAX = 7, RED = 6, A0 = 222, A1 = -42;               // thousand rpm; degrees, counter-clockwise from 3 o'clock
const GEARS = ['R', 'N', '1', '2', '3', '4', '5'];
const PLACES = ['Viaduct', 'Bad Oberdorf'];                    // what begins where the first and the second sector end
const viewsDE = { action: 'Action', free: 'Frei', chase: 'Verfolger', far: 'Fernansicht', bonnet: 'Haube', bumper: 'Stoßstange', cockpit: 'Cockpit', tv: 'Strecke' };
const viewName = id => tr(VIEW_NAMES, viewsDE)[id];
const zonesDE = { mountain: 'Pass', viaduct: 'Viadukt', forest: 'Wald', village: 'Dorf' };
const hintsDE = {
  keys: '<b>Pfeiltasten</b> oder <b>WASD</b> fahren, <b>Leertaste</b> bremsen, <b>F</b> Handbremse, <b>V</b> Wiederholung, <b>C</b> Kamera, <b>B</b> Rückblick, <b>R</b> zurück auf die Straße, <b>U</b> Auto aufrichten, <b>H</b> Hupe, <b>Y</b> Radio, <b>Umschalt+Y</b> Suchlauf, <b>Esc</b> Pause',
  pad: '<b>Linker Stick</b> lenkt, <b>RT</b> oder <b>A</b> Gas, <b>LT</b> oder <b>B</b> Bremse, <b>X</b> Handbremse, <b>Y</b> Kamera, <b>LB</b> Rückblick, <b>Steuerkreuz oben</b> Auto aufrichten, <b>View</b> zurück auf die Straße',
  touch: 'Links lenken, rechts Gas geben und bremsen. Für die Handbremse beide Pedale gleichzeitig drücken.',
};
const HINTS = {
  keys: '<b>Arrow keys</b> or <b>WASD</b> drive, <b>Space</b> brakes, <b>F</b> handbrake, <b>V</b> replay, <b>C</b> camera, <b>B</b> look back, <b>R</b> back to the road, <b>U</b> flip car, <b>H</b> horn, <b>Y</b> radio, <b>Shift+Y</b> scan, <b>Esc</b> pause',
  pad: '<b>Left stick</b> steers, <b>RT</b> or <b>A</b> accelerates, <b>LT</b> or <b>B</b> brakes, <b>X</b> handbrake, <b>Y</b> camera, <b>LB</b> look back, <b>D-pad up</b> flip car, <b>View</b> back to the road',
  touch: 'Left thumb steers, right thumb accelerates and brakes. Press both pedals for a handbrake slide.',
};
const ORDINAL = ['', '1st', '2nd', '3rd', '4th', '5th', '6th'];

// The road's warning sign for a sharp bend: which way, what kind, and the speed at which it is safe.
const BENDS = {
  bend: ['M43 74V60Q43 49 54 49H58', 'M57 40 69 49 57 58Z'],
  hairpin: ['M39 74V53A10.5 10.5 0 0 1 60 53V60', 'M51 59H69L60 71Z'],
  double: ['M46 75C46 63 58 62 55 53C53 47 46 46 47 40', 'M39 41 47 29 56 41Z'],
};
const SAFE = 0.6, SHARP = 15.5;                                // share of the grip a careful driver uses; m/s: a slower bend gets a sign
export function sharpBends(course) {
  const { speed, kappa } = raceLine(course), n = course.n, p = {}, list = []; let b = null;
  for (let s = 0; s < n; s++) {
    const k = course.at(s, p).kappa, v = Math.sqrt(9.81 * SAFE / Math.max(1e-3, Math.max(Math.abs(kappa[s]), Math.abs(k) * 0.75))), side = Math.sign(k);
    if (v > 19.5 || !side) continue;
    if (!b || b.side !== side || s - b.to > 12) list.push(b = { from: s, to: s, side, turn: 0, v: 99, kind: 'bend' });
    b.to = s; b.turn += Math.abs(k); b.v = Math.min(b.v, v, speed[s]);
  }
  const sharp = list.filter(e => e.v < SHARP && e.turn > 0.5);
  for (const e of sharp) {
    const i = list.indexOf(e), next = list[(i + 1) % list.length];
    if (e.turn > 2.3) e.kind = 'hairpin'; else if (next.side !== e.side && next.turn > 0.5 && (next.from - e.to + n) % n < 26) e.kind = 'double';
    e.kmh = Math.round(e.v * 3.6 / 5) * 5;
  }
  return sharp;
}

const polar = (deg, r) => [120 + r * Math.cos(deg * Math.PI / 180), 120 - r * Math.sin(deg * Math.PI / 180)];
const rpmAngle = k => A0 + (A1 - A0) * k / RPM_MAX;
export function clock(t, digits = 2) {
  if (t === null || !(t >= 0) || t === Infinity) return '–:––';
  const k = 10 ** digits, n = Math.round(t * k), m = Math.floor(n / (60 * k)), s = n - m * 60 * k;
  return m + ':' + String(Math.floor(s / k)).padStart(2, '0') + '.' + String(s % k).padStart(digits, '0');
}
const h = (html) => { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstElementChild; };

function dialFace() {
  let s = '';
  for (let k = 0; k <= RPM_MAX * 4; k++) {
    const v = k / 4, major = k % 4 === 0, half = k % 2 === 0, a = rpmAngle(v), [x, y] = polar(a, 106), [u, w] = polar(a, major ? 88 : half ? 95 : 99);
    s += `<path class="${v >= RED ? 'red' : ''}" stroke-width="${major ? 4 : half ? 2.4 : 1.4}" d="M${x.toFixed(1)} ${y.toFixed(1)}L${u.toFixed(1)} ${w.toFixed(1)}"/>`;
    if (major) { const [p, q] = polar(a, 74); s += `<text class="${v > RED ? 'red' : ''}" x="${p.toFixed(1)}" y="${(q + 7).toFixed(1)}">${v}</text>`; }
  }
  const [ax, ay] = polar(rpmAngle(RED), 112), [bx, by] = polar(rpmAngle(RPM_MAX), 112);
  return `<svg viewBox="0 0 240 240"><circle class="disc" cx="120" cy="120" r="118"/>${s}<path class="arc" d="M${ax} ${ay}A112 112 0 0 1 ${bx} ${by}"/></svg>`;
}

export class RaceHud {
  constructor(actions) {
    this.actions = actions; this.on = false; this.open = null; this.game = null; this.shown = {}; this.clockT = 0; this.goUntil = 0;
    const el = this.el = h(`
      <div id="race-ui" hidden>
        <div class="rh">
          <div class="rh-board" aria-hidden="true">
            <div class="rh-place"><b data-t="place">1</b><span data-t="field">/1</span></div>
            <dl><div><dt data-de="Runde">Lap</dt><dd data-t="lap">1/1</dd></div><div><dt data-de="Zeit">Time</dt><dd data-t="time">0:00.0</dd></div><div class="rh-best"><dt data-de="Bestzeit">Best</dt><dd data-t="best">–:––</dd></div><div class="rh-gap" hidden><dt data-t="gapname">Ahead</dt><dd data-t="gap"></dd></div></dl>
          </div>
          <div class="rh-map" aria-hidden="true"></div>
          <div class="rh-buttons">
            <button type="button" data-act="sound" aria-label="Sound (M)" data-label-de="Ton (M)" aria-keyshortcuts="M" aria-pressed="false" title="Sound (M)">
              <svg viewBox="0 0 24 24"><path d="M3 9h4l5-4v14l-5-4H3Z"/><path class="waves" d="M16 9q3 3 0 6M19 6q6 6 0 12"/><path class="muted" d="m16 10 5 5m0-5-5 5"/></svg>
            </button>
            <button type="button" data-act="camera" aria-label="Next camera" data-label-de="Nächste Kamera"><svg viewBox="0 0 24 24"><path d="M4 7.5h3.2L8.8 5h6.4l1.6 2.5H20v11H4z"/><circle cx="12" cy="12.8" r="3.4"/></svg></button>
            <button type="button" data-act="fullscreen"><svg viewBox="0 0 24 24"><path/></svg></button>
            <button type="button" data-act="pause" aria-label="Pause"><svg viewBox="0 0 24 24"><path d="M8.5 5.5v13M15.5 5.5v13"/></svg></button></div>
          <div class="rh-dial" aria-hidden="true">${dialFace()}<i class="rh-needle"></i><div class="rh-speed"><b data-t="speed">0</b><span>km/h</span></div><div class="rh-gear"><i>${GEARS.map(g => `<span>${g}</span>`).join('')}</i></div></div>
          <div class="rh-top">
            <div class="rh-lights" hidden role="img" aria-label="Start lights" data-label-de="Startampel">${'<i></i>'.repeat(3)}</div>
            <div class="rh-bend" hidden aria-hidden="true"><svg viewBox="0 0 100 90"><path class="rim" d="M50 9 91 81H9Z"/><path class="arrow" d=""/><path class="head" d=""/></svg><b></b></div>
            <div class="rh-sign" hidden role="status"><b></b><span></span></div>
            <div class="rh-note" hidden role="status"></div>
            <div class="rh-recovery">
              <button type="button" class="rh-flip" data-act="flip" aria-keyshortcuts="U" hidden data-de="Aufrichten">Flip car</button>
              <button type="button" class="rh-back" data-act="reset" hidden data-de="Zurück zur Straße">Back to the road</button>
            </div>
          </div>
        </div>
        <div class="rm" hidden></div>
        <div class="rh-veil" aria-hidden="true"></div>
      </div>`);
    document.body.append(el);
    const $ = s => el.querySelector(s);
    this.t = Object.fromEntries([...el.querySelectorAll('[data-t]')].map(e => [e.dataset.t, e]));
    this.dom = { sound: $('[data-act=sound]'), race: $('.rh'), map: $('.rh-map'), needle: $('.rh-needle'), gear: $('.rh-gear i'), gap: $('.rh-gap'), lights: $('.rh-lights'), lamps: [...el.querySelectorAll('.rh-lights i')],
      sign: $('.rh-sign'), bend: $('.rh-bend'), note: $('.rh-note'), back: $('.rh-back'), flip: $('.rh-flip'), menu: $('.rm'), veil: $('.rh-veil'), dial: $('.rh-dial'), board: $('.rh-board') };
    el.addEventListener('click', e => { const b = e.target.closest('[data-act]'); if (b) this.act(b.dataset.act); });
    // a tap on a button must not leave it focused: Space would press it again instead of braking
    el.addEventListener('pointerup', e => { if (!this.open) e.target.closest?.('button')?.blur(); });
    el.addEventListener('touchmove', e => { if (!e.target.closest?.('.rm, .rr')) e.preventDefault(); }, { passive: false });
    live.say = (text, ms) => this.say(text, ms);
    live.onDevice = () => this.device();
    onOption(() => this.syncRows());
    this.screenButton = $('[data-act=fullscreen]');
    this.screenButton.hidden = !document.fullscreenEnabled;
    this.syncScreen();
    document.addEventListener('fullscreenchange', () => {
      this.syncScreen();
      // The phone's back gesture still pauses. An explicit exit keeps driving.
      if (this.full && !document.fullscreenElement) {
        this.full = false;
        if (this.on && !this.open) this.actions.pause?.();
      }
    });
    document.addEventListener('visibilitychange', () => { if (this.on && !document.hidden) this.stayAwake(); });
    this.device();
  }

  // ---- entering and leaving
  show(on) {
    this.on = on; this.el.hidden = !on; this.shown = {}; this.finished = false; this.closeMenu(); this.hush();
    if (on) { translate(this.dom.race); this.syncScreen(); this.stayAwake(); } else {
      this.lock?.release().catch(() => {}); this.lock = null;
      if (this.full && document.fullscreenElement) this.exitScreen();
      live.menu = null;
    }
  }
  async stayAwake() { try { this.lock = await navigator.wakeLock?.request('screen'); } catch { /* battery saver, or not supported */ } }
  syncScreen() {
    const full = !!document.fullscreenElement, b = this.screenButton;
    b.title = full ? tr('Exit fullscreen', 'Vollbild verlassen') : tr('Enter fullscreen', 'Vollbild');
    b.setAttribute('aria-label', b.title);
    b.querySelector('path').setAttribute('d', full ? 'M3 9h6V3m6 0v6h6M3 15h6v6m6 0v-6h6' : 'M3 9V3h6m6 0h6v6M3 15v6h6m6 0h6v-6');
  }
  async fillScreen(auto = false) {
    if (this.screenButton.hidden || document.fullscreenElement) return;
    try { await document.documentElement.requestFullscreen({ navigationUI: 'hide' }); }
    catch { if (!auto) this.say(tr('Fullscreen unavailable', 'Vollbild nicht verfügbar')); return; }
    this.full = !!document.fullscreenElement;
    if (!this.on && this.full) return this.exitScreen();
    if (auto && this.full) {
      try { await screen.orientation?.lock?.('landscape'); } catch { /* stays as it is held */ }
    }
  }
  async exitScreen() {
    const owned = this.full;
    this.full = false;
    try { await document.exitFullscreen(); }
    catch { this.full = owned && !!document.fullscreenElement; if (this.on) this.say(tr('Could not exit fullscreen', 'Vollbild konnte nicht beendet werden')); }
  }
  device() {
    this.el.dataset.device = live.device;
    const hint = this.el.querySelector('.rm-hint'); if (hint) hint.innerHTML = tr(HINTS, hintsDE)[live.device];
    for (const r of this.el.querySelectorAll('[data-touch]')) r.hidden = live.device !== 'touch';
  }

  act(name) {
    const A = this.actions, g = this.game;
    if (name === 'start') {
      const go = { laps: options.laps, rivals: options.rivals, level: options.level };
      if (live.device === 'touch') this.fillScreen(true);
      this.tilt(); this.finished = false; this.closeMenu(); this.hush(); this.shown = {}; A.start(go);
    } else if (name === 'again') { this.tilt(); this.finished = false; this.closeMenu(); this.hush(); this.shown = {}; A.restart(); }
    else if (name === 'resume') { this.tilt(); A.resume(); }
    else if (name === 'flip') A.flip();
    else if (name === 'reset') { if (this.open === 'pause') A.resume(); A.reset(); }
    else if (name === 'replay') A.replay();
    else if (name === 'pause') { if (A.pause) A.pause(); }
    else if (name === 'sound') A.sound?.(!this.sound);
    else if (name === 'fullscreen') document.fullscreenElement ? this.exitScreen() : this.fillScreen();
    else if (name === 'camera') A.camera();
    else if (name === 'setup') { A.resume(); this.finished = false; this.closeMenu(); g.restart({ menu: true }); }
    else if (name === 'quit') A.quit();
  }
  tilt() { if (live.device === 'touch' && options.steering === 'tilt') { live.tilt?.ask(); live.tilt?.centre(); } }

  // ---- every frame
  update(game, view, dt) {
    this.game = game;
    if (!this.on) return;
    if (!this.track) this.drawMap(game.course);
    const car = game.player, S = this.shown, phase = game.phase;
    if (phase === 'grid') { if (this.open !== 'start') this.openMenu('start'); }
    else if (this.open === 'start') this.closeMenu();
    if (phase === 'finished' && !this.finished) { this.finished = true; this.finishAt = 2.2; }
    if (phase !== 'finished') this.finished = false;
    if (this.finishAt > 0 && this.finished && !this.open && (this.finishAt -= dt) <= 0) this.openMenu('finish');
    if (view.view !== S.view) { if (S.view && phase !== 'grid' && !this.open) this.say(viewName(view.view) || view.view, 1100); S.view = view.view; }
    const veil = Math.round((live.veil || 0) * 20) / 20; if (veil !== S.veil) { S.veil = veil; this.dom.veil.style.opacity = veil; }

    this.put('speed', Math.round(Math.abs(car.speed) * 3.6));
    const a = Math.round((90 - rpmAngle(Math.min(RPM_MAX + 0.15, Math.max(0, car.rpm / 1000)))) * 4) / 4;
    if (a !== S.needle) { S.needle = a; this.dom.needle.style.transform = `rotate(${a}deg)`; }
    if (car.gear !== S.gear) { S.gear = car.gear; this.dom.gear.style.transform = `translateY(${-100 / GEARS.length * Math.max(0, GEARS.indexOf(String(car.gear)))}%)`; }

    this.clockT -= dt;
    if (this.clockT <= 0) {                                    // ten times a second is as fast as anyone reads
      this.clockT = 0.1;
      const laps = game.options.laps;
      this.put('place', game.position); this.put('field', '/' + game.cars.length); this.put('lap', Math.min(Math.max(1, game.lap), laps) + '/' + laps);
      this.put('time', clock(Math.max(0, game.time), 1)); this.put('best', clock(game.bestLap));
      this.gap(game); this.bend(game, car);
      const flip = game.offerFlip && !this.open; if (flip !== S.flip) { S.flip = flip; this.dom.flip.hidden = !flip; }
      const back = game.offerReturn && !this.open; if (back !== S.back) { S.back = back; this.dom.back.hidden = !back; }
      if (this.open === 'finish') this.results();
    }
    this.dots(game);
    this.lights(game);
    if (this.open !== 'pause') this.events(game, dt);           // while paused the game keeps those of its last step
    if (this.until && performance.now() > this.until) { this.until = 0; this.dom.note.hidden = true; if (game.wrongWay) this.wrong(); }   // another message only covers it for a moment
    if (this.signUntil && performance.now() > this.signUntil) { this.signUntil = 0; this.dom.sign.hidden = true; }
  }
  put(key, value) { if (this.shown[key] !== value) { this.shown[key] = value; this.t[key].textContent = value; } }

  // the car ahead, or as the leader the one behind
  gap(game) {
    const list = game.standings(), S = this.shown; let i = 0; while (i < list.length - 1 && !list[i].player) i++;
    const show = list.length > 1 && game.phase === 'race';
    if (show !== S.gapOn) { S.gapOn = show; this.dom.gap.hidden = !show; }
    if (!show) return;
    this.put('gapname', i ? tr('Ahead', 'Voraus') : tr('Behind', 'Dahinter')); this.put('gap', list[i || 1].interval.toFixed(1) + ' s');
  }

  // The next sharp bend, in time to brake for it; the plate changes colour when it is time to.
  bend(game, car) {
    const S = this.shown, v = Math.max(0, car.speed), n = game.course.n; let show = null, late = false;
    if (game.phase === 'race' && !game.offerReturn && !game.wrongWay && v > 5) for (const b of this.bends) {
      const inside = (car.s - b.from + n) % n < Math.min(12, b.to - b.from), d = inside ? 0 : (b.from - car.s + n) % n;
      if (d > 220) continue;
      const stop = Math.max(0, v * v - b.v * b.v) / 13;        // metres it takes to get down to that speed, not at the limit
      if (d < 14 + v * 1.7 + stop && (!show || d < show.d)) { show = b; show.d = d; late = v > b.v * 1.08 && d < stop + v * 0.45; }
    }
    const box = this.dom.bend;
    if (show !== S.bend) {
      S.bend = show; box.hidden = !show;
      if (show) { const [, arrow, head] = box.querySelectorAll('path'), [a, h] = BENDS[show.kind]; arrow.setAttribute('d', a); head.setAttribute('d', h); box.lastElementChild.textContent = show.kmh; box.classList.toggle('left', show.side < 0); }
    }
    if (late !== S.late) { S.late = late; box.classList.toggle('late', late); }
  }

  // one red lamp a second, then all green
  lights(game) {
    const S = this.shown, box = this.dom.lights, on = game.phase === 'countdown', now = performance.now();
    if (!on && this.counting) this.goUntil = game.phase === 'race' ? now + 1200 : 0;
    this.counting = on;
    const state = on ? game.lights : now < this.goUntil ? 'go' : null;
    if (state === S.lamps) return;
    S.lamps = state; box.hidden = state === null; box.classList.toggle('go', state === 'go');
    this.dom.lamps.forEach((l, i) => l.classList.toggle('on', state === 'go' || i < state));
  }

  events(game, dt) {
    const car = game.player, speed = Math.abs(car.speed);
    for (const e of game.events) {
      const delta = e.delta === null || e.delta === undefined ? '' : `, ${Math.abs(e.delta).toFixed(2)} s ${e.delta < 0 ? tr('faster', 'schneller') : tr('slower', 'langsamer')}`;
      if (e.type === 'sector' && e.sector < 2) this.sign(e.sector ? PLACES[1] : tr(PLACES[0], 'Viadukt'), clock(e.time) + delta);
      else if (e.type === 'lap' && game.phase === 'race') this.sign(e.last ? tr('Last lap', 'Letzte Runde') : `${tr('Lap', 'Runde')} ${e.lap + 1}`, clock(e.time) + (e.best ? tr(', best lap', ', Bestzeit') : ''), 4000);
      else if (e.type === 'finish') this.sign(tr('Finish', 'Ziel'), clock(e.time), 4000);
      else if (e.type === 'wrongway') { if (e.on) this.wrong(); else this.until = 1; }
      else if (e.type === 'cut') this.say(tr('Shortcut. Return to the course to resume the lap.', 'Abgekürzt. Zurück auf die Strecke, um die Runde fortzusetzen.'), 4000);
      else if (e.type === 'impact') live.rumble(e.strength * 1.3, e.strength, 90 + e.strength * 220);
    }
    // gravel and kerbs through the light motor, a slide barely
    this.buzz = (this.buzz || 0) - dt;
    const rough = Math.max(car.offroad * Math.min(1, speed / 9) * 0.55, (car.slip - 0.35) * 0.35);
    if (rough > 0.06 && this.buzz <= 0) { this.buzz = 0.11; live.rumble(car.offroad * 0.12, rough, 130); }
  }

  // ---- messages
  sign(title, text = '', ms = 3200) { const s = this.dom.sign; s.firstElementChild.textContent = title; s.lastElementChild.textContent = text; s.hidden = false; this.signUntil = performance.now() + ms; }
  wrong() { this.say(tr('Wrong way: turn round', 'Falsche Richtung! Bitte wenden'), 1e6); this.dom.note.classList.add('stop'); }
  say(text, ms = 2200) { const n = this.dom.note; n.classList.remove('stop'); n.textContent = text; n.hidden = false; this.until = performance.now() + ms; }
  hush() { this.until = this.signUntil = 0; this.dom.note.hidden = this.dom.sign.hidden = this.dom.flip.hidden = this.dom.back.hidden = this.dom.bend.hidden = true; this.shown.bend = undefined; this.shown.flip = this.shown.back = undefined; }

  // ---- the lap from above, north up
  drawMap(course) {
    const p = {}, pts = []; let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
    for (let s = 0; s < course.length; s += 14) { course.at(s, p); pts.push([p.x, p.z]); x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); z0 = Math.min(z0, p.z); z1 = Math.max(z1, p.z); }
    const w = x1 - x0, d = z1 - z0; this.track = { x0, z0, w, d };
    const path = 'M' + pts.map(([x, z]) => `${((x - x0) / w * 1000).toFixed(0)} ${((z - z0) / w * 1000).toFixed(0)}`).join('L') + 'Z';
    course.at(0, p); const sx = (p.x - x0) / w * 1000, sz = (p.z - z0) / w * 1000;
    const start = `M${sx - -p.tz * 46} ${sz - p.tx * 46}L${sx + -p.tz * 46} ${sz + p.tx * 46}`;
    this.dom.map.style.aspectRatio = `${w} / ${d}`;
    this.dom.map.innerHTML = `<svg viewBox="-40 -40 1080 ${(d / w * 1000 + 80).toFixed(0)}"><path class="edge" d="${path}"/><path class="road" d="${path}"/><path class="start" d="${start}"/></svg><div></div>`;
    // Reading the viewport after moving the needles forces layout on every frame.
    // Only the width of the map's inner box matters, including when controls change.
    this.mapSize = new ResizeObserver(([entry]) => {
      this.mapW = Math.round(entry.contentRect.width);
      if (this.mapW && this.on) this.dots(this.game);
    });
    this.mapSize.observe(this.dom.map.lastElementChild);
    this.pins = []; this.bends = sharpBends(course);
    // height of the road round the lap, for the start menu
    const n = 170, y = []; for (let i = 0; i <= n; i++) y.push(course.at(i / n * course.length, p).y);
    const lo = Math.min(...y), hi = Math.max(...y);
    this.profile = { climb: hi - lo, length: course.length, line: y.map((v, i) => `${(i / n * 1000).toFixed(0)} ${(150 - (v - lo) / (hi - lo) * 140).toFixed(1)}`).join('L'), sections: course.sections };
  }
  dots(game) {
    const T = this.track, box = this.dom.map.lastElementChild, n = game.cars.length;
    while (this.pins.length < n) { const e = document.createElement('i'); box.prepend(e); this.pins.push({ e, x: -1, y: -1 }); }
    while (this.pins.length > n) this.pins.pop().e.remove();
    if (!this.mapW) return;
    const k = this.mapW / T.w;
    for (let i = 0; i < n; i++) {
      const q = game.cars[i].pose, P = this.pins[i], x = Math.round((q.x - T.x0) * k * 2) / 2, y = Math.round((q.z - T.z0) * k * 2) / 2;
      if (i === 0 && !P.me) { P.me = true; P.e.className = 'me'; }
      if (x !== P.x || y !== P.y) { P.x = x; P.y = y; P.e.style.transform = `translate(${x}px, ${y}px)`; }
    }
  }

  // ---- menus
  pause(on) {
    if (!this.on) return;
    if (on) { if (this.game?.phase === 'grid' || this.open) return; this.openMenu('pause'); }
    else if (this.open === 'pause') this.closeMenu();
  }

  openMenu(kind) {
    this.closeMenu(); this.open = kind; this.hush();
    const M = this.dom.menu; M.className = 'rm rm-' + kind; M.innerHTML = { start: () => this.startMenu(), pause: () => this.pauseMenu(), finish: () => this.finishMenu() }[kind](); M.hidden = false;
    this.el.dataset.menu = kind; document.body.classList.add('race-menu');
    this.syncRows(); this.device();
    M.querySelectorAll('[data-row]').forEach(r => r.addEventListener('click', e => { const b = e.target.closest('[data-val], [data-step]'); if (!b) return; if (b.dataset.step) this.shift(r, +b.dataset.step); else this.choose(r.dataset.row, b.dataset.val); }));
    live.menu = to => this.navigate(to);
    M.querySelector('.rm-go')?.focus({ preventScroll: true });
  }
  closeMenu() {
    if (!this.open) return;
    this.open = null; live.menu = null; this.dom.menu.hidden = true; this.dom.menu.innerHTML = ''; delete this.el.dataset.menu; document.body.classList.remove('race-menu');
    if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur?.();
  }

  startMenu() {
    const P = this.profile, L = P.length, km = (L / 1000).toFixed(1), climb = Math.round(P.climb);
    return `<section class="rm-panel" role="dialog" aria-modal="true" aria-labelledby="rm-title">
      <header><h2 id="rm-title" class="rm-sign"><span>${tr('Jochstrasse', 'Jochstraße')}</span><i aria-label="${tr('Federal road 308', 'Bundesstraße 308')}">308</i></h2>
        <p>${tr(`Each ${km} km lap climbs ${climb} m, crosses the gorge and descends through the forest to the village.`,
          `Pro Runde ${km.replace('.', ',')} km und ${climb} Höhenmeter über den Pass, durch die Schlucht und durch den Wald zurück ins Dorf.`)}</p></header>
      <figure class="rm-profile" aria-label="${tr('Height of the road round the lap', 'Höhenprofil der Strecke')}"><svg viewBox="0 0 1000 156" preserveAspectRatio="none"><path class="fill" d="M0 156L${P.line}L1000 156Z"/><path class="line" d="M${P.line}"/></svg>
        <figcaption>${P.sections.filter(s => s.to - s.from > 200).map(s => `<span${s.to - s.from < 500 ? ' class="left"' : ''} style="left:${(s.from / L * 100).toFixed(1)}%">${tr(s.name[0].toUpperCase() + s.name.slice(1), zonesDE[s.name])}</span>`).join('')}</figcaption></figure>
      <div class="rm-rows">
        ${this.row('laps', tr('Laps', 'Runden'), [[1, '1'], [2, '2'], [3, '3']])}
        ${this.row('rivals', tr('Opponents', 'Gegner'), [0, 1, 2, 3, 4, 5].map(n => [n, n || tr('None', 'Keine')]))}
        ${this.row('level', tr('Level', 'Stufe'), [['easy', tr('Easy', 'Leicht')], ['medium', tr('Medium', 'Mittel')], ['hard', tr('Hard', 'Schwer')]])}
        ${this.settings()}
      </div>
      <div class="rm-acts"><button type="button" class="rm-go" data-act="start">${tr('Start the race', 'Rennen starten')}</button><button type="button" data-act="quit">${tr('Back to the car', 'Zurück zum Auto')}</button></div>
      <p class="rm-turn">${tr('Turn the phone sideways to see more of the road.', 'Drehe das Handy quer, um mehr von der Straße zu sehen.')}</p>
      <p class="rm-hint"></p>
    </section>`;
  }
  replayButton() {
    return this.actions.available() ? `<button type="button" data-act="replay">${tr('Instant replay', 'Wiederholung')}</button>` : '';
  }

  openReplay(r) {
    const bar = this.bar = document.createElement('section'), A = this.actions;
    bar.className = 'rr'; bar.setAttribute('aria-label', tr('Instant replay', 'Wiederholung'));
    bar.innerHTML = `<div class="rr-time"><strong>REPLAY</strong>
      <input type="range" min="${r.from}" max="${r.end}" step="any" aria-label="${tr('Replay position', 'Position in der Wiederholung')}">
      <output></output></div>
      <div class="rr-row">
        <button type="button" aria-label="${tr('Rewind 5 seconds', '5 Sekunden zurück')}"><svg viewBox="0 0 32 24"><path d="M15 4l-9 8 9 8M26 4l-9 8 9 8"/></svg></button>
        <button type="button" class="rr-play">Pause</button>
        <button type="button" aria-label="${tr('Fast forward 5 seconds', '5 Sekunden vor')}"><svg viewBox="0 0 32 24"><path d="M6 4l9 8-9 8M17 4l9 8-9 8"/></svg></button>
        <button type="button" aria-label="${tr('Replay speed', 'Geschwindigkeit')}" title="${tr('Change playback speed', 'Geschwindigkeit ändern')}"></button>
        <button type="button" aria-label="${tr('Replay camera', 'Kamera')}" title="${tr('Change camera', 'Kamera wechseln')}"></button>
        <button type="button" class="rr-exit">${tr('Exit', 'Ende')}</button>
      </div>`;
    this.el.append(bar);
    document.body.classList.add('replaying');
    const slider = this.slider = bar.querySelector('input');
    this.counter = bar.querySelector('output');
    const [rewind, play, forward, rate, angle, exit] = bar.querySelectorAll('button');
    this.play = play; this.angle = angle; this.rate = rate;
    play.onclick = A.play; exit.onclick = A.exit;
    rewind.onclick = () => A.seek(r.time - 5);
    forward.onclick = () => A.seek(r.time + 5);
    rate.onclick = A.slow; angle.onclick = A.nextAngle;

    // Capture the finger even if it strays outside the track. Native range
    // input still handles keyboard and assistive technology adjustments.
    let pointer = null, resume = false;
    const drag = e => {
      if (e.pointerId !== pointer) return;
      const rect = slider.getBoundingClientRect();
      const f = Math.max(0, Math.min(1, (e.clientX - rect.left - 12) / (rect.width - 24)));
      A.seek(r.from + f * (r.end - r.from));
      this.progress(r);
    };
    slider.onpointerdown = e => {
      if (pointer !== null || e.button !== 0) return;
      e.preventDefault(); pointer = e.pointerId; slider.setPointerCapture(pointer);
      resume = !r.paused; r.scrubbing = r.paused = true;
      drag(e);
    };
    slider.onpointermove = drag;
    slider.onlostpointercapture = e => {
      if (e.pointerId !== pointer) return;
      pointer = null; r.scrubbing = false;
      r.paused = !resume || r.time >= r.end || document.hidden;
    };
    slider.oninput = () => { if (pointer === null) A.seek(+slider.value); };
    this.progress(r);
  }

  progress(r) {
    this.slider.value = r.time;
    const text = (r.time - r.end).toFixed(1) + ' s';
    if (this.counter.textContent !== text) this.counter.textContent = text;
    const label = r.paused ? tr('Play', 'Start') : 'Pause';
    if (this.play.textContent !== label) this.play.textContent = label;
    const speed = ({ 0.5: '½×', 0.25: '¼×', 0.125: '⅛×' })[r.rate] || r.rate + '×';
    if (this.rate.textContent !== speed) this.rate.textContent = speed;
  }

  replayAngle(view, orbit) {
    this.angle.textContent = viewName(view);
    this.surface?.remove();
    if (view === 'free') {
      const area = this.surface = document.createElement('div');
      area.className = 'rr-orbit';
      area.textContent = tr('Drag to orbit · Scroll or pinch to zoom', 'Ziehen zum Drehen · Mausrad oder zwei Finger zum Zoomen');
      this.bar.before(area);
      orbitControls(area, orbit);
    }
  }

  closeReplay() { this.surface?.remove(); this.surface = null; this.bar.remove(); document.body.classList.remove('replaying'); }

  pauseMenu() {
    return `<section class="rm-panel" role="dialog" aria-modal="true" aria-labelledby="rm-title">
      <header><h2 id="rm-title">${tr('Paused', 'Pause')}</h2></header>
      <div class="rm-acts"><button type="button" class="rm-go" data-act="resume">${tr('Resume', 'Weiter')}</button><button type="button" data-act="reset">${tr('Back to the road', 'Zurück zur Straße')}</button><button type="button" data-act="again">${tr('Restart the race', 'Neustart')}</button><button type="button" data-act="quit">${tr('Quit to the car', 'Zurück zum Auto')}</button>${this.replayButton()}</div>
      <div class="rm-rows">${this.settings()}
        ${this.row('motion', tr('Speed effects', 'Tempoeffekte'), [[true, tr('On', 'An')], [false, tr('Off', 'Aus')]])}
      </div>
      <p class="rm-hint"></p>
      <p class="rm-credit">${tr('Terrain and buildings by', 'Gelände und Gebäude von')} Bayerische Vermessungsverwaltung – www.geodaten.bayern.de, CC BY 4.0, ${tr('edited', 'bearbeitet')}</p>
    </section>`;
  }
  finishMenu() {
    const list = this.game.standings(), place = list.findIndex(r => r.player) + 1;
    return `<section class="rm-panel" role="dialog" aria-modal="true" aria-labelledby="rm-title">
      <header><h2 id="rm-title">${list.length > 1 ? (place === 1 ? tr('You won', 'Gewonnen') : tr(ORDINAL[place] + ' place', place + '. Platz')) : tr('Finished', 'Im Ziel')}</h2></header>
      <table><thead><tr><th scope="col"><span>${tr('Place', 'Platz')}</span></th><th scope="col">${tr('Driver', 'Fahrer')}</th><th scope="col">${tr('Time', 'Zeit')}</th><th scope="col">${tr('Best lap', 'Beste Runde')}</th></tr></thead><tbody>${this.table = this.resultRows()}</tbody></table>
      <div class="rm-acts"><button type="button" class="rm-go" data-act="again">${tr('Race again', 'Erneut fahren')}</button><button type="button" data-act="setup">${tr('Change the race', 'Rennen ändern')}</button><button type="button" data-act="quit">${tr('Back to the car', 'Zurück zum Auto')}</button>${this.replayButton()}</div>
    </section>`;
  }
  // the others are still coming in while the table is up
  results() { const rows = this.resultRows(); if (rows !== this.table) { this.table = rows; const b = this.dom.menu.querySelector('tbody'); if (b) b.innerHTML = rows; } }
  resultRows() {
    const list = this.game.standings(), first = list[0].time;
    return list.map((r, i) => `<tr${r.player ? ' class="me"' : ''}><td>${i + 1}</td><th scope="row">${r.player ? tr(r.name, 'Du') : r.name}</th><td>${!r.finished ? tr('still racing', 'unterwegs') : i ? '+' + (r.time - first).toFixed(2) + ' s' : clock(r.time)}</td><td>${r.best ? clock(r.best) : '–'}</td></tr>`).join('');
  }

  settings() {
    return `${this.stepper('view', tr('Camera', 'Kamera'), VIEWS.map(v => [v, viewName(v)]))}
      ${this.row('steering', tr('Steering', 'Lenkung'), [['slide', tr('Slide', 'Wischen')], ['buttons', tr('Buttons', 'Tasten')], ['tilt', tr('Tilt', 'Neigen')]], true)}
      ${this.row('auto', tr('Accelerator', 'Gas'), [[false, 'Pedal'], [true, tr('Automatic', 'Automatik')]], true)}
      ${this.actions.sound ? this.row('sound', tr('Sound', 'Ton'), [[true, tr('On', 'An')], [false, tr('Off', 'Aus')]]) : ''}`;
  }
  row(key, label, list, touch) {
    return `<div class="rm-row" data-row="${key}"${touch ? ' data-touch' : ''}><span id="rm-${key}">${label}</span><div class="rm-seg" role="radiogroup" aria-labelledby="rm-${key}">${list.map(([v, n]) => `<button type="button" role="radio" data-val="${v}">${n}</button>`).join('')}</div></div>`;
  }
  stepper(key, label, list) {
    (this.lists ||= {})[key] = list;
    return `<div class="rm-row" data-row="${key}"><span id="rm-${key}">${label}</span><div class="rm-step" role="group" aria-labelledby="rm-${key}"><button type="button" data-step="-1" tabindex="-1" aria-label="${tr('Previous', 'Zurück')}"><svg viewBox="0 0 24 24"><path d="M14.5 6 8.5 12l6 6"/></svg></button><output aria-live="polite"></output><button type="button" data-step="1" aria-label="${tr('Next', 'Weiter')}"><svg viewBox="0 0 24 24"><path d="M9.5 6l6 6-6 6"/></svg></button></div></div>`;
  }
  // The showroom button, M and this menu all control the same master.
  syncSound(on) {
    this.sound = on;
    this.dom.sound.setAttribute('aria-pressed', String(on));
    if (this.open) this.syncRows();
  }
  choice(key) { return key === 'sound' ? this.sound : options[key]; }
  syncRows() {
    for (const r of this.dom.menu.querySelectorAll('[data-row]')) {
      const key = r.dataset.row, v = String(this.choice(key));
      for (const b of r.querySelectorAll('[data-val]')) { const on = b.dataset.val === v; b.setAttribute('aria-checked', on); b.tabIndex = on ? 0 : -1; }
      const o = r.querySelector('output'); if (o) o.textContent = this.lists[key].find(([k]) => k === options[key])[1];
    }
  }
  choose(key, text) {
    const v = text === 'true' ? true : text === 'false' ? false : /^\d+$/.test(text) ? +text : text;
    if (key === 'sound') { this.actions.sound?.(v); return; }
    setOption(key, v);
    if (key === 'view') this.actions.view?.(v);
    if (key === 'steering' && v === 'tilt') live.tilt?.ask();
  }
  shift(row, d) {
    const key = row.dataset.row, buttons = [...row.querySelectorAll('[data-val]')];
    const all = buttons.length ? buttons.map(b => b.dataset.val) : this.lists[key].map(([k]) => String(k)), i = all.indexOf(String(this.choice(key)));
    const to = buttons.length ? Math.max(0, Math.min(all.length - 1, i + d)) : (i + d + all.length) % all.length;
    this.choose(key, all[to]); if (buttons.length) buttons[to].focus({ preventScroll: true });
  }

  // arrow keys and the gamepad: up and down between rows, left and right within one
  navigate(to) {
    const M = this.dom.menu, now = document.activeElement, row = now?.closest?.('.rm-row');
    if (to === 'back') { if (this.open === 'pause') this.act('resume'); else if (this.open === 'start') this.act('quit'); return; }
    if (to === 'ok') { (M.contains(now) ? now : M.querySelector('.rm-go'))?.click(); return; }
    if ((to === 'left' || to === 'right') && row) return this.shift(row, to === 'left' ? -1 : 1);
    const stops = [...M.querySelectorAll('.rm-row:not([hidden]), .rm-acts button')].map(e => e.matches('button') ? e : e.querySelector('[tabindex="0"], [data-step="1"]')).filter(Boolean);
    const at = stops.indexOf(row ? row.querySelector('[tabindex="0"], [data-step="1"]') : now), d = to === 'up' || to === 'left' ? -1 : 1;
    const next = stops[(at < 0 ? 0 : at + d + stops.length) % stops.length];
    next.focus({ preventScroll: true }); next.scrollIntoView({ block: 'nearest' });
  }
}
