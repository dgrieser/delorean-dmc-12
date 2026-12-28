// Everything around the race car. Each part is a module with `build(ctx)`, which resolves to
// { group, update?(view, dt), dispose?() }. ctx: { renderer, course, env, lite, light, progress }.
import * as THREE from 'three';
import { Course } from './course.js';
import { LIGHT } from './light.js';
import * as sky from './sky.js';
import * as terrain from './terrain.js';
import * as forest from './forest.js';
import * as village from './village.js';
import * as meadows from './meadows.js';
import * as roadside from './roadside.js';

const PARTS = [['sky', 1, sky], ['terrain', 4, terrain], ['forest', 4, forest], ['meadows', 1, meadows], ['village', 3, village], ['roadside', 2, roadside]];      // name, share of the work, module

export class World {
  constructor(ctx) { this.ctx = ctx; this.group = new THREE.Group(); this.group.name = 'Course'; this.parts = {}; this.loads = {}; this.done = {}; }

  // Everything can be asked for again after an error: what is there or still on its way is kept, only the rest
  // starts anew. What has been given up (abandon) and comes in after all is handed to `drop`.
  once(name, start, drop) {
    if (this.loads[name]) return this.loads[name].promise;
    const job = this.loads[name] = { done: false }, current = () => this.loads[name] === job;
    return job.promise = start(current).then(v => { job.done = true; if (!current()) drop?.(v); return v; }, e => { if (current()) delete this.loads[name]; throw e; });
  }
  // The line is dead: forget all that has not arrived, or the next try would wait for it too.
  abandon() { for (const [name, job] of Object.entries(this.loads)) if (!job.done) { delete this.loads[name]; delete this.done[name]; job.promise.catch(() => {}); } }
  road() { return this.once('course', async current => { const c = await Course.load(); if (current()) this.course = this.ctx.course = c; return c; }); }

  async load(onProgress = () => {}) {
    const total = PARTS.reduce((a, p) => a + p[1], 0), done = this.done;
    const tell = this.tell = () => onProgress(PARTS.reduce((a, [n, w]) => a + (done[n] || 0) * w, 0) / total);
    const course = await this.road();
    await Promise.all(PARTS.map(([name, , { build }]) => this.once(name, async current => {
      const part = await build({ ...this.ctx, course, light: LIGHT, progress: p => { if (current()) { done[name] = p; this.tell(); } } });
      if (!current()) return part;
      part.group.name = name; this.parts[name] = part; this.group.add(part.group);
      done[name] = 1; this.tell(); return part;
    }, part => part.dispose?.())));
    tell();
    return this;
  }

  // view: { camera, s (place of the player's car on the lap), speed }
  update(view, dt) { for (const p of Object.values(this.parts)) p.update?.(view, dt); }
}
