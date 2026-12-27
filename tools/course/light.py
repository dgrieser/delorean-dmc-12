"""Bake sun and sky over the course for web/js/race/light.js.

    python -I tools/course/light.py <work dir>

Needs ground.npy (terrain.py), height.npy and line.npz (layout.py); takes trees.npz (forest.py) and
houses.npz (village.py) if they are there. Run it again whenever one of them has changed.
Writes web/assets/course/terrain/light.webp and light.json, one pixel per metre:
R  sun that reaches the ground past hills, houses and trees (crowns let some through, more at their rim)
G  share of the open sky
B  sun past the hills alone: they stand too far away for live shadows
"""
import json, os, sys
import numpy as np
from PIL import Image, ImageDraw
from scipy.ndimage import gaussian_filter, maximum_filter, zoom

WORK = sys.argv[1] if __name__ == '__main__' else None
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OUT = f'{ROOT}/web/assets/course/terrain'
SUN = np.array([-0.82364, 0.30902, 0.47553]); SUN /= np.linalg.norm(SUN)      # as in light.js
RNG = np.random.default_rng(3)


def bilinear(a, z, x):
    """a at fractional rows z and columns x, both the same everywhere up to a shift: slicing beats lookups."""
    h, w = a.shape
    iz, ix = np.clip(np.floor(z).astype(np.int32), 0, h - 2), np.clip(np.floor(x).astype(np.int32), 0, w - 2)
    fz, fx = np.clip(z - iz, 0, 1).astype(np.float32)[:, None], np.clip(x - ix, 0, 1).astype(np.float32)[None, :]
    p = a[iz]; q = a[iz + 1]
    return (p[:, ix] * (1 - fx) + p[:, ix + 1] * fx) * (1 - fz) + (q[:, ix] * (1 - fx) + q[:, ix + 1] * fx) * fz


def crowns(shape, x0, z0, work=WORK):
    """Top and underside of the crowns (world height) and how much light a metre of them takes away."""
    top, low, thick = np.full(shape, -1e3, np.float32), np.full(shape, 1e4, np.float32), np.zeros(shape, np.float32)
    try:
        t = np.load(f'{work}/trees.npz')
    except FileNotFoundError:
        return top, low, thick
    #        underside, density, shape (1 = cone, 0 = ball)
    sort = {0: (0.10, 0.50, 1), 1: (0.20, 0.36, 0), 2: (0.22, 0.22, 1), 3: (0.05, 0.55, 1), 4: (0.0, 0.6, 0)}
    order = np.argsort(t['height'])
    for x, z, y, h, r, k in zip(*(t[n][order] for n in ('x', 'z', 'y', 'height', 'radius', 'kind'))):
        u, v = x - x0, z - z0
        if not (-r < u < shape[1] + r and -r < v < shape[0] + r):
            continue
        a, b, c, d = max(0, int(u - r)), min(shape[1], int(u + r) + 2), max(0, int(v - r)), min(shape[0], int(v + r) + 2)
        if a >= b or c >= d:
            continue
        base, dens, cone = sort.get(int(k), sort[1])
        q = np.hypot(np.arange(a, b)[None, :] - u, np.arange(c, d)[:, None] - v) / max(r, 0.6)
        m = q < 1
        if cone:
            hi, lo = y + h * (base + (1 - base) * (1 - q ** 1.2)), np.full(q.shape, y + h * base)
        else:
            e = np.sqrt(np.clip(1 - q * q, 0, 1)); mid = (1 + base) / 2
            hi, lo = y + h * (mid + (1 - mid) * e), y + h * (mid - (mid - base) * e)
        s = np.s_[c:d, a:b]
        thick[s] = np.where(m, np.maximum(thick[s], dens), thick[s])
        top[s] = np.where(m, np.maximum(top[s], hi), top[s]); low[s] = np.where(m, np.minimum(low[s], lo), low[s])
    return top, low, thick


def solids(shape, x0, z0):
    """Roofs as blocks half way between eaves and ridge."""
    try:
        h = np.load(f'{WORK}/houses.npz')
    except FileNotFoundError:
        return np.full(shape, -1e3, np.float32)
    im = Image.new('F', (shape[1], shape[0]), -1e3); d = ImageDraw.Draw(im)
    for i, (a, b) in enumerate(zip(h['start'], h['start'][1:])):
        if b - a > 2:
            d.polygon([(x - x0, z - z0) for x, z in h['points'][a:b]], fill=float((h['eave'][i] + h['ridge'][i]) / 2))
    return np.asarray(im).astype(np.float32)


