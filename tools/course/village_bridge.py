"""The viaduct over the gorge and the retaining walls of the road."""
import numpy as np
from village_mesh import *
from village_house import Item

LIME, LIME2, CONC, STEEL = np.array((.40, .385, .345)), np.array((.47, .455, .41)), (.40, .39, .365), (.40, .42, .435)
START, END = 3669, 3997
VERGE = 1.2


def strip(m, a, b, layer, tint, across, flip=False, dirt=0.0, gloss=0, off=(0, 0), v0=None, size=None, smooth=True):
    """Ribbon between two lines of points a, b (n, 3): picture's u along the lines, v from b down to a."""
    a, b = np.asarray(a, float), np.asarray(b, float); n = len(a); s = size or SIZE[layer]
    l = np.r_[0, np.cumsum(np.linalg.norm(np.diff((a + b) / 2, axis=0), axis=1))]; h = np.linalg.norm(b - a, axis=1)
    uva = np.c_[l / s[0] + off[0], (h if v0 is None else np.full(n, v0[0])) / s[1] + off[1]]; uvb = np.c_[l / s[0] + off[0], (np.zeros(n) if v0 is None else np.full(n, v0[1])) / s[1] + off[1]]
    if across == 'y': uva[:, 1], uvb[:, 1] = -a[:, 1] / s[1], -b[:, 1] / s[1]
    flip = not flip                                          # ribbons run along the road: up is to the right
    t = [q for i in range(n - 1) for q in ((i, i + 1, n + i + 1), (i, n + i + 1, n + i))]
    if flip: t = [(x, z, y) for x, y, z in t]
    p = np.vstack([a, b]); T = np.array(t)
    fn = np.cross(p[T[:, 1]] - p[T[:, 0]], p[T[:, 2]] - p[T[:, 0]]); vn = np.zeros_like(p)
    for k in range(3): np.add.at(vn, T[:, k], fn)
    vn /= np.maximum(np.linalg.norm(vn, axis=1, keepdims=True), 1e-9)
    d = np.r_[np.broadcast_to(dirt[0] if isinstance(dirt, tuple) else dirt, (n,)), np.broadcast_to(dirt[1] if isinstance(dirt, tuple) else dirt, (n,))]
    # long ribbons in pieces so that the picture's coordinates stay small
    step = max(1, int(14 * s[0] / max(l[-1] / (n - 1), .01)))
    for i in range(0, n - 1, step):
        k = np.arange(i, min(i + step, n - 1) + 1); sel = np.r_[k, k + n]; m_ = len(k)
        t = [q for i in range(m_ - 1) for q in ((i, i + 1, m_ + i + 1), (i, m_ + i + 1, m_ + i))]
        if flip: t = [(x, z, y) for x, y, z in t]
        m.add(p[sel], t, np.vstack([uva[k], uvb[k]]), layer, tint, gloss, vn[sel], d[sel])


