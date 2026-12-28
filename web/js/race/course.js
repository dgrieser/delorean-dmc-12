// The race course: one closed road on real terrain (tools/course). World: x east, y up, z south, metres.
// `s` runs along the centre line in driving direction, one lap long; `lateral` is metres to its right.
import { fetchBinary } from '../fetchbin.js';

const wrap = (v, n) => ((v % n) + n) % n;
const spline = (p0, p1, p2, p3, t) => p1 + 0.5 * t * (p2 - p0 + t * (2 * p0 - 5 * p1 + 4 * p2 - p3 + t * (3 * (p1 - p2) + p3 - p0)));
const slope = (p0, p1, p2, p3, t) => { const u = (p2 - p0) / 2, v = (p3 - p1) / 2; return u + (v - u) * t; };
export const ZONES = ['mountain', 'viaduct', 'forest', 'village'];
export const VERGE = 1.2;                         // level strip beside the asphalt (tools/course/terrain.py)

export class Course {
  static async load(base = 'assets/course/') {
    const json = f => fetch(base + f).then(r => { if (!r.ok) throw new Error(`${f}: ${r.status}`); return r.json(); });
    const [meta, line, grid, ground] = await Promise.all([json('line.json'), fetchBinary(base + 'line.bin'), json('ground.json'), Course.unpack(base + 'ground.gz')]);
    return new Course(meta, new Float32Array(line), grid, ground);
  }

  // A height grid packed by tools/course/terrain.py: second differences, low and high bytes apart, gzip.
  static async unpack(url, width) {
    const [z, w] = await Promise.all([fetchBinary(url).then(b => {
      const [g, z] = new Uint8Array(b, 0, 2);                              // some hosts unpack .gz files on the way
      return g === 0x1f && z === 0x8b ? new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer() : b;
    }),
      width || fetch(url.replace(/gz$/, 'json')).then(r => r.json()).then(g => g.nx)]);
    const b = new Uint8Array(z), n = b.length / 2, out = new Uint16Array(n);
    for (let k = 0, row = 0; k < n; row = 0) for (let i = 0; i < w; i++, k++) {
      const v = b[k] | b[k + n] << 8; row += (v >> 1) ^ -(v & 1);          // difference to the left, less that of the row above
      out[k] = k < w ? row : out[k - w] + row;
    }
    return out;
  }

  constructor(meta, line, grid, heights) {
    this.meta = meta; this.length = this.n = meta.length; this.line = line; this.stride = meta.fields.length;
    this.grid = grid; this.heights = heights;
    // sections of the lap, in order: { zone, name, from, to }
    this.sections = [];
    for (let i = 0; i < this.n; i++) {
      const z = this.line[i * this.stride + 6], last = this.sections.at(-1);
      if (last && last.zone === z) last.to = i + 1; else this.sections.push({ zone: z, name: ZONES[z], from: i, to: i + 1 });
    }
    // coarse index for locate() without a hint: centre-line metres by 32 m cell
    this.cells = new Map();
    this._l = {}; this._s = {}; this._nearby = [];
    for (let i = 0; i < this.n; i += 4) {
      const k = (Math.floor(line[i * this.stride] / 32) + 512) * 4096 + Math.floor(line[i * this.stride + 2] / 32) + 512;
      if (!this.cells.has(k)) this.cells.set(k, []);
      this.cells.get(k).push(i);
    }
  }

  // Centre line at s: position, unit tangent, curvature (+ = bends right), crossfall (+ = right side
  // lower), half width of the asphalt, zone.
  at(s, out = {}) {
    // written out in full: it is called hundreds of times a frame, and closures here made most of the garbage
    const n = this.n, k = this.stride, L = this.line, f = wrap(s, n), i = Math.floor(f) % n, t = f - Math.floor(f);
    const a = i * k, b = ((i + 1) % n) * k, z = ((i + n - 1) % n) * k, c = ((i + 2) % n) * k;
    // Catmull-Rom, so that the road has no corners at whole metres
    out.x = spline(L[z], L[a], L[b], L[c], t); out.y = spline(L[z + 1], L[a + 1], L[b + 1], L[c + 1], t); out.z = spline(L[z + 2], L[a + 2], L[b + 2], L[c + 2], t);
    const tx = slope(L[z], L[a], L[b], L[c], t), ty = slope(L[z + 1], L[a + 1], L[b + 1], L[c + 1], t), tz = slope(L[z + 2], L[a + 2], L[b + 2], L[c + 2], t), l = Math.sqrt(tx * tx + tz * tz) || 1;
    out.tx = tx / l; out.tz = tz / l; out.grade = ty / l;          // horizontal heading and rise per metre
    out.kappa = L[a + 3] + (L[b + 3] - L[a + 3]) * t; out.bank = L[a + 4] + (L[b + 4] - L[a + 4]) * t; out.half = L[a + 5] + (L[b + 5] - L[a + 5]) * t;
    out.zone = L[a + 6]; out.s = f;
    return out;
  }

