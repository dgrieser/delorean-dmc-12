// Things a car can hit. Every solid is a post or a wall: a line on the ground with a radius.
// Written by the scenery tools (tools/course: village, roadside, trunks), metres, world x and z. Either one
// list, or an object with lists of any names; an entry is
//   [x, z, radius]                        a post, a trunk
//   [x0, z0, x1, z1, half thickness]      a wall, a guard rail
//   [[x, z], [x, z], ...]                 the closed outline of a house
//   or an object with the same: { x, z, r }, { x0, z0, x1, z1, r }, { a, b, r }, { points, r, open },
//   or a wall along the road: { s0, s1, side -1 | 1, lateral  metres from the centre line to its face, height }

import { VERGE } from './course.js';

const CELL = 16, key = (i, j) => (i + 2048) * 4096 + j + 2048;
export const SOLID_FILES = ['village/solids.json', 'roadside/solids.json', 'trunks.json'];

// The packed roadside segments omit their labels. Their half-widths are distinct
// in tools/course/roadside.py (rails, straw, wooden fences and stacked timber).
const SEGMENTS = { 0.08: 'metal', 0.24: 'straw', 0.06: 'wood', 0.95: 'wood', 0.1: 'wood' };
// village_street.py: divide() gives each type of garden boundary a fixed height.
const GARDEN = { 1: 'wood', 0.95: 'wood', 1.15: 'metal', 1.3: 'hedge', 0.8: 'stone' };
function materialOf(e, list, source, course, stones) {
  if (e.material) return e.material;
  if (e.kind) {
    if (['rail', 'flagpole', 'sign', 'iron'].includes(e.kind)) return 'metal';
    if (['fence', 'logs', 'barrier', 'cross', 'gantry', 'pole', 'board', 'picket'].includes(e.kind)) return 'wood';
    if (e.kind === 'hedge') return 'hedge';
    if (['hay', 'straw'].includes(e.kind)) return 'straw';
  }
  if (source === 'trunks.json') return 'wood';
  if (list === 'segments') return SEGMENTS[e[4]] || 'stone';
  if (list === 'circles') {
    const radius = e[2];
    if (radius === 0.7) return 'straw';
    if (radius === 0.6 || radius === 0.15) return 'wood';
    if (radius < 0.14) return 'metal';
    // Wooden utility poles, starting masts and stone distance markers share
    // a radius. The markers also have a labelled entry along the centre line.
    if (radius === 0.14 && course) {
      const { s, lateral } = course.locate(e[0], e[1]);
      return stones.some(p => Math.abs(s - (p.s0 + p.s1) / 2) < 0.3 && Math.abs(lateral - p.side * p.lateral) < 0.12) ? 'stone' : 'wood';
    }
  }
  if (source === 'village/solids.json') {
    if (e.s0 !== undefined && course?.at(e.s0).zone === 3) return GARDEN[e.height] || 'stone';
    if (e.length === 3 && typeof e[0] === 'number') return 'metal';
  }
  return 'stone';
}

export class Solids {
  constructor(course = null) { this.course = course; this.list = []; this.materials = []; this.bounds = []; this.cells = new Map();
    this.tiles = new Set(); this.visited = new Set();
    this.props = new Map(); this.removed = new Set(); this.flights = []; this.dents = []; this.clock = 0; }

  reset() {
    this.removed.clear(); this.flights.length = this.dents.length = 0; this.clock = 0;
  }

  // The scenery supplies the exact post centres, including the delineators
  // which were never present in the static collision file.
  addProps(props) {
    const stacks = new Map();
    for (const prop of props) {
      const { x, z, kind, bottom, top } = prop;
      const heavy = kind === 'hay' || kind === 'barrier';
      const material = kind === 'hay' || kind === 'bale' ? 'straw' : ['snowpole', 'post', 'barrier'].includes(kind) ? 'wood' : 'metal';
      const id = this.list.length / 5;
      if (kind === 'bale') {
        const dx = Math.cos(prop.a) * 0.25, dz = Math.sin(prop.a) * 0.25;
        this.add(x - dx, z - dz, x + dx, z + dz, 0.225, material, bottom, top);
        const key = x + ',' + z, other = stacks.get(key);
        if (other !== undefined) {
          const lower = this.props.get(other);
          if (lower.bottom < bottom) lower.above = id;
          else prop.above = other;
        }
        stacks.set(key, id);
      } else if (kind === 'barrier') {
        const dx = Math.sin(prop.a), dz = -Math.cos(prop.a);
        this.add(x - dx, z - dz, x + dx, z + dz, 0.1, material, bottom, top);
      } else this.add(x, z, x, z, heavy ? 0.65 : 0.08, material, bottom, top);
      this.props.set(id, prop);
    }
  }