def main():
    meta = json.load(open(f'{ROOT}/web/assets/course/ground.json'))
    G = np.load(f'{WORK}/ground.npy').astype(np.float32)
    nz, nx, x0, z0 = *G.shape, meta['x0'], meta['z0']
    H = np.load(f'{WORK}/height.npy').astype(np.float32) - 820
    far = gaussian_filter(H, 1.6)[::4, ::4]
    top, low, thick = crowns(G.shape, x0, z0)
    roof = solids(G.shape, x0, z0)
    # crowns are not even: gaps and clumps
    clump = zoom(RNG.normal(size=(nz // 2 + 2, nx // 2 + 2)), 2, order=1)[:nz, :nx]
    thick = thick * np.clip(1 + 0.75 * clump, 0.15, 2.6).astype(np.float32)

    # who receives the light: the ground, or on the viaduct the road
    L = np.load(f'{WORK}/line.npz')
    stand = G.copy(); slab = np.full(G.shape, 1e4, np.float32)
    im = Image.new('F', (nx, nz), 1e4); d = ImageDraw.Draw(im)
    p, y, half, zone = L['line'], L['y'] - 820, L['half'], L['zone']
    for i in np.flatnonzero(zone == 1):
        a, b = p[i] - (1500 + x0, 1500 + z0), p[(i + 1) % len(p)] - (1500 + x0, 1500 + z0)
        d.line([tuple(a), tuple(b)], fill=float(y[i]), width=int(round(2 * half[i] + 2)))
    slab = np.asarray(im).astype(np.float32)
    deck = slab < 9e3
    stand = np.where(deck, slab, stand)
    # roofs and walls look their light up at their own place on the map: there the roof is what the sun meets
    wide = maximum_filter(roof, 3); stand = np.where(wide > -900, np.maximum(wide + 0.8, stand), stand)

    def march(dirn, reach, first=0.8, grow=1.0, step=1.0, size=1):
        """Light that arrives from a direction, for every size-th pixel."""
        z, x = np.arange(0, nz, size, dtype=np.float32), np.arange(0, nx, size, dtype=np.float32)
        s0 = stand[::size, ::size] + 0.3
        flat = np.hypot(dirn[0], dirn[2]); dx, dz, up = dirn[0] / flat, dirn[2] / flat, dirn[1] / flat
        depth, block = np.zeros_like(s0), np.zeros_like(s0)
        t, dt = first, step
        while t < reach:
            Z, X, y = z + dz * t, x + dx * t, s0 + up * t
            seg = dt * np.sqrt(1 + up * up)
            hi, lo = bilinear(top, Z, X), bilinear(low, Z, X)
            inside = np.clip(hi - y + 0.5, 0, 1) * np.clip(y - lo + 0.5, 0, 1)
            depth += inside * bilinear(thick, Z, X) * seg
            block = np.maximum(block, np.clip((bilinear(roof, Z, X) - y) * 1.2, 0, 1) * (t > 1.0))
            under = bilinear(deck.astype(np.float32), Z, X) * (np.abs(bilinear(np.where(deck, slab, -999), Z, X) - 1 - y) < 1.2 + up * dt)
            block = np.maximum(block, under * ~deck[::size, ::size])
            if t < 60:
                block = np.maximum(block, np.clip((bilinear(G, Z, X) - y) * 1.5, 0, 1))
            t += dt; dt *= grow
        return np.exp(-depth) * (1 - block)

    # hills: far steps over the whole square, near ones on the fine ground
    flat = np.hypot(SUN[0], SUN[2]); dx, dz, up = SUN[0] / flat, SUN[2] / flat, SUN[1] / flat
    hill = np.full(G.shape, 9.0, np.float32)
    zz, xx = np.arange(nz, dtype=np.float32), np.arange(nx, dtype=np.float32)
    t = 1.5
    while t < 1500:
        if t < 100: g = bilinear(G, zz + dz * t, xx + dx * t)
        else: g = bilinear(far, (zz + z0 + 1500 + dz * t) / 4, (xx + x0 + 1500 + dx * t) / 4)
        # clearance in units of the penumbra: half a degree of sun, and the blur of the grid
        hill = np.minimum(hill, (stand + 0.2 + up * t - g) / (0.35 + 0.010 * t)); t += max(1.0, t * 0.02)
    hill = np.clip(hill * 0.5 + 0.5, 0, 1)

    sun = march(SUN, 75) * hill
    sun = gaussian_filter(sun, 0.45)
    # sky: rings of directions, each weighted by the light it sends to level ground
    sky, total = 0, 0
    for el, count in ((14, 8), (33, 8), (55, 6), (90, 1)):
        for k in range(count):
            a = 2 * np.pi * (k + (el % 2) * 0.5) / count; e = np.radians(min(el, 88))
            w = {14: 0.16, 33: 0.36, 55: 0.36, 90: 0.12}[el] / count
            sky = sky + w * march(np.array([np.cos(e) * np.cos(a), np.sin(e), np.cos(e) * np.sin(a)]), 34 / max(np.tan(e), 0.6), first=1.2, step=2.0, grow=1.25, size=3); total += w
    sky = np.clip(zoom(sky / total, 3, order=1)[:nz, :nx], 0, 1)
    sky = np.pad(sky, ((0, nz - sky.shape[0]), (0, nx - sky.shape[1])), mode='edge')
    # light bounced between trunks and off the ground: no place outdoors is black
    sky = 0.16 + 0.84 * sky
    px = np.round(np.clip(np.dstack([sun, sky, hill]), 0, 1) * 255).astype(np.uint8)
    # beyond the edge the map repeats its last pixel: keep that one plain
    rim = np.ones((nz, nx), bool); rim[3:-3, 3:-3] = False; px[rim] = (255, 235, 255)
    Image.fromarray(px).save(f'{OUT}/light.webp', quality=72, method=6)
    json.dump({'x0': x0 - 0.5, 'z0': z0 - 0.5, 'width': nx, 'depth': nz}, open(f'{OUT}/light.json', 'w'))
    road = np.round(p - (1500 + x0, 1500 + z0)).astype(int)
    on = px[road[:, 1], road[:, 0]] / 255
    print(f'light {nx} x {nz}, {os.path.getsize(OUT + "/light.webp") // 1024} KB; on the road, by zone:',
          {z: on[zone == i].mean(0).round(2).tolist() for i, z in enumerate(('mountain', 'viaduct', 'forest', 'village'))})


if __name__ == '__main__':
    main()
