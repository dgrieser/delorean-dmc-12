"""Fittings that repeat: windows, shutters, doors, railings, flower boxes, lamps, fences, street furniture.

Each part is built once (x along the wall, y up, z out of the wall, origin at the middle of the sill or
foot) and placed many times. Tint slots 1 and 2 are filled in by the placement.
"""
import numpy as np
from village_mesh import *

WHITE, BLACK, ZINC, IRON = (0.72, 0.71, 0.68), (0.012, 0.012, 0.013), (0.42, 0.44, 0.46), (0.035, 0.037, 0.04)
LARCH, OLDWOOD, STONEGREY = (0.27, 0.165, 0.085), (0.19, 0.155, 0.125), (0.42, 0.40, 0.36)
PX = 1 / 1024                                    # the atlas is laid out in pixels
# window openings: width, height, sashes, bars across
SIZES = {'S': (0.72, 0.92, 1, 1), 'M': (1.02, 1.30, 2, 2), 'L': (1.42, 1.34, 2, 1), 'G': (1.85, 1.45, 3, 1), 'D': (1.02, 2.12, 1, 2), 'E': (1.70, 2.12, 2, 0)}
REVEAL = 0.13


def pane(m, x0, x1, y0, y1, z, W, H, y_base=0.0, tilt=(0, 0)):
    """Glass; the picture behind it covers the whole opening (cell 0, moved by the placement)."""
    a = lambda x, y: ((6 + (x / W + 0.5) * 240) * PX, (4 + (1 - np.clip((y - y_base) / (H - y_base), 0, 1)) * 312) * PX)
    q = [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]
    m.add([(x, y, z) for x, y in q], [(0, 1, 2), (0, 2, 3)], [a(x, y) for x, y in q], ATLAS, (1, 1, 1), GLASS, unit([tilt[0], tilt[1], 1]))


def bars(m, x0, x1, y0, y1, w, z0, z1, layer, slot, gloss, inner=True):
    """Rectangular frame of width w from depth z0 to z1; front and inner sides."""
    t, d = (0.5, 0.5, 0.5), z1 - z0
    f = 'Z' if not inner else 'ZXY'
    m.box((x0, y0, z0), (w, 0, 0), (0, y1 - y0, 0), (0, 0, d), layer, t, 'Zx' + ('X' if inner else ''), gloss, slot=slot, grain='y')
    m.box((x1 - w, y0, z0), (w, 0, 0), (0, y1 - y0, 0), (0, 0, d), layer, t, 'ZX' + ('x' if inner else ''), gloss, slot=slot, grain='y')
    m.box((x0 + w, y0, z0), (x1 - x0 - 2 * w, 0, 0), (0, w, 0), (0, 0, d), layer, t, 'Zy' + ('Y' if inner else ''), gloss, slot=slot)
    m.box((x0 + w, y1 - w, z0), (x1 - x0 - 2 * w, 0, 0), (0, w, 0), (0, 0, d), layer, t, 'ZY' + ('y' if inner else ''), gloss, slot=slot)


