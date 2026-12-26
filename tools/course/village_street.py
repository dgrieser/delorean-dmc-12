"""Everything between the houses and the road: fences, hedges, garden walls, beds, fountain, maypole,
lamps, a bus stop and the chapel at the entrance of the village."""
import re, os
import numpy as np
from shapely.geometry import LineString, Point, Polygon, box as rect
from shapely.ops import unary_union
from village_mesh import *
from village_house import Item, clean
from village_bridge import strip
import village_kit as K
import village_things as things

FROM, TO = 5552, 6618                            # the village on the lap
KERB = 1.55                                      # fences stand behind the pavement
CHAPEL = 'chapel'


def adjust(c, H, trees=None):
    """Give some houses a role, and make room for the chapel."""
    churches = [h for h in H if h['use'].endswith(('_3041', '_3043'))]
    for h in churches: h['style'] = 'church'
    square = np.array([-228., 435.])                          # where the side roads meet
    inn = min((h for h in H if h['P'].area > 150 and h['top'] - h['base'] > 9 and h['dist'] < 9 and 6030 < h['s'] < 6100), key=lambda h: Point(square).distance(h['P']), default=None)
    if inn: inn['style'], inn['inn'] = 'guest', True
    # the chapel: inside the first bend, clear of trees and houses
    best = None
    for x in np.arange(62, 104, 1.5):
        for z in np.arange(282, 322, 1.5):
            d, i = c.tree.query([x, z]); free = d - c.half[i]
            if not 9.5 < free < 21: continue
            t = 9 if trees is None else np.min(np.hypot(trees[:, 0] - x, trees[:, 1] - z))
            h = min(Point(x, z).distance(q['P']) for q in H if q['dist'] < 60)
            score = min(t, 9) + .6 * min(h, 14) - .12 * abs(free - 11)
            if best is None or score > best[0]: best = (score, x, z)
    _, x, z = best; o = np.array([x, z]); d, i = c.tree.query([c.line[5585][0], c.line[5585][1]]); face = unit(c.line[5575] - o)
    # the door looks at the road, the choir away from it
    A = face; B = np.array([-A[1], A[0]]); f = lambda a, b: tuple(o + A * a + B * b)
    P = Polygon([f(4.6, -3.1), f(4.6, 3.1), f(-4.2, 3.1), f(-6.4, 1.5), f(-6.4, -1.5), f(-4.2, -3.1)])
    e = np.c_[P.exterior.segmentize(1.).xy]; g = c.ground(e[:, 0], e[:, 1]); base = float(np.median(g))
    print('chapel at %.0f, %.0f' % (x, z), 'trees %.1f m away' % (99 if trees is None else np.min(np.hypot(trees[:, 0] - x, trees[:, 1] - z))))
    H.append(dict(id=CHAPEL, P=P, o=o, A=A, B=B, base=base, foot=float(g.min()), eave=base + 4.6, top=base + 17.5, dist=float(c.tree.query(e)[0].min()), s=5580, use='chapel', roofs=[], walls=[], floor=[]))
    return H


def arch(w, h, n=8):
    """Outline of a round-headed opening, sill at 0."""
    a = np.linspace(0, np.pi, n + 1); return [(-w / 2, 0), (w / 2, 0)] + [(np.cos(t) * w / 2, h - w / 2 + np.sin(t) * w / 2) for t in a[0:]]


