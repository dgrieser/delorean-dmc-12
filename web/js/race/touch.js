import { tr, translate } from '../language.js';
// Touch controls of the race: steering on the left, pedals on the right, both read by where the thumbs
// are, not by where they first came down. Also lies over the 3D view so that no stray touch or drag
// reaches the garage's camera and cabin controls.
import { options, setOption, onOption, live, useDevice, pressed } from './options.js';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const curve = v => { const a = Math.max(0, Math.abs(v) - 0.03) / 0.97; return Math.sign(v) * (0.55 * a + 0.45 * a * a * a); };
const RAD = Math.PI / 180;
const TILT = 25;                                             // degrees the phone is turned for full lock

export class TouchControls {
  constructor() {
    this.on = false; this.pointers = new Map(); this.steer = 0; this.gas = false; this.brake = false; this.arrow = 0;
    this.centre = 0; this.shown = { x: 0, gas: false, brake: false, arrow: 0, active: false };
    this.tilt = { zero: null, angle: 0, value: 0, seen: 0, asked: false };
    const el = this.el = document.createElement('div');
    el.id = 'race-touch'; el.hidden = true;
    el.innerHTML = `
      <div class="rt-steer" aria-label="Steering" data-label-de="Lenkung">
        <div class="rt-track"><i class="rt-knob"></i></div>
        <div class="rt-arrows"><div class="rt-arrow" role="button" aria-label="Steer left" data-label-de="Links lenken"><svg viewBox="0 0 24 24"><path d="M15.5 4.5 8 12l7.5 7.5"/></svg></div><div class="rt-arrow" role="button" aria-label="Steer right" data-label-de="Rechts lenken"><svg viewBox="0 0 24 24"><path d="M8.5 4.5 16 12l-7.5 7.5"/></svg></div></div>
      </div>
      <div class="rt-pedals">
        <div class="rt-pedal rt-brake" role="button" aria-label="Brake" data-label-de="Bremse"><span data-de="Bremse">Brake</span></div>
        <div class="rt-pedal rt-gas" role="button" aria-label="Accelerate" data-label-de="Gas geben"><span>Gas</span></div>
      </div>`;
    document.body.append(el);
    const $ = s => el.querySelector(s);
    this.dom = { steer: $('.rt-steer'), track: $('.rt-track'), knob: $('.rt-knob'), arrows: [...el.querySelectorAll('.rt-arrow')], brake: $('.rt-brake'), gas: $('.rt-gas') };

    el.addEventListener('pointerdown', e => this.press(e));
    el.addEventListener('pointermove', e => { const p = this.pointers.get(e.pointerId); if (p) { e.preventDefault(); this.move(p, e.clientX, e.clientY); } });
    const up = e => { const p = this.pointers.get(e.pointerId); if (!p) return; this.pointers.delete(e.pointerId); this.lift(p); };
    for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) el.addEventListener(t, up);
    // the page must not scroll, zoom, select or open a menu under the thumbs
    const stop = e => { if (e.cancelable) e.preventDefault(); };
    for (const t of ['touchstart', 'touchmove', 'touchend', 'contextmenu', 'wheel', 'dblclick', 'selectstart']) el.addEventListener(t, stop, { passive: false });
    for (const t of ['gesturestart', 'gesturechange']) document.addEventListener(t, e => { if (this.on) e.preventDefault(); }, { passive: false });
    addEventListener('resize', () => { if (this.on) { this.release(); this.dress(); } });
    onOption(k => { if (k === 'steering' || k === 'auto') { this.release(); this.dress(); this.listen(); } });
    this.orient = e => this.lean(e);
    live.tilt = { ask: () => this.askTilt(), centre: () => { this.tilt.zero = null; } };
  }

  enable(on) { this.on = on; this.el.hidden = !on; this.release(); if (on) { translate(this.el); this.dress(); } this.listen(); }

  // The pads have no size while a menu hides them, so they are measured when they are next used.
  dress() { this.el.dataset.steering = options.steering; this.el.classList.toggle('rt-auto', options.auto); this.measured = false; }
  layout() {
    this.measured = true;
    this.w = innerWidth; this.h = innerHeight;
    this.reach = this.w > this.h ? clamp(this.w * 0.1, 56, 86) : clamp(this.w * 0.165, 52, 86);        // thumb travel to full lock
    const mid = e => { const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, left: r.left, right: r.right, w: r.width, h: r.height }; };
    this.home = mid(this.dom.track); this.split = (mid(this.dom.brake).right + mid(this.dom.gas).left) / 2;
    this.half = Math.max(1, (this.home.w - this.dom.knob.offsetWidth) / 2);
    this.between = (mid(this.dom.arrows[0]).right + mid(this.dom.arrows[1]).left) / 2;
  }

  release() {
    for (const id of this.pointers.keys()) if (this.el.hasPointerCapture?.(id)) this.el.releasePointerCapture(id);
    this.pointers.clear(); this.steer = this.arrow = 0; this.gas = this.brake = false; this.paint(true);
  }

  press(e) {
    if (e.pointerType === 'mouse' && live.device !== 'touch') return;
    e.preventDefault(); useDevice('touch');
    if (live.menu) return;
    if (!this.measured) this.layout();
    const x = e.clientX, y = e.clientY, p = { role: x < this.w / 2 ? 'steer' : 'pedal', gas: false, brake: false, arrow: 0 };
    if (y < this.h * (this.w > this.h ? 0.2 : 0.42)) return;                         // up there is the road, not a control
    if (p.role === 'steer') {
      if (options.steering === 'tilt') { this.tilt.zero = null; return; }
      if ([...this.pointers.values()].some(o => o.role === 'steer')) return;
      if (options.steering === 'slide') {
        this.centre = x;
        const pad = 10 + this.home.w / 2, dx = clamp(x, pad, Math.max(pad, this.w / 2 - 6)) - this.home.x, dy = clamp(y, 0, this.h - 34) - this.home.y;
        this.dom.track.style.transform = `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px)`;
      }
    }
    this.pointers.set(e.pointerId, p);
    try { this.el.setPointerCapture(e.pointerId); } catch { /* already lifted */ }
    this.move(p, x, y);
  }

  move(p, x) {
    if (p.role === 'pedal') {
      p.gas = !options.auto && x >= this.split; p.brake = !p.gas;
    } else if (options.steering === 'buttons') p.arrow = x < this.between ? -1 : 1;
    else {
      // past full lock the centre comes along, so that steering back works at once
      const d = x - this.centre, r = this.reach;
      if (Math.abs(d) > r) this.centre = x - Math.sign(d) * r;
      this.steer = clamp((x - this.centre) / r, -1, 1);
    }
    this.gather();
  }
  lift(p) { if (p.role === 'steer') { this.steer = 0; this.dom.track.style.transform = ''; } this.gather(); }
  gather() {
    this.gas = this.brake = false; this.arrow = 0; let active = false;
    for (const p of this.pointers.values()) { if (p.gas) this.gas = true; if (p.brake) this.brake = true; if (p.arrow) this.arrow = p.arrow; if (p.role === 'steer') active = true; }
    this.active = active; this.paint();
  }

  read(s, dt, menu) {
    if (menu) { s.steer = s.throttle = s.brake = 0; return; }
    if (!this.measured) this.layout();
    if (options.steering === 'tilt') {
      this.tiltCheck(dt);
      this.steer = this.tilt.value; s.steer = curve(this.steer); this.paint();
    } else if (options.steering === 'buttons') {
      this.steer = pressed(this.steer, this.arrow, dt); s.steer = this.steer;
    } else s.steer = curve(this.steer);
    s.brake = this.brake ? 1 : 0; s.throttle = this.brake ? 0 : this.gas || options.auto ? 1 : 0;
  }

  // only what has changed goes to the page
  paint(all) {
    const S = this.shown, D = this.dom, x = Math.round(this.steer * (this.half || 0) * 2) / 2;
    if (all || x !== S.x) { S.x = x; D.knob.style.transform = `translateX(${x}px)`; }
    if (all || this.gas !== S.gas) { S.gas = this.gas; D.gas.classList.toggle('on', this.gas); }
    if (all || this.brake !== S.brake) { S.brake = this.brake; D.brake.classList.toggle('on', this.brake); }
    if (all || this.arrow !== S.arrow) { S.arrow = this.arrow; D.arrows[0].classList.toggle('on', this.arrow < 0); D.arrows[1].classList.toggle('on', this.arrow > 0); }
    if (all) { this.active = false; D.track.style.transform = ''; }
    if (all || this.active !== S.active) { S.active = this.active; D.steer.classList.toggle('on', !!this.active); }
  }

  // ---- tilt. Works from the direction of gravity on the screen, so it is the same whether the phone is
  // held upright like a wheel or flat like a tray, and whichever way round the screen has turned.
  listen() {
    const want = this.on && options.steering === 'tilt';
    if (want === !!this.listening) return;
    this.listening = want; this.tilt.seen = 0; this.tilt.wait = 0; this.tilt.zero = null; this.tilt.value = 0;
    if (want) addEventListener('deviceorientation', this.orient); else removeEventListener('deviceorientation', this.orient);
  }
  async askTilt() {                                          // only allowed while a tap is being handled
    const D = window.DeviceOrientationEvent;
    if (!D?.requestPermission) return !!D;
    try { if (await D.requestPermission() === 'granted') return true; } catch { /* refused earlier, or no tap */ }
    this.noTilt(tr('The browser does not allow tilt steering. Steer with the slide pad.', 'Der Browser blockiert die Neigungssteuerung. Lenke durch Wischen.')); return false;
  }
  noTilt(why) { setOption('steering', 'slide'); live.say(why, 4500); }
  lean(e) {
    if (e.beta === null || e.gamma === null) return;
    const T = this.tilt, b = e.beta * RAD, g = e.gamma * RAD, t = (screen.orientation?.angle ?? window.orientation ?? 0) * RAD;
    const ux = -Math.cos(b) * Math.sin(g), uy = Math.sin(b);                         // up, in the phone's own axes
    const angle = Math.asin(clamp(-(ux * Math.cos(t) - uy * Math.sin(t)), -1, 1)) / RAD;
    T.seen++; T.angle = angle; if (T.zero === null) T.zero = clamp(angle, -20, 20);
    T.want = clamp((angle - T.zero) / TILT, -1, 1);
  }
  tiltCheck(dt) {
    const T = this.tilt;
    if (!T.seen) { T.wait = (T.wait || 0) + dt; if (T.wait > 1.5) { T.wait = -1e9; this.noTilt(tr('This device reports no tilt. Steer with the slide pad.', 'Keine Neigung erkannt. Lenke durch Wischen.')); } return; }
    T.value += ((T.want || 0) - T.value) * Math.min(1, dt * 14);
  }
}