def window(size, shutters=False, box=False, lite=False, seed=0):
    m, leaf = Mesh(), Mesh()
    W, H, n, k = SIZES[size]; r = np.random.default_rng(seed + 7); z = -REVEAL; door = size in 'DE'
    x0, x1 = -W / 2, W / 2
    bars(m, x0, x1, 0, H, 0.055, z, z + 0.05, WOOD, 1, 90, not lite)
    w = (W - 0.11) / n
    for i in range(n):
        a = x0 + 0.055 + i * w; f = 0.052
        if not lite:
            bars(m, a + .004, a + w - .004, 0.055, H - 0.055, f, z + 0.01, z + 0.068, WOOD, 1, 90)
        base = 0.62 if size == 'D' else f + 0.055
        if size == 'D':                                      # panel below the glass
            m.box((a + f, 0.055 + f, z + 0.02), (w - 2 * f, 0, 0), (0, base - 0.055 - f, 0), (0, 0, 0.03), WOOD, (.5, .5, .5), 'ZY', 90, slot=1, grain='y')
        pane(m, a + f, a + w - f, base, H - 0.055 - f, z + 0.03, W, H, 0.0, (r.normal(0, .012), r.normal(0, .010)))
        for j in range(k):                                     # glazing bars
            y = base + (H - 0.055 - f - base) * (j + 1) / (k + 1)
            m.box((a + f, y - 0.013, z + 0.03), (w - 2 * f, 0, 0), (0, 0.026, 0), (0, 0, 0.026), WOOD, (.5, .5, .5), 'Z' if lite else 'yYZ', 90, slot=1)
        if n == 1 and size == 'S':
            m.box((a + w / 2 - .013, base, z + 0.03), (0.026, 0, 0), (0, H - .055 - f - base, 0), (0, 0, 0.026), WOOD, (.5, .5, .5), 'xXZ', 90, slot=1, grain='y')
    if not door:                                               # sill of sheet metal or stone
        s = (0.36, 0.35, 0.33)
        m.box((x0 - 0.05, -0.05, z), (W + 0.10, 0, 0), (0, 0.045, 0), (0, 0, REVEAL + 0.055), PLASTER, s, 'xXyYZ', 150)
    if shutters:
        t = (.5, .5, .5); sw = W / 2
        for side in (-1, 1):
            a = x1 + 0.03 if side > 0 else x0 - 0.03 - sw
            m.box((a, 0.0, 0.018), (sw, 0, 0), (0, H, 0), (0, 0, 0.034), BOARDS, t, 'xXyYZ', 0, slot=2, grain='y', size=(1.0, 1.75))
            for y in ((0.12, H - 0.22) if not lite else ()):
                m.box((a + .02, y, 0.052), (sw - .04, 0, 0), (0, 0.10, 0), (0, 0, 0.022), WOOD, t, 'yYZxX', 0, slot=2)
    if box:
        flowerbox(m, leaf, W + 0.16, -0.21, 0.03, box - 1, lite)
    return m, leaf


def flowerbox(m, leaf, w, y, z, kind, lite=False):
    m.box((-w / 2, y, z), (w, 0, 0), (0, 0.17, 0), (0, 0, 0.18), WOOD, (0.13, 0.07, 0.04), 'xXyYZ')
    v0, u0 = 256 * kind * PX, 0.13 * kind
    # a cushion: the hanging front, the crown leaning back, and a second crown behind it
    for (ya, za), (yb, zb), va, vb in (((y - 0.10, z + 0.27), (y + 0.24, z + 0.20), 250, 60), ((y + 0.10, z + 0.23), (y + 0.42, z + 0.09), 170, 4), ((y + 0.10, z + 0.05), (y + 0.40, z + 0.02), 200, 10)):
        q = [(-w / 2 - .06, ya, za), (w / 2 + .06, ya, za), (w / 2 + .06, yb, zb), (-w / 2 - .06, yb, zb)]
        uu = (w + .12) / 2.0
        leaf.add(q, [(0, 1, 2), (0, 2, 3)], [(u0, v0 + va * PX), (u0 + uu, v0 + va * PX), (u0 + uu, v0 + vb * PX), (u0, v0 + vb * PX)], 0, (.72, .72, .72), LEAF, unit([0, 0.35, 0.95]))
        u0 += 0.31
        if lite and va == 170: break


def rail(design, w=1.0, h=0.98, flowers=0, lite=False):
    """One metre of balcony: boards sawn to a pattern between two rails."""
    m, leaf = Mesh(), Mesh(); t = (.5, .5, .5)
    m.box((-w / 2, h - 0.055, -0.045), (w, 0, 0), (0, 0.055, 0), (0, 0, 0.11), WOOD, t, 'yYzZ', slot=1)
    m.box((-w / 2, 0.06, -0.035), (w, 0, 0), (0, 0.09, 0), (0, 0, 0.05), WOOD, t, 'yYzZ', slot=1)
    n = {0: 7, 1: 6, 2: 5, 3: 7}[design]; p = w / n
    y0, y1 = 0.03, h - 0.055
    if design == 2 or lite:                                    # close boarding
        for i in range(n if not lite else 1):
            q = p if not lite else w
            m.box((-w / 2 + i * p + .006, y0, .015), (q - .012, 0, 0), (0, y1 - y0, 0), (0, 0, 0.024), BOARDS, t, 'zZyxX' if not lite else 'zZ', slot=1, grain='y')
        return finish_rail(m, leaf, w, h, flowers, lite)
    # half outline of a board, (height share, half width share)
    out = {0: [(0, .5), (.10, .5), (.16, .30), (.30, .20), (.42, .42), (.50, .47), (.58, .42), (.72, .20), (.86, .30), (.92, .5), (1, .5)],
           1: [(0, .46), (.30, .46), (.36, .25), (.44, .25), (.50, .40), (.56, .25), (.64, .25), (.70, .46), (1, .46)],
           3: [(0, .33), (1, .33)]}[design]
    for i in range(n):
        c = -w / 2 + (i + .5) * p
        L = [np.array([c - b * p, y0 + a * (y1 - y0)]) for a, b in out]; Rr = [np.array([c + b * p, y0 + a * (y1 - y0)]) for a, b in out]
        for za, sg in ((0.040, 1), (0.015, -1)):
            for j in range(len(out) - 1):
                q = [L[j], Rr[j], Rr[j + 1], L[j + 1]]
                q = [(x, y, za) for x, y in (q if sg > 0 else q[::-1])]
                m.flat(q, BOARDS, t, off=(.13 * i, 0), slot=1)
        for S, sg in ((L, -1), (Rr, 1)):
            for j in range(len(out) - 1):
                a, b = S[j], S[j + 1]
                q = [(a[0], a[1], .015), (b[0], b[1], .015), (b[0], b[1], .040), (a[0], a[1], .040)]
                m.flat(q if sg > 0 else q[::-1], BOARDS, tuple(np.array(t)), slot=1, ao=0.6)
    return finish_rail(m, leaf, w, h, flowers, lite)


