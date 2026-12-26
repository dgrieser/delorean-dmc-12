"""What people leave outside: washing, bins, bicycles, a tractor, vegetable beds, shrubs. The kits are built like
those of village_kit.py; `furnish` finds places for them between the houses and the road."""
import numpy as np
from shapely.geometry import LineString, Point, Polygon
from village_mesh import *
from village_bridge import strip
import village_kit as K

RUBBER, SOIL, STEEL, RUST = (.018, .018, .019), (.052, .036, .023), (.40, .42, .44), (.19, .085, .045)
FRINGE = (1 - 4 / 1024, .756)                    # rows of the leaf picture: twigs, garden flowers
BED = (.748, .502)


def upright(m, k, o=(0, 0, 0)):
    """Adds mesh k with its turning axis laid from y to z: a wheel instead of a drum."""
    M = np.array([[1., 0, 0], [0, 0, -1], [0, 1, 0]])
    for q in k.parts:
        r = dict(q); r['p'] = q['p'] @ M.T + o; r['mid'] = q['mid'] @ M.T + o; r['nrm'] = q['nrm'] @ M.T; m.parts.append(r); m.n += len(q['p'])


def wheel(m, x, y, z, R, W, hub, seg=16):
    k = Mesh()
    k.lathe((0, 0, 0), [(R * .58, .0), (R * .92, 0), (R, W * .18), (R, W * .82), (R * .92, W), (R * .58, W)], seg, PLASTER, RUBBER, 40)
    k.lathe((0, 0, 0), [(0, W * .25), (R * .58, W * .15)], seg, PLASTER, hub, 120); k.lathe((0, 0, 0), [(R * .58, W * .85), (R * .30, W * .70), (R * .14, W * .92), (0, W * .92)], seg, PLASTER, hub, 120)
    upright(m, k, (x, y, z - W / 2))


def card(leaf, p, q, up, rows=FRINGE, u=0., su=.5, tint=(.8, .9, .62), n=(0, 1, 0)):
    p, q, up = (np.asarray(v, float) for v in (p, q, up))
    leaf.add([p, q, q + up, p + up], [(0, 1, 2), (0, 2, 3)], [(u, rows[0]), (u + su, rows[0]), (u + su, rows[1]), (u, rows[1])], 0, tint, LEAF, unit(n))


def blob(m, leaf, c, rx, ry, rz, seed, tint, seg=14, ring=8, cards=40, flowers=False):
    """A shrub: a lump of leaves with twigs standing out of it."""
    body = np.array(tint) * .42                                # a smooth lump catches more sun than a hedge
    r = np.random.default_rng(seed); w = np.arange(seg + 1) / seg * 2 * np.pi; v = np.linspace(-.30, np.pi / 2, ring); e = r.normal(0, .06, (ring, seg)) + .10 * np.sin(np.arange(seg) / seg * 4 * np.pi + r.uniform(0, 6)) * np.cos(np.arange(ring) * 1.1)[:, None]; e = np.c_[e, e[:, :1]]; e[-1] = e[-1, 0]
    s = 1 + e; X = np.stack([c[0] + np.cos(v)[:, None] * np.cos(w) * rx * s, c[1] + (np.sin(v)[:, None] * ry + ry * .28) * np.where(v[:, None] < 0, 1, s), c[2] + np.cos(v)[:, None] * np.sin(w) * rz * s], -1)
    N = (X - np.array([c[0], c[1] + ry * .2, c[2]])) / np.array([rx, ry, rz]) ** 2; N /= np.linalg.norm(N, axis=-1, keepdims=True)
    k = seg + 1; uv = np.stack(np.broadcast_arrays(w[None] * (rx + rz) / 2 / 1.1, -(v[:, None] * ry) / 1.1), -1)
    t = [q for i in range(ring - 1) for j in range(seg) for q in ((i * k + j, (i + 1) * k + j, (i + 1) * k + j + 1), (i * k + j, (i + 1) * k + j + 1, i * k + j + 1))]
    ao = np.clip(.45 + .55 * (X[..., 1] - c[1]) / ry, .4, 1).ravel(); m.add(X.reshape(-1, 3), t, uv.reshape(-1, 2), HEDGE, body, 0, N.reshape(-1, 3), ao=ao)
    for i in range(cards):
        a, b = r.uniform(0, 2 * np.pi), r.uniform(.05, 1.35); n = np.array([np.cos(b) * np.cos(a), np.sin(b), np.cos(b) * np.sin(a)]); p = np.array(c) + n * [rx, ry, rz] * .93 + [0, ry * .28, 0]
        t3 = unit(np.cross(n, UP)) * r.uniform(.15, .28); up = unit(n * .6 + UP * .75) * r.uniform(.22, .40)
        card(leaf, p - t3, p + t3, up, BED if flowers and i % 2 else FRINGE, r.random(), .35 if not flowers else .22, (.72, .72, .72) if flowers and i % 2 else np.array(tint) * (.62, .76, .50), n + [0, .4, 0])


def boxwood(lite=False):
    m, l = Mesh(), Mesh(); blob(m, l, (0, 0, 0), .46, .62, .46, 3, (.80, .95, .72), 9 if lite else 14, 5 if lite else 8, 6 if lite else 22); return m, l


def shrub(kind, lite=False):
    m, l = Mesh(), Mesh(); a = (9, 5, 9) if lite else (14, 8, 38)
    if kind == 0: blob(m, l, (0, 0, 0), .95, 1.05, .80, 11, (1.0, 1.0, .80), *a); blob(m, l, (.75, 0, .25), .60, .70, .55, 12, (1.0, 1.0, .80), *a)
    elif kind == 1: blob(m, l, (0, 0, 0), .80, 1.55, .75, 21, (1.15, 1.08, .72), *a); blob(m, l, (-.65, 0, .15), .55, .95, .60, 22, (1.1, 1.06, .75), *a)
    else: blob(m, l, (0, 0, 0), .85, .78, .70, 31, (.88, 1.0, .78), *a, True); blob(m, l, (-.8, 0, .1), .55, .55, .5, 32, (.88, 1.0, .78), *a, True)
    return m, l