def viaduct(c, ground):
    items = []; edge = lambda s: np.interp(s, np.arange(c.n), c.half) + VERGE
    P = lambda s, l, up: c.place(s, np.broadcast_to(np.asarray(l, float), np.shape(s)), up)
    pitch, thick = 20.0, 3.1
    piers = np.arange(3755, 3976, pitch); arches = [(a, a + pitch) for a in piers[:-1]]
    side_l = lambda s: edge(s) - .18                         # outer face of the masonry
    crown, ring = 1.75, .75
    for k, (a, b) in enumerate([(START, piers[0])] + arches + [(piers[-1], END)]):
        it = Item(f'viaduct{k}', 'bridge'); it.near = 0; items.append(it)
        arch = 0 < k <= len(arches)
        for m, lod in ((it.lod[0], 0), (it.lod[1], 1)):
            s = np.linspace(a, b, int(round((b - a) / (2 if lod == 0 else 5))) + 1); e = edge(s)
            for sd in (-1, 1):
                L = lambda l, up: P(s, sd * l, up)
                f = sd > 0
                # drained strip between the asphalt (it ends 0.42 m outside the edge line) and the beam, a little lower
                strip(m, L(e - VERGE + .39, -.03), L(e - .02, -.045), CONCRETE, np.array(CONC) * .82, 'n', not f, .6)
                # edge beam: kerb, outer face with a drip, underside of the overhang
                strip(m, L(e - .04, -.10), L(e - .04, .14), CONCRETE, CONC, 'n', not f, .35)
                strip(m, L(e - .04, .14), L(e + .52, .16), CONCRETE, np.array(CONC) * 1.05, 'n', not f)
                strip(m, L(e + .52, -.42), L(e + .52, .16), CONCRETE, CONC, 'n', f, (.55, .1))
                strip(m, L(e + .40, -.42), L(e + .52, -.42), CONCRETE, np.array(CONC) * .8, 'n', f)
                strip(m, L(e - .18, -.80), L(e + .40, -.42), CONCRETE, np.array(CONC) * .9, 'n', f, .3)
                strip(m, L(e - .13, -1.10), L(e - .13, -.78), CONCRETE, np.array(CONC) * .95, 'n', f, .5)
                strip(m, L(e - .18, -1.10), L(e - .13, -1.10), CONCRETE, CONC, 'n', f)
                if lod == 0:                                   # corbels under the overhang, spouts, railing
                    for x in np.arange(a + .5, b, 2.0):
                        q = P(np.array([x]), sd * edge(x), 0.)[0]; r = c.right[int(x) % c.n] * sd; o3 = np.array([r[0], 0, r[1]]); t3 = np.append(c.t[int(x) % c.n], 0)[[0, 2, 1]]
                        m.box(q - t3 * .14 + [0, -1.08, 0] - o3 * .2, t3 * .28, (0, .5, 0), o3 * .55, STONE, LIME2, 'xXyZz')
                        if int(x) % 10 < 2: m.tube([q + [0, -.55, 0], q + o3 * .85 + [0, -.72, 0]], .06, 6, PLASTER, (.25, .25, .25), METAL)
                    rail(m, c, a, b, sd, edge)
                else:
                    for up, h in ((.62, .30),): strip(m, L(e + .02, up - .16), L(e + .02, up + .15), PLASTER, STEEL, 'n', not f, gloss=METAL); strip(m, L(e + .02, up - .16), L(e + .02, up + .15), PLASTER, STEEL, 'n', f, gloss=METAL)
                    for up in (1.18,): strip(m, L(e + .30, up - .05), L(e + .30, up + .02), PLASTER, STEEL, 'n', not f, gloss=METAL); strip(m, L(e + .30, up - .05), L(e + .30, up + .02), PLASTER, STEEL, 'n', f, gloss=METAL)
            if not arch:                                       # solid approach, faced with stone, down into the slope
                for sd in (-1, 1):
                    f = sd > 0; l = side_l(s); g = np.array([min(ground(*P(np.array([x]), sd * (y + d), 0.)[0][[0, 2]])[0] for d in (0, .8)) for x, y in zip(s, l)])
                    top = P(s, sd * l, -1.1); n = 4 if lod == 0 else 2
                    foot = np.minimum(g - 1.2, top[:, 1] - 1.0)
                    for j in range(n):
                        A, B = top.copy(), top.copy(); A[:, 1] = foot + (top[:, 1] - foot) * j / n; B[:, 1] = foot + (top[:, 1] - foot) * (j + 1) / n
                        strip(m, A, B, STONE, LIME, 'y', f, (0. if j else .5, .5 if j == n - 1 else 0.))
                x = b if k == 0 else a
                continue
            # arch: half circle between the piers, sheared along the falling road
            N = 18 if lod == 0 else 9; r = (pitch - thick) / 2; w = np.linspace(0, np.pi, N + 1); mid = (a + b) / 2
            sa = mid - np.cos(w) * r; drop = -(crown + r) + np.sin(w) * r; se = mid - np.cos(w) * (r + ring); de = -(crown + r) + np.sin(w) * (r + ring)
            se = np.clip(se, a, b)
            for sd in (-1, 1):
                f = sd > 0; I, E = P(sa, sd * (side_l(sa) + .05), drop), P(se, sd * (side_l(se) + .05), np.minimum(de, -1.1))
                strip(m, I, E, STONE, LIME2, 'n', f, size=(1.35, 1.5), off=(k * .37, .2))
                E2, T2 = P(se, sd * side_l(se), np.minimum(de, -1.1)), P(se, sd * side_l(se), -1.1)
                strip(m, E2, T2, STONE, LIME, 'y', f, (0., .55))
                # corners beside the ring, down to the springing
                for x0, x1 in ((a, mid - r - ring), (mid + r + ring, b)):
                    if x1 - x0 > .02: q = np.array([x0, x1]); strip(m, P(q, sd * side_l(q), -(crown + r)), P(q, sd * side_l(q), -1.1), STONE, LIME, 'y', f, (0., .55))
            n = 5 if lod == 0 else 2
            for j in range(n):                                 # underside of the vault
                l0, l1 = -side_l(sa) + 2 * side_l(sa) * j / n, -side_l(sa) + 2 * side_l(sa) * (j + 1) / n
                strip(m, P(sa, l0, drop), P(sa, l1, drop), STONE, LIME * .92, 'n', True, v0=(l0.mean(), l1.mean()))
    top = -(crown + (pitch - thick) / 2)
    for k, x in enumerate(piers):
        it = Item(f'pier{k}', 'bridge'); it.near = 0; items.append(it)
        i = int(x); t2, r2 = c.t[i], c.right[i]; T3, R3 = np.array([t2[0], 0, t2[1]]), np.array([r2[0], 0, r2[1]])
        o = c.place(np.array([float(x)]), np.array([0.]), top)[0]; hw, hs = float(edge(x)) - .18, thick / 2
        g = min(ground(*(o + T3 * u + R3 * v)[[0, 2]])[0] for u in (-hs - 1, hs + 1) for v in (-hw - 1, 0, hw + 1)) - 1.5
        H = max(o[1] - g, 1.0)
        abut = k in (0, len(piers) - 1)
        for m, lod in ((it.lod[0], 0), (it.lod[1], 1)):
            n = max(2, int(H / (2.6 if lod == 0 else 9)))
            hy = lambda y: (hs + (o[1] - y) / 42, hw + (o[1] - y) / 26)
            C = lambda y, a, b: np.array([o[0], y, o[2]]) + T3 * a + R3 * b
            for j in range(n):
                y1, y0 = o[1] - H * j / n, o[1] - H * (j + 1) / n; (a1, b1), (a0, b0) = hy(y1), hy(y0)
                dr = lambda y: float(np.clip(1 - (y - g - 1.5) / 5, 0, .8))
                for q0, q1, p1, p0 in (((-a0, b0), (a0, b0), (a1, b1), (-a1, b1)), ((a0, b0), (a0, -b0), (a1, -b1), (a1, b1)), ((a0, -b0), (-a0, -b0), (-a1, -b1), (a1, -b1)), ((-a0, -b0), (-a0, b0), (-a1, b1), (-a1, -b1))):
                    A, B, Cc, D = C(y0, *q0), C(y0, *q1), C(y1, *p1), C(y1, *p0)
                    W0, W1 = np.linalg.norm(B - A), np.linalg.norm(Cc - D); e0, e1 = .55 / W0, .55 / W1
                    nn = unit(np.cross(B - A, D - A)); uv = lambda u, y: (u / 2.7, -y / 2.7)
                    if nn @ (A + B - 2 * C(y0, 0, 0)) < 0: A, B, Cc, D = B, A, D, Cc; nn = -nn
                    if lod == 0:                               # lighter corner stones
                        for u0, u1, tt in ((0, 1, None),):
                            A1, B1, D1, C1 = A + (B - A) * e0, B - (B - A) * e0, D + (Cc - D) * e1, Cc - (Cc - D) * e1
                            for q, us, tint in (((A, A1, D1, D), (0, .55, .55, 0), LIME2), ((A1, B1, C1, D1), (.9, .9 + W0 - 1.1, .9 + W1 - 1.1, .9), LIME), ((B1, B, Cc, C1), (0, .55, .55, 0), LIME2)):
                                v = np.array([y0, y0, y1, y1]); sh = np.floor(y0 / 2.7) * 2.7
                                m.add(q, [(0, 1, 2), (0, 2, 3)], [uv(u, z - sh) for u, z in zip(us, v)], STONE, tint, 0, nn, [dr(z) for z in v])
                    else:
                        sh = np.floor(y0 / 2.7) * 2.7
                        m.add([A, B, Cc, D], [(0, 1, 2), (0, 2, 3)], [uv(u, z - sh) for u, z in ((0, y0), (W0, y0), (W1, y1), (0, y1))], STONE, LIME, 0, nn, [dr(z) for z in (y0, y0, y1, y1)])
            # impost where the arches rest
            m.box(C(o[1] - .35, -hs - .22, -hw - .22), T3 * (thick + .44), (0, .42, 0), R3 * (2 * hw + .44), STONE, LIME2, 'xXyYzZ')
            # footing
            if H > 6 and lod == 0:
                a, b = hy(g + 1.0); m.box(C(g - .5, -a - .5, -b - .5), T3 * (2 * a + 1), (0, 2.2, 0), R3 * (2 * b + 1), CONCRETE, np.array(CONC) * .8, 'xXYzZ', dirt=.6)
    return items