def finish_rail(m, leaf, w, h, flowers, lite):
    if flowers:
        k = Mesh(); f = Mesh(); flowerbox(k, f, w - .02, h - 0.20, 0.045, flowers - 1, lite)
        m.merge(k, np.zeros(3)); leaf.merge(f, np.zeros(3))
    return m, leaf


def door(kind, lite=False):
    m, leaf = Mesh(), Mesh(); z = -REVEAL; W, H = DOORS[kind]; t = (.5, .5, .5)
    if kind == 'garage':                                       # sectional gate
        for i in range(4):
            y = H * i / 4
            m.box((-W / 2, y + .006, z), (W, 0, 0), (0, H / 4 - .012, 0), (0, 0, .05), PLASTER, t, 'yYZ', 120, slot=1)
            for j in range(4 if not lite else 0):
                m.box((-W / 2 + W * (j + .1) / 4, y + H * .045, z + .05), (W * .2, 0, 0), (0, H * .16, 0), (0, 0, .012), PLASTER, t, 'xXyYZ', 120, slot=1)
        m.box((-.10, .18, z + .05), (.2, 0, 0), (0, .03, 0), (0, 0, .05), PLASTER, IRON, 'xXyYZ', METAL)
    elif kind == 'barn':                                       # two leaves of boards on ledges
        for s in (-1, 1):
            a = -W / 2 if s < 0 else .01
            m.box((a, .04, -.03), (W / 2 - .01, 0, 0), (0, H - .04, 0), (0, 0, .05), BOARDS, t, 'xXyYZ', slot=1, grain='y')
            for y in (.35, H / 2, H - .45):
                m.box((a + .04, y, .02), (W / 2 - .09, 0, 0), (0, .15, 0), (0, 0, .03), WOOD, t, 'xXyYZ', slot=1)
            m.box((a + (.05 if s < 0 else W / 2 - .7), H - .42, .05), (.62, 0, 0), (0, .05, 0), (0, 0, .01), PLASTER, IRON, 'yYZ', 120)
        m.box((-.05, H * .45, .02), (.03, 0, 0), (0, .3, 0), (0, 0, .05), PLASTER, IRON, 'xXyYZ', 120)
    else:                                                      # front door with a small window and a step
        bars(m, -W / 2, W / 2, 0, H, .08, z, z + .07, WOOD, 1, 0, not lite)
        x0, x1 = -W / 2 + .08, W / 2 - .08
        if kind == 'house2':                                   # fixed pane beside the leaf
            pane(m, x1 - .30, x1, .10, H - .08, z + .02, 1.2, H); x1 -= .34
            m.box((x1, .0, z), (.04, 0, 0), (0, H - .08, 0), (0, 0, .07), WOOD, t, 'xZ', slot=1, grain='y')
        m.box((x0, .02, z), (x1 - x0, 0, 0), (0, H - .10, 0), (0, 0, .035), BOARDS, t, 'Z', slot=1, grain='y')
        c = (x0 + x1) / 2; w = (x1 - x0)
        for y0, y1 in ((.16, .78), (.90, 1.18)):
            m.box((x0 + .12, y0, z + .035), (w - .24, 0, 0), (0, y1 - y0, 0), (0, 0, .018), WOOD, t, 'xXyYZ', slot=1)
        bars(m, x0 + .12, x1 - .12, 1.30, H - .22, .05, z + .035, z + .06, WOOD, 1, 0)
        pane(m, x0 + .17, x1 - .17, 1.35, H - .27, z + .045, 1.1, H)
        m.box((x1 - .13, 1.02, z + .035), (.025, 0, 0), (0, .16, 0), (0, 0, .055), PLASTER, (.5, .42, .28), 'xXyYZ', METAL)
        m.box((-W / 2 - .18, -.17, -.02), (W + .36, 0, 0), (0, .17, 0), (0, 0, .42), CONCRETE, STONEGREY, 'xXYZ')
        m.box((-W / 2 - .18, -.34, -.02), (W + .36, 0, 0), (0, .17, 0), (0, 0, .76), CONCRETE, STONEGREY, 'xXYZ')
        m.box((-W / 2 - .18, -.95, -.02), (W + .36, 0, 0), (0, .61, 0), (0, 0, .76), CONCRETE, STONEGREY, 'xXZ')
        m.box((-W * .4, .0, .02), (W * .8, 0, 0), (0, .015, 0), (0, 0, .36), PLASTER, (.05, .045, .04), 'YZ')
        # lamp beside the door
        m.box((W / 2 + .22, 1.78, 0), (.10, 0, 0), (0, .03, 0), (0, 0, .16), PLASTER, IRON, 'xXyYZ', 120)
        m.lathe((W / 2 + .27, 1.60, .12), [(.03, 0), (.055, .02), (.075, .17), (.02, .23)], 6, PLASTER, (.62, .58, .48), 200)
    return m, leaf