def cloth(m, x, w, h, y, col, r, lite, legs=False):
    """A piece of washing: both faces, a little wind in it. `legs`: trousers."""
    for x0, x1 in (((x, x + w * .46), (x + w * .54, x + w)) if legs else ((x, x + w),)):
        n = 1 if lite else 4; ph = r.uniform(0, 6); yy = np.linspace(y, y - h, n + 1); z = .10 * np.linspace(0, 1, n + 1) ** 1.5 * np.sin(ph)
        for a, b, za, zb in zip(yy, yy[1:], z, z[1:]):
            q = [(x0, b, zb), (x1, b, zb * .4 + .02), (x1, a, za * .4), (x0, a, za)]
            m.flat(q, PLASTER, col, gloss=2); m.flat([(p[0], p[1], p[2] - .004) for p in q[::-1]], PLASTER, np.array(col) * .8, gloss=2)


def washing(lite=False):
    m = Mesh(); L = 5.2; r = np.random.default_rng(8)
    for x in (-L / 2, L / 2):
        m.tube([(x, -.3, 0), (x, 1.95, 0)], .03, 5 if lite else 8, PLASTER, STEEL, METAL); m.box((x - .02, 1.92, -.6), (.04, 0, 0), (0, .04, 0), (0, 0, 1.2), PLASTER, STEEL, gloss=METAL)
    for z in (-.5, 0, .5) if not lite else ():
        m.tube([(-L / 2, 1.95, z), (0, 1.88, z), (L / 2, 1.95, z)], .004, 3, PLASTER, (.55, .56, .55), 60)
    white, blue, red, sand, green = (.74, .74, .71), (.075, .16, .34), (.40, .06, .05), (.52, .43, .28), (.13, .24, .15)
    for z, row in ((.5, ((-2.4, 1.45, 1.30, white, 0), (-.8, .62, .75, blue, 0), (-.05, .60, .72, red, 0), (.75, .55, .95, blue, 1), (1.5, .9, 1.0, white, 0))), (-.5, ((-2.2, .5, .85, sand, 0), (-1.5, .5, .85, green, 0), (-.7, 1.9, 1.35, white, 0), (1.5, .7, .75, red, 0)))):
        t = Mesh()
        for x, w, h, col, legs in row: cloth(t, x, w, h, 1.90, col, r, lite, legs)
        m.merge(t, np.array([0, 0, z]))
    return m, Mesh()


