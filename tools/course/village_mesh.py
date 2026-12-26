"""Mesh building for the village: one vertex format for houses, walls, bridges and fittings.

Every surface is a layer of one texture array (village_tex.py) times a tint, so that all of it can be
drawn in one call. `gloss` 0 takes the roughness from the texture; 1..250 is a smooth finish (paint,
metal), 251..255 are special: 252 leaf, 253 water, 254 metal, 255 window pane.
"""
import numpy as np
from shapely.geometry import Polygon
from shapely.ops import triangulate

PLASTER, BOARDS, SIDING, SHINGLE, TILES, CTILES, STONE, DRY, CONCRETE, WOOD, HEDGE, ATLAS, ELEV, ROWS = range(14)
# metres one picture covers, across and up
SIZE = {PLASTER: (1.8, 1.8), BOARDS: (1.4, 1.75), SIDING: (1.9, 1.57), SHINGLE: (2.4, 2.4), TILES: (3.3, 2.15), CTILES: (4.9, 3.3),
        STONE: (2.7, 2.7), DRY: (1.9, 1.9), CONCRETE: (3.0, 3.0), WOOD: (0.6, 0.9), HEDGE: (1.0, 1.0)}
METAL, GLASS, WATER, LEAF = 254, 255, 253, 252
UP = np.array([0.0, 1.0, 0.0])
cross2 = lambda a, b: a[..., 0] * b[..., 1] - a[..., 1] * b[..., 0]
unit = lambda v: np.asarray(v, float) / max(np.linalg.norm(v), 1e-9)