DOORS = {'house': (1.06, 2.12), 'house2': (1.42, 2.15), 'garage': (2.45, 2.12), 'barn': (2.7, 2.75)}


def fence(kind, lite=False):
    """Two metres of garden fence, foot at y = 0."""
    m = Mesh(); r = np.random.default_rng(kind + 3); t = (.5, .5, .5); L = 2.0
    if kind == 0:                                              # pickets, pointed
        for y in (.24, .72):
            m.box((-L / 2, y, -.05), (L, 0, 0), (0, .07, 0), (0, 0, .04), WOOD, t, 'yYzZ', slot=1)
        for x in (-L / 2, ):
            m.box((x - .05, -.4, -.11), (.10, 0, 0), (0, 1.42, 0), (0, 0, .10), WOOD, t, 'xXYzZ', slot=1, grain='y')
        n = 15 if not lite else 10
        for i in range(n):
            c, h, w = -L / 2 + (i + .5) * L / n, .98 + r.normal(0, .012), .036 if not lite else .055
            if lite:                                           # pickets of two faces will do
                f = [(c - w, .06, .012), (c + w, .06, .012), (c + w, h, .012), (c - w, h, .012)]; m.flat(f, WOOD, t, slot=1, off=(.2 * i, 0)); m.flat([(x, y, -.010) for x, y, _ in f[::-1]], WOOD, t, slot=1, off=(.2 * i, .3)); continue
            f = [(c - w, .06, .012), (c + w, .06, .012), (c + w, h - .05, .012), (c, h, .012), (c - w, h - .05, .012)]
            m.flat(f, WOOD, t, slot=1, off=(.2 * i, 0)); m.flat([(x, y, -.010) for x, y, _ in f[::-1]], WOOD, t, slot=1, off=(.2 * i, .3))
            for a, b in ((1, 2), (2, 3), (3, 4), (4, 0)):
                m.flat([(f[a][0], f[a][1], .012), (f[a][0], f[a][1], -.010), (f[b][0], f[b][1], -.010), (f[b][0], f[b][1], .012)], WOOD, t, slot=1)
    elif kind == 1:                                            # lying boards on posts, as round pastures and gardens
        for x in (-L / 2, 0):
            m.box((x - .06, -.4, -.12), (.12, 0, 0), (0, 1.40, 0), (0, 0, .12), WOOD, t, 'xXYzZ', slot=1, grain='y')
        for y in (.18, .48, .78):
            d = r.normal(0, .02)
            m.box((-L / 2, y + d, 0), (L, -d, 0), (0, .15, 0), (0, 0, .028), WOOD, t, 'xXyYzZ', slot=1)
    else:                                                      # iron on a low plinth
        m.box((-L / 2, -.4, -.10), (L, 0, 0), (0, .70, 0), (0, 0, .20), PLASTER, (.55, .53, .48), 'xXYzZ', dirt=0.6)
        for y in (.42, 1.08):
            m.box((-L / 2, y, -.015), (L, 0, 0), (0, .03, 0), (0, 0, .03), PLASTER, IRON, 'yYzZ', 130)
        for i in range(17 if not lite else 5):
            m.box((-L / 2 + (i + .5) * L / (17 if not lite else 5) - .008, .30, -.008), (.016, 0, 0), (0, .86, 0), (0, 0, .016), PLASTER, IRON, 'xXzZY', 130)
    return m, Mesh()


