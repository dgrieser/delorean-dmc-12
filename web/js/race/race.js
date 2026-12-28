// The race: puts the car on the course, runs the game, and takes over camera, light and input meanwhile.
// Parts: world (scenery), game (rules, physics, rivals), input, cams, hud, garage (looks of the cars).
import * as THREE from 'three';
import { World } from './world.js';
import { SUN, LIGHT, shadowRange } from './light.js';
import { RaceGame } from './game.js';
import { RaceInput } from './input.js';
import { Replay } from './replay.js';
import { RaceCams, VIEWS } from './cams.js';
import { RaceHud } from './hud.js';
import { Garage } from './garage.js';
import { traffic } from '../fetchbin.js';

const ANGLES = ['action', 'free', 'tv', ...VIEWS.filter(v => v !== 'tv')];
const RATES = [1, 0.5, 0.25, 0.125, 2, 8];
const PATIENCE = 60000, SILENT = new Error('The connection went silent'), wait = ms => new Promise(r => setTimeout(r, ms));      // without a sign of life, loading has failed

export class Race {
  // ctx: { renderer, scene, camera, pipeline, env, car, carRoot, sim, audio, lamps, rig, state, lite, canvas, leave }
  constructor(ctx) { this.ctx = ctx; this.active = false; this.world = null; this.paused = false; this.free = false; this.replay = new Replay(); }

  async enter(onProgress = () => {}) {
    if (this.active) return;
    const { env, scene, renderer, lite, camera } = this.ctx;
    if (!this.world) await this.load(onProgress);
    const sky = this.world.parts.sky, live = shadowRange(lite);
    env.enterCourse({ environment: sky.environment, background: sky.background, sun: sky.sun, dir: SUN, live });
    LIGHT.uLive.value = live; this.ctx.pipeline.sun = SUN;
    this.grade = { ...this.ctx.pipeline.grade }; Object.assign(this.ctx.pipeline.grade, sky.look?.grade);
    scene.add(this.world.group, this.garage.group);
    this.ctx.mirrors.onDraw = cam => {
      this.world.parts.terrain.mirror?.(cam);
      this.world.parts.forest.mirror?.(cam);
    };
    this.hud.syncSound(this.ctx.state.sound);
    this.lens = { near: camera.near, far: camera.far, zoom: camera.zoom, fov: camera.fov };
    this.stood = { position: camera.position.clone(), quaternion: camera.quaternion.clone() };
    this.ctx.sim.external = true;
    this.active = this.preparing = true; this.game.restart({ menu: true }); this.cams.cut(); this.input.enable(true); this.hud.show(true);
    document.body.classList.add('racing');
  }

  // Course and cars at the same time. Ends in an error, never in a display that stands still; what has
  // arrived by then is kept for the next try.
  async load(onProgress) {
    const { renderer, env, lite } = this.ctx, world = this.draft ||= new World({ renderer, env, lite });
    let seen = performance.now(), failed = false, timer;
    const cars = world.once('cars', async () => { const g = new Garage({ ...this.ctx, course: await world.road() }); await g.load(); return g; }, g => g.reflections.texture?.dispose());
    const all = Promise.all([cars, world.load(p => { seen = performance.now(); if (!failed) onProgress(p * 0.9); })]);
    const silence = new Promise((_, no) => { timer = setInterval(() => { if (performance.now() - Math.max(seen, traffic.at) > PATIENCE) no(SILENT); }, 2000); });
    try { [this.garage] = await Promise.race([all, silence]); } catch (e) {
      failed = true; all.catch(() => {}); if (e === SILENT) world.abandon();
      throw e;
    } finally { clearInterval(timer); }
    this.course = world.course;
    this.game = new RaceGame(this.course, { rivals: lite ? 3 : 5 });
    this.input = new RaceInput(this.ctx); this.cams = new RaceCams({ ...this.ctx, course: this.course });
    this.hud = new RaceHud({ start: o => { this.pause(false); this.game.restart(o); this.cams.cut(); }, restart: () => { this.pause(false); this.game.restart(); this.cams.cut(); },
      replay: () => this.openReplay(), available: () => this.replay.count >= 2 && this.game.round === this.replay.round,
      seek: t => this.seek(t), play: () => {
        if (this.replay.time >= this.replay.end) this.seek(this.replay.from);
        this.replay.paused = !this.replay.paused;
      },
      slow: () => this.slow(), nextAngle: () => this.nextAngle(), exit: () => this.closeReplay(),
      resume: () => this.pause(false), pause: () => this.pause(true), quit: () => this.ctx.leave(), reset: () => this.reset(), flip: () => this.flip(), sound: this.ctx.toggleSound,
      camera: () => { this.cams.next(); this.ctx.pipeline.cut(); }, view: v => { this.cams.set(v); this.ctx.pipeline.cut(); } });
    this.world = world; this.draft = null;
  }