  strike(id, car, lifted = false) {
    const prop = this.props.get(id), v = Math.hypot(car.vx, car.vz);
    const heavy = prop.kind === 'hay' || prop.kind === 'barrier';
    if (this.removed.has(id) || (!lifted && v < (heavy ? 3 : 1.4))) return false;
    this.removed.add(id);
    const nx = car.vx / v, nz = car.vz / v;
    const rx = prop.x - car._x, rz = prop.z - car._z, side = Math.sign(rz * nx - rx * nz) || 1;
    // A row of bales separates in flight. Deterministic variation keeps
    // the same throw when replaying a hit or restarting the race.
    const scatter = prop.kind === 'bale' ? Math.sin(id * 17.73) : 0;
    const spread = side * (0.31 + scatter * 0.17);
    const throwSpeed = Math.min(21, v * (heavy ? 0.48 : lifted ? 0.55 : 0.76)) * (1 + scatter * 0.15);
    this.flights.push({ prop, t: this.clock, vx: (nx - nz * spread) * throwSpeed,
      vz: (nz + nx * spread) * throwSpeed, vy: Math.min(lifted ? 10 : 8, (lifted ? 3 : 1) + v * (heavy ? 0.16 : 0.26) - scatter * 1.4), spin: side * (4 + throwSpeed * 0.64 + scatter * 3) });
    // Release the upper bale too, even if the bumper went below it.
    if (prop.above !== undefined) this.strike(prop.above, car, true);
    const kick = (heavy ? 86 : prop.kind === 'bale' ? 18 : 13) * throwSpeed;
    car.push(rx, rz, -nx * kick, -nz * kick);
    car._mark(rx, rz, -nx, -nz, Math.min(heavy ? 0.48 : 0.33, v / 55), 0, this.materials[id]);
    return true;
  }

  dent(x, z, nx, nz, force) {
    const prev = this.dents.at(-1);
    if (prev && Math.hypot(x - prev.x, z - prev.z) < 1.1) return;
    if (this.dents.length < 256) this.dents.push({ x, z, nx, nz, force, t: this.clock });
  }