def street_lamp():
    m = Mesh(); g = (.045, .06, .05)
    m.lathe((0, -.3, 0), [(.10, 0), (.10, .75), (.085, .80), (.06, .95), (.045, 1.6), (.036, 3.9), (.05, 3.95), (.03, 4.05)], 10, PLASTER, g, 130)
    m.lathe((0, 3.72, 0), [(.05, 0), (.16, .10), (.15, .12)], 8, PLASTER, g, 130)
    m.lathe((0, 3.82, 0), [(.125, 0), (.185, .38)], 6, PLASTER, (.70, .68, .60), 215, flat=True)
    m.lathe((0, 4.19, 0), [(.225, 0), (.21, .03), (.10, .16), (.03, .20), (.03, .26), (.0, .30)], 6, PLASTER, g, 130, flat=True)
    return m, Mesh()


def bench():
    m = Mesh(); w = 1.7
    for x in (-.62, .62):
        m.box((x - .04, -.05, -.22), (.08, 0, 0), (0, .47, 0), (0, 0, .40), WOOD, OLDWOOD, 'xXyYzZ', grain='y')
        m.box((x - .04, .40, -.24), (.08, 0, 0), (0, .48, -.10), (0, 0, .06), WOOD, OLDWOOD, 'xXYzZ', grain='y')
    for z in (-.20, -.07, .06):
        m.box((-w / 2, .42, z), (w, 0, 0), (0, .04, 0), (0, 0, .115), WOOD, OLDWOOD)
    for y in (.58, .74):
        m.box((-w / 2, y, -.23 - (y - .4) * .2), (w, 0, 0), (0, .115, -.024), (0, 0, .03), WOOD, OLDWOOD)
    return m, Mesh()


def fountain():
    """Village fountain: a trough hollowed from a trunk, a carved post with a spout, flowers on top."""
    m, leaf = Mesh(), Mesh(); w = (.23, .19, .15); L = 3.6
    m.box((-L / 2 - .5, -.4, -.95), (L + 1.0, 0, 0), (0, .46, 0), (0, 0, 1.9), STONE, STONEGREY, 'xXYzZ')
    # the trunk's round underside, a half circle from rim to rim
    a = np.linspace(np.pi, 2 * np.pi, 9); q = np.c_[np.cos(a) * .44, .61 + np.sin(a) * .42]
    for (z0, y0), (z1, y1) in zip(q, q[1:]): m.flat([(-L / 2, y1, z1), (L / 2, y1, z1), (L / 2, y0, z0), (-L / 2, y0, z0)][::-1], WOOD, w, (0, y1 - y0, z1 - z0))
    for z in (-.44, .33):
        m.box((-L / 2, .60, z), (L, 0, 0), (0, .12, 0), (0, 0, .11), WOOD, w, 'xXyYzZ')
    for x, f in ((-L / 2, 'x'), (L / 2 - .14, 'X')):
        m.box((x, .22, -.36), (.14, 0, 0), (0, .50, 0), (0, 0, .72), WOOD, w, 'xXyYzZ')
    m.flat([(-L / 2 + .1, .645, .34), (L / 2 - .1, .645, .34), (L / 2 - .1, .645, -.34), (-L / 2 + .1, .645, -.34)], ATLAS, (.03, .045, .045), gloss=WATER, size=(1e6, 1e6), off=(900 * PX, 1000 * PX))
    for x in (-1.1, 1.1):
        m.box((x - .13, .05, -.38), (.26, 0, 0), (0, .20, 0), (0, 0, .76), STONE, STONEGREY, 'xXzZ')
    m.lathe((0, .05, -.62), [(.17, 0), (.17, 1.5), (.13, 1.56), (.17, 1.62), (.19, 1.75), (.13, 1.86), (.15, 1.92), (.08, 2.05), (0, 2.12)], 10, WOOD, w)
    m.tube([(0, 1.25, -.48), (0, 1.27, -.25), (0, 1.24, -.10), (0, 1.17, -.05)], .022, 6, PLASTER, IRON, 140)
    m.tube([(0, 1.16, -.05), (0, 1.0, -.02), (0, .64, .02)], .009, 5, ATLAS, (.55, .6, .62), WATER)
    k, f = Mesh(), Mesh(); flowerbox(k, f, .75, 1.02, -.42, 0); m.merge(k, np.zeros(3)); leaf.merge(f, np.zeros(3))
    for x in (-L / 2 - .1, L / 2 + .1):
        k, f = Mesh(), Mesh(); flowerbox(k, f, .8, 0, -.09, 1); m.merge(k, np.array([x + (-.2 if x < 0 else .2), .06, 0]), np.pi / 2 * (-1 if x < 0 else 1)); leaf.merge(f, np.array([x + (-.2 if x < 0 else .2), .06, 0]), np.pi / 2 * (-1 if x < 0 else 1))
    return m, leaf


