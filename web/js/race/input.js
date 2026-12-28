import { tr } from '../language.js';
// Race input: keyboard, gamepad and touch, whichever was used last. read() is called once per step.
import { options, live, useDevice, calm, pressed } from './options.js';
import { TouchControls } from './touch.js';

const KEYS = {
  ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right', ArrowUp: 'gas', KeyW: 'gas', ArrowDown: 'brake', KeyS: 'brake', Space: 'brake',
  KeyV: 'replay', KeyF: 'drift', KeyC: 'camera', KeyR: 'reset', KeyU: 'flip', KeyB: 'lookBack', KeyH: 'horn', KeyP: 'pause', Escape: 'pause',
};
const MENU = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down', Escape: 'back' };
// standard gamepad mapping
const PAD = { a: 0, b: 1, x: 2, y: 3, lb: 4, rb: 5, lt: 6, rt: 7, view: 8, menu: 9, stick: 10, up: 12, down: 13, left: 14, right: 15 };
const DEAD = 0.09;

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const toward = (v, to, step) => v < to ? Math.min(to, v + step) : Math.max(to, v - step);

export class RaceInput {
  constructor() {
    this.on = false; this.held = {}; this.hits = new Set();
    this.state = { steer: 0, throttle: 0, brake: 0, horn: false, lookBack: false, camera: false, reset: false, flip: false, pause: false };
    this.key = { steer: 0, gas: 0, brake: 0 };
    this.pad = { index: -1, was: new Float32Array(32), rest: new Float32Array(32), now: new Float32Array(32), n: 0, polled: 0, repeat: 0, dir: '', steer: 0, used: false, fresh: true };
    this.touch = new TouchControls(this);
    live.rumble = (strong, weak, ms) => this.rumble(strong, weak, ms);

    addEventListener('keydown', e => {
      if (!this.on || e.ctrlKey || e.metaKey || e.altKey) return;
      if (live.menu) {                                       // Enter, Space and Tab do what they always do on a page
        const to = MENU[e.code]; if (!to) return;
        e.preventDefault(); useDevice('keys'); if (to !== 'back' || !e.repeat) live.menu(to); return;
      }
      if (e.target.closest?.('.rr') && !['Escape', 'KeyV', 'KeyC'].includes(e.code)) return;
      const k = KEYS[e.code]; if (!k) return;
      e.preventDefault(); useDevice('keys');
      if (!e.repeat) this.hits.add(k);
      this.held[e.code] = true;
    });
    addEventListener('keyup', e => { this.held[e.code] = false; });
    // another window or app in front: let go of everything, and wait
    const away = () => { if (!this.on) return; this.release(); this.hits.add('pause!'); };
    addEventListener('blur', away);
    document.addEventListener('visibilitychange', () => { if (document.hidden) away(); });
    addEventListener('gamepadconnected', e => { if (this.on) live.say(tr('Gamepad connected', 'Gamepad verbunden')); this.pad.index = e.gamepad.index; this.pad.fresh = true; });
    addEventListener('gamepaddisconnected', e => {
      if (e.gamepad.index !== this.pad.index) return;
      this.pad.index = -1; this.pad.now.fill(0); this.pad.was.fill(0);
      if (!this.on || live.device !== 'pad') return;
      away(); live.say(tr('Gamepad disconnected', 'Gamepad getrennt'));
      useDevice(navigator.maxTouchPoints ? 'touch' : 'keys');
    });
  }

  enable(on) { this.on = on; this.release(); this.hits.clear(); this.touch.enable(on); }
  release() { this.held = {}; this.key.steer = this.key.gas = this.key.brake = 0; this.touch.release(); }
  down(name) { for (const code in this.held) if (this.held[code] && KEYS[code] === name) return true; return false; }

  // Actions (camera, reset, pause) are true once per press.
  read(dt = 1 / 60) {
    const s = this.state, K = this.key;
    this.poll();
    const menu = !!live.menu;
    const want = menu ? 0 : (this.down('right') ? 1 : 0) - (this.down('left') ? 1 : 0);
    K.steer = pressed(K.steer, want, dt);
    K.gas = toward(K.gas, !menu && this.down('gas') ? 1 : 0, dt * 9); K.brake = toward(K.brake, !menu && this.down('brake') ? 1 : 0, dt * 9);
    s.drift = !menu && (this.down('drift') || live.device === 'touch' && this.touch.gas && this.touch.brake);
    s.replay = this.hit('replay') && !menu;
    s.steer = K.steer; s.throttle = K.gas; s.brake = K.brake; s.horn = !menu && this.down('horn'); s.lookBack = !menu && this.down('lookBack');
    if (live.device === 'pad' && this.pad.index >= 0) this.readPad(s, dt, menu);
    if (live.device === 'touch') this.touch.read(s, dt, menu);
    s.camera = this.hit('camera') && !menu; s.reset = this.hit('reset') && !menu; s.flip = this.hit('flip') && !menu;
    s.away = this.hit('pause!') && !menu; s.pause = this.hit('pause') && !menu;
    s.play = this.hit('play'); s.skip = (+this.hit('forward') - this.hit('back')) * 2; s.slow = this.hit('slow');
    return s;
  }
  hit(name) { return this.hits.delete(name); }