  // Behind the loading display: compile every shader (side by side, where the browser can), then draw one
  // picture from the driver's seat and one from outside, so that neither the start nor the first change of
  // view stands still. From enter() until then `preparing` keeps the page from drawing. draw(inside) is the page's own.
  async warm(draw) {
    const { renderer, scene, camera, carRoot, env } = this.ctx, { cams, game } = this, rt = renderer.getRenderTarget(), view = cams.view;
    this.preparing = true;
    try {
      if (!this.active) return;                                      // left again in the meantime
      this.garage.enter();
      renderer.setRenderTarget(this.garage.buffer);                  // shaders differ for a picture in a buffer and for the screen
      const ready = renderer.extensions.has('KHR_parallel_shader_compile') ? renderer.compileAsync(scene, camera) : renderer.compile(scene, camera); renderer.setRenderTarget(rt);
      await Promise.race([ready, wait(15000)]);
      for (const inside of [true, false]) {
        if (!this.active) return;
        this.pose(); camera.far = 16000;
        cams.view = inside ? 'cockpit' : 'chase'; cams.cut(); cams.update(1 / 60, { car: game.player, root: carRoot, input: this.input.state, game: { phase: 'race', cars: game.cars, player: game.player } });
        env.focusSun(carRoot.position, camera); camera.updateMatrixWorld();
        const look = { camera, s: game.player.s, speed: 0, inside, view: cams.view, paused: true };
        this.world.update(look, 0); this.garage.update(game, look, 0);
        draw(inside); await wait(0);
      }
    } finally { renderer.setRenderTarget(rt); cams.view = view; cams.cut(); this.preparing = false; }
  }

  leave() {
    if (!this.active) return;
    const { env, scene, camera, carRoot } = this.ctx;
    if (this.replay.active) this.closeReplay();
    this.active = false; this.ctx.sim.external = false; this.pause(false); this.input.enable(false); this.hud.show(false); this.garage.leave();
    document.body.classList.remove('racing');
    this.ctx.mirrors.onDraw = null;
    scene.remove(this.world.group, this.garage.group); env.leaveCourse();
    carRoot.position.set(0, 0, 0); carRoot.quaternion.identity();
    this.ctx.pipeline.sun = null; Object.assign(this.ctx.pipeline.grade, this.grade);
    Object.assign(camera, this.lens); camera.position.copy(this.stood.position); camera.quaternion.copy(this.stood.quaternion); camera.updateProjectionMatrix();
  }

  cut() {
    this.cams.cut(); this.ctx.pipeline.cut(); this.garage.effects.clear();
  }

  openReplay() {
    const r = this.replay;
    if (r.active || !r.start(this.game)) return;
    this.back = { menu: this.hud.open, view: this.cams.view, paused: this.paused };
    this.hud.closeMenu(); this.paused = false; this.input.release();
    this.hud.openReplay(r); this.angle('action'); this.garage.effects.clear();
    this.input.playback = true;
  }

  angle(view) {
    this.cams.view = view; this.cams.cut(); this.ctx.pipeline.cut();
    this.hud.replayAngle(view, this.replay.game.orbit);
  }

  nextAngle() { this.angle(ANGLES[(ANGLES.indexOf(this.cams.view) + 1) % ANGLES.length]); }

  slow() {
    const r = this.replay;
    r.rate = RATES[(RATES.indexOf(r.rate) + 1) % RATES.length];
    this.hud.progress(r);
  }