def chapel(h, ground):
    it = Item(CHAPEL); it.near, it.h = h['dist'], h; it.style = 'chapel'; o, A, B = h['o'], h['A'], h['B']
    f0 = float(np.median(ground(*np.c_[h['P'].exterior.xy].T))) + .35; low = h['foot'] - 1.
    P = lambda a, b, y: np.array([o[0] + A[0] * a + B[0] * b, y, o[1] + A[1] * a + B[1] * b]); V = lambda a, b, y=0.: P(a, b, y) - P(0, 0, 0) * [1, 0, 1]
    white, trim, shingle = (.77, .76, .72), (.66, .52, .28), (.17, .125, .09)
    eave, ridge = f0 + 4.3, f0 + 8.2; ring = [(4.6, -3.1), (4.6, 3.1), (-4.2, 3.1), (-6.4, 1.5), (-6.4, -1.5), (-4.2, -3.1)]
    if np.cross(V(1, 0), V(0, 1))[1] > 0: turn = 1            # orientation of the ring seen from above
    else: turn = -1
    for m, lod in zip(it.lod, (0, 1, 2)):
        def face(q, lay, tint, **k):
            q = [np.asarray(p, float) for p in q]; c = sum(q) / len(q); n = unit(np.cross(q[1] - q[0], q[2] - q[0])); out = c - P(-1, 0, c[1])
            if n @ out < 0 and abs(n[1]) < .99: q = q[::-1]
            m.flat(q, lay, tint, **k)
        for (a0, b0), (a1, b1) in zip(ring, ring[1:] + ring[:1]):
            L = np.hypot(a1 - a0, b1 - b0); n = max(1, int(L / 1.4)) if lod == 0 else 1
            ys = [low, f0 + .1, f0 + 1.2, f0 + 3.2, eave] if lod == 0 else [low, f0 + .1, eave]
            for i in range(n):
                p, q = (a0 + (a1 - a0) * i / n, b0 + (b1 - b0) * i / n), (a0 + (a1 - a0) * (i + 1) / n, b0 + (b1 - b0) * (i + 1) / n)
                for y0, y1 in zip(ys, ys[1:]): face([P(*p, y0), P(*q, y0), P(*q, y1), P(*p, y1)], PLASTER, trim if y1 < f0 + .2 else white, dirt=.7 if y0 < f0 else .12)
            # cornice
            if lod < 2: u = unit(V(a1 - a0, b1 - b0)); w = unit(P((a0 + a1) / 2, (b0 + b1) / 2, 0) - P(-1, 0, 0)); face([P(a0, b0, eave - .28) + w * .10, P(a1, b1, eave - .28) + w * .10, P(a1, b1, eave) + w * .2, P(a0, b0, eave) + w * .2], PLASTER, trim)
        # roof: gable over the door, hipped over the choir, steep, shingled
        ov = .45; g = 5.0; R0, R1 = P(g, 0, ridge), P(-4.0, 0, ridge); k = (ridge - eave) / 3.1; e = eave - ov * k
        s1, s2 = 3.1 + ov, 1.5 + .35; cs = [P(g, -s1, e), P(-4.4, -s1, e), P(-6.9, -s2, e), P(-6.9, s2, e), P(-4.4, s1, e), P(g, s1, e)]
        for q in ([cs[0], cs[1], R1, R0], [cs[1], cs[2], R1], [cs[2], cs[3], R1], [cs[3], cs[4], R1], [cs[4], cs[5], R0, R1]):
            face([p + UP * .10 for p in q], SHINGLE, shingle, size=(2.6, 2.6))
            if lod < 2:
                c = sum(q) / len(q); q2 = [np.asarray(p) - UP * .04 for p in q]; n = np.cross(q2[1] - q2[0], q2[2] - q2[0]); m.flat(q2 if n[1] < 0 else q2[::-1], BOARDS, (.14, .08, .045))
        for a, b in ((cs[0], R0), (R0, cs[5])): face([a - UP * .12, b - UP * .12, b + UP * .12, a + UP * .12], WOOD, (.10, .055, .03))
        for y0, y1, w0, w1 in ((eave, ridge - .3, 3.1, .24),): face([P(4.6, -w0, y0), P(4.6, w0, y0), P(4.6, w1, y1), P(4.6, -w1, y1)], PLASTER, white)
        # tower over the door: shaft, clock storey, onion
        t, top = 1.55, f0 + 11.6
        for (a0, b0), (a1, b1) in (((3.0 - t, -t), (3.0 + t, -t)), ((3.0 + t, -t), (3.0 + t, t)), ((3.0 + t, t), (3.0 - t, t)), ((3.0 - t, t), (3.0 - t, -t))):
            ys = [f0 + 5.4, f0 + 8.2, f0 + 8.45, top - .35, top]
            for y0, y1 in zip(ys, ys[1:]):
                q = [P(a0, b0, y0), P(a1, b1, y0), P(a1, b1, y1), P(a0, b0, y1)]; c = (q[0] + q[2]) / 2; n = np.cross(q[1] - q[0], q[2] - q[0]); q = q if n @ (c - P(3.0, 0, c[1])) > 0 else [q[1], q[0], q[3], q[2]]
                w = unit(np.cross(q[1] - q[0], q[2] - q[0])); band = y1 - y0 < .5
                q = [p + w * (.07 if band else 0) for p in q]; m.flat(q, PLASTER, trim if band else white, dirt=.1)
                if y0 == f0 + 8.45 and lod < 2 or y0 == f0 + 8.45:
                    cc = c + w * .03; u = unit(q[1] - q[0])
                    # sound window with louvres, and the clock above
                    oy = f0 + 8.7; w_ = [cc * [1, 0, 1] + u * x + UP * (oy + y) for x, y in arch(.95, 1.35, 6 if lod == 0 else 3)]
                    m.flat(w_, SIDING, (.055, .045, .035), size=(1.9, 1.3)); r = .52; a = np.arange(16) / 16 * 2 * np.pi; cy = f0 + 10.72
                    if lod < 2: m.add([cc * [1, 0, 1] + u * np.cos(v) * r + UP * (cy + np.sin(v) * r) + w * .02 for v in a], [(0, i, i + 1) for i in range(1, 15)], [((832 + np.cos(v) * 60) * K.PX, (704 - np.sin(v) * 60) * K.PX) for v in a], ATLAS, (1, 1, 1), 60, w)
        # eight-sided onion, shingled dark, gilt ball and cross
        seg = 8 if lod < 2 else 6; pr = [(2.35, 0), (2.02, .30), (1.55, .62), (1.38, .95), (1.62, 1.45), (1.78, 1.95), (1.62, 2.5), (1.18, 3.05), (.66, 3.55), (.34, 4.05), (.17, 4.6), (.07, 5.15)]
        if lod == 2: pr = pr[::2] + [pr[-1]]
        m.lathe(P(3.0, 0, top), pr, seg if lod else 16, SHINGLE, (.135, .125, .115), turn=np.pi / 8 + np.arctan2(A[1], A[0]))
        m.lathe(P(3.0, 0, top - .02), [(0, 0), (2.33, 0.01)], 8, BOARDS, (.14, .08, .045))
        gold = (.80, .55, .14); m.lathe(P(3.0, 0, top + 5.1), [(.02, 0), (.17, .14), (.19, .22), (.10, .36), (0, .40)], 8 if lod == 0 else 5, PLASTER, gold, METAL)
        m.box(P(3.0, 0, top + 5.4) + V(-.025, -.025), V(.05, 0), (0, 1.1, 0), V(0, .05) if np.cross(V(1, 0), UP) @ V(0, 1) > 0 else V(0, .05), PLASTER, gold, gloss=METAL) if lod < 2 else None
        m.box(P(3.0, 0, top + 6.0) + V(-.025, -.30), V(.05, 0), (0, .05, 0), V(0, .60), PLASTER, gold, gloss=METAL) if lod < 2 else None
        # round-headed windows, door with steps
        def opening(a, b, da, db, w, hh, y, door=False):
            n = unit(V(da, db)); u = unit(np.cross(UP, n)); c = P(a, b, 0)
            pts = arch(w, hh, 10 if lod == 0 else 4); big = arch(w + .34, hh + .17, 10 if lod == 0 else 4)
            m.flat([c + n * .02 + u * x + UP * (y + v - (.12 if not door else 0)) for x, v in big], PLASTER, trim)
            m.flat([c + n * .035 + u * x + UP * (y + v) for x, v in pts], BOARDS if door else ATLAS, (.13, .07, .035) if door else (.35, .38, .42), gloss=0 if door else 240, size=None if door else (1e5, 1e5), off=(0, 0) if door else (.60, .5))
            if lod == 0 and not door:
                for x in (-w / 6, w / 6): m.box(c + n * .036 + u * (x - .012) + UP * y, u * .024, (0, hh - .12, 0), n * .02, PLASTER, (.06, .06, .06), 'xXZ', 100)
                for v in np.arange(.3, hh - .3, .3): m.box(c + n * .036 - u * w / 2 + UP * (y + v), u * w, (0, .02, 0), n * .02, PLASTER, (.06, .06, .06), 'yYZ', 100)
        for a in (-2.4, .6):
            for s in (-1, 1): opening(a, 3.1 * s, 0, s, .95, 2.1, f0 + 1.5)
        opening(-6.4, 0, -1, 0, .8, 1.7, f0 + 1.7); opening(4.6, 0, 1, 0, 1.3, 2.5, f0, True); opening(4.6, 0, 1, 0, .8, .8, f0 + 3.2)
        if lod == 0:
            for i in range(3): X = V(.36, 0); Z = V(0, 2.2); s = np.cross(X, UP) @ Z > 0; m.box(P(4.6 + .36 * i, -1.1 if s else 1.1, f0 - .9 - .16 * i), X, (0, .9, 0), Z if s else -Z, STONE, K.STONEGREY, 'xXYzZ')
    n = V(1, 0)
    return it