def woodpile(L=2.6, H=1.35):
    m = Mesh(); d = .48
    q = [(-L / 2, .10, d), (L / 2, .10, d), (L / 2, H, d), (-L / 2, H, d)]
    a = lambda x, y: ((2 + ((x + L / 2) / 1.15 % 1.0001) * 316) * PX, (642 + (1 - (y - .1) / (H - .1)) * 316) * PX)
    n = int(np.ceil(L / 1.15)); w = L / n
    for i in range(n):
        x = -L / 2 + i * w
        q = [(x, .10, d), (x + w, .10, d), (x + w, H, d), (x, H, d)]
        m.add(q, [(0, 1, 2), (0, 2, 3)], [((2 + u * 316) * PX, (642 + v * 316) * PX) for u, v in ((0, 1), (1, 1), (1, 0), (0, 0))], ATLAS, (1, 1, 1), 0, (0, 0, 1))
    m.box((-L / 2 - .02, H, 0), (L + .04, 0, 0), (0, .03, 0), (0, .0, d + .05), BOARDS, OLDWOOD, 'xXYZ')
    for x in (-L / 2, L / 2 - .02):
        m.box((x, .1, 0), (.02, 0, 0), (0, H - .1, 0), (0, 0, d), WOOD, OLDWOOD, 'xX', grain='z')
    for x in (-L / 2 - .08, L / 2):
        m.box((x, 0, .16), (.08, 0, 0), (0, H + .1, 0), (0, 0, .1), WOOD, OLDWOOD, 'xXYzZ', grain='y')
    return m, Mesh()


def planter():
    """Half a barrel full of flowers."""
    m, leaf = Mesh(), Mesh()
    m.lathe((0, 0, 0), [(.30, 0), (.37, .22), (.38, .42), (.34, .42), (.34, .36), (0, .36)], 12, BOARDS, (.20, .11, .055))
    for y in (.08, .33): m.lathe((0, y, 0), [(.355 + .03 * (y > .2), 0), (.36 + .03 * (y > .2), .04)], 12, PLASTER, IRON, 120)
    for i in range(3):
        a = i * np.pi / 3; c, s = np.cos(a), np.sin(a); w = .52; v0 = 256 * PX * (i % 2)
        q = [(-c * w, .26, s * w), (c * w, .26, -s * w), (c * w, .80, -s * w), (-c * w, .80, s * w)]
        leaf.add(q, [(0, 1, 2), (0, 2, 3)], [(.1 + .2 * i, v0 + 250 * PX), (.62 + .2 * i, v0 + 250 * PX), (.62 + .2 * i, v0 + 4 * PX), (.1 + .2 * i, v0 + 4 * PX)], 0, (.72, .72, .72), LEAF, (0, 1, 0))
    return m, leaf