def bins(lite=False):
    """Paper, compost, the rest: three bins on wheels."""
    m = Mesh()
    for x, body, lid in ((-.62, (.035, .036, .038), (.035, .036, .038)), (0, (.035, .036, .038), (.055, .13, .33)), (.62, (.115, .062, .034), (.115, .062, .034))):
        lo, hi = [(x + a * .20, .06, b * .22) for a, b in ((-1, -1), (1, -1), (1, 1), (-1, 1))], [(x + a * .25, .93, b * .28) for a, b in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
        for i in range(4): j = (i + 1) % 4; m.flat([lo[j], lo[i], hi[i], hi[j]], PLASTER, body, gloss=70)
        m.box((x - .27, .93, -.31), (.54, 0, 0), (0, .07, 0), (0, 0, .62), PLASTER, lid, gloss=80)
        if not lite:
            m.box((x - .22, .90, -.36), (.44, 0, 0), (0, .035, 0), (0, 0, .05), PLASTER, body, gloss=70); wheel(m, x - .22, .10, -.20, .10, .05, body, 9); wheel(m, x + .22, .10, -.20, .10, .05, body, 9)
    return m, Mesh()


def bicycle(lite=False):
    """Leaning against the wall behind it."""
    k = Mesh(); R = .34; seg = 8 if lite else 18; w = np.linspace(0, 2 * np.pi, seg + 1)
    for x in (-.52, .52):
        k.tube(np.c_[x + np.cos(w) * R, R + np.sin(w) * R, np.zeros(seg + 1)], .021, 3 if lite else 5, PLASTER, RUBBER, 40)
        for a in np.arange(0 if not lite else 9, 5) * np.pi / 5: k.tube([(x - np.cos(a) * R, R - np.sin(a) * R, 0), (x + np.cos(a) * R, R + np.sin(a) * R, 0)], .003, 3, PLASTER, STEEL, METAL)
    t = (.5, .5, .5); n = 3 if lite else 6
    for a, b, r in (((-.52, R), (-.14, .82), .010), ((-.52, R), (-.08, .30), .010), ((-.08, .30), (-.16, .90), .015), ((-.08, .30), (.36, .74), .017), ((-.14, .80), (.34, .84), .014), ((.52, R), (.33, .95), .013)):
        k.tube([(*a, 0), (*b, 0)], r, n, PLASTER, t, 150, slot=1)
    k.tube([(.26, .99, -.27), (.35, 1.0, -.10), (.35, 1.0, .10), (.26, .99, .27)], .012, n, PLASTER, STEEL, METAL); k.tube([(.33, .93, 0), (.35, 1.0, 0)], .012, n, PLASTER, STEEL, METAL)
    k.box((-.30, .90, -.06), (.26, 0, 0), (0, .05, 0), (0, 0, .12), PLASTER, (.05, .03, .02), gloss=90); k.box((-.72, .70, -.07), (.36, 0, 0), (0, .02, 0), (0, 0, .14), PLASTER, STEEL, gloss=METAL)
    k.lathe((-.08, .295, .02), [(.0, 0), (.09, .0), (.09, .012), (0, .012)], 8, PLASTER, STEEL, METAL) if not lite else None
    m = Mesh(); a = -.16; M = np.array([[1, 0, 0], [0, np.cos(a), -np.sin(a)], [0, np.sin(a), np.cos(a)]])
    for q in k.parts: r = dict(q); r['p'] = q['p'] @ M.T + [0, 0, .20]; r['mid'] = q['mid'] @ M.T + [0, 0, .20]; r['nrm'] = q['nrm'] @ M.T; m.parts.append(r); m.n += len(q['p'])
    return m, Mesh()


def tractor(lite=False):
    """A small old one, as they still pull the hay cart: long along x, bonnet to the right."""
    m = Mesh(); t = (.5, .5, .5); seg = 10 if lite else 20; dark = (.05, .05, .052); red = (.33, .04, .03)
    for s in (-1, 1): wheel(m, -.72, .62, s * .66, .62, .30, red, seg); wheel(m, 1.08, .36, s * .56, .36, .15, red, seg)
    m.box((-.05, .78, -.27), (1.42, 0, 0), (0, .46, 0), (0, 0, .54), PLASTER, t, 'xXyzZ', 160, slot=1)
    q = np.array([(-.27, 1.24), (-.20, 1.34), (0, 1.38), (.20, 1.34), (.27, 1.24)])
    for (z0, y0), (z1, y1) in zip(q, q[1:]): m.flat([(-.05, y0, z0), (-.05, y1, z1), (1.37, y1 - .05, z1), (1.37, y0 - .02 * (y0 > 1.3), z0)][::-1], PLASTER, t, gloss=160, slot=1)
    m.box((1.37, .80, -.22), (.03, 0, 0), (0, .48, 0), (0, 0, .44), PLASTER, (.42, .42, .40), gloss=120)
    m.box((-1.05, .50, -.24), (1.9, 0, 0), (0, .32, 0), (0, 0, .48), PLASTER, dark, gloss=60); m.box((1.0, .32, -.50), (.12, 0, 0), (0, .12, 0), (0, 0, 1.0), PLASTER, dark, gloss=60)
    for s in (-1, 1):                                          # mudguards
        a = np.linspace(np.radians(12), np.radians(158), 4 if lite else 9); R = .72; P0 = np.c_[-.72 + np.cos(a) * R, .62 + np.sin(a) * R]; z0, z1 = (.50, .84) if s > 0 else (-.84, -.50)
        for (xa, ya), (xb, yb) in zip(P0, P0[1:]):
            f = [(xa, ya, z0), (xa, ya, z1), (xb, yb, z1), (xb, yb, z0)]; m.flat(f[::-1], PLASTER, t, gloss=160, slot=1); m.flat([(x, y - .008, z) for x, y, z in f], PLASTER, dark, gloss=40)
        m.lathe((1.28, 1.02, s * .36), [(0, 0), (.09, 0), (.10, .10), (0, .15)], 8, PLASTER, (.60, .60, .56), 200)
    m.box((-.95, 1.0, -.22), (.42, 0, 0), (0, .07, 0), (0, 0, .44), PLASTER, dark, gloss=60); m.box((-.98, 1.05, -.22), (.05, 0, 0), (-.05, .30, 0), (0, 0, .44), PLASTER, dark, gloss=60)
    w = np.linspace(0, 2 * np.pi, 7 if lite else 13); m.tube(np.c_[-.28 + np.sin(w) * .06, 1.45 + np.sin(w) * .16, np.cos(w) * .19], .014, 4, PLASTER, dark, 90); m.tube([(-.05, 1.30, 0), (-.28, 1.45, 0)], .015, 4, PLASTER, dark, 90)
    m.tube([(.75, 1.30, .16), (.75, 1.95, .16)], .026, 6, PLASTER, dark, 90)
    for z in (-.46, .46): m.tube([(-1.12, .95, z), (-1.18, 2.05, z)], .028, 5, PLASTER, dark, 90)
    m.tube([(-1.18, 2.05, -.46), (-1.18, 2.05, .46)], .028, 5, PLASTER, dark, 90)
    return m, Mesh()


def cart(lite=False):
    """A flat trailer loaded with logs for the winter."""
    m = Mesh(); L, B = 3.9, 1.75; r = np.random.default_rng(4); seg = 9 if lite else 16
    for x in (-1.15, 1.15):
        for s in (-1, 1): wheel(m, x, .40, s * .68, .40, .20, (.30, .05, .03), seg)
        m.box((x - .05, .36, -.7), (.10, 0, 0), (0, .10, 0), (0, 0, 1.4), PLASTER, (.05, .05, .05), gloss=60)
    for z in (-.45, .37): m.box((-L / 2, .72, z), (L, 0, 0), (0, .12, 0), (0, 0, .08), PLASTER, RUST, gloss=30)
    m.box((-L / 2, .84, -B / 2), (L, 0, 0), (0, .06, 0), (0, 0, B), BOARDS, K.OLDWOOD)
    m.tube([(L / 2, .74, -.3), (L / 2 + 1.1, .50, 0), (L / 2, .74, .3)], .03, 5, PLASTER, RUST, 40); m.box((L / 2 + .95, -.02, -.03), (.06, 0, 0), (0, .52, 0), (0, 0, .06), PLASTER, RUST, gloss=40)
    for x in (-1.6, 0, 1.6):
        for s in (-1, 1): m.box((x - .035, .84, s * (B / 2 - .04) - .035), (.07, 0, 0), (0, .95, 0), (0, 0, .07), PLASTER, RUST, gloss=40)
    y = .90 + .13
    for k, n in enumerate((6, 5, 4) if not lite else (6, 4)):
        for i in range(n):
            q = .125 * r.uniform(.8, 1.15); x = r.uniform(-.12, .12); z = (i - (n - 1) / 2) * .262; o = r.random() * 3; hl = 1.72 + r.uniform(-.08, .08); s = 5 if lite else 8
            m.tube([(x - hl, y + k * .225, z), (x + hl, y + k * .225, z)], q, s, WOOD, np.array((.115, .078, .050)) * r.uniform(.8, 1.3)); a = np.arange(s) / s * 2 * np.pi
            for e in (-1, 1): p = [(x + e * hl, y + k * .225 + np.sin(v) * q, z - e * np.cos(v) * q) for v in a]; m.flat(p, WOOD, np.array((.46, .30, .15)) * r.uniform(.8, 1.1))
    return m, Mesh()


def trampoline(lite=False):
    m = Mesh(); n = 12 if lite else 24; w = np.arange(n + 1) / n * 2 * np.pi; R0, R1, y = 1.32, 1.62, .78
    for i in range(n):
        c0, s0, c1, s1 = np.cos(w[i]), -np.sin(w[i]), np.cos(w[i + 1]), -np.sin(w[i + 1])
        q = [(c0 * R0, y, s0 * R0), (c0 * R1, y - .03, s0 * R1), (c1 * R1, y - .03, s1 * R1), (c1 * R0, y, s1 * R0)]; m.flat(q, PLASTER, (.035, .11, .33), gloss=60)
        m.flat([(c0 * R1, y - .10, s0 * R1), (c1 * R1, y - .10, s1 * R1), (c1 * R1, y - .03, s1 * R1), (c0 * R1, y - .03, s0 * R1)], PLASTER, (.03, .09, .28), gloss=60)
    m.flat([(np.cos(a) * R0, y - .01, -np.sin(a) * R0) for a in w[:-1]], PLASTER, (.012, .012, .013), gloss=30)
    m.flat([(np.cos(a) * R1, y - .11, np.sin(a) * R1) for a in w[:-1]], PLASTER, (.012, .012, .013), gloss=30)
    for a in np.arange(3) * 2 * np.pi / 3:
        p = [np.array([np.cos(a + d) * 1.52, h, np.sin(a + d) * 1.52]) for d, h in ((-.28, y - .08), (-.28, .03), (.28, .03), (.28, y - .08))]; m.tube(p, .022, 5, PLASTER, STEEL, METAL)
    return m, Mesh()


def terrace(lite=False):
    """Table, chairs and a sunshade."""
    m = Mesh(); t = (.5, .5, .5); n = 8; w = np.arange(n + 1) / n * 2 * np.pi
    m.lathe((0, .70, 0), [(0, 0), (.55, 0), (.55, .035), (0, .035)], 8 if lite else 16, BOARDS, K.LARCH); m.tube([(0, .02, 0), (0, 2.45, 0)], .022, 6, PLASTER, (.6, .6, .58), 120); m.lathe((0, 0, 0), [(.30, 0), (.30, .06), (.05, .10)], 10, CONCRETE, K.STONEGREY)
    for i in range(n):
        c0, s0, c1, s1 = np.cos(w[i]) * 1.45, -np.sin(w[i]) * 1.45, np.cos(w[i + 1]) * 1.45, -np.sin(w[i + 1]) * 1.45
        m.flat([(c0, 2.02, s0), (c1, 2.02, s1), (0, 2.50, 0)], PLASTER, t, gloss=2, slot=1); m.flat([(c1, 2.015, s1), (c0, 2.015, s0), (0, 2.495, 0)], PLASTER, t, gloss=2, slot=1)
        m.flat([(c0, 1.86, s0), (c1, 1.86, s1), (c1, 2.02, s1), (c0, 2.02, s0)], PLASTER, t, gloss=2, slot=1); m.flat([(c1, 1.86, s1), (c0, 1.86, s0), (c0, 2.02, s0), (c1, 2.02, s1)], PLASTER, t, gloss=2, slot=1)
    for a in (.4, 2.0, 3.5, 5.2):
        k = Mesh()
        for x in (-.19, .15):
            for z in (-.19, .15): k.box((x, 0, z), (.04, 0, 0), (0, .44 if z > 0 else .88, 0), (0, 0, .04), WOOD, K.LARCH, 'xXYzZ', grain='y')
        k.box((-.21, .43, -.21), (.42, 0, 0), (0, .03, 0), (0, 0, .42), BOARDS, K.LARCH); k.box((-.20, .60, -.20), (.40, 0, 0), (0, .24, 0), (0, 0, .025), BOARDS, K.LARCH)
        m.merge(k, np.array([np.sin(a) * .85, 0, np.cos(a) * .85]), a + np.pi)
    return m, Mesh()


def vegetables(lite=False):
    """A raised bed: lettuce, herbs, beans on their poles."""
    m, leaf = Mesh(), Mesh(); L, B, H = 2.6, 1.15, .36; r = np.random.default_rng(6)
    for z in (-B / 2, B / 2 - .05): m.box((-L / 2, -.25, z), (L, 0, 0), (0, H + .25, 0), (0, 0, .05), BOARDS, K.OLDWOOD, 'xXYzZ')
    for x in (-L / 2, L / 2 - .05): m.box((x, -.25, -B / 2 + .05), (.05, 0, 0), (0, H + .25, 0), (0, 0, B - .1), BOARDS, K.OLDWOOD, 'xXYzZ')
    m.flat([(-L / 2 + .05, H - .07, B / 2 - .05), (L / 2 - .05, H - .07, B / 2 - .05), (L / 2 - .05, H - .07, -B / 2 + .05), (-L / 2 + .05, H - .07, -B / 2 + .05)], CONCRETE, SOIL)
    for z, h, rows, tint in ((.34, .24, FRINGE, (1.0, 1.25, .55)), (.05, .30, FRINGE, (.70, .95, .60)), (-.12, .36, BED, (.72, .72, .72))):
        for d in (-.07, .07): card(leaf, (-L / 2 + .1, H - .10, z + d), (.55, H - .10, z - d), (0, h, .03), rows, r.random(), 1.1, tint)
    for x in np.arange(.72, L / 2, .2 if not lite else .4):
        for z in (-.30, .30): m.tube([(x, H - .1, z), (x + .02, 1.95, z * .12)], .010, 3, WOOD, K.OLDWOOD); a = r.uniform(-.1, .1); card(leaf, (x - .14, H - .05, z - a), (x + .14, H - .05, z + a), (0, 1.30, -z * .72), FRINGE, r.random(), .3, (.70, .95, .50), (0, .5, np.sign(z)))
    return m, leaf


def churns(lite=False):
    """Milk churns on the bench where the dairy's lorry used to stop."""
    m = Mesh(); n = 7 if lite else 14
    m.box((-.85, .48, .02), (1.7, 0, 0), (0, .07, 0), (0, 0, .52), WOOD, K.OLDWOOD)
    for x in (-.75, .63): m.box((x, -.3, .06), (.12, 0, 0), (0, .78, 0), (0, 0, .42), WOOD, K.OLDWOOD, 'xXzZ', grain='y')
    for x in (-.52, -.08, .38): m.lathe((x, .55, .28), [(.15, 0), (.165, .02), (.165, .36), (.15, .42), (.095, .50), (.09, .56), (.125, .58), (.125, .62), (.0, .65)], n, PLASTER, (.46, .47, .48), METAL)
    return m, Mesh()


def wayside_cross(lite=False):
    """A cross under a small shingled roof, as they stand at the roads of the Allgaeu."""
    m, leaf = Mesh(), Mesh(); w = (.15, .085, .048)
    m.box((-.35, -.4, -.35), (.70, 0, 0), (0, .75, 0), (0, 0, .70), STONE, K.STONEGREY, 'xXYzZ')
    m.box((-.07, .3, -.07), (.14, 0, 0), (0, 2.45, 0), (0, 0, .14), WOOD, w, grain='y'); m.box((-.55, 1.95, -.05), (1.10, 0, 0), (0, .13, 0), (0, 0, .11), WOOD, w)
    m.box((-.05, 1.35, .08), (.10, 0, 0), (0, .66, 0), (0, 0, .07), WOOD, (.42, .30, .18), grain='y'); m.box((-.36, 1.92, .08), (.72, 0, 0), (0, .07, 0), (0, 0, .06), WOOD, (.42, .30, .18)); m.lathe((0, 2.0, .12), [(0, 0), (.055, .05), (.05, .12), (0, .15)], 7, WOOD, (.42, .30, .18))
    for s in (-1, 1):
        q = [(0, 2.95, .30), (s * .72, 2.42, .30), (s * .72, 2.42, -.18), (0, 2.95, -.18)]; q = q if s < 0 else q[::-1]
        m.flat(q, SHINGLE, (.17, .125, .09)); m.flat([(x, y - .035, z) for x, y, z in q[::-1]], BOARDS, w); f = [(0, 2.90, .302), (s * .72, 2.37, .302), (s * .72, 2.44, .302), (0, 2.97, .302)]; m.flat(f if s > 0 else f[::-1], WOOD, w)
    k, f = Mesh(), Mesh(); K.flowerbox(k, f, .8, .36, .10, 0, lite); m.merge(k, np.zeros(3)); leaf.merge(f, np.zeros(3))
    return m, leaf


def notice(lite=False):
    """The village's notice board."""
    m = Mesh(); w = (.17, .10, .055)
    for x in (-.80, .70): m.box((x, -.4, 0), (.10, 0, 0), (0, 2.35, 0), (0, 0, .10), WOOD, w, 'xXYzZ', grain='y')
    m.box((-.72, .85, .02), (1.44, 0, 0), (0, .95, 0), (0, 0, .06), BOARDS, w); r = np.random.default_rng(2)
    for i, (x, y, a, b) in enumerate(((-.60, 1.25, .30, .42), (-.24, 1.32, .30, .40), (.12, 1.22, .42, .52), (-.58, .92, .42, .28), (-.08, .92, .21, .28), (.20, .90, .32, .26))):
        m.flat([(x, y, .085), (x + a, y, .085), (x + a, y + b, .085), (x, y + b, .085)], PLASTER, ((.72, .71, .66), (.66, .58, .22), (.70, .70, .68), (.26, .42, .55), (.70, .70, .66), (.55, .20, .16))[i], gloss=30)
    for s in (-1, 1):
        q = [(-.95, 2.16, .05), (.95, 2.16, .05), (.95, 1.93, .05 + s * .34), (-.95, 1.93, .05 + s * .34)]; q = q[::-1] if s > 0 else q; m.flat(q, SHINGLE, (.17, .125, .09)); m.flat([(x, y - .03, z) for x, y, z in q[::-1]], BOARDS, w)
    return m, Mesh()


def roses(lite=False):
    """A lattice on a bare wall with a climbing rose."""
    m, leaf = Mesh(), Mesh(); W, H = 2.0, 2.5; r = np.random.default_rng(9)
    for x in np.linspace(-W / 2, W / 2, 6): m.box((x - .012, .1, .05), (.024, 0, 0), (0, H, 0), (0, 0, .02), WOOD, K.LARCH, 'xXZ', grain='y')
    for y in np.linspace(.3, H, 6): m.box((-W / 2 - .06, y, .07), (W + .12, 0, 0), (0, .024, 0), (0, 0, .018), WOOD, K.LARCH, 'yYZ')
    m.tube([(0, -.1, .14), (-.12, .8, .12), (-.4, 1.7, .11)], .02, 4, WOOD, (.09, .06, .04)); m.tube([(0, -.1, .14), (.15, .9, .12), (.5, 1.9, .11)], .018, 4, WOOD, (.09, .06, .04))
    for y in np.arange(.35, H - .15, .30 if not lite else .5):
        w = W * (.18 + .24 * np.sin(y / H * 2.7)) * r.uniform(.6, 1.15); d = .12 + .08 * np.sin(y / H * 3.1); x = r.uniform(-.30, .30) * y / H; u = r.random()
        for k in range(2): e = r.uniform(-.8, .8); card(leaf, (x + e * w - .4, y - .1, d - .03), (x + e * w + .4, y - .1 + r.uniform(-.1, .1), d - .03), (r.uniform(-.1, .1), .52, 0), FRINGE, r.random(), .5, (.62, .80, .46), (0, .3, 1))
        v0 = 0
        if r.random() < .8: leaf.add([(x - w, y - .12, d + .05), (x + w, y - .12, d + .05), (x + w, y + .42, d - .04), (x - w, y + .42, d - .04)], [(0, 1, 2), (0, 2, 3)], [(u, v0 + .246), (u + w, v0 + .246), (u + w, v0 + .004), (u, v0 + .004)], 0, (.74, .76, .66), LEAF, unit([0, .35, .95]))
    return m, leaf


def number(i, lite=False):
    m = Mesh(); x, y = 500 + i % 12 * 30, 896 + i // 12 * 32; e = .5
    m.add([(-.085, 0, .02), (.085, 0, .02), (.085, .18, .02), (-.085, .18, .02)], [(0, 1, 2), (0, 2, 3)], np.array([(x + e, y + 32 - e), (x + 30 - e, y + 32 - e), (x + 30 - e, y + e), (x + e, y + e)]) * K.PX, ATLAS, (1, 1, 1), 170, (0, 0, 1))
    return m, Mesh()


# big enough to be missed when they are not there: these are kept, in few triangles, at every distance
FAR = {'washing', 'bins', 'tractor', 'cart', 'trampoline', 'terrace', 'vegetables', 'churns', 'wayside_cross', 'notice', 'shrub', 'boxwood', 'roses'}
SIZE_ = {'tractor': (3.6, 1.9), 'cart': (5.2, 2.0), 'trampoline': (3.4, 3.4), 'terrace': (3.0, 3.0), 'washing': (5.4, 1.4), 'vegetables': (2.7, 1.3), 'shrub': (2.0, 1.7), 'boxwood': (1.0, 1.0), 'wayside_cross': (1.2, .9), 'notice': (1.8, .8), 'bins': (1.9, .7), 'churns': (1.8, .65), 'bicycle': (1.8, .6)}


def build(key, lite=False):
    f = globals()[key[0]]; return f(*key[1:], lite)


def fence_line(it, a, b, kind, tint, ground):
    """Fence panels (village_kit.fence) from a to b."""
    SIGHT.append((*a, *b, 1.1)); d = b - a; L = np.hypot(*d); n = max(1, int(round(L / 2))); t = d / L; P = [a + d * i / n for i in range(n + 1)]; y = [float(ground(*p)[0]) for p in P]
    for i in range(n):
        o = (P[i] + P[i + 1]) / 2; it.put(('fence', kind), (o[0], (y[i] + y[i + 1]) / 2, o[1]), np.arctan2(-t[1], t[0]), L / n / 2, tint, tint); it.fit[-1]['shear'] = (y[i + 1] - y[i]) / 2


SIGHT = []                                                    # what a camera cannot see over: x, z, x, z, height (trackside.py)


def hedge_line(it, a, b, h, w, tint, ground, r):
    SIGHT.append((*a, *b, h)); d = b - a; L = np.hypot(*d); t = d / L; nn = np.array([-t[1], t[0]]); prof = [(0, -.1), (-.04, .35), (.0, .80), (.10, .97), (.30, 1.03), (.70, 1.02), (.92, .95), (1.0, .75), (1.03, -.1)]
    up = np.r_[0, np.cumsum(np.hypot(*(np.diff(prof, axis=0) * [w, h]).T))]          # the leaves keep their size round the outline
    for m, step in ((it.lod[0], .8), (it.lod[1], 4.)):
        x = np.linspace(0, L, max(2, int(round(L / step)) + 1)); q = a + t * x[:, None]; base = ground(q[:, 0], q[:, 1]); jit = np.random.default_rng(int(abs(a[0]) * 10)).normal(0, .035, (len(prof), len(x))) * (step < 1)
        rows = [np.c_[q[:, 0] + nn[0] * (u - .5) * w + nn[0] * jit[k], base + v * h + jit[k - 1] * .8 * (2 < k < 7), q[:, 1] + nn[1] * (u - .5) * w + nn[1] * jit[k]] for k, (u, v) in enumerate(prof)]
        for k in range(len(prof) - 1): strip(m, rows[k], rows[k + 1], HEDGE, tint, 'n', True, (.0, .0), v0=(-up[k], -up[k + 1]), size=(1.3, 1.3))
        for e in (0, -1): f = [p[e] for p in rows]; m.flat(f if e == 0 else f[::-1], HEDGE, tint)
    n3 = np.array([nn[0], 0, nn[1]])
    for u in np.arange(0, L - .4, .9):
        p, q = a + t * u, a + t * min(L, u + 1.1); gp, gq = float(ground(*p)[0]), float(ground(*q)[0]); o = r.random()
        for l0, l1, y0, y1 in ((-.47, -.40, .72, 1.10), (-.20, -.16, .92, 1.12), (.47, .40, .72, 1.10), (.16, .12, .90, 1.12)):
            A, B = np.array([p[0], gp + y0 * h, p[1]]) + n3 * l0 * w, np.array([q[0], gq + y0 * h, q[1]]) + n3 * l0 * w
            card(it.leaf[0], A, B, n3 * (l1 - l0) * w + UP * (y1 - y0) * h, FRINGE, o, .5, np.array(tint) * (.60, .74, .48), n3 * np.sign(l0) + UP * .8)


def furnish(c, items, ground, near_road, chunk, free, taken, doors, solids, paved, trees, built, span, kerb):
    """Puts yards and gardens in order."""
    r = np.random.default_rng(77); count = {}
    P = lambda s, l: c.place(np.atleast_1d(np.asarray(s, float)), np.atleast_1d(np.asarray(l, float)), 0.)
    def spot(q):                                               # its metre of the lap and side
        d, i = c.tree.query(q); return int(i), (1 if (np.asarray(q) - c.line[i]) @ c.right[i] > 0 else -1), d - c.half[i]
    def put(key, o, yaw, a=(.5, .5, .5), solid=False, slope=.35, gap=.35, wall=False):
        w, d = SIZE_[key[0]]; cs, sn = np.cos(yaw), np.sin(yaw); X, Z = np.array([cs, -sn]), np.array([sn, cs]); z0, z1 = (0, d) if wall else (-d / 2, d / 2)
        q = [np.asarray(o) + X * x + Z * z for x, z in ((-w / 2, z0), (w / 2, z0), (w / 2, z1), (-w / 2, z1))]; S = Polygon(q)
        if min(near_road(*p) for p in q) < kerb + .75 or any(S.distance(Point(p)) < rr * .55 for p, rr in doors): return False
        if any(t.intersects(S) for t in taken) or (built.intersection(S).area > .02 * S.area + (.4 if wall else 0)): return False
        if len(trees) and (np.hypot(trees[:, 0] - o[0], trees[:, 1] - o[1]) < min(w, d) / 2 + .7).any(): return False
        g = [float(ground(*p)[0]) for p in q]
        if np.ptp(g) > slope: return False
        s, side, _ = spot(o)
        if not span[0] < s < span[1]: return False
        it = chunk(side, s); it.put(key, (o[0], (np.mean(g) if np.ptp(g) < .2 else min(g) + .08), o[1]), yaw, 1., a, a); taken.append(S.buffer(gap)); count[key[0]] = count.get(key[0], 0) + 1
        if solid: solids.append([[round(float(p[0]), 2), round(float(p[1]), 2)] for p in q])
        return True
    colour = lambda l: np.array(l[r.integers(len(l))]) * r.uniform(.85, 1.15)
    spread, seen = dict(roses=34, bins=26, bicycle=42, churns=170, wood=30), {}
    def often(kind, q): return any(np.hypot(*(q - o)) < spread[kind] for o in seen.get(kind, []))
    near = [it for it in items if it.kind == 'house' and it.near < 24 and it.h.get('P') is not None and hasattr(it, 'sides')]
    # along the walls that can be seen from the road
    for k, it in enumerate(near):
        ds = it.door_side; m = 0
        if 'door' in ds and it.style not in ('barn', 'shed', 'church'):
            u = ds['door'] + (1.02 if ds['door'] + 1.3 < ds['L'] else -1.02); q = ds['a'] + ds['t'] * u + ds['out'] * .004; it.put(('number', k % 24), (q[0], it.f0 + 1.95, q[1]), np.arctan2(-ds['t'][1], ds['t'][0]))
        for s in sorted(it.sides, key=lambda s: near_road(*((s['a'] + s['b']) / 2 + s['out']))):
            mid = (s['a'] + s['b']) / 2; road = near_road(*(mid + s['out']))
            if s['L'] < 3 or road > 22: continue
            _, i = c.tree.query(mid)
            if s['out'] @ unit(c.line[i] - mid) < -.35: continue
            bare = s.get('wins', 0) * 3.2 < s['L']; yaw = np.arctan2(-s['t'][1], s['t'][0]); at = lambda u, d: s['a'] + s['t'] * u + s['out'] * d
            pl = float(np.mean([paved(*at(x, 1.2)) for x in (s['L'] * .25, s['L'] * .5, s['L'] * .75)]))
            for _ in range(5):
                u = r.uniform(1.1, s['L'] - 1.1); kind = r.choice(['roses', 'bins', 'bicycle', 'churns', 'wood'], p=[.34, .22, .20, .10, .14] if bare else [.05, .36, .34, .10, .15]); before = m
                if often(kind, at(u, 0)): continue
                if kind == 'roses':
                    q = at(u, .01); S = Polygon([at(u - 1.2, .02), at(u + 1.2, .02), at(u + 1.2, .6), at(u - 1.2, .6)])
                    if not bare or u < 1.3 or u > s['L'] - 1.3 or near_road(*at(u, .5)) < .7 or any(t.intersects(S) for t in taken) or any(S.distance(Point(p)) < 1.6 for p, _r in doors): continue
                    if any(abs((np.array([f['pos'][0], f['pos'][2]]) - s['a']) @ s['t'] - u) < 1.75 and abs((np.array([f['pos'][0], f['pos'][2]]) - s['a']) @ s['out']) < .3 and f['pos'][1] < it.f0 + 2.6 for f in it.fit if f['kit'][0] in ('win', 'door')): continue
                    it.put(('roses',), (q[0], float(ground(*at(u, .3))[0]), q[1]), yaw); taken.append(S); count['roses'] = count.get('roses', 0) + 1; m += 1
                elif kind == 'wood':
                    q = [at(u + x, y) for x, y in ((-1.4, .04), (1.4, .04), (1.4, .7), (-1.4, .7))]; S = Polygon(q)
                    if u < 1.5 or u > s['L'] - 1.5 or min(near_road(*p) for p in q) < kerb + .1 or any(t.intersects(S) for t in taken) or any(S.distance(Point(p)) < 1.2 for p, _r in doors) or it.style == 'guest': continue
                    g = [float(ground(*p)[0]) for p in q]
                    if np.ptp(g) > .4: continue
                    p = at(u, .04); it.put(('wood',), (p[0], min(g) + .03, p[1]), yaw); taken.append(S.buffer(.3)); count['wood'] = count.get('wood', 0) + 1; m += 1
                elif put((kind,), at(u, .06), yaw, colour([(.30, .04, .03), (.05, .13, .30), (.06, .20, .11), (.42, .42, .40)]), slope=.22, wall=True): m += 1
                if m > before: seen.setdefault(str(kind), []).append(at(u, 0))
                if m > 2: break
            if m > 3: break
    # yards: something with wheels; gardens: beds, washing, places to sit; shrubs wherever it is still bare
    want = dict(tractor=2, cart=3, wayside_cross=2, notice=1, trampoline=4, terrace=7, washing=6, vegetables=12, boxwood=34, shrub=70); apart = dict(tractor=140, cart=120, trampoline=130, terrace=55, washing=70, vegetables=26, boxwood=5, shrub=5.5, wayside_cross=300, notice=300)
    have = {k: [] for k in want}
    for key in want:
        for _ in range(2600):
            if len(have[key]) >= want[key]: break
            s = r.uniform(span[0] + 6, span[1] - 6); side = r.choice([-1, 1]); e = float(c.half[int(s)]); l = e + (r.uniform(kerb + 1.3, 17 if key not in ('shrub', 'boxwood') else 14))
            p3 = P(s, side * l)[0]; o = p3[[0, 2]]; pv = paved(*o); dh = built.distance(Point(o)); yard = key in ('tractor', 'cart')
            if (pv < .7 if yard else pv > .12) or any(np.hypot(*(o - q)) < apart[key] for q in have[key]): continue
            if key in ('wayside_cross',) and dh < 12 or key not in ('wayside_cross', 'notice', 'shrub') and dh > 13 or key == 'shrub' and dh > 24: continue
            if spot(o)[2] < l - e - .5: continue               # another piece of the road is nearer
            t = c.t[int(s)] * (1 if side < 0 else -1); yaw = np.arctan2(-t[1], t[0])           # front towards the road
            if key in ('tractor', 'cart', 'shrub', 'boxwood', 'terrace', 'trampoline', 'washing', 'vegetables') : yaw += {'shrub': r.uniform(0, 6.28), 'terrace': r.uniform(0, 6.28)}.get(key, r.normal(0, .25))
            if key in ('wayside_cross', 'notice') and l - e > 5: continue
            a = colour({'tractor': [(.035, .105, .045), (.30, .045, .03), (.05, .11, .25)], 'terrace': [(.66, .62, .50), (.30, .05, .04), (.06, .16, .09)]}.get(key, [(.5, .5, .5)]))
            if put((key, int(r.integers(3))) if key == 'shrub' else (key,), o, yaw, a, solid=key in ('tractor', 'cart', 'wayside_cross', 'notice', 'trampoline', 'terrace'), slope=.8 if key in ('shrub', 'boxwood') else .45): have[key].append(o)
    # what divides one garden from the next
    lines = 0
    for side in (-1, 1):
        H = sorted((float(np.mean([spot(q)[0] for q in it.h['P'].exterior.coords])), it) for it in near if spot(np.array(it.h['P'].centroid.coords[0]))[1] == side and it.h['P'].area > 60)
        for (s0, a), (s1, b) in zip(H, H[1:]):
            if not 14 < s1 - s0 < 90: continue
            for s in ((s0 + s1) / 2,) if s1 - s0 < 40 else (s0 + 13, s1 - 13):
                if not span[0] < s < span[1]: continue
                e = float(c.half[int(s)]) + kerb + .5; pts = [P(s, side * (e + d))[0][[0, 2]] for d in np.arange(0, 17, 1.)]; good = 0
                for q in pts:
                    if paved(*q) > .2 or built.distance(Point(q)) < 1.2 or any(Point(q).distance(Point(p)) < 2.2 for p, _r in doors) or any(t.distance(Point(q)) < .35 for t in taken) or spot(q)[2] < kerb + .3 or (len(trees) and np.hypot(trees[:, 0] - q[0], trees[:, 1] - q[1]).min() < .8): break
                    good += 1
                if good < 6: continue
                A, B = pts[0], pts[good - 1]; it = chunk(side, s); kind = r.integers(4); lines += 1; taken.append(LineString([A, B]).buffer(.4))
                if kind < 2: hedge_line(it, A, B, r.uniform(1.1, 1.6), r.uniform(.6, .8), np.array([(1., 1., .9), (.8, .95, .75), (1.15, 1.05, .75)][r.integers(3)]), ground, r)
                else: fence_line(it, A, B, int(kind - 2), np.array([(.20, .165, .135), (.62, .61, .57), (.24, .135, .07)][r.integers(3)]) if kind == 2 else np.array((.19, .155, .125)), ground)
    print('furnished:', count, 'lines between gardens', lines)
