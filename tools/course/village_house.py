"""Allgaeu houses on the footprints and roof planes of the city model.

house(h, ...) returns an Item: three levels of detail, leaf cards and the list of fittings to place.
"""
import numpy as np
from shapely.geometry import LineString, Point, Polygon, box as rect
from shapely.ops import unary_union
from village_mesh import *
import village_kit as K

SUN2 = np.array([-0.866, 0.5])                   # where the sun stands, x and z
WALLS = [(.76, .75, .72), (.76, .74, .67), (.75, .70, .58), (.72, .62, .44), (.76, .755, .74), (.70, .66, .58)]
TIMBER = [(.095, .052, .030), (.150, .083, .044), (.205, .170, .138), (.30, .175, .085), (.120, .058, .034), (.070, .043, .030)]
ROOFS = [(TILES, (.40, .125, .060)), (TILES, (.34, .115, .062)), (TILES, (.26, .100, .062)), (CTILES, (.33, .115, .065)), (CTILES, (.155, .085, .060)), (CTILES, (.085, .083, .085)), (TILES, (.44, .155, .070)), (CTILES, (.200, .155, .120))]
SHUTTERS = [(.035, .105, .055), (.140, .068, .034), (.055, .085, .060), (.230, .035, .028), (.095, .050, .030)]
FRAMES = [(.72, .71, .68), (.150, .075, .038), (.72, .71, .68), (.110, .060, .035)]


class Item:
    """One thing to draw: levels of detail, leaves, fittings. `reach`: how far (m) each level is good for."""
    def __init__(self, name, kind='house'):
        self.name, self.kind = name, kind
        self.lod, self.leaf, self.fit = [Mesh(), Mesh(), Mesh()], [Mesh(), Mesh()], []

    def put(self, kit, pos, yaw, sx=1.0, a=(.5, .5, .5), b=(.5, .5, .5), variant=0):
        self.fit.append(dict(kit=kit, pos=np.asarray(pos, float), yaw=float(yaw), sx=float(sx), a=a, b=b, variant=int(variant)))


def clean(P, tol=0.06):
    """Footprint corners without the ones on straight walls, clockwise seen from above (outside = right)."""
    q = np.array(P.simplify(tol).exterior.coords)[:-1]
    keep = []
    for i in range(len(q)):
        a, b, c = q[i - 1], q[i], q[(i + 1) % len(q)]
        if np.linalg.norm(b - a) > .05 and abs(cross2(unit(b - a), unit(c - b))) > 0.03:
            keep.append(b)
    q = np.array(keep) if len(keep) > 2 else q
    area = np.sum(q[:, 0] * np.roll(q[:, 1], -1) - np.roll(q[:, 0], -1) * q[:, 1])
    return q[::-1] if area > 0 else q          # x east, z south: walking so, (-tz, tx) points out


class Plane:
    def __init__(self, pts):
        c = pts.mean(0); _, _, v = np.linalg.svd(pts - c); n = v[2] * np.sign(v[2][1] or 1)
        self.c, self.n = c, n
        self.down = np.array([n[0], n[2]]) / max(np.hypot(n[0], n[2]), 1e-9) if np.hypot(n[0], n[2]) > .04 else None
        self.steep = np.hypot(n[0], n[2]) / max(n[1], 1e-6)

    def y(self, x, z): return self.c[1] - (self.n[0] * (np.asarray(x) - self.c[0]) + self.n[2] * (np.asarray(z) - self.c[2])) / self.n[1]


def spread(face, plane, outline, over):
    """Roof face with its outer edges moved out: list of (kind, a, b) edges and the new polygon. The ring
    runs like the footprint; kind: eave, verge or inner."""
    q = np.array(Polygon(face[:, [0, 2]]).buffer(0).simplify(.03).exterior.coords)[:-1] if len(face) > 4 else face[:, [0, 2]]
    if len(q) < 3: return None
    if np.sum(q[:, 0] * np.roll(q[:, 1], -1) - np.roll(q[:, 0], -1) * q[:, 1]) > 0: q = q[::-1]
    keep = [i for i in range(len(q)) if np.linalg.norm(q[i] - q[i - 1]) > .04]; q = q[keep]
    n = len(q)
    if n < 3: return None
    kind, off = [], []
    for i in range(n):
        a, b = q[i], q[(i + 1) % n]; t = unit(b - a); out = np.array([-t[1], t[0]]); m = (a + b) / 2
        if outline.distance(Point(m)) > .12 or outline.distance(Point(a * .8 + b * .2)) > .12 or outline.distance(Point(a * .2 + b * .8)) > .12:
            kind.append('inner'); off.append(0.0); continue
        k = 'eave' if plane.down is not None and out @ plane.down > .7 else 'verge'
        kind.append(k); off.append(over(k, a, b, out))
    new, tag = [], []
    for i in range(n):                                         # corner i: between edge i-1 and edge i
        a0, a1, b1 = q[i - 1], q[i], q[(i + 1) % n]
        t0, t1 = unit(a1 - a0), unit(b1 - a1); n0, n1 = np.array([-t0[1], t0[0]]), np.array([-t1[1], t1[0]])
        p0, p1 = a1 + n0 * off[i - 1], a1 + n1 * off[i]; d = cross2(t0, t1)
        if abs(d) < .12:
            if np.linalg.norm(p1 - p0) < .02: new.append(p1); tag.append(kind[i])
            else: new += [p0, p1]; tag += ['step', kind[i]]
        else:
            x = p0 + t0 * (cross2(p1 - p0, t1) / d)
            if np.linalg.norm(x - a1) > 4: x = p1
            new.append(x); tag.append(kind[i])
    P = Polygon(new)
    if not P.is_valid: P = P.buffer(0)
    return q, np.array(new), tag, P