def bus_shelter():
    m = Mesh(); w = (.17, .10, .055); L, D = 3.6, 1.6
    m.box((-L / 2 - .2, -.4, -.2), (L + .4, 0, 0), (0, .46, 0), (0, 0, D + .4), CONCRETE, STONEGREY, 'xXYzZ')
    m.box((-L / 2, .06, 0), (L, 0, 0), (0, .5, 0), (0, 0, .14), STONE, STONEGREY, 'xXYzZ')
    m.box((-L / 2, .56, .02), (L, 0, 0), (0, 1.75, 0), (0, 0, .05), BOARDS, w, 'xXYzZ', grain='y')
    for x in (-L / 2, L / 2 - .05):
        m.box((x, .06, 0), (.05, 0, 0), (0, 1.0, 0), (0, 0, D - .1), BOARDS, w, 'xXYzZ', grain='y')
        m.box((x, 1.06, .06), (.05, 0, 0), (0, 1.25, 0), (0, 0, .5), BOARDS, w, 'xXYzZ', grain='y')
    for x in (-L / 2 - .02, L / 2 - .11):
        m.box((x, .06, D - .15), (.13, 0, 0), (0, 2.2, 0), (0, 0, .13), WOOD, w, 'xXzZ', grain='y')
    m.box((-L / 2 - .1, 2.22, D - .16), (L + .2, 0, 0), (0, .15, 0), (0, 0, .13), WOOD, w)
    for (za, ya), (zb, yb) in (((-.35, 2.30), (D / 2, 2.95)), ((D + .45, 2.30), (D / 2, 2.95))):
        q = [(-L / 2 - .35, ya, za), (L / 2 + .35, ya, za), (L / 2 + .35, yb, zb), (-L / 2 - .35, yb, zb)]
        if za > zb: pass
        else: q = [q[1], q[0], q[3], q[2]]
        m.flat(q, TILES, (.27, .10, .06)); m.flat([(x, y - .07, z) for x, y, z in q[::-1]], BOARDS, w)
        m.flat([(q[0][0], ya, za), (q[0][0], ya - .1, za), (q[1][0], ya - .1, za), (q[1][0], ya, za)], WOOD, w)
    for x, f in ((-L / 2, -1), (L / 2, 1)):
        q = [(x, 2.3, 0), (x, 2.3, D), (x, 2.9, D / 2)]
        m.flat(q if f < 0 else q[::-1], BOARDS, w)
    m.box((-L / 2 + .3, .46, .14), (L - .6, 0, 0), (0, .05, 0), (0, 0, .40), WOOD, LARCH)
    m.box((-L / 2 + .3, .06, .3), (.1, 0, 0), (0, .4, 0), (0, 0, .1), WOOD, w); m.box((L / 2 - .4, .06, .3), (.1, 0, 0), (0, .4, 0), (0, 0, .1), WOOD, w)
    # timetable
    m.box((.5, 1.2, .07), (.5, 0, 0), (0, .7, 0), (0, 0, .03), PLASTER, WHITE, 'xXyYZ', 150)
    return m, Mesh()


def bus_sign():
    """The round stop sign with the green H."""
    m = Mesh()
    m.tube([(0, -.3, 0), (0, 2.75, 0)], .03, 8, PLASTER, ZINC, METAL)
    w = np.arange(20) / 20 * 2 * np.pi; r = .21; c = np.c_[np.cos(w) * r, 2.5 + np.sin(w) * r]
    for z, s in ((.034, 1), (.022, -1)):
        q = [(x, y, z) for x, y in c][::s]
        m.add(q, [(0, i, i + 1) for i in range(1, 19)], [((576 + x / r * 62) * PX, (706 - (y - 2.5) / r * 62) * PX) for x, y, _ in q], ATLAS, (1, 1, 1), 120, (0, 0, s))
    m.box((-.2, 1.75, .025), (.40, 0, 0), (0, .45, 0), (0, 0, .015), PLASTER, WHITE, 'xXyYzZ', 150)
    return m, Mesh()