  // A point beside the centre line: metres to the right, metres above the road surface.
  point(s, lateral, up, out) {
    const p = this.at(s, this._p || (this._p = {}));
    return out.set(p.x - p.tz * lateral, p.y - p.bank * lateral + up, p.z + p.tx * lateral);
  }

  // Nearest place on the centre line: { s, lateral, d }. `hint` (an s close by) makes it cheap and keeps
  // it on the right branch where hairpins run side by side.
  // Optionally keep the interpolated centre line for surface and vegetation queries.
  locate(x, z, hint, out = {}, line = this._l) {
    const L = this.line, k = this.stride, n = this.n;
    let best = Infinity, at = 0;
    if (hint !== undefined) {
      let j = wrap(Math.round(hint) - 14, n);
      for (let i = 0; i < 29; i++) {
        const u = L[j * k] - x, v = L[j * k + 2] - z, d = u * u + v * v;
        if (d < best) { best = d; at = j; }
        if (++j === n) j = 0;
      }
    } else {
      const visit = i => { const d = (L[i * k] - x) ** 2 + (L[i * k + 2] - z) ** 2; if (d < best) { best = d; at = i; } };
      // Hundreds of plants in one patch share a road search. Reuse its
      // candidate list, including both legs of a hairpin in the original order.
      const cell = (Math.floor(x / 32) + 512) * 4096 + Math.floor(z / 32) + 512;
      const nearby = this._nearby;
      if (cell !== this._cell) {
        this._cell = cell; nearby.length = 0;
        for (let r = 1; r <= 4 && !nearby.length; r++) for (let a = -r; a <= r; a++) for (let b = -r; b <= r; b++) {
          const points = this.cells.get(cell + a * 4096 + b);
          if (points) for (const i of points) nearby.push(i);
        }
      }
      for (let j = 0; j < nearby.length; j++) visit(nearby[j]);
      // Beyond the road corridor, an expanding grid search can take
      // hundreds of thousands of probes. Bound it by one coarse lap.
      if (best === Infinity) for (let i = 0; i < n; i += 4) visit(i);
      const c = at; for (let i = -4; i <= 4; i++) visit(wrap(c + i, n));
    }
    const p = this.at(at, line), dx = x - p.x, dz = z - p.z;
    const along = dx * p.tx + dz * p.tz;
    const ds = along / Math.max(0.3, 1 - p.kappa * (dz * p.tx - dx * p.tz));
    const q = this.at(at + Math.max(-2, Math.min(2, ds)), line);
    out.s = q.s; out.lateral = (z - q.z) * q.tx - (x - q.x) * q.tz; out.d = Math.sqrt((x - q.x) * (x - q.x) + (z - q.z) * (z - q.z));
    // Far from the hinted bend the tangent alone can put a car back on
    // imaginary asphalt. Keep the actual distance until we find a closer leg.
    if (out.d > 10) out.lateral = out.lateral < 0 ? -out.d : out.d;
    return out;
  }

  // Height of the land beside the road, exactly as it is drawn: every cell is two triangles, split from its
  // lower to its upper corner. Below the road it lies 5 cm deeper than the asphalt.
  ground(x, z) {
    let g = this.grid, H = this.heights, unit = 0.01;
    if (this.outer && (x < g.x0 || x > g.x0 + (g.nx - 1) * g.step || z < g.z0 || z > g.z0 + (g.nz - 1) * g.step)) {
      g = this.outer; H = g.d; unit = g.unit;
    }
    const u = Math.min(g.nx - 1.001, Math.max(0, (x - g.x0) / g.step)), v = Math.min(g.nz - 1.001, Math.max(0, (z - g.z0) / g.step));
    const i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j, k = j * g.nx + i, h = H[k], d = H[k + g.nx + 1] - h;
    return (h + (a > b ? (H[k + 1] - h) * (a - b) + d * b : (H[k + g.nx] - h) * (b - a) + d * a)) * unit + g.base;
  }

  // What a wheel stands on at (x, z): { y, kind: 'road' | 'verge' | 'ground', s, lateral }.
  surface(x, z, hint, out = {}) {
    const p = this._s, q = this.locate(x, z, hint, out, p), off = Math.abs(q.lateral) - p.half;
    out.paved = off <= VERGE && (p.zone === 1 || p.zone === 3);
    // The bridge's outer beam ends 52 cm beyond the pavement. Beyond
    // that edge the wheels have only the ground below the bridge.
    if (off < VERGE + (p.zone === 1 ? 0.52 : 2.5)) {
      const road = p.y - p.bank * q.lateral;
      if (off <= 0 || p.zone === 1) { out.y = road; out.kind = off <= 0 ? 'road' : 'verge'; return out; }
      // beside the asphalt: down onto the gravel, in the village up onto the kerb
      const land = p.zone === 3 && off <= VERGE ? road + 0.04 : this.ground(x, z);
      out.y = road + (land - road) * Math.min(1, off * 8); out.kind = 'verge'; return out;
    }
    out.y = this.ground(x, z); out.kind = 'ground';
    return out;
  }
}