def roles(it, r, ground, near_road, c):
    """Benches, tubs, wood stacks and flower beds round one house."""
    f0 = it.f0; ds = it.door_side
    def spot(s, u, d): return s['a'] + s['t'] * u + s['out'] * d
    def fit(kit, s, u, d, w, dp, **k):
        p = spot(s, u, d); q = [spot(s, u + x, d + y) for x in (-w / 2, w / 2) for y in (0, dp)]
        if u - w / 2 < .1 or u + w / 2 > s['L'] - .1 or min(near_road(*x) for x in q) < KERB + .1: return False
        g = [float(ground(*x)[0]) for x in q]
        if max(g) - min(g) > .45: return False
        it.put(kit, (p[0], min(g) + .02 if max(g) - min(g) < .2 else np.mean(g), p[1]), np.arctan2(-s['t'][1], s['t'][0]), **k); return True
    if it.style in ('guest', 'farm', 'shingle', 'plain', 'larch') and 'door' in ds:
        u = ds['door']
        if r.random() < .55: fit(('planter',), ds, u - 1.35, .45, .8, .4)
        if r.random() < .45: fit(('planter',), ds, u + 1.35, .45, .8, .4)
        if r.random() < .55: fit(('bench',), ds, u + (2.7 if r.random() < .5 else -2.7), .32, 1.8, .6)
    for s in it.sides:
        if s['L'] < 3.4: continue
        m = (s['a'] + s['b']) / 2; road = near_road(*(m + s['out'] * 1.5))
        if road > 24 or road < 1.6: continue
        if (it.style in ('barn', 'shed') and s is not ds and r.random() < .35) or (it.style == 'farm' and s is not ds and r.random() < .2):
            for j in range(int(r.integers(1, 3))): fit(('wood',), s, s['L'] * .3 + 2.8 * j, .04, 2.75, .6)
        elif it.style not in ('barn', 'shed', 'church') and r.random() < .6:
            u0, u1 = .4, s['L'] - .4; gaps = [(s['door'] - 1.9, s['door'] + 1.9)] if s is ds and 'door' in s else []
            for a in np.arange(u0, u1 - 1.4, 1.5):
                if any(g0 < a + 1.5 and a < g1 for g0, g1 in gaps): continue
                p, q = spot(s, a, .5), spot(s, a + 1.5, .5)
                if min(near_road(*p), near_road(*q)) < KERB + .3: continue
                gp, gq = float(ground(*p)[0]), float(ground(*q)[0]); uu = r.random()
                for d, hh, lf in ((.0, .55, it.leaf[0]), (-.25, .62, it.leaf[0]), (0., .55, it.leaf[1])):
                    pp, qq = spot(s, a, .5 + d), spot(s, a + 1.5, .5 + d)
                    lf.add([(pp[0], gp - .06, pp[1]), (qq[0], gq - .06, qq[1]), (qq[0], gq + hh, qq[1]), (pp[0], gp + hh, pp[1])], [(0, 1, 2), (0, 2, 3)], [(uu, .748), (uu + .75, .748), (uu + .75, .502), (uu, .502)], 0, (.72, .72, .72), LEAF, unit([s['out'][0], .5, s['out'][1]]))