  seek(time) { this.replay.seek(time); this.cut(); }

  closeReplay() {
    this.input.playback = this.replay.active = false; this.hud.closeReplay(); this.input.release();
    this.cams.view = this.back.view; this.cut();
    this.paused = this.back.paused;
    if (this.back.menu) this.hud.openMenu(this.back.menu);
  }

  pause(on) {
    if (this.replay.active) { this.replay.paused = on; return; }
    this.paused = on; this.hud?.pause(on); }
  reset() { this.game.resetPlayer(); this.cut(); }
  flip() { if (!this.paused && !this.replay.active && this.game.flipPlayer()) this.cut(); }

  // jump to a place on the lap (development and tests)
  place(s, lateral = 0) { if (this.game.phase === 'grid') this.game.phase = 'race'; this.game.player.reset(s, lateral); this.cams.cut(); this.step(1 / 60); this.ctx.pipeline.cut(); }

  pose(player = this.game.player) {
    const q = player.pose, root = this.ctx.carRoot;
    root.position.set(q.x, q.y, q.z); root.rotation.set(q.roll, q.yaw, q.pitch, 'YZX');
  }

  // seen: this step will be drawn. A slow device takes several steps a picture; the scenery needs only the last.
  step(dt, seen = true) {
    const { sim, carRoot, camera, env } = this.ctx, input = this.input.read(dt), r = this.replay;
    let game = this.game;
    if (!this.active) return;                                          // a gamepad's button in the menu has ended the race
    if (r.active && input.away) r.paused = true;
    const exiting = r.active && (input.pause || input.replay);
    if (exiting) this.closeReplay();
    else if (input.replay) this.openReplay();
    if (r.active) {
      if (input.play) this.hud.play.click();
      if (input.skip) this.seek(r.time + input.skip);
      if (input.slow) this.slow();
      if (input.camera) this.nextAngle();
      dt = r.paused || r.scrubbing ? 0 : dt * r.rate;
      game = r.advance(dt); this.hud.progress(r);
    } else if (!exiting) {
      if (input.away) this.pause(true); else if (input.pause) this.pause(!this.paused);
      if (input.camera) { this.cams.next(); this.ctx.pipeline.cut(); }
      if (input.reset) this.reset();
      else if (input.flip) this.flip();
      if (this.paused) game.events.length = 0;
      else { game.step(dt, input); r.record(game); }
    } else game.events.length = 0;
    const car = game.player;
    if (this.round !== game.round || game.events.some(e => e.type === 'reset')) { this.cut(); this.round = game.round; }
    this.pose(car);
    // the cabin, gauges and sound follow the game
    sim.speed = car.speed; sim.rpm = car.rpm; sim.gear = car.gear; sim.clutch = +car.shifting; sim.steer = -car.steer; sim.limiterCut = car.limiter; sim.throttle = car.throttle ?? input.throttle; sim.brake = car.brake ?? input.brake;
    if (!this.free) this.cams.update(dt, { car, root: carRoot, input, game });
    camera.far = 16000; camera.updateProjectionMatrix(); camera.updateMatrixWorld();
    const away = this.free ? null : this.cams.focus;                 // the menu's flight is far from the car
    env.focusSun(this.free || this.cams.view === 'tv' ? camera.position : away ? away.position : carRoot.position, camera);
    const view = { camera, game, motion: this.free ? 0 : this.cams.motion, s: away ? away.s : car.s, speed: car.speed, inside: this.cams.inside, free: this.free, view: this.cams.view, paused: this.paused || r.active && !dt };
    // Dispatch hits in the contact frame, before scenery streaming or
    // generating flight paths for the objects that were just struck.
    this.garage.sound?.update(game, view, dt, view.paused);
    this.due = (this.due || 0) + dt;
    if (seen) { this.world.update(view, this.due); this.due = 0; }
    if (r.active && r.restore && !r.scrubbing) {
      this.garage.effects.restore(r, view); r.restore = false;
      for (const c of game.cars) c.impact = 0;
    }
    this.garage.update(game, view, dt);
    if (!r.active) this.hud.update(game, view, dt);
  }
}
