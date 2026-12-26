"""Race versions of the car, derived from the packed car (web/assets/donor/{car,wheels}.*).

usage: python tools/model/race_car.py [--stats]        (numpy, pillow, trimesh, embreex, meshoptimizer)
       python tools/model/race_car.py --seat view.json     (view.json: tools/model/seat_view.mjs)
writes web/assets/course/car/race.{json,bin} in the container format of tools/pack.py; with --seat
web/assets/course/car/seat.{json,bin}: what is left of the show car for the view from the driver's seat

The full car has 800 000 triangles in 230 meshes; most of them are inside the doors, under the bonnet
or stitches on the seats. The race car keeps the donor's own outer skin untouched and throws away what
no camera on the road can see, then merges what is left by material. All meshes are in the body frame of
web/js/car.js (x forward, y up, z to the right, metres), doors shut.

  A   the player's car from outside
  B   the player's car on a phone, rivals close by
  C   rivals at some distance
  D   rivals far away
  X   shadow casters
"""
import gzip, json, os, sys
import numpy as np
import trimesh
from trimesh.ray.ray_pyembree import RayMeshIntersector
import ctypes
import meshoptimizer as mo
from meshoptimizer._loader import lib as mo_lib
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.join(HERE, '..', '..')
sys.path.insert(0, os.path.join(HERE, '..'))
from pack import Packer, delta_planes, delta_planes8, varint_indices, oct_encode, reorder  # noqa: E402

_u, _f, _b, _n = (ctypes.POINTER(ctypes.c_uint), ctypes.POINTER(ctypes.c_float), ctypes.POINTER(ctypes.c_ubyte), ctypes.c_size_t)
# the Python binding leaves this one undeclared
mo_lib.meshopt_simplifyWithAttributes.argtypes = [_u, _u, _n, _f, _n, _n, _f, _n, _f, _n, _b, _n, ctypes.c_float, ctypes.c_uint, _f]
mo_lib.meshopt_simplifyWithAttributes.restype = _n

DONOR = os.path.join(ROOT, 'web/assets/donor')
OUT = os.path.join(ROOT, 'web/assets/course/car')


# --- the packed container, read back ------------------------------------------------------------
def undelta(raw, off, n, k):
    lo = raw[off:off + n * k].reshape(k, n).astype(np.uint16)
    hi = raw[off + n * k:off + 2 * n * k].reshape(k, n).astype(np.uint16)
    z = (lo | (hi << 8)).astype(np.int32)
    return (np.cumsum((z >> 1) ^ -(z & 1), axis=1) & 0xffff).T


def indices(raw, off, nbytes, count):
    b = raw[off:off + nbytes].astype(np.int64)
    end = np.nonzero(b < 128)[0]
    start = np.concatenate([[0], end[:-1] + 1])
    v = np.zeros(len(end), np.int64)
    for k in range(int((end - start).max()) + 1):
        at = start + k
        ok = at <= end
        v[ok] |= (b[at[ok]] & 127) << (7 * k)
    out = np.empty(count, np.int64)
    top = 0
    for i, d in enumerate(v.tolist()):
        out[i] = top - d
        if d == 0:
            top += 1
    return out


def quat(q):
    x, y, z, w = q
    return np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
                     [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
                     [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]])


def read(base):
    head = json.load(open(base + '.json'))
    raw = np.frombuffer(gzip.decompress(open(base + '.bin', 'rb').read()), np.uint8)
    nodes, world = head['nodes'], {}

    def place(i):
        if i not in world:
            n = nodes[i]
            M = np.eye(4)
            M[:3, :3] = quat(n['r']) * np.array(n['s'])
            M[:3, 3] = n['t']
            world[i] = (place(n['parent']) if n['parent'] >= 0 else np.eye(4)) @ M
        return world[i]
    out = []
    for i, node in enumerate(nodes):
        M = place(i)
        for mi in node['meshes']:
            m = head['meshes'][mi]
            n, at = m['count'], m['attrs']
            P = at['position']
            lo, hi = np.array(P['min']), np.array(P['max'])
            p = lo + undelta(raw, P['offset'], n, 3) * (hi - lo) / 65535
            q = (undelta(raw, at['normal']['offset'], n, 2).astype(float) - 2048) / 2047
            z = 1 - np.abs(q).sum(1)
            f = z < 0
            x, y = q[:, 0].copy(), q[:, 1].copy()
            x[f], y[f] = (1 - np.abs(q[f, 1])) * np.sign(q[f, 0] + 1e-30), (1 - np.abs(q[f, 0])) * np.sign(q[f, 1] + 1e-30)
            N = np.stack([x, y, z], 1)
            uv = np.zeros((n, 2))
            if 'uv' in at:
                U = at['uv']
                lo, hi = np.array(U['min']), np.array(U['max'])
                uv = lo + undelta(raw, U['offset'], n, 2) * (hi - lo) / 65535
            ao = np.ones(n)
            if 'ao' in at:
                z8 = raw[at['ao']['offset']:at['ao']['offset'] + n].astype(np.int32)
                ao = (np.cumsum((z8 >> 1) ^ -(z8 & 1)) & 255) / 255
            tri = indices(raw, m['index']['offset'], m['index']['bytes'], m['index']['count']).reshape(-1, 3)
            path, k = [], i
            while k >= 0:
                path.append(nodes[k]['name'])
                k = nodes[k]['parent']
            R = M[:3, :3]
            N = N @ np.linalg.inv(R)
            N /= np.linalg.norm(N, axis=1, keepdims=True) + 1e-12
            out.append(dict(name=m['name'], mat=m['material'], path=path, p=p @ R.T + M[:3, 3], n=N, uv=uv, ao=ao, tri=tri))
    return out, {n['name']: place(i) for i, n in enumerate(nodes)}