def maypole(H=21.0, lite=False):
    """White and blue pole with wreaths and guild signs."""
    m, leaf = Mesh(), Mesh(); n = 8 if lite else 14
    m.box((-.42, -.4, -.42), (.84, 0, 0), (0, 1.0, 0), (0, 0, .84), STONE, STONEGREY, 'xXYzZ')
    for s in (-1, 1): m.box((-.09 + s * .19, .3, -.2), (.18, 0, 0), (0, 2.3, 0), (0, 0, .4), WOOD, LARCH, 'xXYzZ', grain='y')
    turns, seg = 15, 6 if lite else 12
    for i in range(n * 6):                                     # winding bands
        y0, y1 = .6 + (H - .6) * i / (n * 6), .6 + (H - .6) * (i + 1) / (n * 6); r0, r1 = .16 - .10 * y0 / H, .16 - .10 * y1 / H
        for j in range(seg):
            a0, a1 = j / seg * 2 * np.pi, (j + 1) / seg * 2 * np.pi
            blue = ((y0 / H * turns + j / seg) % 1) < .5
            q = [(np.cos(a0) * r0, y0, -np.sin(a0) * r0), (np.cos(a1) * r0, y0, -np.sin(a1) * r0), (np.cos(a1) * r1, y1, -np.sin(a1) * r1), (np.cos(a0) * r1, y1, -np.sin(a0) * r1)]
            m.flat(q, PLASTER, (.05, .17, .48) if blue else (.76, .76, .74), gloss=120)
    for y, r in ((9.5, .95), (12.5, .75), (15.5, .55)):          # wreaths
        w = np.linspace(0, 2 * np.pi, 11 if lite else 17)
        m.tube(np.c_[np.cos(w) * r, np.full(len(w), y), np.sin(w) * r], .12, 5 if lite else 7, HEDGE, (1.0, 1.0, 1.0))
        for a in (0, np.pi / 2, np.pi, 1.5 * np.pi):
            m.tube([(np.cos(a) * r, y, np.sin(a) * r), (0, y + .9, 0)], .012, 4, PLASTER, (.7, .7, .68))
    for k, y in enumerate((4.6, 6.0, 7.4)):                    # signs of the trades on cross arms
        m.box((-1.5 + .15 * k, y, -.04), (3.0 - .3 * k, 0, 0), (0, .08, 0), (0, 0, .08), WOOD, WHITE, gloss=100)
        for s in (-1, 1):
            x = s * (1.0 - .1 * k)
            c = [(.35, .06, .05), (.05, .14, .30), (.06, .20, .08), (.55, .36, .05), (.30, .16, .07), (.10, .10, .11)][k * 2 + (s > 0)]
            m.box((x - .28, y + .08, -.02), (.56, 0, 0), (0, .62, 0), (0, 0, .04), PLASTER, c, gloss=110)
            m.box((x - .22, y + .14, .02), (.44, 0, 0), (0, .50, 0), (0, 0, .012), PLASTER, (.72, .70, .62), 'xXyYZ', gloss=110)
            m.lathe((x, y + .24, .04), [(.0, 0), (.13, .02), (.13, .22), (.0, .26)], 6, PLASTER, c, 110)
    m.lathe((0, H, 0), [(.05, 0), (.17, .15), (.05, .32), (0, .36)], 8, PLASTER, (.75, .52, .12), METAL)
    return m, leaf


def power_pole():
    m = Mesh(); w = (.15, .12, .095)
    m.lathe((0, -.6, 0), [(.15, 0), (.10, 9.0), (0, 9.02)], 9, WOOD, w)
    m.box((-.9, 7.7, -.06), (1.8, 0, 0), (0, .11, 0), (0, 0, .09), PLASTER, ZINC, gloss=METAL)
    for x in (-.8, -.27, .27, .8):
        m.lathe((x, 7.81, 0), [(.02, 0), (.045, .06), (.03, .09), (.045, .13), (.0, .17)], 6, PLASTER, (.6, .58, .52), 210)
    return m, Mesh()


def inn_sign():
    """Wrought iron arm with a painted shield, z away from the wall."""
    m = Mesh()
    m.tube([(0, 0, 0), (0, 0, 1.25)], .018, 6, PLASTER, IRON, 140); m.tube([(0, -.75, 0), (0, -.35, .35), (0, 0, .95)], .014, 6, PLASTER, IRON, 140)
    a = np.linspace(0, 4.5 * np.pi, 26); m.tube(np.c_[np.zeros(26), .17 + np.sin(a) * .16 * (1 - a / 18), .42 + np.cos(a) * .16 * (1 - a / 18)], .011, 5, PLASTER, (.42, .30, .10), METAL)
    for z in (.62, 1.12): m.tube([(0, 0, z), (0, -.14, z)], .006, 4, PLASTER, IRON, 140)
    q = [(0, -.92), (.38, -.92), (.38, -.14), (-.38, -.14), (-.38, -.92)]
    r = [(.87 + x, y) for x, y in ((-.36, -.90), (.36, -.90), (.36, -.14), (-.36, -.14))]
    for x, s in ((.018, 1), (-.018, -1)):
        p = [(x, y, z) for z, y in r]; uv = [(642, 768), (766, 768), (766, 642), (642, 642)]
        if s > 0: p, uv = [p[1], p[0], p[3], p[2]], [(642, 768), (766, 768), (766, 642), (642, 642)]
        m.add(p, [(0, 1, 2), (0, 2, 3)], [(u * PX, v * PX) for u, v in uv], ATLAS, (1, 1, 1), 120, (s, 0, 0))
    return m, Mesh()