def rail(m, c, a, b, sd, edge):
    """Guard rail and, behind it, the pedestrian railing on the edge beam."""
    P = lambda s, l, up: c.place(np.atleast_1d(np.asarray(s, float)), np.atleast_1d(np.asarray(l, float)), up)
    s = np.linspace(a, b, int(round((b - a) / 2)) + 1); e = edge(s); f = sd > 0
    prof = [(.075, .46), (.0, .50), (.0, .56), (.055, .62), (.0, .68), (.0, .74), (.075, .78)]
    for (l0, y0), (l1, y1) in zip(prof, prof[1:]):
        A, B = P(s, sd * (e + l0), y0), P(s, sd * (e + l1), y1)
        strip(m, A, B, PLASTER, STEEL, 'n', not f, gloss=METAL); strip(m, A, B, PLASTER, np.array(STEEL) * .7, 'n', f, gloss=METAL)
    for x in s[:-1]:
        i = int(x) % c.n; r = c.right[i] * sd; o3, t3 = np.array([r[0], 0, r[1]]), np.array([c.t[i][0], 0, c.t[i][1]])
        q = P(x, sd * edge(x), 0.)[0]
        m.box(q + o3 * .08 - t3 * .03 + [0, .1, 0], t3 * .06, (0, .68, 0), o3 * .10, PLASTER, STEEL, 'xXzZY' if sd > 0 else 'xXzZY', METAL)
        m.box(q + o3 * .30 - t3 * .025 + [0, .14, 0], t3 * .05, (0, 1.06, 0), o3 * .05, PLASTER, STEEL, 'xXzZY', METAL)
    for up, w in ((1.20, .032), (.92, .012), (.70, .012), (.48, .012), (.28, .012)):
        m.tube(P(s, sd * (e + .325), up), w, 6 if w > .02 else 4, PLASTER, STEEL, METAL)