class Mesh:
    def __init__(self):
        self.parts, self.n = [], 0

    def add(self, p, tris, uv, layer, tint, gloss=0, normal=None, dirt=0.0, slot=0, ao=1.0):
        """p (n,3), tris (m,3) counter-clockwise from outside, uv (n,2) in repeats of the picture."""
        p = np.asarray(p, float).reshape(-1, 3); tris = np.asarray(tris, int).reshape(-1, 3); n = len(p)
        if not n or not len(tris):
            return
        if normal is None:
            a, b, c = p[tris[:, 0]], p[tris[:, 1]], p[tris[:, 2]]
            normal = unit(np.cross(b - a, c - a).sum(0))
        uv = np.asarray(uv, float).reshape(-1, 2)
        if layer < ATLAS:
            uv = uv - np.floor(uv.mean(0))
        self.parts.append(dict(p=p, t=tris, uv=uv, nrm=np.broadcast_to(np.asarray(normal, float), (n, 3)), mid=np.broadcast_to(p.mean(0), (n, 3)),
                               mat=np.broadcast_to([layer, gloss, slot], (n, 3)), tint=np.broadcast_to(np.asarray(tint, float), (n, 3)),
                               dirt=np.broadcast_to(np.asarray(dirt, float), (n,)), ao=np.broadcast_to(np.asarray(ao, float), (n,))))
        self.n += n

    def flat(self, pts, layer, tint, along=None, gloss=0, dirt=0.0, size=None, off=(0, 0), slot=0, ao=1.0, normal=None):
        """A flat convex polygon, picture laid along `along` (default: level) in metres."""
        p = np.asarray(pts, float)
        n = normal if normal is not None else unit(sum(np.cross(p[i] - p[0], p[i + 1] - p[0]) for i in range(1, len(p) - 1)))
        u = unit(np.cross(UP, n)) if along is None and abs(n[1]) < 0.995 else unit(along if along is not None else [1, 0, 0])
        v = np.cross(n, u); s = size or SIZE.get(layer, (1, 1))
        uv = np.c_[p @ u / s[0] + off[0], -(p @ v) / s[1] + off[1]]
        self.add(p, [(0, i, i + 1) for i in range(1, len(p) - 1)], uv, layer, tint, gloss, n, dirt, slot, ao)

    def polygon(self, poly, lift, layer, tint, normal, **k):
        """A shapely polygon in the ground plane lifted by lift(x, z); holes and dents allowed."""
        for g in getattr(poly, 'geoms', [poly]):
            if g.geom_type != 'Polygon' or g.area < 1e-3:
                continue
            for t in triangulate(g) if (len(g.exterior.coords) > 5 or g.interiors) else [g]:
                if t is not g and not g.contains(t.representative_point()):
                    continue
                q = np.array(t.exterior.coords)[:-1, :2]
                p = np.c_[q[:, 0], lift(q[:, 0], q[:, 1]), q[:, 1]]
                c = np.cross(p[1] - p[0], p[2] - p[0])
                self.flat(p if c @ normal > 0 else p[::-1], layer, tint, normal=np.asarray(normal, float), **k)

    def box(self, o, x, y, z, layer, tint, faces='xXyYzZ', gloss=0, dirt=0.0, size=None, slot=0, grain='x', ao=1.0, atlas=None):
        """Box from corner o along the vectors x, y, z (right-handed). Small letters: the side at o."""
        o, x, y, z = (np.asarray(v, float) for v in (o, x, y, z))
        a = {'x': x, 'y': y, 'z': z}[grain]
        for f, q in (('x', (o, o + z, o + y + z, o + y)), ('X', (o + x, o + x + y, o + x + y + z, o + x + z)), ('y', (o, o + x, o + x + z, o + z)),
                     ('Y', (o + y, o + y + z, o + x + y + z, o + x + y)), ('z', (o, o + y, o + x + y, o + x)), ('Z', (o + z, o + x + z, o + x + y + z, o + y + z))):
            if f in faces:
                n = unit(np.cross(q[1] - q[0], q[2] - q[0]))
                # boards: the picture's v runs along the grain
                g = a if np.linalg.norm(a - n * (a @ n)) > 1e-6 else y
                u = np.cross(unit(g), n)
                self.flat(q, layer, tint, u if layer in (WOOD, BOARDS) else (unit(g) if abs(n[1]) < .9 and abs(unit(g)[1]) < .9 else None), gloss, dirt, size, (0.37 * o[0], 0.11 * o[2]), slot, ao)

    def tube(self, pts, r, seg, layer, tint, gloss=0, slot=0, arc=(0, 2 * np.pi), up=UP, cap=False, dirt=0.0):
        """Round bar along a polyline; `arc` for gutters and ridge tiles. Smooth normals."""
        P = np.asarray(pts, float); n = len(P); full = arc[1] - arc[0] > 6.2; m = seg if full else seg + 1
        t = np.gradient(P, axis=0) if n > 2 else np.repeat((P[1] - P[0])[None], 2, 0)
        t /= np.linalg.norm(t, axis=1, keepdims=True)
        a = np.cross(t, np.where(np.abs(t @ up)[:, None] > 0.98, [1.0, 0, 0], up)); a /= np.linalg.norm(a, axis=1, keepdims=True); b = np.cross(a, t)
        w = arc[0] + (arc[1] - arc[0]) * np.arange(m) / seg
        r = np.broadcast_to(np.asarray(r, float), (n,))
        d = a[:, None] * np.cos(w)[None, :, None] + b[:, None] * np.sin(w)[None, :, None]
        p = P[:, None] + d * r[:, None, None]
        l = np.r_[0, np.cumsum(np.linalg.norm(np.diff(P, axis=0), axis=1))]
        s = SIZE.get(layer, (1, 1))
        uv = np.stack(np.broadcast_arrays(w[None] * r[:, None] / s[0], l[:, None] / s[1]), -1)
        tr = [q for i in range(n - 1) for j in range(seg) for q in ((i * m + j, i * m + (j + 1) % m, (i + 1) * m + j), ((i + 1) * m + j, i * m + (j + 1) % m, (i + 1) * m + (j + 1) % m))]
        # outward: test one triangle
        k = tr[0]; q = p.reshape(-1, 3)
        if np.cross(q[k[1]] - q[k[0]], q[k[2]] - q[k[0]]) @ d.reshape(-1, 3)[k[0]] < 0:
            tr = [(x, z, y) for x, y, z in tr]
        self.add(q, tr, uv.reshape(-1, 2), layer, tint, gloss, d.reshape(-1, 3), dirt, slot)
        if cap:
            for e, sg in ((0, -1), (n - 1, 1)):
                c = p[e] if sg * (np.cross(p[e][1] - p[e][0], p[e][2] - p[e][0]) @ t[e]) > 0 else p[e][::-1]
                self.flat(c, layer, tint, a[e], gloss, dirt, slot=slot)

    def lathe(self, o, prof, seg, layer, tint, gloss=0, slot=0, turn=0.0, flat=False, dirt=0.0):
        """Turned body around the upright axis at o; prof: (radius, height) from below."""
        prof = np.asarray(prof, float); w = turn + np.arange(seg + 1) / seg * 2 * np.pi; s = SIZE.get(layer, (1, 1))
        o = np.asarray(o, float); c, z = np.cos(w), np.sin(w)
        l = np.r_[0, np.cumsum(np.hypot(*np.diff(prof, axis=0).T))]
        if flat:                                               # a faceted spire
            for i in range(len(prof) - 1):
                for j in range(seg):
                    q = [o + [prof[a][0] * c[b], prof[a][1], prof[a][0] * z[b]] for a, b in ((i, j), (i + 1, j), (i + 1, j + 1), (i, j + 1))]
                    q = [v for k, v in enumerate(q) if k == 0 or np.linalg.norm(v - q[k - 1]) > 1e-4]
                    if len(q) > 2: self.flat(q, layer, tint, gloss=gloss, dirt=dirt, slot=slot)
            return
        d = np.gradient(prof, axis=0); nr = np.c_[d[:, 1], -d[:, 0]]; nr /= np.maximum(np.linalg.norm(nr, axis=1, keepdims=True), 1e-6)
        m = seg + 1; p, nn, uv = [], [], []
        for (r, y), (a, b), q in zip(prof, nr, l):
            p.append(np.c_[o[0] + r * c, np.full(m, o[1] + y), o[2] + r * z]); nn.append(np.c_[a * c, np.full(m, b), a * z])
            uv.append(np.c_[w * max(prof[:, 0].max(), .02) / s[0], np.full(m, -q / s[1])])
        t = [q for i in range(len(prof) - 1) for j in range(seg) for q in ((i * m + j, (i + 1) * m + j, (i + 1) * m + j + 1), (i * m + j, (i + 1) * m + j + 1, i * m + j + 1))]
        self.add(np.vstack(p), t, np.vstack(uv), layer, tint, gloss, np.vstack(nn), dirt, slot)

    def merge(self, other, o, yaw=0.0, sx=1.0, tints=None):
        """Copy another mesh in, turned about the upright axis."""
        c, s = np.cos(yaw), np.sin(yaw); M = np.array([[c, 0, s], [0, 1, 0], [-s, 0, c]])
        for q in other.parts:
            r = dict(q); sc = np.array([sx, 1, 1])
            r['p'] = (q['p'] * sc) @ M.T + o; r['mid'] = (q['mid'] * sc) @ M.T + o; r['nrm'] = q['nrm'] @ M.T
            if tints is not None and q['mat'][0, 2]:
                r['tint'] = np.broadcast_to(np.asarray(tints[int(q['mat'][0, 2]) - 1], float), q['tint'].shape)
            self.parts.append(r); self.n += len(q['p'])

    def arrays(self):
        """Joined arrays, equal corners shared."""
        if not self.parts:
            return None
        A = {k: np.concatenate([q[k] for q in self.parts]) for k in ('p', 'uv', 'nrm', 'mid', 'mat', 'tint', 'dirt', 'ao')}
        base = np.cumsum([0] + [len(q['p']) for q in self.parts])
        t = np.concatenate([q['t'] + b for q, b in zip(self.parts, base)])
        key = np.c_[np.round(A['p'] * 500), np.round(A['nrm'] * 60), np.round(A['uv'] * 1024), A['mat'], np.round(A['tint'] * 255), np.round(A['dirt'] * 100)].astype(np.int32)
        _, first, inv = np.unique(key, axis=0, return_index=True, return_inverse=True)
        order = np.argsort(first); rank = np.empty_like(order); rank[order] = np.arange(len(order))
        inv = rank[inv.ravel()]; first = first[order]
        mid = np.zeros((len(first), 3)); cnt = np.zeros(len(first))
        np.add.at(mid, inv, A['mid']); np.add.at(cnt, inv, 1)
        A = {k: v[first] for k, v in A.items()}; A['mid'] = mid / cnt[:, None]
        t = inv[t]
        A['t'] = t[(t[:, 0] != t[:, 1]) & (t[:, 1] != t[:, 2]) & (t[:, 0] != t[:, 2])]
        return A

    @property
    def triangles(self): return sum(len(q['t']) for q in self.parts)


class Nothing(Mesh):
    """Stands in for a level of detail that nobody will see."""
    def add(self, *a, **k): pass
    def flat(self, *a, **k): pass
    def polygon(self, *a, **k): pass
    def box(self, *a, **k): pass
    def tube(self, *a, **k): pass
    def lathe(self, *a, **k): pass