# --- what the road can see ----------------------------------------------------------------------
class Rays:
    """Any-hit queries against the closed car (glass left out)."""

    def __init__(self, soup):
        from embreex import rtcore_scene
        from embreex.mesh_construction import TriangleMesh
        self.scene = rtcore_scene.EmbreeScene()
        self.mesh = TriangleMesh(self.scene, soup.astype(np.float32))

    def free(self, o, d):
        return self.scene.run(o.astype(np.float32), d.astype(np.float32), query='OCCLUDED') == -1


def sphere(n, low=-1.0):
    k = np.arange(n) + .5
    y = 1 - 2 * k / n
    a = np.pi * (1 + 5 ** .5) * k
    r = np.sqrt(1 - y * y)
    d = np.stack([r * np.cos(a), y, r * np.sin(a)], 1)
    return d[y > low]


def visible(m, rays, dirs, shots=32):
    """How many of the rays from each triangle into the open air get away."""
    t, nv = m['p'][m['tri']], m['n'][m['tri']].mean(1)
    seen = np.zeros(len(t))
    for s, w in enumerate([(1 / 3, 1 / 3, 1 / 3), (.8, .1, .1), (.1, .8, .1), (.1, .1, .8)]):
        o = (t * np.array(w)[None, :, None]).sum(1) + nv * 4e-4
        for j in range(shots):
            d = dirs[(np.arange(len(t)) * 7 + s * 53 + j * 23) % len(dirs)]
            ok = (d * nv).sum(1) > 0.03
            if ok.any():
                seen[ok] += rays.free(o[ok], d[ok])
    return seen


def around(m, seen):
    """A triangle next to a visible one counts as visible: rays are few, holes in the cabin show."""
    _, corner = np.unique(np.round(m['p'] / 1e-4), axis=0, return_inverse=True)
    corner = corner.reshape(-1)[m['tri']]
    lit = np.zeros(corner.max() + 1, bool)
    lit[corner[seen]] = True
    return lit[corner].any(1)


def daylight(p, n, rays, count=64):
    """Share of the sky a point inside the car sees through the glass, weighted by the cosine."""
    d0, out = sphere(count), np.zeros(len(p))
    for k in range(count):
        d = n + d0[k] * 0.999
        d /= np.linalg.norm(d, axis=1, keepdims=True)
        # the road and the hills are about a third as bright as the sky
        out += rays.free(p + n * 1e-3, d) * np.where(d[:, 1] > 0, 1.0, 0.35)
    return out / count


# --- surfaces -----------------------------------------------------------------------------------
CONF = json.load(open(os.path.join(DONOR, 'config.json')))['materials']
CONF = {k.replace('Donor_', '', 1): v for k, v in CONF.items()}
TRIM = {'leather': (.015, .015, .0155), 'carpet': (.52, .53, .56), 'piping': (.020, .021, .022)}      # donor.js, black trim
LENS = {'tl_tail': 0, 'tl_turn': 1, 'tl_rev': 2, 'turn_front': 3, 'marker_front': 4, 'marker_rear': 5, 'plate_lenses': 6}
BEAM = {'hl_bulb_Lo': 0, 'hl_bulb_Hi': 1}
OUTSIDE = ('donor_M_', 'aerial_', 'seal_', 'louvre_', 'rear_backing', 'rear_plate', 'chassis_', 'exhaust', 'drivetrain', 'zinc', 'heater_', 'marker_', 'tl_', 'hl_', 'turn_')
PLAIN, ACCENT, CABIN, PLATE = 0, 1, 2, 3
SKIP = ('gauge_legend', 'cabin_lens', 'courtesy', 'turn_front_bulb')
_pic = {}