  // ---- gamepad
  poll() {
    const now = performance.now(), P = this.pad;
    if (now - P.polled < 3) return;                          // several steps in one frame see the same pad
    P.polled = now;
    let g = null;
    try {
      const list = navigator.getGamepads?.() || [];
      g = P.index >= 0 ? list[P.index] : null;
      if (!g) for (const x of list) if (x && x.connected) { g = x; P.index = x.index; P.fresh = true; break; }
      // a second pad takes over with a press of any button
      for (const x of list) if (x && x !== g && x.buttons.some(b => b.pressed)) { g = x; P.index = x.index; P.fresh = true; break; }
    } catch { return; }                                      // blocked in this frame by a permissions policy
    if (!g) { P.index = -1; return; }
    P.was.set(P.now); P.n = Math.min(24, g.buttons.length);
    for (let i = 0; i < P.n; i++) P.now[i] = g.buttons[i].value || (g.buttons[i].pressed ? 1 : 0);
    P.now[24] = g.axes[0] || 0; P.now[25] = g.axes[1] || 0;
    if (P.fresh) { P.fresh = false; P.was.set(P.now); P.rest.set(P.now); }
    if (!this.on) return;
    // It takes over when something moves clearly from where it stood while another device was in use, so a
    // trigger that rests half pressed or a stick that leans never steals the car.
    if (live.device !== 'pad') {
      if (P.used) { P.used = false; P.rest.set(P.now); }
      for (let i = 0; i < 26; i++) if (Math.abs(P.now[i] - P.rest[i]) > 0.3) { useDevice('pad'); break; }
    }
    P.used = live.device === 'pad';
    if (live.menu) this.padMenu(now); else {
      if (this.press(PAD.y)) this.hits.add('camera');
      if (this.playback) {
        for (const [k, key] of [[PAD.a, 'play'], [PAD.x, 'slow'], [PAD.b, 'pause'], [PAD.left, 'back'], [PAD.right, 'forward']])
          if (this.press(k)) this.hits.add(key);
      } else if (this.press(PAD.view)) this.hits.add('reset');
      else if (this.press(PAD.up)) this.hits.add('flip');
      if (this.press(PAD.menu)) this.hits.add('pause');
    }
  }
  press(i) { return this.pad.now[i] > 0.5 && this.pad.was[i] <= 0.5; }

  readPad(s, dt, menu) {
    const N = this.pad.now;
    if (menu) { s.steer = s.throttle = s.brake = 0; s.horn = s.lookBack = false; return; }
    const x = N[24], a = Math.max(0, (Math.abs(x) - DEAD) / (0.97 - DEAD)), v = Math.min(1, a);
    // fine around the middle, all of it at the edge
    const d = (N[PAD.right] > 0.5 ? 1 : 0) - (N[PAD.left] > 0.5 ? 1 : 0);
    this.pad.steer = pressed(this.pad.steer, d, dt);
    s.steer = v > 0 ? Math.sign(x) * (0.42 * v + 0.58 * v * v * v) : this.pad.steer;
    const pull = t => clamp((t - 0.04) / 0.92, 0, 1);
    s.throttle = Math.max(pull(N[PAD.rt]), N[PAD.a] > 0.5 ? 1 : 0);
    s.drift = N[PAD.x] > 0.5;
    s.brake = Math.max(pull(N[PAD.lt]), N[PAD.b] > 0.5 || s.drift ? 1 : 0);
    s.horn = N[PAD.stick] > 0.5 || N[PAD.rb] > 0.5; s.lookBack = N[PAD.lb] > 0.5;
  }

  padMenu(now) {
    const P = this.pad, N = P.now;
    if (live.device === 'pad') {
      const dir = N[PAD.up] > 0.5 || N[25] < -0.6 ? 'up' : N[PAD.down] > 0.5 || N[25] > 0.6 ? 'down' : N[PAD.left] > 0.5 || N[24] < -0.6 ? 'left' : N[PAD.right] > 0.5 || N[24] > 0.6 ? 'right' : '';
      if (dir !== P.dir) { P.dir = dir; P.repeat = now + 420; if (dir) live.menu(dir); }
      else if (dir && now > P.repeat) { P.repeat = now + 130; live.menu(dir); }
    }
    if (live.menu && this.press(PAD.a)) live.menu('ok');
    else if (live.menu && (this.press(PAD.b) || this.press(PAD.menu))) live.menu('back');
  }

  // strong: the heavy motor (impacts), weak: the light one (kerbs, gravel), 0..1
  rumble(strong, weak, ms) {
    if (live.device === 'pad' && this.pad.index >= 0) {
      const g = navigator.getGamepads?.()[this.pad.index], v = g?.vibrationActuator;
      v?.playEffect?.('dual-rumble', { startDelay: 0, duration: ms, strongMagnitude: clamp(strong, 0, 1), weakMagnitude: clamp(weak, 0, 1) }).catch(() => {});
    } else if (live.device === 'touch' && strong > 0.25 && !calm.matches) navigator.vibrate?.(Math.round(Math.min(120, ms * strong)));
  }
}