def build(c, items, ground, near_road, work):
    r = np.random.default_rng(21); out, solids = [], []
    for k, it in enumerate(items):
        if it.style == CHAPEL: continue
        if it.near < 34 and it.fit is not None: roles(it, np.random.default_rng(k + 99), ground, near_road, c)
        if it.h.get('inn'): inn(it, ground)
    near = [it for it in items if it.near < 40]; built = unary_union([it.h['P'].buffer(.25) for it in near])
    doors = []
    for it in near:
        for q in it.fit:
            if q['kit'][0] == 'door': doors.append(((q['pos'][0], q['pos'][2]), 2.0 if q['kit'][1].startswith('house') else 2.6))
    yards = np.load(f'{work}/yards.npy')                       # paved ground beside the street (terrain.py maps)
    paved = lambda x, z: yards[np.clip(int(round(z + 1500)), 0, 2999), np.clip(int(round(x + 1500)), 0, 2999)] / 255
    trees = np.load(f'{work}/trees.npz') if os.path.exists(f'{work}/trees.npz') else None; trees = np.c_[trees['x'], trees['z']] if trees is not None else np.zeros((0, 2)); trees = trees[c.tree.query(trees)[0] < 40] if len(trees) else trees
    s = np.arange(FROM, TO); P = lambda s, l, up=0.: c.place(np.atleast_1d(np.asarray(s, float)), np.atleast_1d(np.asarray(l, float)), up)
    chunks = {}
    def chunk(side, x):
        k = (side, int((x - FROM) // 24))
        if k not in chunks: chunks[k] = it = Item(f'yard{side}_{k[1]}', 'street'); it.near = 0; it.style = 'yard'
        return chunks[k]
    # shapes nothing else may stand on; the first are the television cameras, which must not end up in a hedge
    cams = os.path.join(os.path.dirname(os.path.abspath(__file__)), '../../web/js/race/trackside.js')
    cameras = [Point(float(x), float(z)).buffer(3.) for x, z in re.findall(r'x: ([-\d.]+), y: [-\d.]+, z: ([-\d.]+)', open(cams).read())] if os.path.exists(cams) else []
    taken = list(cameras)
    def free(poly): return not built.intersects(poly) and not any(t.intersects(poly) for t in taken)

    # --- landmarks of the square and the stops: first come, first served
    def stand(kit, s0, s1, side, w, d, back=None, turn=0., solid=True):
        """First free place along the road for something w wide and d deep, its front towards the road."""
        for x in np.arange(s0, s1, 1.5 if s1 > s0 else -1.5):
            l = c.half[int(x)] + (KERB + .15 if back is None else back); A = P([x - w / 2, x + w / 2, x + w / 2, x - w / 2], side * np.array([l, l, l + d, l + d])); q = Polygon(A[:, [0, 2]])
            if not q.is_valid or not free(q) or any(q.distance(Point(p)) < rr for p, rr in doors): continue
            g = ground(A[:, 0], A[:, 2])
            if np.ptp(g) > .55 or min(near_road(*p[[0, 2]]) for p in A) < .95: continue
            o = P(x, side * (l + d / 2))[0]; t = c.t[int(x)] * (1 if side < 0 else -1); y = float(np.mean(g)) - .02      # front looks at the road
            o3 = o; o3[1] = y; it = chunk(side, x); it.put((kit,), o3, np.arctan2(-t[1], t[0]) + turn); taken.append(q.buffer(.5))
            if solid: solids.append([[round(float(p[0]), 2), round(float(p[2]), 2)] for p in A])
            print(kit, 's %.0f side %d' % (x, side)); return x, l
        print('no room for', kit); return None
    m = stand('maypole', 6096, 6060, -1, 1.2, 1.2, 4.2) or stand('maypole', 6100, 6200, -1, 1.2, 1.2, 3.0) or stand('maypole', 6000, 6200, 1, 1.2, 1.2, 2.5)
    stand('fountain', 6098, 6135, -1, 4.8, 2.0) or stand('fountain', 6060, 6200, 1, 4.8, 2.0) or stand('fountain', 5960, 6300, -1, 4.8, 2.0)
    b = stand('bus_shelter', 6290, 6450, -1, 4.2, 1.9) or stand('bus_shelter', 6120, 6600, 1, 4.2, 1.9)
    if b: stand('bus_sign', b[0] + 3.4, b[0] + 8, -1, .3, .3, 1.45, solid=False)

    # --- what divides garden and street
    eyes = [(int(i), 1 if (np.array(t.centroid.coords[0]) - c.line[i]) @ c.right[i] > 0 else -1) for t, i in ((t, c.tree.query(t.centroid.coords[0])[1]) for t in cameras)]
    pick = ['picket', 'board', 'hedge', 'wall', 'iron', 'hedge', 'picket', 'bed']
    for side in (-1, 1):
        edge = c.half[s] + KERB; q = c.line[s] + c.right[s] * (side * edge)[:, None]
        room = np.array([next((d for d in np.arange(0, 6, .5) if built.contains(Point(p + n * side * d)) or any(t.contains(Point(p + n * side * d)) for t in taken)), 6.) for p, n in zip(q, c.right[s])])
        hard = np.array([np.mean([paved(*(p + n * side * d)) for d in (1., 2.5, 4.)]) for p, n in zip(q, c.right[s])])
        door = np.array([any(np.hypot(*(p - np.array(e))) < rr + 5.5 and abs((np.array(e) - p) @ t) < rr for e, rr in doors) for p, t in zip(q, c.t[s])])
        ok = (room > 1.6) & (hard < .42) & ~door
        i = np.flatnonzero(np.diff(np.r_[0, ok.astype(int), 0]))
        for a, b in zip(i[::2], i[1::2]):
            if b - a < 5: continue
            cuts = [a]
            while cuts[-1] < b: cuts.append(min(b, cuts[-1] + int(r.integers(12, 26))) if b - cuts[-1] > 30 else b)
            last = None
            for u, v in zip(cuts, cuts[1:]):
                kind = pick[r.integers(len(pick))]
                while kind == last: kind = pick[r.integers(len(pick))]
                last = kind; far = room[u:v].min() > 5.5 and not any(it.h['P'].distance(LineString([q[u], q[v - 1]])) < 22 for it in near)
                if far: kind = 'board'                         # meadow: a pasture fence
                if kind in ('hedge', 'wall') and any(sd == side and s[u] - 14 < x < s[v - 1] + 14 for x, sd in eyes): kind = last = 'board' if last != 'board' else 'picket'      # a camera films across it
                divide(kind, c, chunk, s[u] + .3, s[v - 1] + (.0 if v < b else -.3), side, KERB, ground, r, solids)
    # lamps
    x = FROM + 14; side = 1
    while x < TO:
        for sd in (side, -side):
            l = c.half[int(x)] + KERB - .22; p = P(x, sd * l)[0]; q = Point(p[0], p[2])
            if near_road(p[0], p[2]) > .9 and free(q.buffer(.35)):
                it = chunk(sd, x); p[1] = float(ground(p[0], p[2])[0]); t = c.t[int(x)]; it.put(('street_lamp',), p, np.arctan2(-t[1], t[0])); solids.append([round(float(p[0]), 2), round(float(p[2]), 2), .1]); break
        side = -side; x += r.uniform(33, 40)
    # poles across the meadow before the village
    for x in (5474, 5511, 5548):
        p = P(x, -(c.half[int(x)] + 6.5))[0]; p[1] = float(ground(p[0], p[2])[0]); it = Item(f'pole{x}', 'street'); it.near = 0; it.style = 'pole'; t = c.t[int(x)]; it.put(('power_pole',), p, np.arctan2(-t[1], t[0]) + np.pi / 2); it.lod[0].box(p - [.05, .3, .05], (.1, 0, 0), (0, .05, 0), (0, 0, .1), WOOD, K.OLDWOOD); out.append(it)
    things.furnish(c, items, ground, near_road, chunk, free, taken, doors, solids, paved, trees, built, (FROM, TO), KERB)
    done = [it for it in chunks.values() if it.fit or it.lod[0].parts]
    # an item needs some mesh of its own at every level it is seen on; simple stand-ins for the fittings
    for it in done + out: stand_in(it)
    return done + out, solids


def stand_in(it):
    """Coarse level: fittings of street items as they are, minus the small ones."""
    for f in it.fit:
        k = f['kit'][0]
        if k in ('maypole', 'fountain', 'bus_shelter', 'street_lamp', 'power_pole', 'bus_sign'):
            it.lod[1].merge((K.maypole(lite=True) if k == 'maypole' else getattr(K, k)())[0], f['pos'], f['yaw'])
        if k in things.FAR: it.lod[1].merge(things.build(f['kit'], True)[0], f['pos'], f['yaw'], tints=(f['a'], f['b'])); it.leaf[1].merge(things.build(f['kit'], True)[1], f['pos'], f['yaw'])
        if k == 'fence':
            c, s = np.cos(f['yaw']), np.sin(f['yaw']); t = np.array([c, 0, -s]) * f['sx']; h = f.get('shear', 0.); o = f['pos']; tint = np.array(f['a'])
            lo, hi, d = ((.10, .93, .62), (.18, .93, .8), (.30, 1.12, .35))[f['kit'][1]]
            q = [o - t + [0, lo - h, 0], o + t + [0, lo + h, 0], o + t + [0, hi + h, 0], o - t + [0, hi - h, 0]]
            for w in (q, [q[1], q[0], q[3], q[2]]): it.lod[1].flat(w, BOARDS if f['kit'][1] < 2 else PLASTER, tint * d)
    if not it.lod[0].parts and it.fit: o = it.fit[0]['pos']; it.lod[0].box(o - [.02, .35, .02], (.04, 0, 0), (0, .04, 0), (0, 0, .04), WOOD, K.OLDWOOD)


def divide(kind, c, chunk, a, b, side, off, ground, r, solids):
    """One stretch of fence, hedge, wall or border from a to b."""
    L = b - a
    if L < 3: return
    P = lambda x, l: c.place(np.atleast_1d(np.asarray(x, float)), side * np.atleast_1d(np.asarray(l, float)), 0.)
    half = lambda x: np.interp(x, np.arange(c.n), c.half) + off
    def feet(x, l): q = P(x, l); q[:, 1] = ground(q[:, 0], q[:, 2]); return q
    h = {'picket': 1., 'board': .95, 'hedge': 1.3, 'wall': .8, 'iron': 1.15, 'bed': 0}[kind]
    if h: solids.append(dict(s0=round(a, 1), s1=round(b, 1), side=side, lateral=round(float(half(np.array([a, b])).min()), 2), height=h))
    if kind in ('picket', 'board', 'iron'):
        n = max(1, int(round(L / 2))); x = np.linspace(a, b, n + 1); q = feet(x, half(x)); w = np.array([(.20, .165, .135), (.62, .61, .57), (.24, .135, .07), (.12, .07, .045)][r.integers(4)] if kind == 'picket' else (.19, .155, .125)) * r.uniform(.85, 1.1)
        for i in range(n):
            d = q[i + 1] - q[i]; l = np.hypot(d[0], d[2]); o = (q[i] + q[i + 1]) / 2; it = chunk(side, x[i])
            t = np.array([d[0], d[2]]) / l * (1 if side < 0 else -1); sh = d[1] / 2 * (1 if side < 0 else -1)
            it.put(('fence', {'picket': 0, 'board': 1, 'iron': 2}[kind]), o, np.arctan2(-t[1], t[0]), l / 2, w, w); it.fit[-1]['shear'] = sh
    elif kind == 'hedge':
        h, w = r.uniform(.95, 1.55), r.uniform(.6, .85); tint = np.array([(1., 1., .9), (.8, .95, .75), (1.15, 1.05, .75)][r.integers(3)])
        prof = [(0, -.1), (-.04, .35), (.0, .80), (.10, .97), (.30, 1.03), (.70, 1.02), (.92, .95), (1.0, .75), (1.03, -.1)]
        for x0 in np.arange(a, b - .5, 12):
            x1 = min(b, x0 + 12); x1 = b if b - x1 < 3 else x1
            if x0 > a and b - x0 < 3: break                  # the piece before already reaches the end
            it = chunk(side, x0)
            for m, step in ((it.lod[0], .8), (it.lod[1], 4.)):
                x = np.linspace(x0, x1, max(2, int(round((x1 - x0) / step)) + 1)); nz = np.random.default_rng(int(x0)); g = [np.interp(x, np.linspace(x0, x1, 9), nz.normal(0, .035, 9)) for _ in prof]
                rows = [feet(x, half(x) + .12 + u * w + g[k] * (step < 1)) for k, (u, v) in enumerate(prof)]
                base = feet(x, half(x) + .12 + w / 2)[:, 1]
                for k, (u, v) in enumerate(prof): rows[k][:, 1] = base + v * h + (g[k - 1] * .8 if step < 1 and k in (3, 4, 5, 6) else 0)
                up = np.r_[0, np.cumsum(np.hypot(*(np.diff(prof, axis=0) * [w, h]).T))]          # the leaves keep their size round the outline
                for k in range(len(prof) - 1):
                    strip(m, rows[k], rows[k + 1], HEDGE, tint, 'n', side > 0, (.0, .0), v0=(-up[k], -up[k + 1]), size=(1.3, 1.3))
                for e, fl in ((0, 1), (-1, 0)):
                    q = [w_[e] for w_ in rows]; q = q if (fl == 1) == (side > 0) else q[::-1]; m.flat(q, HEDGE, tint)
            x = np.arange(x0, x1 - .4, .9)
            for u in x:
                u1 = min(u + 1.1, x1); o = r.random()
                for l0, l1, y0, y1 in ((.03, .10, .72, 1.10), (.30, .34, .92, 1.12), (.66, .62, .90, 1.12)):
                    p, q = feet(u, half(u) + .12 + l0 * w)[0], feet(u1, half(u1) + .12 + l0 * w)[0]; bp, bq = (feet(z, half(z) + .12 + w / 2)[0][1] for z in (u, u1)); d = P(u, half(u) + 1)[0] - P(u, half(u))[0]; d = unit([d[0], 0, d[2]]) * (l1 - l0) * w
                    p[1], q[1] = bp + y0 * h, bq + y0 * h; it.leaf[0].add([p, q, q + d + UP * (y1 - y0) * h, p + d + UP * (y1 - y0) * h], [(0, 1, 2), (0, 2, 3)], [(o, .996), (o + .5, .996), (o + .5, .76), (o, .76)], 0, np.array(tint) * (.60, .74, .48), LEAF, unit([-d[0] * 3, .8, -d[2] * 3]))
    elif kind == 'wall':
        h = r.uniform(.55, .85); lay, tint, cap = [(DRY, (.42, .40, .355), None), (STONE, (.42, .40, .355), 1), (PLASTER, (.70, .68, .62), 1)][r.integers(3)]; w = .38
        for x0 in np.arange(a, b - .5, 12):
            x1 = min(b, x0 + 12); x1 = b if b - x1 < 3 else x1
            if x0 > a and b - x0 < 3: break                  # the piece before already reaches the end
            it = chunk(side, x0)
            for m, step in ((it.lod[0], 1.5), (it.lod[1], 6.)):
                x = np.linspace(x0, x1, max(2, int(round((x1 - x0) / step)) + 1)); H = lambda l, up: (lambda q, g: np.c_[q[:, 0], g + up, q[:, 2]])(P(x, half(x) + l), np.interp(x, [x0, (x0 + x1) / 2, x1], feet([x0, (x0 + x1) / 2, x1], half(np.array([x0, (x0 + x1) / 2, x1])) + w / 2)[:, 1]))
                strip(m, H(.1, -.5), H(.1, h), lay, tint, 'y', side > 0, (.9, .0), size=(1.7, 1.7) if lay != PLASTER else None); strip(m, H(.1 + w, -.5), H(.1 + w, h), lay, tint, 'y', side < 0, (.9, 0.), size=(1.7, 1.7) if lay != PLASTER else None)
                o, u = (.05, .07) if cap else (0, .0); ct = (.44, .42, .38)
                strip(m, H(.1 - o, h + u), H(.1 + w + o, h + u), CONCRETE if cap else lay, ct, 'n', side > 0, .5)
                if cap: strip(m, H(.1 - o, h), H(.1 - o, h + u), CONCRETE, ct, 'n', side > 0); strip(m, H(.1 + w + o, h), H(.1 + w + o, h + u), CONCRETE, ct, 'n', side < 0)
                for e in (0, -1):
                    q = [H(.1, -.5)[e], H(.1 + w, -.5)[e], H(.1 + w, h + u)[e], H(.1, h + u)[e]]; m.flat(q if (e == 0) == (side > 0) else q[::-1], lay, tint)
            border(it, x0, x1, .85, side, P, half, ground, r, .75)
    else: border(chunk(side, a), a, b, .30, side, P, half, ground, r, .6); border(chunk(side, a), a, b, .55, side, P, half, ground, r, .7)


def border(it, a, b, off, side, P, half, ground, r, h):
    """A row of garden flowers."""
    for x in np.arange(a, b - 1., 1.6):
        x1 = min(b, x + 1.6); p, q = P(x, half(x) + off)[0], P(x1, half(x1) + off)[0]; p[1], q[1] = float(ground(p[0], p[2])[0]) - .06, float(ground(q[0], q[2])[0]) - .06; u = r.random(); d = P(x, half(x))[0] - P(x, half(x) + 1)[0]
        for lf in it.leaf: lf.add([p, q, q + UP * h, p + UP * h], [(0, 1, 2), (0, 2, 3)], [(u, .748), (u + .8, .748), (u + .8, .502), (u, .502)], 0, (.72, .72, .72), LEAF, unit([d[0], .5, d[2]]))


def inn(it, ground):
    """The inn: its name on the plaster, a sign on an iron arm, tables would only be in the way."""
    s = max(it.sides, key=lambda s: s['L'] * (.4 + max(0., s['out'] @ unit(it.door_side['out'])))); s = it.door_side if it.door_side['L'] > 7 else s
    at = lambda u, y, d: np.array([s['a'][0] + s['t'][0] * u + s['out'][0] * d, y, s['a'][1] + s['t'][1] * u + s['out'][1] * d]); y = it.f0 + it.fh + .02; w = min(6.0, s['L'] - 1.5); u = s['L'] / 2; h = w * 100 / 520
    y -= h * .10
    for m in it.lod: m.add([at(u - w / 2, y, .045), at(u + w / 2, y, .045), at(u + w / 2, y + h, .045), at(u - w / 2, y + h, .045)], [(0, 1, 2), (0, 2, 3)], np.array([(502, 878), (1018, 878), (1018, 782), (502, 782)]) * K.PX, ATLAS, (1, 1, 1), 0, (s['out'][0], 0, s['out'][1]))
    it.put(('inn_sign',), at(1.2 if s['L'] < 9 else s['L'] - 1.4, it.f0 + it.fh + 1.5, 0), np.arctan2(-s['t'][1], s['t'][0]))


def house_solids(c, items):
    """Outlines of the houses a car can reach."""
    return [[[round(float(x), 2), round(float(z), 2)] for x, z in clean(it.h['P'])] for it in items if it.kind == 'house' and it.near < 40]