def picture(name, div):
    if (name, div) not in _pic:
        im = Image.open(os.path.join(DONOR, name)).convert('RGBA')
        im = im.resize((max(1, im.width // div), max(1, im.height // div)), Image.BOX)
        a = np.asarray(im, float) / 255
        c = a[..., :3]
        lin = np.where(c <= .04045, c / 12.92, ((c + .055) / 1.055) ** 2.4)
        _pic[name, div] = lin
    return _pic[name, div]


def spec(m):
    return CONF.get(m['mat'].replace('Donor_', '', 1)) or CONF.get(m['mat']) or {}


def paint(m):
    """Colour, roughness and metalness of every vertex; small textures become vertex colours."""
    s, n = spec(m), len(m['p'])
    c = np.tile(np.array(TRIM.get(s.get('cabinTrim'), s.get('color', (.02, .02, .02))), float), (n, 1))
    if s.get('detail') == 'carpet':
        c *= .06
    if s.get('map'):
        div = 1 if 'Swatches' in s['map'] or 'Badge' in s['map'] else 4 if 'LBucket' in s['map'] else 16
        t = picture(s['map'], div)
        x = (np.floor(m['uv'][:, 0] * t.shape[1]).astype(int)) % t.shape[1]
        y = (np.floor(m['uv'][:, 1] * t.shape[0]).astype(int)) % t.shape[0]
        if 'rille' in s['map']:
            c = np.tile([.010, .010, .011], (n, 1))              # honeycomb far below a pixel
        else:
            c = c * t[y, x]
        if 'phong8SG' in m['mat']:
            c = np.repeat((c @ [.3, .59, .11])[:, None], 3, 1)   # NEUTRAL in materials.js
    r, k = np.full(n, s.get('roughness', .5)), np.full(n, float(s.get('metalness', 0)))
    if m['name'] == 'donor_M_LBucket_Max_Body':
        ring = (m['p'][:, 0] > 1.9) & (m['p'][:, 1] > .545)      # lamps.js: chromed retaining rings
        c[ring], r[ring], k[ring] = (.33, .33, .32), .14, 1
    if s.get('kind') == 'mirror':
        r[:] = .06
    return np.clip(c, 0, 1), r, k


def merge(parts):
    keys = [k for k in parts[0] if k not in ('tri', 'name', 'mat', 'path', 'fine')]
    base = np.cumsum([0] + [len(p['p']) for p in parts[:-1]])
    out = {k: np.concatenate([p[k] for p in parts]) for k in keys}
    out['tri'] = np.concatenate([p['tri'] + b for p, b in zip(parts, base)])
    return out


def compact(m):
    used = np.unique(m['tri'])
    remap = np.full(len(m['p']), -1)
    remap[used] = np.arange(len(used))
    return {k: (remap[v] if k == 'tri' else v[used] if isinstance(v, np.ndarray) else v) for k, v in m.items()}


def weld(m, eps=2e-5):
    q = np.concatenate([np.round(m['p'] / eps), np.round(m['n'] * 100)] + [np.round(m[k].reshape(len(m['p']), -1) * 500) for k in ('uv', 'c', 'kind') if k in m], 1)
    _, first, inv = np.unique(q, axis=0, return_index=True, return_inverse=True)
    out = {k: (inv.reshape(-1)[v] if k == 'tri' else v[first] if isinstance(v, np.ndarray) else v) for k, v in m.items()}
    t = out['tri']
    out['tri'] = t[(t[:, 0] != t[:, 1]) & (t[:, 1] != t[:, 2]) & (t[:, 0] != t[:, 2])]
    return out


def soften(m, eps, split=0.0):
    """One vertex where several meet: hard edges and overlapping parts would pin the coarse levels.
    split: keep vertices apart whose normals point to different sides (cosine below it)."""
    q = np.round(m['p'] / eps)
    if split:
        q = np.concatenate([q, np.round(m['n'] * split)], 1)
    if 'kind' in m:
        q = np.concatenate([q, m['kind'][:, None]], 1)
    _, first, inv, count = np.unique(q, axis=0, return_index=True, return_inverse=True, return_counts=True)
    inv, out = inv.reshape(-1), {}
    for k, v in m.items():
        if k == 'tri':
            out[k] = inv[v]
        elif k == 'kind':
            out[k] = v[first]
        elif isinstance(v, np.ndarray):
            f = v.reshape(len(v), -1)
            out[k] = np.stack([np.bincount(inv, f[:, i]) / count for i in range(f.shape[1])], 1).reshape((-1,) + v.shape[1:])
    if 'n' in out:
        l = np.linalg.norm(out['n'], axis=1, keepdims=True)
        out['n'] = np.where(l > .2, out['n'] / np.maximum(l, 1e-6), m['n'][first])
    t = out['tri']
    out['tri'] = np.unique(np.sort(t[(t[:, 0] != t[:, 1]) & (t[:, 1] != t[:, 2]) & (t[:, 0] != t[:, 2])], 1), axis=0) if 'n' not in out else \
        t[(t[:, 0] != t[:, 1]) & (t[:, 1] != t[:, 2]) & (t[:, 0] != t[:, 2])]
    return out


def simplify(m, err, bend, colour=0.0, prune=True, floor=0):
    """Fewer triangles with at most `err` metres of deviation; `bend`: how far a normal may turn for that."""
    if len(m['tri']) < 8 or err <= 0:
        return m
    m = compact(m)
    P = np.ascontiguousarray(m['p'], np.float32)
    size = float((P.max(0) - P.min(0)).max())
    at, w = [m['n']], [err / size / bend] * 3
    if colour and 'c' in m:
        at.append(np.sqrt(m['c']))
        w += [err / size / colour] * 3
    A = np.ascontiguousarray(np.concatenate(at, 1), np.float32)
    idx = np.ascontiguousarray(m['tri'].ravel(), np.uint32)
    dst = np.zeros_like(idx)
    n = mo.simplify_with_attributes(dst, idx, P, A, np.array(w, np.float32), target_index_count=int(floor) * 3, target_error=err,
                                    options=mo.SIMPLIFY_ERROR_ABSOLUTE | (mo.SIMPLIFY_PRUNE if prune else 0))
    return compact({**m, 'tri': dst[:n].reshape(-1, 3).astype(np.int64)})


# --- wheels ---------------------------------------------------------------------------------------
ATLAS = 1024                                                     # web/js/race/garage.js draws the same layout
CELL = {'tyre': (0, 0, 512, 512), 'rim': (512, 0, 512, 512), 'badge': (0, 512, 256, 256), 'white': (264, 520, 8, 8), 'plate': (0, 768, 256, 128)}


def cell(name, uv):
    x, y, w, h = CELL[name]
    return (np.array([x, y]) + uv * np.array([w, h])) / ATLAS


def dull(m, kind=PLAIN):
    n = len(m['p'])
    return {**m, 'uv': np.tile(cell('white', np.array([[.5, .5]])), (n, 1)), 'kind': np.full(n, kind)}


def wheel(parts, axle, err, bend):
    out = []
    for m in parts:
        if not m['name'].endswith(axle) or m['name'].startswith('Caliper'):
            continue
        t = m['tri']
        shift = np.zeros_like(m['uv'])
        shift[t.ravel()] = np.repeat(np.floor(m['uv'][t].mean(1)), 3, 0)
        which = 'tyre' if m['name'].startswith('Tyre') else 'badge' if m['name'].startswith('RimBadge') else 'rim'
        c, r, k = {'tyre': ((.7, .7, .7), .85, 0), 'rim': ((.56, .57, .58), .36, .9), 'badge': ((1, 1, 1), .55, 0)}[which]
        n = len(m['p'])
        # the back of the rim stands in the arch
        ct = m['p'][t].mean(1)
        nt = m['n'][t].mean(1)
        keep = ~((nt[:, 2] > .5) & (np.hypot(ct[:, 0], ct[:, 1]) < .22))
        g = {'p': m['p'], 'n': m['n'], 'uv': cell(which, m['uv'] - shift), 'c': np.tile(c, (n, 1)), 'r': np.full(n, r), 'k': np.full(n, k),
             'ao': np.clip(.25 + .75 * np.exp((m['p'][:, 2].min() - m['p'][:, 2]) / .09), 0, 1) if which == 'rim' else np.ones(n),
             'kind': np.full(n, PLAIN), 'tri': t[keep]}
        out.append(simplify(g, err * (1 if which == 'tyre' else .8), bend))
    return merge(out)


def lathe(radius, width, side, at, segs, rings):
    """A wheel at speed: a body of revolution. rings: (r / radius, depth, tone, roughness, metal)"""
    p, n, c, r, k, tri = [], [], [], [], [], []
    for i, (q, z, tone, rough, metal) in enumerate(rings):
        a = np.arange(segs) / segs * 2 * np.pi
        p.append(np.stack([np.cos(a) * q * radius, np.sin(a) * q * radius, np.full(segs, side * (width / 2 - z))], 1))
        j, h = rings[max(0, i - 1)], rings[min(len(rings) - 1, i + 1)]
        dr, dz = (h[0] - j[0]) * radius, -(h[1] - j[1])
        nr, nz = -dz, dr
        flat = np.hypot(nr, nz) or 1
        nr, nz = nr / flat, nz / flat
        if nz < 0 and i < len(rings) - 2:
            nr, nz = -nr, -nz
        n.append(np.stack([np.cos(a) * nr, np.sin(a) * nr, np.full(segs, side * nz)], 1))
        c.append(np.full((segs, 3), tone)); r.append(np.full(segs, rough)); k.append(np.full(segs, metal))
        if i:
            b0, b1 = (i - 1) * segs, i * segs
            s = np.arange(segs); e = (s + 1) % segs
            quad = np.concatenate([np.stack([b0 + s, b1 + s, b1 + e], 1), np.stack([b0 + s, b1 + e, b0 + e], 1)])
            tri.append(quad if side > 0 else quad[:, ::-1])
    m = {'p': np.concatenate(p) + at, 'n': np.concatenate(n), 'c': np.concatenate(c), 'r': np.concatenate(r), 'k': np.concatenate(k), 'tri': np.concatenate(tri)}
    m['ao'] = np.ones(len(m['p']))
    return dull(m)


def rolling(world, segs, fine):
    out = []
    for key in ('FL', 'FR', 'RL', 'RR'):
        R, W = (.295, .19) if key[0] == 'F' else (.332, .235)
        rim = .66
        rings = [(0, .030, .16, .5, .3), (.16, .030, .16, .5, .3), (.20, .022, .30, .4, .9), (rim * .92, .030, .26, .42, .9), (rim, .004, .45, .3, .9), (rim * 1.03, .004, .016, .8, 0),
                 (.93, .004, .018, .85, 0), (1, .03, .016, .9, 0), (1, W - .02, .016, .9, 0)] if fine else \
            [(0, .02, .2, .45, .7), (rim, .01, .26, .4, .9), (rim * 1.04, .004, .016, .85, 0), (1, .02, .016, .9, 0), (1, W - .02, .016, .9, 0)]
        out.append(lathe(R, W, -1 if key[1] == 'L' else 1, world['WheelPos_' + key][:3, 3], segs, rings))
    return merge(out)


# --- output -----------------------------------------------------------------------------------------
class Pack:
    def __init__(self):
        self.P, self.meshes, self.nodes = Packer(), [], []

    def add(self, name, m, channels):
        t = m['tri']
        c = m['p'][t].mean(1)
        q = ((c - c.min(0)) / np.maximum(np.ptp(c, 0), 1e-9) * 1023).astype(np.uint64)

        def spread(v):
            v = (v | (v << np.uint64(16))) & np.uint64(0x30000FF)
            v = (v | (v << np.uint64(8))) & np.uint64(0x300F00F)
            v = (v | (v << np.uint64(4))) & np.uint64(0x30C30C3)
            return (v | (v << np.uint64(2))) & np.uint64(0x9249249)
        t = t[np.argsort(spread(q[:, 0]) | (spread(q[:, 1]) << np.uint64(1)) | (spread(q[:, 2]) << np.uint64(2)), kind='stable')]
        idx, perm = reorder(t.ravel(), len(m['p']))
        g = {k: v[perm] for k, v in m.items() if isinstance(v, np.ndarray) and k != 'tri'}
        ent = {'name': name, 'material': name, 'count': len(perm), 'attrs': {}}
        for key, src, planes in (('position', 'p', 'd16x3'), ('uv', 'uv', 'd16x2')):
            if src not in channels and src != 'p':
                continue
            lo, hi = g[src].min(0), g[src].max(0)
            v = np.round((g[src] - lo) / np.maximum(hi - lo, 1e-9) * 65535).astype(np.uint16)
            ent['attrs'][key] = {'offset': self.P.add(delta_planes(v)), 'type': planes, 'min': lo.tolist(), 'max': hi.tolist()}
        if 'n' in channels:
            o = np.round(oct_encode(g['n']).astype(float) / 32767 * 2047).astype(np.int32) + 2048
            ent['attrs']['normal'] = {'offset': self.P.add(delta_planes(o.astype(np.uint16))), 'type': 'doct12'}
        flat = {}
        if 'c' in channels:
            for i, k in enumerate('rgb'):
                flat['c' + k] = np.clip(g['c'][:, i], 0, 1) ** (1 / 2.2)       # dark trim needs the finer steps
        for k in ('r', 'k', 'ao'):
            if k in channels:
                flat[{'r': 'rough', 'k': 'metal'}.get(k, k)] = g[k]
        if 'kind' in channels:
            flat['kind'] = g['kind'] / 255
        for k, v in flat.items():
            ent['attrs'][k] = {'offset': self.P.add(delta_planes8(np.round(np.clip(v, 0, 1) * 255).astype(np.uint8))), 'type': 'du8'}
        vb = varint_indices(idx)
        ent['index'] = {'offset': self.P.add(vb), 'bytes': len(vb), 'count': len(idx), 'type': 'varint'}
        self.nodes.append({'name': name, 'parent': -1, 't': [0, 0, 0], 'r': [0, 0, 0, 1], 's': [1, 1, 1], 'meshes': [len(self.meshes)]})
        self.meshes.append(ent)
        return len(idx) // 3, len(perm)

    def save(self, base):
        os.makedirs(os.path.dirname(base), exist_ok=True)
        blob = gzip.compress(b''.join(self.P.parts), 9, mtime=0)
        open(base + '.bin', 'wb').write(blob)
        json.dump({'version': 1, 'nodes': self.nodes, 'meshes': self.meshes, 'materials': [], 'byteLength': self.P.size}, open(base + '.json', 'w'), separators=(',', ':'))
        return len(blob)


STEEL, PAINT, GLASS = ('n', 'ao'), ('n', 'uv', 'c', 'r', 'k', 'ao', 'kind'), ('n',)


def disc(m):
    """Screw heads and locks are painted on squares with a transparent surround: cut them round."""
    t = trimesh.Trimesh(m['p'], m['tri'], process=False)
    keep, extra, add = np.ones(len(m['tri']), bool), [], []
    V = {k: [m[k]] for k in ('p', 'n', 'uv', 'ao')}
    n = len(m['p'])
    for f in trimesh.graph.connected_components(t.face_adjacency, nodes=np.arange(len(m['tri'])), min_len=2):
        if len(f) != 2:
            continue
        v = np.unique(m['tri'][f])
        if len(v) != 4:
            continue
        keep[f] = False
        c = m['p'][v].mean(0)
        nn = m['n'][v].mean(0)
        nn /= np.linalg.norm(nn)
        a = np.cross(nn, [0, 1, 0] if abs(nn[1]) < .9 else [1, 0, 0])
        a /= np.linalg.norm(a)
        b = np.cross(nn, a)
        r = np.abs((m['p'][v] - c) @ a).max() * .96
        k = np.arange(10) / 10 * 2 * np.pi
        V['p'].append(np.concatenate([[c], c + r * (np.cos(k)[:, None] * a + np.sin(k)[:, None] * b)]))
        V['n'].append(np.tile(nn, (11, 1)))
        V['uv'].append(np.tile(m['uv'][v].mean(0), (11, 1)))
        V['ao'].append(np.full(11, m['ao'][v].mean()))
        i = np.arange(10)
        add.append(np.stack([np.full(10, n), n + 1 + i, n + 1 + (i + 1) % 10], 1))
        n += 11
    return {**m, **{k: np.concatenate(v) for k, v in V.items()}, 'tri': np.concatenate([m['tri'][keep]] + add)}


# --- the view from the driver's seat ------------------------------------------------------------------
MOVES = ('SteeringWheel', 'gear', 'handbrake', 'needle', 'pedal', 'visor', 'Switch', 'stalk')


def seat(view):
    """New index lists for the show car's own meshes: only triangles the driver can see, and fewer of them.
    The vertices stay where they are, so web/js/race/garage.js swaps an index and gets the other car."""
    view = json.load(open(view))
    seen = {m['key']: m for m in view['meshes']}
    car, _ = read(os.path.join(DONOR, 'car'))
    shown = [m for m in car if f"{m['name']}#0" in seen]
    solid = [m for m in shown if spec(m).get('kind') != 'glass' and not any(k in m['name'] for k in MOVES)]
    rays = Rays(np.concatenate([m['p'][m['tri']] for m in solid]))
    rng = np.random.default_rng(1)
    eyes = np.array(view['eye']) + rng.uniform(-1, 1, (40, 3)) * [.05, .03, .07]
    panes = [m for m in shown if spec(m).get('kind') == 'mirror']
    panes = np.concatenate([m['p'][rng.choice(len(m['p']), 14)] + m['n'][:1] * 2e-3 for m in panes])
    corners = np.array([(1 / 3, 1 / 3, 1 / 3), (.8, .1, .1), (.1, .8, .1), (.1, .1, .8)])
    data, meshes, total = b'', {}, [0, 0]
    for m in shown:
        w = seen[f"{m['name']}#0"]
        if w['seat'] < 150 and w['mirror'] < 60 or w['tris'] != len(m['tri']) or len(m['tri']) < 300:
            continue
        t, n = m['p'][m['tri']], m['n'][m['tri']].mean(1)
        both = bool(spec(m).get('trim'))
        turns = any(k in m['name'] for k in MOVES)
        ok = np.zeros(len(t), bool)
        for from_, use in ((eyes, w['seat'] >= 150), (panes, w['mirror'] >= 60)):
            for i, e in enumerate(from_ if use else ()):
                p = np.einsum('tcj,c->tj', t, corners[i % 4])
                d = e - p
                far = np.linalg.norm(d, axis=1, keepdims=True)
                d /= far
                facing = (d * n).sum(1)
                k = ~ok & ((facing > -.08) | both)
                if turns:
                    ok |= k
                    continue
                o = p + (n * np.sign(facing)[:, None] + d) * 4e-4
                if k.any():
                    free = rays.scene.run(o[k].astype(np.float32), d[k].astype(np.float32), dists=(far[k, 0] - 1e-3).astype(np.float32), query='OCCLUDED') == -1
                    ok[np.nonzero(k)[0][free]] = True
        ok = around(m, ok)
        fine = any(k in m['mat'] for k in ('Thread', 'Piping', 'HeaterTrace', 'SeatMark'))
        near = np.linalg.norm(t.mean(1) - eyes.mean(0), axis=1)
        out = []
        # what is further away from the eye may be coarser
        for lo, hi in ((0, .55), (.55, .95), (.95, 9)):
            part = ok & (near >= lo) & (near < hi)
            if not part.any():
                continue
            g = {'p': m['p'], 'n': m['n'], 'c': m['uv'], 'tri': m['tri'][part], 'id': np.arange(len(m['p']))}
            err = max(lo, .32) * (4e-4 if fine else 9e-4)
            out.append(index(g, err, .22, .35 if np.ptp(m['uv']) > 1e-6 else 0))
        tri = np.concatenate(out) if out else np.zeros((0, 3), int)
        total[0] += len(m['tri'])
        total[1] += len(tri)
        if '--stats' in sys.argv:
            print(f"{m['name']:60s} {len(m['tri']):7d} {ok.sum():7d} {len(tri):7d}")
        # vertex cache order, then small steps from index to index
        used = np.unique(tri)
        flat = np.searchsorted(used, tri.ravel())
        idx, perm = reorder(flat, len(used))
        flat = used[perm][idx].astype(np.int64)
        step = np.diff(flat, prepend=0)
        z = np.where(step < 0, -2 * step - 1, 2 * step)
        code = bytearray()
        for v in z.tolist():
            while v > 127:
                code.append(v & 127 | 128)
                v >>= 7
            code.append(v)
        meshes[m['name']] = [len(data), len(flat)]
        data += bytes(code)
    # needles and switches are small but count
    unseen = [m['key'] for m in view['meshes'] if m['mirror'] < 60 and m['seat'] < (150 if m['tris'] > 1200 else 1)]
    open(os.path.join(OUT, 'seat.bin'), 'wb').write(data)
    # a phone goes without stitches and vanes that cost thousands of triangles for a few pixels
    fine = [m['key'] for m in view['meshes'] if m['key'] not in unseen and m['mirror'] < 60 and m['seat'] < 3000
            and (meshes[m['key'][:-2]][1] / 3 if m['key'][:-2] in meshes else m['tris']) > 1500]
    json.dump({'meshes': meshes, 'unseen': unseen, 'fine': fine, 'mirror': [m['key'] for m in view['meshes'] if m['seat'] < 150 and m['mirror'] >= 60]}, open(os.path.join(OUT, 'seat.json'), 'w'), separators=(',', ':'))
    print(f'seat: {len(meshes)} meshes, {total[0]} -> {total[1]} triangles, {len(unseen)} meshes hidden, {len(data) / 1e6:.2f} MB')


def index(m, err, bend, uv):
    """simplify() for a mesh whose vertices stay: returns triangles of the original vertices."""
    g = compact(m)
    P = np.ascontiguousarray(g['p'], np.float32)
    size = float((P.max(0) - P.min(0)).max())
    at, w = [g['n']], [err / size / bend] * 3
    if uv:
        at.append(g['c'] / max(1e-6, np.ptp(g['c'])))
        w += [err / size / .004] * 2
    A = np.ascontiguousarray(np.concatenate(at, 1), np.float32)
    idx = np.ascontiguousarray(g['tri'].ravel(), np.uint32)
    dst = np.zeros_like(idx)
    n = mo.simplify_with_attributes(dst, idx, P, A, np.array(w, np.float32), target_index_count=0, target_error=err, options=mo.SIMPLIFY_ERROR_ABSOLUTE | mo.SIMPLIFY_LOCK_BORDER)
    return g['id'][dst[:n].reshape(-1, 3).astype(np.int64)]


def main():
    if '--seat' in sys.argv:
        return seat(sys.argv[sys.argv.index('--seat') + 1])
    car, world = read(os.path.join(DONOR, 'car'))
    wheels, _ = read(os.path.join(DONOR, 'wheels'))
    car = [m for m in car if not m['name'].startswith(SKIP)]
    glass = [m for m in car if spec(m).get('kind') == 'glass']
    solid = [m for m in car if spec(m).get('kind') != 'glass']
    rays = Rays(np.concatenate([m['p'][m['tri']] for m in solid]))
    dirs = sphere(700, -0.34)                                       # a camera at the kerb looks up at the roof lining

    skin, trim, marks, cabin, panes, lens, beam = [], [], [], [], [], [], []
    for m in solid:
        if m['mat'].endswith('phong2SG1'):
            m = disc(m)
        seen = visible(m, rays, dirs)
        outside = m['name'].startswith(OUTSIDE) and 'Interior' not in m['name']
        m = {**m, 'tri': m['tri'][seen > 0 if outside else around(m, seen > 0)]}
        if len(m['tri']) == 0:
            continue
        m = compact(m)
        n = len(m['p'])
        if m['name'] in LENS or m['name'] in BEAM:
            into, table = (lens, LENS) if m['name'] in LENS else (beam, BEAM)
            into.append({'p': m['p'], 'n': m['n'], 'kind': np.full(n, table[m['name']]), 'tri': m['tri'], 'c': np.zeros((n, 3))})
            continue
        if 'phong4SG' in m['mat']:
            skin.append({k: m[k] for k in ('p', 'n', 'ao', 'tri')})
            continue
        c, r, k = paint(m)
        kind = np.full(n, PLAIN)
        ao = np.clip(m['ao'] * 1.06, 0, 1) * .62 + .38
        if not outside:
            kind[:] = CABIN
            ao = daylight(m['p'], m['n'], rays)
        # the door mirrors' shells carry the car's cup colour
        shell = (np.abs(m['p'][:, 2]) > .795) & (m['p'][:, 1] > .76) & (m['p'][:, 1] < .95) & (m['p'][:, 0] > .30) & (m['p'][:, 0] < .62)
        if outside and spec(m).get('kind') != 'mirror':
            kind[shell] = ACCENT
        g = dull({'p': m['p'], 'n': m['n'], 'c': c, 'r': r, 'k': k, 'ao': ao, 'tri': m['tri']})
        g['kind'] = kind
        if m['name'] == 'rear_plate_plate':
            g['uv'], g['kind'], g['c'] = cell('plate', m['uv'] * [1, -1] + [0, 1]), np.full(n, PLATE), np.ones((n, 3))
        g['fine'] = any(k in m['mat'] for k in ('Thread', 'Piping', 'HeaterTrace', 'SeatMark'))
        (marks if 'Badge' in m['name'] else trim if outside else cabin).append(g)
    for m in glass:
        panes.append({'p': m['p'], 'n': m['n'], 'tri': m['tri']})
    # stitches and beads are only worth their triangles in the closest version
    plain = weld(merge([m for m in cabin if not m['fine']]))
    skin, trim, marks, cabin, panes, lens, beam = (weld(merge(x)) for x in (skin, trim, marks, cabin, panes, lens, beam))
    if '--stats' in sys.argv:
        for k, m in dict(skin=skin, trim=trim, cabin=cabin, panes=panes, lens=lens, beam=beam).items():
            print('source', k, len(m['tri']), len(m['p']))

    out, table = Pack(), {}

    def put(level, name, m, channels):
        table.setdefault(level, {})[name] = out.add(f'{level}_{name}', m, channels)
    #         skin             trim             cabin            glass  wheels
    for level, (a, b, c, d, w) in {'A': ((3e-4, .04), (5e-4, .10), (5e-3, .60), (3e-4, .05), (6e-4, .10)),
                                   'B': ((1.0e-3, .08), (3.0e-3, .50), (1.6e-2, 2.5), (1e-3, .1), (4e-3, .9))}.items():
        put(level, 'steel', simplify(skin, *a), STEEL)
        near = level == 'A'
        body = simplify(trim if near else soften(trim, 1.5e-3, 1.5), *b, colour=.3 if near else .8)
        room = simplify(soften(cabin if near else plain, 2e-3 if near else 8e-3, 1.5 if near else 1.), *c, prune=not near, colour=.8 if near else 2.)
        print(level, 'body', len(body['tri']), 'cabin', len(room['tri']))
        put(level, 'paint', merge([body, simplify(marks, 1e-4, .5), room]), PAINT)
        put(level, 'glass', simplify(panes, *d), GLASS)
        put(level, 'lens', simplify(lens, a[0], .05), ('n', 'kind'))
        put(level, 'beam', simplify(beam, 1e-3, .2), ('n', 'kind'))
        for axle in 'FR':
            put(level, 'wheel' + axle, weld(wheel(wheels, axle, *w)), PAINT)
    put('C', 'steel', simplify(skin, 5e-3, .25), STEEL)
    put('C', 'paint', merge([simplify(soften(trim, 5e-3, 1.), 1e-2, 2., colour=2.), simplify(soften(plain, 3e-2), 5e-2, 9., colour=9.), rolling(world, 18, True)]), PAINT)
    put('C', 'glass', simplify(panes, 5e-3, .3), GLASS)
    put('C', 'lens', simplify(lens, 4e-3, .3), ('n', 'kind'))
    # far away everything is one mesh; its steel is painted on
    n = len(skin['p'])
    skin = soften(skin, 1e-3)
    n = len(skin['p'])
    far = dull({'p': skin['p'], 'n': skin['n'], 'c': np.tile([.60, .585, .56], (n, 1)), 'r': np.full(n, .32), 'k': np.ones(n), 'ao': skin['ao'], 'tri': skin['tri']})
    n = len(panes['p'])
    dark = dull({'p': panes['p'], 'n': panes['n'], 'c': np.tile([.014, .016, .017], (n, 1)), 'r': np.full(n, .12), 'k': np.zeros(n), 'ao': np.ones(n), 'tri': panes['tri']})
    lit = dull({'p': lens['p'], 'n': lens['n'], 'c': np.array([(.14, .004, .003), (.5, .13, .006), (.5, .5, .5), (.6, .17, .004), (.4, .1, .005), (.15, .006, .005), (.3, .3, .3)])[lens['kind']],
                'r': np.full(len(lens['p']), .2), 'k': np.zeros(len(lens['p'])), 'ao': np.ones(len(lens['p'])), 'tri': lens['tri']})
    lit['kind'] = 8 + lens['kind']
    put('D', 'paint', merge([simplify(far, 1.6e-2, 1.), simplify(soften(trim, 2e-2), 3e-2, 9., colour=9.), simplify(dark, 1.6e-2, 1.), simplify(lit, 1e-2, 2.), rolling(world, 9, False)]), PAINT)
    # what throws the shadow: the shell, drawn in a little so that it never shades itself
    shell = merge([{k: m[k] for k in ('p', 'n', 'tri')} for m in (skin, trim, panes)])
    shell = simplify(soften(shell, 1e-2), 1.2e-2, 20.)
    shell['p'] = shell['p'] - shell['n'] * .012
    put('X', 'shell', shell, ())
    inner = simplify(soften({k: plain[k] for k in ('p', 'n', 'tri')}, 2e-2), 2.5e-2, 20.)
    inner['p'] = inner['p'] - inner['n'] * .012
    put('X', 'cabin', inner, ())
    put('X', 'wheels', rolling(world, 14, False), ())
    size = out.save(os.path.join(OUT, 'race'))
    for level, t in table.items():
        print(level, sum(a for a, _ in t.values()), ' '.join(f'{k}:{a}/{b}' for k, (a, b) in t.items()))
    print(f'{size / 1e6:.2f} MB')


if __name__ == '__main__':
    main()