def retaining(c, W, ground):
    items, solids, edge = [], [], c.half + VERGE; r = np.random.default_rng(12)
    for w in np.unique(W[:, 0]):
        R = W[W[:, 0] == w]; s, side, cut = R[:, 1], int(R[0, 2]), R[0, 4] == 0; foot, top = R[:, 5], R[:, 6]
        lay, tint = (STONE, LIME * r.uniform(.85, 1.05)) if r.random() < .6 else (DRY, LIME * r.uniform(.85, 1.1))
        size = (2.3, 2.3) if lay == STONE else (1.9, 1.9); f = (side > 0) != cut
        n = max(1, int(round((s[-1] - s[0]) / 26)))
        cuts = np.round(np.linspace(0, len(s) - 1, n + 1)).astype(int)
        for i0, i1 in zip(cuts, cuts[1:]):
            it = Item(f'wall{int(w)}_{i0}', 'wall'); it.near = 0; items.append(it)
            for m, lod in ((it.lod[0], 0), (it.lod[1], 1)):
                k = np.arange(i0, i1 + 1) if lod == 0 else np.unique(np.r_[np.arange(i0, i1, 4), i1])
                S, l = s[k], edge[s[k].astype(int) % c.n] + .05; lean = .11
                def at(l_, y): q = c.place(S, side * l_, 0.); q[:, 1] = y; return q
                y0, y1 = foot[k], top[k]; road = c.place(S, side * l, 0.)[:, 1]
                sg = 1 if cut else 1
                if cut:
                    lv = [y0, np.minimum(road + .5, y1 - .1), (np.minimum(road + .5, y1 - .1) + y1) / 2, y1]; d = [.0, .9, .15, .0, .35]
                    for j in range(3): strip(m, at(l + lean * np.maximum(lv[j] - road, 0), lv[j]), at(l + lean * np.maximum(lv[j + 1] - road, 0), lv[j + 1]), lay, tint, 'y', not (side > 0), (d[j + 1], d[j + 2]), size=size, off=(.31 * w, 0))
                    b = l + lean * (y1 - road)
                    strip(m, at(b - .07, y1), at(b - .07, y1 + .17), CONCRETE if lay == STONE else STONE, LIME2, 'n', not (side > 0), .15); strip(m, at(b - .07, y1), at(b, y1), CONCRETE, LIME, 'n', side > 0)
                    strip(m, at(b - .07, y1 + .17), at(b + .40, y1 + .17), CONCRETE if lay == STONE else STONE, LIME2, 'n', not (side > 0), .5)
                    # what grows behind it, back to where the hillside comes up to the wall's height
                    back = np.array([next((x for x in np.arange(.5, 5.5, .3) if ground(*(c.place(np.array([q]), np.array([side * (z + x)]), 0.)[0][[0, 2]]))[0] > h + .15), 5.5) for q, z, h in zip(S, b, y1)])
                    back = np.minimum(back, np.minimum(np.r_[back[1:], 9], np.r_[9, back[:-1]]) + .8)
                    yb = np.array([ground(*(c.place(np.array([q]), np.array([side * (z + x)]), 0.)[0][[0, 2]]))[0] for q, z, x in zip(S, b, back)])
                    strip(m, at(b + .41, y1 + .18), at(b + back + .2, np.maximum(yb + .15, y1 - .4)), CONCRETE, (.115, .165, .038), 'n', not (side > 0), .12, size=(2.3, 2.3))
                    if lod == 0:
                        u0 = r.random()
                        for a_, b_ in zip(range(0, len(k) - 1), range(1, len(k))):
                            for f_ in (0., .45, .9):       # grass and herbs, denser towards the coping
                                if r.random() < .15 + f_ * .35: continue
                                w0, w1 = f_ + r.uniform(-.08, .08), f_ + r.uniform(-.08, .08); G0, G1 = at(b + .46, y1 + .02), at(b + back, np.maximum(yb + .1, y1 - .4))
                                p, q = G0[a_] + (G1[a_] - G0[a_]) * max(w0, 0), G0[b_] + (G1[b_] - G0[b_]) * max(w1, 0); h = r.uniform(.18, .38); u0 = r.random()
                                it.leaf[0].add([p, q, q + [0, h, 0], p + [0, h, 0]], [(0, 1, 2), (0, 2, 3)], [(u0, 1 - 4 / 1024), (u0 + .5, 1 - 4 / 1024), (u0 + .5, .752), (u0, .752)], 0, np.array((1.0, 1.05, .55)) * r.uniform(.9, 1.3), LEAF, (0, 1, 0))
                        for x in np.arange(S[0] + 1.5, S[-1] - 1, 3.2):    # weep holes
                            i = int(np.argmin(np.abs(S - x))); h = road[i] + .55
                            if y1[i] - road[i] < 1.4: continue
                            o = at(l + lean * .55 - .012, road + .55)[i]; t = c.t[int(x) % c.n]; t3 = np.array([t[0], 0, t[1]])
                            a_ = np.arange(6) / 6 * 2 * np.pi; q = [o + t3 * np.cos(v) * .05 + UP * np.sin(v) * .05 for v in a_]
                            m.flat(q if side < 0 else q[::-1], PLASTER, (.02, .02, .02))
                    for i in (0, len(k) - 1):                    # ends
                        if (i0 == 0 and i == 0) or (i1 == len(s) - 1 and i):
                            q = [at(l, y0)[i], at(b, y1)[i], at(b + 1.0, y1)[i], at(b + 1.0, y0)[i]]; m.flat(q if (i == 0) == (side > 0) else q[::-1], lay, tint, size=size)
                else:
                    out = .10; H = y1 - y0; lv = [y0, y0 + H * .5, y1]
                    for j in range(2): strip(m, at(l + .38 + out * (y1 - lv[j]), lv[j]), at(l + .38 + out * (y1 - lv[j + 1]), lv[j + 1]), lay, tint, 'y', side > 0, ((.4, 0.), (0., .3))[j], size=size, off=(.31 * w, 0))
                    strip(m, at(l + .46, y1 - .06), at(l + .46, y1 + .10), CONCRETE, LIME2, 'n', side > 0); strip(m, at(l - .02, y1 + .10), at(l + .46, y1 + .10), CONCRETE, LIME2, 'n', not (side > 0))
                    strip(m, at(l - .02, y1 - .06), at(l - .02, y1 + .10), CONCRETE, LIME2, 'n', not (side > 0)); strip(m, at(l + .38, y1 - .06), at(l + .46, y1 - .06), CONCRETE, LIME, 'n', side > 0)
        if cut:
            for a in range(0, len(s) - 1, 20):
                b = min(a + 20, len(s) - 1); i = s[a:b + 1].astype(int) % c.n
                solids.append(dict(s0=int(s[a]), s1=int(s[b]), side=side, lateral=round(float((edge[i] + .05).min()), 2), height=round(float((top[a:b + 1] - (c.y[i] - c.bank[i] * side * edge[i])).max() + .17), 2)))
    return items, solids


def build(c, W, ground):
    items = viaduct(c, ground); more, solids = retaining(c, W, ground)
    for sd in (-1, 1):
        for a in range(START, END, 20):
            b = min(a + 20, END); solids.append(dict(s0=a, s1=b, side=sd, lateral=round(float(c.half[a:b].min() + VERGE), 2), height=1.2))
    return items + more, solids