def house(h, r, blocked, near_road, ground, facing, style=None, finest=0):
    """h: record of village_plan. r: random generator. blocked(x, z, y): inside another house.
    near_road(x, z): distance to the edge of the asphalt. ground(x, z). facing: unit vector to the road."""
    it = Item(h['id'])
    for k in range(min(finest, 2)): it.lod[k] = Nothing()
    if finest > 1: it.leaf[1] = Nothing()
    m0, m1, m2 = it.lod; lf0, lf1 = it.leaf
    P = h['P']; outline = P.exterior; ring = clean(P); area = P.area; height = h['top'] - h['base']
    eave, wallh = h['eave'], h['eave'] - h['base']
    small = area < 58 or height < 4.4
    farm = str(h['use']).startswith('31001_2') and not small
    flat = h['roof'] == 1000
    st = style if style is not None else ('shed' if small else 'barn' if farm and r.random() < .7 else r.choice(['guest', 'farm', 'shingle', 'plain', 'larch'], p=[.36, .28, .10, .12, .14]))
    it.style = st
    wall = WALLS[r.choice(len(WALLS), p=[.32, .24, .14, .07, .15, .08])]
    wood = np.array(TIMBER[r.choice(len(TIMBER), p=[.30, .24, .16, .08, .12, .10])]) * r.uniform(.85, 1.15)
    if st == 'larch': wood = np.array(TIMBER[3]) * r.uniform(.8, 1.1)
    roof_layer, roof_tint = ROOFS[r.choice(len(ROOFS), p=[.22, .18, .12, .16, .10, .06, .10, .06])]
    roof_tint = np.array(roof_tint) * r.uniform(.85, 1.12)
    frame = FRAMES[r.integers(len(FRAMES))]; shut = SHUTTERS[r.integers(len(SHUTTERS))]
    has_shut = st in ('guest', 'farm', 'plain') and r.random() < .72
    clad = {'guest': r.choice([BOARDS, SIDING]), 'farm': BOARDS, 'shingle': SHINGLE, 'plain': PLASTER, 'larch': BOARDS, 'barn': BOARDS, 'church': PLASTER, 'shed': r.choice([BOARDS, SIDING, PLASTER])}[st]
    if st == 'church': has_shut, clad, wall, roof_layer, roof_tint = False, PLASTER, WALLS[0], SHINGLE, np.array((.15, .27, .215))
    if st == 'shingle': wood = np.array([(.17, .125, .09), (.22, .19, .16), (.125, .075, .045)][r.integers(3)])
    ox = r.random(8)

    f0 = float(np.median(ground(ring[:, 0], ring[:, 1]))) + (.32 if not small else .05)
    f0 = min(f0, eave - 2.2)
    nf = max(1, int(round((eave - f0 - .1) / 2.75))); fh = np.clip((eave - f0 - .05) / nf, 2.3, 3.15)
    low = h['foot'] - .7
    plinth = f0 - .02 if not small else f0 + .15
    band = {'guest': eave - .1, 'farm': f0 + fh * max(1, nf - 1) - .05 if nf > 1 else eave - .1, 'shingle': f0 + fh * (1 if nf > 1 else 0) + (.0 if nf > 1 else .9), 'plain': 1e9, 'larch': f0 + fh * (1 if nf > 1 else 0) + (0 if nf > 1 else .02), 'barn': plinth + r.uniform(.0, 1.2), 'shed': plinth, 'church': 1e9}[st]
    if clad == PLASTER: band = 1e9
    it.info = dict(floors=nf, fh=float(fh), f0=f0, band=float(min(band, 99)), wall=wall, wood=tuple(wood), roof=(int(roof_layer), tuple(roof_tint)))

    if finest > 2 and distant(m2, h, small, st, clad, wall, wood, band, roof_layer, roof_tint, f0, fh, nf, low, has_shut): return it

    # --- roof -------------------------------------------------------------------------------------
    oe, og = (.40, .35) if small else ((.95, 1.05) if st != 'barn' else (.8, .9))
    if not small: og += r.uniform(0, .35); oe += r.uniform(-.1, .2)
    if flat: oe = og = .12
    def over(k, a, b, out):
        d = oe if k == 'eave' else og
        m = (a + b) / 2
        for t in (d + .1, .35):
            if any(blocked(*(a + (b - a) * u + out * t), eave - .3) for u in (.12, .5, .88)): d = min(d, t - .3 if t > .35 else .04)
        room = min(near_road(*(p + out * d)) for p in (a, m, b))
        if room < .45: d = max(.12, d - (.45 - room))
        return max(d, .04)
    faces = []
    for f in h['roofs']:
        pl = Plane(f)
        if pl.n[1] < .15: continue
        s = spread(f, pl, outline, over)
        if s: faces.append((pl, *s))
    T = .17 if not small else .10
    if flat: T = .28
    eaves, verges = [], []
    dark = wood * .9
    for pl, q0, q, tag, S in faces:
        up = pl.n; lift = lambda x, z, d=0., pl=pl: pl.y(x, z) + d / pl.n[1]
        along = np.array([-pl.down[1], 0, pl.down[0]]) if pl.down is not None else np.array([1., 0, 0])
        side = unit(np.cross(up, [pl.down[0], -pl.steep, pl.down[1]])) if pl.down is not None else None
        tile = dict(along=side, off=(ox[0], ox[1])) if side is not None else {}
        L, tint = (roof_layer, roof_tint) if not flat and pl.steep > .08 else (PLASTER, np.array((.16, .155, .145)) * r.uniform(.7, 1.2))
        for m, lod in ((m0, 0), (m1, 1), (m2, 2)):
            m.polygon(S, lambda x, z: lift(x, z, T), L, tint, up, **tile)
            if lod < 2:
                rim = S.difference(P.buffer(-.02)) if lod == 0 else S
                m.polygon(rim, lambda x, z: lift(x, z, 0), BOARDS, wood * 1.15 if not flat else (.4, .4, .4), -up, along=np.array([pl.down[0], -pl.steep, pl.down[1]]) if pl.down is not None else None)
        n = len(q)
        for i in range(n):
            a, b = q[i], q[(i + 1) % n]; k = tag[i]
            if np.linalg.norm(b - a) < .05: continue
            t = unit(b - a); out = np.array([-t[1], t[0]])
            if k in ('inner', 'step'):
                c = (a + b) / 2
                if any(o is not pl and SO.distance(Point(c)) < .06 and abs(o.y(*c) - pl.y(*c)) < .10 for o, _, _, _, SO in faces): continue
                q4 = [np.array([p[0], lift(*p, e), p[1]]) for p, e in ((a, -.02), (b, -.02), (b, T), (a, T))]
                for m in (m0, m1, m2): m.flat(q4, L if L == PLASTER else WOOD, tint if L == PLASTER else dark)
                continue
            pa, pb = np.array([a[0], lift(*a), a[1]]), np.array([b[0], lift(*b), b[1]]); d = np.array([0, T / pl.n[1], 0]); o3 = np.array([out[0], 0, out[1]])
            for m, lod in ((m0, 0), (m1, 1)):
                # verge board and the ends of the tiles above it
                if k == 'verge' and not flat:
                    lo = np.array([0, -.10 if not small else -.03, 0]); mid = d * .62
                    m.flat([pa + lo, pb + lo, pb + mid, pa + mid], WOOD, dark if st != 'larch' else wood * .8, along=pb - pa, size=(.9, .6))
                    m.flat([pa + mid, pb + mid, pb + d * 1.12, pa + d * 1.12], TILES, tint, along=pb - pa, size=(3.3, .5), off=(0, .1))
                else:
                    m.flat([pa, pb, pb + d, pa + d], WOOD if not flat else PLASTER, dark if not flat else (.35, .35, .35), gloss=0 if not flat else 110)
            (eaves if k == 'eave' else verges).append((pl, a, b, t, out, i, tag))
        # ridge: inner edges where two faces meet at the top
        for i in range(n):
            a, b = q[i], q[(i + 1) % n]
            if tag[i] != 'inner' or pl.down is None or flat: continue
            t = unit(b - a); out = np.array([-t[1], t[0]])
            if out @ pl.down < -.7 and abs(lift(*a) - lift(*b)) < .08 and (a[0] + a[1] * 1.37) < (b[0] + b[1] * 1.37) and np.linalg.norm(b - a) > 1.2:
                y = lift(*a, T) + .02
                for m, seg in ((m0, 5), (m1, 3)): m.tube([(a[0], y, a[1]), (b[0], y, b[1])], .13, seg, TILES, tint * .95)
                it.ridge = (np.array([a[0], y, a[1]]), np.array([b[0], y, b[1]]), pl)
    # gutters, rafters, snow guards
    if not flat:
        for pl, a, b, t, out, i, tag in eaves:
            L = np.linalg.norm(b - a)
            if L < 1.2: continue
            y = pl.y(*a) + T * .55; g = a + out * .07, b + out * .07
            zinc = (.40, .30, .22) if r.random() < .25 else (.42, .44, .45)
            m0.tube([(g[0][0], y, g[0][1]), (g[1][0], y, g[1][1])], .075, 6, PLASTER, zinc, METAL, arc=(np.pi * .95, 2.05 * np.pi))
            w = out * .07; m0.flat([(p[0], y + .005, p[1]) for p in (g[0] - w, g[0] + w, g[1] + w, g[1] - w)], PLASTER, np.array(zinc) * .35, normal=UP, gloss=60)
            m1.flat([(g[0][0], y - .06, g[0][1]), (g[1][0], y - .06, g[1][1]), (g[1][0], y + .02, g[1][1]), (g[0][0], y + .02, g[0][1])], PLASTER, zinc, gloss=METAL)
            # downpipe at one end, bent back to the wall
            e, s = (a + t * min(1.3, L * .2), 1) if r.random() < .5 else (b - t * min(1.3, L * .2), -1)
            back = -(oe if L > 2 else .3)
            w = e + out * (.07 + back + .02 - .0)
            if P.exterior.distance(Point(w)) < .5:
                w = np.array(P.exterior.interpolate(P.exterior.project(Point(w))).coords[0]) + out * .07
                gy = float(ground(*w)[0])
                path = [(e[0] + out[0] * .07, y - .06, e[1] + out[1] * .07), (e[0] + out[0] * .05, y - .18, e[1] + out[1] * .05), (w[0], y - .18 - .55 * abs(back), w[1]), (w[0], gy + .1, w[1])]
                m0.tube(path, .045, 6, PLASTER, zinc, METAL)
                m1.tube([path[0], path[2], path[3]], .045, 3, PLASTER, zinc, METAL)
            if small and L < 5: continue
            n = max(2, int(L / .85))
            for j in range(n + 1):                              # rafter ends
                p = a + t * (.12 + (L - .24) * j / n); d = max(.2, oe - .06)
                q = p - out * d; w = t * .09
                A, B = np.array([q[0] - w[0] / 2, pl.y(*q), q[1] - w[1] / 2]), np.array([p[0] - w[0] / 2, pl.y(*p), p[1] - w[1] / 2])
                m0.box(A - [0, .15, 0], (w[0], 0, w[1]), (0, .15, 0), B - A, WOOD, wood * 1.05, 'xXyZ', grain='z')
            if pl.steep < .9 and L > 5 and not small:           # snow guard: two pipes on brackets
                base = lambda p, k: np.array([p[0], pl.y(*p) + T / pl.n[1] + k, p[1]])
                p, q = a + t * .5 - out * .62, b - t * .5 - out * .62
                for k in (.07, .17): m0.tube([base(p, k), base(q, k)], .017, 4, PLASTER, (.20, .20, .20), METAL)
                for j in range(int(L / 1.1) + 1):
                    c = p + (q - p) * j / max(1, int(L / 1.1)); m0.box(base(c, 0) - [.012, 0, .012], (.024, 0, 0), (0, .21, 0), (0, 0, .024), PLASTER, (.2, .2, .2), 'xXzZY', METAL)
        for pl, a, b, t, out, i, tag in verges:                 # purlin heads
            L = np.linalg.norm(b - a); og_ = max(.1, min(og, P.exterior.distance(Point((a + b) / 2 - out * .02))))
            if L < 2 or og_ < .5: continue
            for s in ((.10, .5, .94) if L > 4.5 else (.12, .92)):
                p = a + t * L * s
                if P.exterior.distance(Point(p - out * og_)) > .5: continue
                y = pl.y(*p) - .24; w = t * .16
                m0.box((p[0] - out[0] * og_ - w[0] / 2, y, p[1] - out[1] * og_ - w[1] / 2), (w[0], 0, w[1]), (0, .22, 0), np.array([out[0], 0, out[1]]) * (og_ - .12), WOOD, wood * 1.05, 'xXyZ', grain='z')
    # chimney and solar panels
    if not small and not flat and hasattr(it, 'ridge'):
        a, b, pl = it.ridge; u = r.choice([.28, .4, .62, .72]); c = a + (b - a) * u; s = pl.down * r.uniform(.5, 1.2)
        x, z = c[0] + s[0], c[2] + s[1]; y0 = pl.y(x, z) - .5; top = c[1] + r.uniform(.55, .95); w = .27
        t = unit(b - a) * w * 2; o = np.cross(t, UP)
        tint, lay = [(wall, PLASTER), ((.27, .10, .065), STONE), ((.30, .22, .17), PLASTER), ((.12, .12, .125), PLASTER)][r.integers(4)]
        A = np.array([x, y0, z]) - t / 2 - o / 2
        for m in (m0, m1, m2): m.box(A, t, (0, top - y0, 0), o, lay, tint, 'xXzZY' if m is m2 else 'xXzZ', size=(1.2, 1.2) if lay == STONE else None)
        for m in (m0, m1): m.box(A + [0, top - y0, 0] - (t + o) * .08, t * 1.16, (0, .07, 0), o * 1.16, CONCRETE, (.34, .33, .31))
        for q in ((.1, .1), (.8, .1), (.1, .8), (.8, .8)): m0.box(A + [0, top - y0 + .07, 0] + t * q[0] + o * q[1], t * .1, (0, .22, 0), o * .1, PLASTER, (.2, .2, .2), 'xXzZ', 120)
        m0.box(A + [0, top - y0 + .29, 0] - (t + o) * .06, t * 1.12, (0, .035, 0), o * 1.12, PLASTER, (.25, .24, .23), gloss=120)
        best = max((f for f in faces if f[0].down is not None and f[4].area > 28), key=lambda f: f[0].down @ SUN2, default=None)
        if best is not None and best[0].down @ SUN2 > .3 and r.random() < .30:
            pl, q0, q, tag, S = best; dn = pl.down; al = np.array([-dn[1], dn[0]]); In = Polygon(q0).buffer(-.45)
            o = np.array(In.centroid.coords[0]) if not In.is_empty else None
            if o is not None:
                f = 1 / np.sqrt(1 + pl.steep ** 2); w, l = 1.05, 1.72 * f
                nx, ny = r.integers(3, 7), r.integers(1, 4)
                for i in range(nx):
                    for j in range(ny):
                        c = o + al * (i - nx / 2) * w + dn * (j - ny / 2) * l
                        Q = [c, c + al * (w - .03), c + al * (w - .03) + dn * (l - .03), c + dn * (l - .03)]
                        if not all(In.contains(Point(p)) for p in Q): continue
                        p = [np.array([x, pl.y(x, z) + (T + .09) / pl.n[1], z]) for x, z in Q]
                        if np.cross(p[1] - p[0], p[2] - p[0]) @ pl.n < 0: p = [p[1], p[0], p[3], p[2]]
                        uv = np.array([(322, 642), (478, 642), (478, 958), (322, 958)]) * K.PX
                        for m in (m0, m1): m.add(p, [(0, 1, 2), (0, 2, 3)], uv, ATLAS, (1, 1, 1), 235, pl.n)

    # --- walls ------------------------------------------------------------------------------------
    n = len(ring); used = set()
    pieces = [np.array(w) for w in h['walls']]
    sides = []
    for i in range(n):
        a, b = ring[i], ring[(i + 1) % n]; L = np.linalg.norm(b - a)
        if L < .12: continue
        t = (b - a) / L; out = np.array([-t[1], t[0]]); shape = []
        for k, w in enumerate(pieces):
            u, d = (w[:, [0, 2]] - a) @ t, (w[:, [0, 2]] - a) @ out
            if np.abs(d).max() < .2 and u.min() > -.3 and u.max() < L + .3 and np.ptp(u) > .05:
                u = np.where(u < .2, 0, np.where(u > L - .2, L, u))
                q = Polygon(np.c_[u, w[:, 1]])
                if not q.is_valid: q = q.buffer(0)
                if q.area > .02: shape.append(q.buffer(.004, join_style=2)); used.add(k)
        if not shape:
            y = min(pl.y(*((a + b) / 2)) for pl, *_ in faces) if faces else eave
            shape = [rect(0, low, L, y)]
        S = unary_union(shape + [rect(0, low, L, h['base'] + .4)])
        S = S.intersection(rect(0, low - 1, L, 999))
        if S.is_empty: S = rect(0, low, L, eave)
        if S.geom_type != 'Polygon': S = max(S.geoms, key=lambda g: g.area) if hasattr(S, 'geoms') and len(S.geoms) else rect(0, low, L, eave)
        sides.append(dict(a=a, b=b, L=L, t=t, out=out, S=S.simplify(.01), top=S.bounds[3]))
    for k, w in enumerate(pieces):                              # walls between roofs of different height
        if k not in used:
            q = w if np.ptp(w[:, 1]) > .15 else None
            if q is None: continue
            nn = sum(np.cross(q[i] - q[0], q[i + 1] - q[0]) for i in range(1, len(q) - 1))
            if np.linalg.norm(nn) < .05: continue
            P2 = Polygon(np.c_[(q - q[0]) @ unit(np.cross(UP, unit(nn))), q[:, 1]])
            for m in (m0, m1, m2): m.flat(q, clad if clad != PLASTER else PLASTER, wood if clad != PLASTER else wall)

    gable = lambda s: s['top'] > eave + .9 and not flat
    # the front door goes on the wall that looks at the road, balconies under the sunny or street gable
    door_side = max(sides, key=lambda s: (s['out'] @ facing) * 1.0 + min(s['L'], 9) * .06 - (3 if blocked(*((s['a'] + s['b']) / 2 + s['out'] * .8), f0 + 1) else 0))
    porch = [s for s in sides if gable(s) and s['L'] > 5.5 and not blocked(*((s['a'] + s['b']) / 2 + s['out'] * 1.6), f0 + fh + 1)]
    bal = sorted(porch, key=lambda s: -(s['out'] @ SUN2 + .8 * (s['out'] @ facing)))[:1] if st in ('guest', 'farm', 'larch', 'plain') and (nf > 1 or porch and porch[0]['top'] > eave + 2.6) else []
    if len(porch) > 1 and st == 'guest' and r.random() < .4: bal = porch[:2]
    pitch = r.uniform(2.35, 2.95); size = 'M' if r.random() < .7 else 'L'
    trim = r.random() < .35 and st in ('guest', 'plain', 'farm')
    it.bays = []

    for s in sides:
        L, S, a, t, out = s['L'], s['S'], s['a'], s['t'], s['out']
        at = lambda u, y, d=0.: np.array([a[0] + t[0] * u + out[0] * d, y, a[1] + t[1] * u + out[1] * d]); yaw = np.arctan2(-t[1], t[0])
        gnd = lambda u: ground(a[0] + t[0] * np.asarray(u) + out[0] * .3, a[1] + t[1] * np.asarray(u) + out[1] * .3)
        # hidden behind a neighbour: only if he reaches up to the eaves, else the upper floors look out over him
        blind = [blocked(*(a + t * L * u + out * .7), max(f0 + 1, min(eave, s['top']) - 1.3)) for u in (.15, .5, .85)]
        holes, wins = [], []
        isbal = any(s is b for b in bal)
        def hole(kit, u, y, W, H, flush=False):
            if not S.buffer(-.12).contains(rect(u - W / 2, y, u + W / 2, y + H)): return False
            if any(abs(u - o[0]) < (W + o[2]) / 2 + .15 and y < o[1] + o[3] + .1 and o[1] < y + H + .1 for o in holes): return False
            holes.append((u, y, W, H, flush)); wins.append(kit); return True
        decks = []
        if not all(blind) and L > 1.6:
            if st == 'church': pass
            elif st in ('barn', 'shed'):
                if s is door_side:
                    if st == 'barn': hole(('door', 'barn'), L * r.uniform(.35, .65), max(f0 - .25, float(gnd(L / 2).max()) + .02), 2.7, 2.75, True); [hole(('win', 'S', 0, 0), L * u, f0 + 1.15, .72, .92) for u in ((.12, .88) if L > 8 else ())]
                    elif area > 13 and L > 3 and r.random() < .75:
                        k = max(1, min(3, int((L - .5) / 2.9)))
                        for j in range(k): hole(('door', 'garage'), L * (j + .5) / k, float(gnd(L * (j + .5) / k)[0]) + .06, 2.45, 2.12)
                    else: hole(('win', 'S', 0, 0), L * .3, f0 + 1.1, .72, .92)
                elif L > 3.2 and r.random() < (.6 if st == 'barn' else .92):
                    for j in range(max(1, int(L / 4))): hole(('win', 'S', 0, 0), L * (j + .5) / max(1, int(L / 4)), f0 + 1.15, .72, .92)
                if st == 'barn' and gable(s): hole(('win', 'S', 0, 0), L / 2, eave + .5, .72, .92)
            else:
                k = int((L - .7) // pitch); k = max(k, 1) if L > 2 else 0
                us = L / 2 + (np.arange(k) - (k - 1) / 2) * min(pitch, (L - .9) / max(k, 1))
                if s is door_side and k:
                    kind = 'house2' if r.random() < .4 and L > 5 else 'house'; W, H = K.DOORS[kind]
                    u = us[min(k - 1, k // 2)] if k > 2 else L * .5; y = f0 + .0
                    if hole(('door', kind), u, y, W, H): s['door'] = u
                if s is not door_side and nf > 1 and L > 6 and r.random() < .16 and near_road(*(a + t * L / 2)) < 26 and abs(float(gnd(us[0])[0]) - f0) < 1.2:
                    hole(('door', 'garage'), us[0], float(gnd(us[0])[0]) + .05, 2.45, 2.12)
                top = nf + (2 if gable(s) else 0)
                for fl in range(top):
                    y = f0 + fl * fh
                    deck = isbal and fl >= 1 and y + 2.3 < s['top'] - .35 and fl <= nf
                    if deck: decks.append(fl)
                    kk = us
                    if fl >= nf:                               # under the roof: fewer and only where they fit
                        kk = [L / 2 - 1.05, L / 2 + 1.05] if s['top'] - y > 2.9 and L > 6 else [L / 2]
                        if fl == nf + 1: kk = [L / 2]
                    for j, u in enumerate(kk):
                        blindhere = blocked(*(a + t * u + out * .7), y + 1)
                        if blindhere or (r.random() < .07 and fl < nf): continue
                        g = float(gnd(u)[0]); shu = int(has_shut and not (isbal and fl >= 1 and False))
                        if deck and (j == len(kk) // 2 or r.random() < .35):
                            if hole(('win', 'D' if r.random() < .6 or L < 7 else 'E', 0, 0), u, y + .04, *((1.02, 2.12))): continue
                        sz = size if fl < nf + 1 else 'S'
                        if fl >= nf and s['top'] - y < 2.4: sz = 'S'
                        if fl == 0 and st == 'larch' and r.random() < .3: sz = 'G'
                        W, H = K.SIZES[sz][:2]; yy = y + (.92 if sz != 'S' else 1.0)
                        if yy < g + .55:                       # the street climbs past this floor: a small window under the ceiling
                            if g + .6 < y + fh - 1.05: hole(('win', 'S', 0, 0), u, max(g + .6, y + 1.0), .72, .92)
                            continue
                        ww = W * 2 + .1 if shu and sz in 'ML' else W
                        if u - ww / 2 < .1 or u + ww / 2 > L - .1: ww = W; shu2 = 0
                        else: shu2 = shu
                        bx = 0 if deck or fl == 0 and r.random() < .5 or st == 'larch' else (1 + int(ox[2] < .3)) if r.random() < .55 else 0
                        if not hole(('win', sz, shu2 if sz in 'ML' else 0, bx), u, yy, W, H): hole(('win', 'S', 0, 0), u, y + 1.0, .72, .92)
        # surfaces of this wall: bands, trims, openings
        gu = gnd(np.linspace(0, L, 5)); gmin = float(gu.min()); gline = lambda u: np.interp(u, np.linspace(0, L, 5), gu)
        stone = st in ('farm', 'barn') and ox[3] < .5
        base = [(-1e3, plinth, STONE if stone else PLASTER, (.42, .40, .36) if stone else np.array(wall) * (.62 if ox[4] < .6 else .9)), (plinth, band, PLASTER, wall), (band, 1e3, clad, wood if clad != PLASTER else wall)]
        off = (float(r.random()), float(r.random()))
        def surface(m, us, ys, cut, fine):
            if isinstance(m, Nothing): return
            us, ys = sorted(set(np.round(us, 3))), sorted(set(np.round(ys, 3))); box_ = S.bounds
            for y0, y1 in zip(ys, ys[1:]):
                if y1 - y0 < .004: continue
                lay, tint = next((l, c) for lo, hi, l, c in base if lo - 1e-3 <= (y0 + y1) / 2 < hi)
                for u0, u1 in zip(us, us[1:]):
                    if u1 - u0 < .004: continue
                    c = ((u0 + u1) / 2, (y0 + y1) / 2)
                    if cut and any(abs(c[0] - o[0]) < o[2] / 2 and o[1] < c[1] < o[1] + o[3] for o in holes if not o[4]): continue
                    R_ = rect(u0, y0, u1, y1)
                    if not S.contains(R_):
                        R_ = R_.intersection(S)
                        if R_.is_empty or R_.area < 1e-4: continue
                    tt = tint
                    if trim and cut and lay == PLASTER and any(abs(c[0] - o[0]) < o[2] / 2 + .13 and o[1] - .02 < c[1] < o[1] + o[3] + .13 for o in holes if not o[4]): tt = np.minimum(np.array(wall) * 1.08, .8) if ox[5] < .5 else (.60, .50, .34)
                    for g in getattr(R_, 'geoms', [R_]):
                        if g.geom_type != 'Polygon' or g.area < 1e-4: continue
                        for T_ in ([g] if len(g.exterior.coords) <= 5 or g.convex_hull.area - g.area < 1e-3 else [x for x in triangulate(g) if g.contains(x.representative_point())]):
                            q = np.array(T_.exterior.coords)[:-1]
                            if np.sum(q[:, 0] * np.roll(q[:, 1], -1) - np.roll(q[:, 0], -1) * q[:, 1]) < 0: q = q[::-1]
                            p = np.c_[a[0] + t[0] * q[:, 0], q[:, 1], a[1] + t[1] * q[:, 0]]
                            sz = SIZE[lay]
                            uv = np.c_[q[:, 0] / sz[0] + off[0], -q[:, 1] / sz[1] + off[1]]
                            uv[:, 0] -= np.floor(us[0] / sz[0])
                            m.add(p, [(0, i, i + 1) for i in range(1, len(p) - 1)], uv, lay, tt, 0, (out[0], 0, out[1]), np.clip(1 - (q[:, 1] - gline(q[:, 0])) / 1.1, 0, 1))
        ybase = [low, S.bounds[3], plinth, band] + ([gmin + .3, gmin + 1.1] if gmin + 1.1 < s['top'] else [])
        ybase = [y for y in ybase if low <= y <= S.bounds[3] + 1e-3]
        us = [0, L] + list(np.linspace(0, L, max(2, int(L / 1.6) + 1))); ys = ybase + [eave - .25, eave - .9] + [f0 + k * fh for k in range(nf + 1)]
        for u, y, W, H, fl in holes:
            if fl: continue
            us += [u - W / 2, u + W / 2]; ys += [y, y + H]
            if trim: us += [u - W / 2 - .12, u + W / 2 + .12]; ys += [y + H + .12]
        # thin slivers cost triangles and buy nothing
        def thin(v, need):
            v = sorted(v); out_ = []
            for x in v:
                if out_ and x - out_[-1] < .16 and x not in need: continue
                out_.append(x)
            return out_
        nu = {x for u, y, W, H, fl in holes for x in (u - W / 2, u + W / 2, u - W / 2 - .12, u + W / 2 + .12)} | {0, L}
        ny = {x for u, y, W, H, fl in holes for x in (y, y + H, y + H + .12)} | set(ybase)
        surface(m0, thin(us, nu), thin([y for y in ys if low <= y <= S.bounds[3] + 1e-3], ny), True, True)
        surface(m1, [0, L], ybase + ([eave - .6] if eave - .6 > band else []), False, False)
        # far away: whole storeys with their windows painted on
        done = far_wall(m2, s, st, base, holes, wins, decks, f0, fh, nf, low, eave, wall, wood, clad, has_shut, off, at, out, flat)
        # corner boards and the board that covers the joint between plaster and wood
        if clad in (BOARDS, SIDING) and band < s['top'] - .3 and band > low + .3 and st != 'shed':
            m0.box(at(0, band - .07, 0), np.append(t * L, 0)[[0, 2, 1]], (0, .13, 0), np.array([out[0], 0, out[1]]) * .045, WOOD, dark, 'yYZ')
        for (u, y, W, H, fl), kit in zip(holes, wins):
            if not fl:                                         # the reveal
                z = -K.REVEAL; lay, tint = (PLASTER, np.minimum(np.array(wall) * 1.03, .8)) if (y + H / 2) < band else (WOOD, dark)
                f = [at(u - W / 2, y), at(u + W / 2, y), at(u + W / 2, y + H), at(u - W / 2, y + H)]; g = [p + np.array([out[0], 0, out[1]]) * z for p in f]
                for i, j in ((0, 1), (1, 2), (2, 3), (3, 0)): m0.flat([f[i], f[j], g[j], g[i]], lay, tint, dirt=0)
            v = int(r.integers(8))
            if kit[0] == 'win':
                _, sz, shu, bx = kit
                it.put(('win', sz, shu, bx), at(u, y), yaw, 1, frame, shut, v)
                elev_quad(m1, 'win', sz, shu, frame, shut, at, u, y, W, H)
                if bx: leaf_far(lf1, at, u, y - .22, W + .2, bx - 1)
            else:
                k = kit[1]; c = {'garage': [(.70, .69, .66), (.17, .09, .05), (.42, .42, .40)][int(ox[6] * 3)], 'barn': wood * .85, 'house': [(.17, .085, .04), (.05, .10, .06), (.30, .16, .075)][int(ox[6] * 3)], 'house2': [(.17, .085, .04), (.30, .16, .075), (.10, .10, .11)][int(ox[6] * 3)]}[k]
                it.put(('door', k), at(u, y), yaw, 1, c, c, v)
                elev_quad(m1, 'door', k, 0, c, c, at, u, y, W, H)
        # balconies
        if decks:
            full = r.random() < .75 or L < 8; w = L - .3 if full else L * .66; u0 = (L - w) / 2; dp = 1.12; des = int(ox[7] * 4); fk = 1 + int(ox[2] < .3) if ox[1] < .85 else 0
            col = wood * (1.0 if clad != PLASTER else 1.0)
            for fl in decks:
                y = f0 + fl * fh - .02; ww, uu = w, u0
                if fl >= nf:                                   # as wide as the roof lets it
                    room = S.intersection(LineString([(0, y + 1.5), (L, y + 1.5)]))
                    if room.is_empty: continue
                    x0, _, x1, _ = room.bounds; uu, ww = x0 + .1, x1 - x0 - .2
                    if ww < 2: continue
                if min(near_road(*(a + t * x + out * dp)) for x in (uu, uu + ww / 2, uu + ww)) < .8: continue
                T3, O3 = np.array([t[0], 0, t[1]]), np.array([out[0], 0, out[1]])
                m0.box(at(uu, y - .05), T3 * ww, (0, .05, 0), O3 * dp, BOARDS, col * 1.1, 'xXyYZ'); m0.box(at(uu, y - .20, dp - .12), T3 * ww, (0, .16, 0), O3 * .10, WOOD, col, 'xXyZz')
                m1.box(at(uu, y - .20), T3 * ww, (0, .20, 0), O3 * dp, BOARDS, col, 'xXyYZ')
                for x in np.linspace(uu + .15, uu + ww - .15, max(2, int(ww / 1.3))):
                    m0.box(at(x - .06, y - .20), T3 * .12, (0, .15, 0), O3 * (dp + .14), WOOD, col * 1.05, 'xXyZ', grain='z')
                k = max(1, int(round(ww))); sx = ww / k
                for j in range(k): it.put(('rail', des, fk if fk and (j + int(ox[0] * 3)) % 4 != 3 else 0), at(uu + (j + .5) * sx, y, dp - .06), yaw, sx, col, col)
                it.put(('rail', des, 0), at(uu + .03, y, dp / 2), yaw - np.pi / 2, dp - .1, col, col); it.put(('rail', des, 0), at(uu + ww - .03, y, dp / 2), yaw + np.pi / 2, dp - .1, col, col)
                for x in np.linspace(uu + .02, uu + ww - .12, max(2, int(ww / 3) + 1)): m0.box(at(x, y, dp - .13), T3 * .10, (0, 1.02, 0), O3 * .10, WOOD, col, 'xXzZY', grain='y')
                q = [at(uu, y + .02, dp), at(uu + ww, y + .02, dp), at(uu + ww, y + .98, dp), at(uu, y + .98, dp)]
                rail_quad(m1, q, ww, col); rail_quad(m1, [q[1], at(uu + ww, y + .02), at(uu + ww, y + .98), q[2]], dp, col); rail_quad(m1, [at(uu, y + .02), q[0], q[3], at(uu, y + .98)], dp, col)
                rail_quad(m1, [q[1], q[0], q[3], q[2]], ww, col * .6)
                if fk: leaf_far(lf1, lambda u, y, d=0.: at(u, y, d + dp + .02), uu + ww / 2, y + .76, ww * .95, fk - 1)
                it.bays.append((s, fl))
        s['wins'] = len(wins)
    it.sides = sides; it.door_side = door_side; it.f0 = f0; it.fh = fh; it.nf = nf; it.eave = eave
    return it


# --- simpler levels ----------------------------------------------------------------------------------
# cells of the elevation picture: 4 x 4, each EW x EH metres, drawn from the kit by village.py
EW, EH = 2.9, 2.32
CELLS = {k: i for i, k in enumerate([('win', z, 0, d) for z in 'SMLD' for d in (True, False)] + [('win', z, 1, c) for z in 'ML' for c in ('green', 'brown')] + [('door', 'house'), ('door', 'garage'), ('door', 'barn'), ('rail',)])}


def cell_key(kind, sz, shu, frame, shut):
    """The painted window that comes closest to the real one."""
    dark = frame[0] < .4
    if kind == 'door': return ('door', 'house' if sz == 'house2' else sz)
    sz = {'G': 'L', 'E': 'D'}.get(sz, sz)
    if not shu or sz not in 'ML': return ('win', sz, 0, dark)
    return ('win', sz, 1, 'green' if shut[1] > shut[0] else 'brown')


def elev_quad(m, kind, sz, shu, frame, shut, at, u, y, W, H):
    k = cell_key(kind, sz, shu, frame, shut)
    c = CELLS[k]; cx, cy = c % 4 * 256, c // 4 * 256
    w = W + .06 if not shu else W * 2 + .12; lo = -.06; hi = H + .03
    f = lambda x, h: ((cx + 128 + x / EW * 256) * K.PX, (cy + 250 - (h + .1) / EH * 244) * K.PX)
    p = [(-w / 2, lo), (w / 2, lo), (w / 2, hi), (-w / 2, hi)]
    n = np.cross(at(1, 0) - at(0, 0), UP)
    m.add([at(u + x, y + h, .035) for x, h in p], [(0, 1, 2), (0, 2, 3)], [f(*q) for q in p], ELEV, (1, 1, 1), 0, unit(n))


def rail_quad(m, q, w, col):
    c = CELLS[('rail',)]; cx, cy = c % 4 * 256, c // 4 * 256
    n = max(1, int(round(w / 2.6)))
    for i in range(n):
        a, b = i / n, (i + 1) / n; q0, q1, q2, q3 = (np.asarray(p, float) for p in q)
        p = [q0 + (q1 - q0) * a, q0 + (q1 - q0) * b, q3 + (q2 - q3) * b, q3 + (q2 - q3) * a]
        uv = [((cx + x) * K.PX, (cy + y) * K.PX) for x, y in ((6, 250), (250, 250), (250, 160), (6, 160))]
        m.add(p, [(0, 1, 2), (0, 2, 3)], uv, ELEV, col, 0, unit(np.cross(q1 - q0, q3 - q0)))


def leaf_far(m, at, u, y, w, kind):
    uu = w / 2.0; v0 = 256 * kind * K.PX
    m.add([at(u - w / 2, y - .12, .30), at(u + w / 2, y - .12, .30), at(u + w / 2, y + .38, .12), at(u - w / 2, y + .38, .12)], [(0, 1, 2), (0, 2, 3)],
          [(0, v0 + 252 * K.PX), (uu, v0 + 252 * K.PX), (uu, v0 + 4 * K.PX), (0, v0 + 4 * K.PX)], 0, (.72, .72, .72), LEAF, unit(np.cross(at(1, 0) - at(0, 0), UP) + UP * .6))


ROW = {'green': 0, 'brown': 1, 'bare': 2, 'wood': 3, 'balcony': 4, 'woodbalcony': 5, 'shingle': 6, 'ground': 7}


def distant(m, h, small, st, clad, wall, wood, band, roof_layer, roof_tint, f0, fh, nf, low, has_shut):
    """A house never seen from nearer than 300 m: four painted walls and a gable. False if its plan is no rectangle."""
    R = h['P'].minimum_rotated_rectangle
    if h['P'].area < .70 * R.area or h['P'].area > 700: return False
    q = np.array(R.exterior.coords)[:4]
    if cross2(q[1] - q[0], q[2] - q[1]) < 0: q = q[::-1]        # counter-clockwise in x, z: the outside is on the right
    if np.linalg.norm(q[1] - q[0]) < np.linalg.norm(q[2] - q[1]): q = np.roll(q, -1, 0)
    flat = h['roof'] == 1000; W = np.linalg.norm(q[2] - q[1]); eave = h['eave']; top = eave if flat else min(h['top'], eave + W * .30); eave = min(eave, top)
    V = lambda p, y: np.array([p[0], y, p[1]]); mid = (q[1] + q[2]) / 2, (q[3] + q[0]) / 2
    levels = [low, eave] if st in ('barn', 'shed', 'church') else [low, f0] + [f0 + k * fh for k in range(1, nf)] + [eave]
    for i in range(4):
        a, b = q[i], q[(i + 1) % 4]; t = b - a; L = np.linalg.norm(t); out = np.array([t[1], 0, -t[0]]) / L; n = max(1, round(L / 2.7))
        def face(p, uv, lay, tint):
            k = np.cross(p[1] - p[0], p[2] - p[0]) @ out > 0; m.add(p, [(0, j, j + 1) if k else (0, j + 1, j) for j in range(1, len(p) - 1)], uv, lay, tint, 0, out)
        for k, (y0, y1) in enumerate(zip(levels, levels[1:])):
            if y1 - y0 < .1: continue
            lay, tint = (clad, wood) if (y0 + y1) / 2 > band else (PLASTER, wall); p = [V(a, y0), V(b, y0), V(b, y1), V(a, y1)]
            if len(levels) > 2 and k:
                row = 'shingle' if lay == SHINGLE else 'wood' if lay != PLASTER else 'bare' if not has_shut else 'green' if int(a[0]) % 2 else 'brown'; u = int(a[1]) % 8; v = [(ROW[row] * 128 + 126 - f * 124) * K.PX for f in (0, .985)]
                face(p, [(u / 8, v[0]), ((u + n) / 8, v[0]), ((u + n) / 8, v[1]), (u / 8, v[1])], ROWS, tint)
            else: s = SIZE[lay]; face(p, [(0, -y0 / s[1]), (L / s[0], -y0 / s[1]), (L / s[0], -y1 / s[1]), (0, -y1 / s[1])], lay, tint)
        if i % 2 and not flat: lay, tint = (PLASTER, wall) if clad == PLASTER else (clad, wood); s = SIZE[lay]; face([V(a, eave), V(b, eave), V((a + b) / 2, top)], [(0, 0), (L / s[0], 0), (L / s[0] / 2, -(top - eave) / s[1])], lay, tint)
    d = unit(q[1] - q[0]); o = .3 if small else .9
    if flat: m.flat([V(p, top) for p in q][::-1], PLASTER, (.15, .145, .135), normal=UP); return True
    for a, b, c, e in ((q[0], q[1], mid[0], mid[1]), (q[2], q[3], mid[1], mid[0])):
        w = unit((a + b) / 2 - (c + e) / 2); g = (top - eave) / (W / 2); dd = d if (b - a) @ d > 0 else -d
        p = [V(a - dd * o + w * o, eave - g * o + .15), V(b + dd * o + w * o, eave - g * o + .15), V(c + dd * o, top + .15), V(e - dd * o, top + .15)]; m.flat(p if np.cross(p[1] - p[0], p[2] - p[0])[1] > 0 else p[::-1], roof_layer, roof_tint)
    return True


def far_wall(m, s, st, base, holes, wins, decks, f0, fh, nf, low, eave, wall, wood, clad, has_shut, off, at, out, flat):
    """Storey by storey; storeys with windows take a row of the painted facades (8 bays a row)."""
    L, S = s['L'], s['S']; top = S.bounds[3]
    levels = [low, f0] + [f0 + k * fh for k in range(1, nf + 1) if f0 + k * fh < top - .4] + [top]
    if st in ('barn', 'shed', 'church'): levels = [low, f0, top]
    n = max(1, int(round(L / 2.7)))
    for k, (y0, y1) in enumerate(zip(levels, levels[1:])):
        if y1 - y0 < .05: continue
        fl = k - 1; has = [w for o, w in zip(holes, wins) if y0 <= o[1] < y1]
        lay, tint = next((l, c) for lo, hi, l, c in base if lo - 1e-3 <= (y0 + y1) / 2 < hi)
        R_ = S.intersection(rect(0, y0, L, y1))
        for g in getattr(R_, 'geoms', [R_]):
            if g.is_empty or g.geom_type != 'Polygon' or g.area < .02: continue
            q = np.array(g.simplify(.02).exterior.coords)[:-1]
            if np.sum(q[:, 0] * np.roll(q[:, 1], -1) - np.roll(q[:, 0], -1) * q[:, 1]) < 0: q = q[::-1]
            p = np.array([at(u, y) for u, y in q]); nn = (out[0], 0, out[1])
            tri = [(0, i, i + 1) for i in range(1, len(q) - 1)]
            if g.convex_hull.area - g.area > .05:
                for T_ in triangulate(g):
                    if g.contains(T_.representative_point()):
                        c = np.array(T_.exterior.coords)[:3]
                        if cross2(c[1] - c[0], c[2] - c[0]) < 0: c = c[::-1]
                        m.add([at(u, y) for u, y in c], [(0, 1, 2)], c / SIZE[lay] * [1, -1], lay, tint, 0, nn)
                continue
            if has and fl >= 0 and y1 - y0 > 1.8 and st != 'shed':
                deck = fl in decks
                row = ('woodbalcony' if lay != PLASTER else 'balcony') if deck else 'shingle' if lay == SHINGLE else 'wood' if lay != PLASTER else 'bare' if not has_shut else 'green' if ROW and wall is not None and s.get('green', True) else 'brown'
                gab = top > eave + .9 and y1 == top
                h_ = 2.75 if not gab else 2.75
                b = n if not gab else max(1, n)
                u0 = float(int(off[0] * 8))
                uv = np.c_[(u0 + q[:, 0] / L * b) / 8, (ROW[row] * 128 + 126 - np.clip((q[:, 1] - y0) / h_, 0, .985) * 124) * K.PX]
                m.add(p, tri, uv, ROWS, tint, 0, nn)
            else:
                m.add(p, tri, q / SIZE[lay] * [1, -1] + off, lay, tint, 0, nn)