  add(ax, az, bx, bz, r = 0.1, material = 'stone', base, top, rise = 0) {
    if (![ax, az, bx, bz, r].every(Number.isFinite)) return;
    const id = this.list.length / 5, pad = r + 2.6;           // a car's middle comes this close at most
    this.list.push(ax, az, bx, bz, r); this.materials.push(material);
    this.bounds.push(Number.isFinite(top) ? { base, top, rise } : null);
    const i0 = Math.floor((Math.min(ax, bx) - pad) / CELL), i1 = Math.floor((Math.max(ax, bx) + pad) / CELL);
    const j0 = Math.floor((Math.min(az, bz) - pad) / CELL), j1 = Math.floor((Math.max(az, bz) + pad) / CELL);
    const len = Math.hypot(bx - ax, bz - az), reach = pad + CELL * 0.71;
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      if (len > CELL) {                                        // long walls only fill the cells they pass
        const x = (i + 0.5) * CELL, z = (j + 0.5) * CELL, t = Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (z - az) * (bz - az)) / len ** 2));
        if (Math.hypot(ax + (bx - ax) * t - x, az + (bz - az) * t - z) > reach) continue;
      }
      const k = key(i, j); let c = this.cells.get(k);
      if (!c) this.cells.set(k, c = []);
      c.push(id);
    }
  }

  addJson(json, source = '') {
    // `items` describes the same things along the road once more, where there are lists in world metres
    const lists = Array.isArray(json) ? [['', json]] : Object.entries(json);
    const stones = json.items?.filter(p => p.kind === 'stone') || [];
    for (const [key, list] of lists) {
      if (!Array.isArray(list) || (key === 'items' && (json.segments || json.circles))) continue;
      for (const e of list) {
        if (source === 'trunks.json' && this.course) {
          // A tree growing below the viaduct must end at its crown. The
          // radius encodes its height (tools/course/trunks.py).
          const [x, z, r] = e, base = this.course.ground(x, z);
          this.add(x, z, x, z, r, 'wood', base - 0.3, base + (r - 0.06) / 0.011);
          continue;
        }
        if (source === 'roadside/solids.json') {
          if (this.course?.props && ((key === 'circles' && [0.05, 0.06, 0.7].includes(e[2])) ||
              (key === 'segments' && (e[4] === 0.1 || e[4] === 0.24)))) continue;
        }
        const material = materialOf(e, key, source, this.course, stones);
        if (source === 'village/solids.json' && e.s0 !== undefined) this.addAlong(e, material, true);
        else this.addEntry(e, material);
      }
    }
    return this;
  }

  addEntry(e, material) {
    if (e.s0 !== undefined) return this.addAlong(e, material);
    const xz = p => Array.isArray(p) ? p : [p.x, p.z];
    if (Array.isArray(e) && typeof e[0] === 'number') { if (e.length < 4) this.add(e[0], e[1], e[0], e[1], e[2], material); else this.add(e[0], e[1], e[2], e[3], e[4], material); return; }
    const p = Array.isArray(e) ? e : e.points || (e.a && e.b ? [e.a, e.b] : e.x0 !== undefined ? [[e.x0, e.z0], [e.x1, e.z1]] : [[e.x, e.z]]), q = p.map(xz), r = e.r ?? e.radius;
    if (q.length < 3) { this.add(...q[0], ...q.at(-1), r, material); return; }
    for (let i = e.open ? 1 : 0; i < q.length; i++) this.add(...q.at(i - 1), ...q[i], r, material);
  }

  addAlong({ s0, s1, side = 1, lateral, height = 1 }, material, scenery = false) {
    if (!this.course || height < 0.25) return;                 // a kerb is no obstacle
    // The exported lateral is the minimum over a whole run. Follow the
    // changing road width just like village_bridge.py and village_street.py.
    const zone = this.course.at(s0).zone, bridge = scenery && zone === 1;
    const offset = bridge ? VERGE : zone === 3 ? 1.55 : VERGE + 0.05;
    const n = Math.max(1, Math.round((s1 - s0) / (scenery ? 2 : 3))), p = {}; let x = 0, y = 0, z = 0;
    for (let i = 0; i <= n; i++) {
      this.course.at(s0 + (s1 - s0) * i / n, p);
      const l = side * (scenery ? p.half + offset : Math.abs(lateral)) + side * 0.1;
      const x1 = p.x - p.tz * l, z1 = p.z + p.tx * l;
      const y1 = scenery && zone === 3 ? this.course.ground(x1, z1) : p.y - p.bank * l;
      if (i) this.add(x, z, x1, z1, 0.1, bridge ? 'metal' : material, y - 0.15, y + height, y1 - y);
      x = x1; y = y1; z = z1;
    }
  }

  // The indices (into `list`, times 5) of what may touch a car at (x, z), or undefined.
  near(x, z) {
    const k = key(Math.floor(x / CELL), Math.floor(z / CELL));
    if (this.course?.trunks && !this.visited.has(k)) {
      this.visited.add(k);
      this.course.trunks(this, x, z);
    }
    return this.cells.get(k);
  }
}

// The live scenery supplies its own collision shapes even if a file is missing.
export async function loadSolids(course, base = 'assets/course/', files = SOLID_FILES) {
  const solids = new Solids(course);
  // The packed fallback is for tools without the renderer. Loading both
  // would fill gaps in the scenery and leave posts behind after impact.
  if (course.roadEdges) files = files.filter(f => f !== 'roadside/solids.json');
  if (course.trunks) files = files.filter(f => f !== 'trunks.json');
  const data = await Promise.all(files.map(f => fetch(base + f).then(r => r.ok && !/html/.test(r.headers.get('content-type') || '') ? r.json() : null).catch(() => null)));
  data.forEach((json, i) => { if (json) solids.addJson(json, files[i]); });
  if (course.houseWalls) for (const edge of course.houseWalls) solids.add(...edge);
  if (course.roadEdges) for (const edge of course.roadEdges) solids.add(...edge);
  if (course.props) solids.addProps(course.props);
  return solids;
}
