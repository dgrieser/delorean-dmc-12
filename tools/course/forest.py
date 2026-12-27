"""Find the real trees along the course and export what the game plants.

    python -I tools/course/forest.py <download dir> <work dir> [trees] [plant]

trees   surface model minus terrain -> crowns (place, height, radius, kind) -> <work>/trees.npz
plant   the same trees with the light they stand in, and the map of the ground cover
        -> web/assets/course/forest/{trees,cover}.*

Needs dom20_*.tif and, if there, lod2_*.gml in the download dir; line.npz, height.npy and photo.jpg
in the work dir. World coordinates: x east, y up, z south, metres (see tools/course/layout.py).
"""
import glob, json, os, re, sys
import numpy as np
import tifffile
from PIL import Image, ImageDraw
from scipy import ndimage as ni
from scipy.spatial import cKDTree
from shapely import STRtree, points
from shapely.geometry import Polygon

DL, WORK = sys.argv[1], sys.argv[2]
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OUT = f'{ROOT}/web/assets/course/forest'
EAST, NORTH, BASE = 603000, 5264000, 820         # of the grid's north-west corner; metres above sea level at y = 0
MID = 1500                                       # grid to world
CELL = 0.4                                       # metres per pixel of the canopy model
N = int(3000 / CELL)
SPRUCE, BROAD, LARCH, YOUNG, BUSH = range(5)     # kinds
RNG = np.random.default_rng(7)


def canopy():
    """Height of everything above the ground, 0.4 m pixels, rows running south."""
    cache = f'{WORK}/canopy.npy'
    if os.path.exists(cache):
        return np.load(cache, mmap_mode='r')
    surf, k = np.zeros((N, N), np.float32), int(1000 / CELL)
    for f in glob.glob(f'{DL}/dom20_*.tif'):
        e, n = map(int, re.search(r'(\d+)_(\d+)\.tif', f).groups())
        t = tifffile.imread(f)
        t = t.reshape(k, 2, k, 2).mean((1, 3))
        r, c = (NORTH // 1000 - n - 1) * k, (e - EAST // 1000) * k
        surf[r:r + k, c:c + k] = t
    H = np.load(f'{WORK}/height.npy')
    H = np.where(np.isfinite(H), H, 0).astype(np.float32)
    # height.npy: one sample per metre at whole metres of the grid
    at = (np.arange(N) + 0.5) * CELL
    for r in range(0, N, 500):
        z, x = np.meshgrid(at[r:r + 500], at, indexing='ij')
        surf[r:r + 500] -= ni.map_coordinates(H, [z, x], order=1, mode='nearest')
    surf = np.clip(np.where(np.isfinite(surf), surf, 0), -2, 60)
    np.save(cache, surf)
    return surf


def houses():
    """Mask (0.4 m) of building footprints from the CityGML ground surfaces, a little widened."""
    im = Image.new('1', (N, N)); d = ImageDraw.Draw(im); n = 0
    for f in glob.glob(f'{DL}/lod2_*.gml'):
        for part in re.findall(r'<bldg:GroundSurface.*?</bldg:GroundSurface>', open(f, encoding='utf8').read(), re.S):
            for ring in re.findall(r'<gml:posList[^>]*>([^<]+)<', part):
                p = np.array(ring.split(), float).reshape(-1, 3)
                q = np.c_[p[:, 0] - EAST, NORTH - p[:, 1]] / CELL
                if (q.max(0) > 0).all() and (q.min(0) < N).all():
                    d.polygon([tuple(v) for v in q], fill=1); n += 1
    print('house footprints', n)
    return ni.binary_dilation(np.array(im), iterations=2)


def walls_free(A):
    """Eaves and gables look like narrow trees in the surface model: nothing grows right beside a wall.
    houses.npz comes from village.py, which moves some houses; without it all trees stay."""
    if not os.path.exists(f'{WORK}/houses.npz'): return np.ones(len(A), bool)
    h = np.load(f'{WORK}/houses.npz'); a = h['start']
    tree = STRtree([Polygon(h['points'][i:j]) for i, j in zip(a, a[1:])])
    _, d = tree.query_nearest(points(A[:, :2]), return_distance=True, all_matches=False)
    keep = d > np.where((A[:, 4] != BROAD) & (A[:, 2] < 13), 4.0, 2.5)
    print('beside a wall, dropped', int((~keep).sum()))
    return keep


def at(img, x, z, cell, order=1):
    """Sample a grid image at world coordinates (pixel centres at half cells)."""
    return ni.map_coordinates(img, [(np.asarray(z) + MID) / cell - 0.5, (np.asarray(x) + MID) / cell - 0.5], order=order, mode='nearest')


def ground(x, z):
    H = np.load(f'{WORK}/height.npy', mmap_mode='r')
    return ni.map_coordinates(H, [np.asarray(z) + MID, np.asarray(x) + MID], order=1, mode='nearest') - BASE


def finished(x, z):
    """The land as the game shows it, with the cuttings of the road (terrain.py ground); beyond its rim the raw land."""
    if not os.path.exists(f'{WORK}/ground.npy'): return ground(x, z)
    G = np.load(f'{WORK}/ground.npy', mmap_mode='r'); g = json.load(open(f'{ROOT}/web/assets/course/ground.json'))
    y = ni.map_coordinates(G, [np.asarray(z) - g['z0'], np.asarray(x) - g['x0']], order=1, mode='constant', cval=np.nan)
    return np.where(np.isnan(y), ground(x, z), y)


def road(x, z, L):
    """Nearest metre of the lap, distance to the right of it, distance."""
    line = L['line'] - MID
    d, i = cKDTree(line).query(np.c_[x, z])
    t = np.roll(line, -1, 0) - np.roll(line, 1, 0); t /= np.hypot(*t.T)[:, None]
    q = np.c_[x, z] - line[i]
    return i, -q[:, 0] * t[i, 1] + q[:, 1] * t[i, 0], d


def crowns(C, mask):
    """Local maxima of the smoothed canopy; the window grows with height, as crowns do."""
    H = np.where(mask, 0, np.asarray(C))
    S = ni.gaussian_filter(H, 1.3)
    top = np.zeros(H.shape, bool)
    for lo, hi, r in ((2.2, 6, 0.9), (6, 12, 1.2), (12, 19, 1.6), (19, 27, 1.9), (27, 60, 2.3)):
        k = int(np.ceil(r / CELL)); yy, xx = np.mgrid[-k:k + 1, -k:k + 1]
        disc = xx ** 2 + yy ** 2 <= (r / CELL) ** 2
        band = (S >= lo) & (S < hi)
        top |= band & (S >= ni.maximum_filter(S, footprint=disc))
    row, col = np.nonzero(top)
    h = ni.maximum_filter(H, 5)[row, col]
    # crown radius: how far down to 60 % of the height or to a valley between two crowns
    rad = np.zeros(len(row)); a = np.linspace(0, 2 * np.pi, 12, endpoint=False)
    for ca, sa in zip(np.cos(a), np.sin(a)):
        prev, reach, live = S[row, col].copy(), np.zeros(len(row)), np.ones(len(row), bool)
        for step in range(1, 18):
            rr, cc = np.clip(np.round(row + sa * step).astype(int), 0, N - 1), np.clip(np.round(col + ca * step).astype(int), 0, N - 1)
            v = S[rr, cc]
            live &= (v > h * 0.45) & (v <= prev + 0.05)
            reach[live] = step * CELL; prev = v
        rad += reach / 12
    return (col + 0.5) * CELL - MID, (row + 0.5) * CELL - MID, h, np.clip(rad, 0.5, 7), S[row, col]


def kinds(x, z, h, r):
    """Conifer or broadleaf by the colour of the sunlit side in the aerial photo."""
    P = np.asarray(Image.open(f'{WORK}/photo.jpg').convert('RGB'), np.float32)
    big = [ni.uniform_filter(P[..., i], 3) for i in range(3)]
    lum = big[0] * 0.3 + big[1] * 0.59 + big[2] * 0.11
    best, col = np.full(len(x), -1.0), np.zeros((len(x), 3))
    # brightest of nine places in the crown: tops lean in a photo that is not a true orthophoto
    for dx in (-0.5, 0, 0.5):
        for dz in (-0.5, 0, 0.5):
            px, pz = x + dx * r, z + dz * r
            l = at(lum, px, pz, 0.5)
            hit = l > best; best = np.where(hit, l, best)
            for i in range(3):
                col[:, i] = np.where(hit, at(big[i], px, pz, 0.5), col[:, i])
    return best, col


def trees():
    L = np.load(f'{WORK}/line.npz')
    half, kap, zone, ry = L['half'], L['kappa'], L['zone'], L['y'] - BASE
    x, z, h, r, _ = crowns(canopy(), houses())
    lum, col = kinds(x, z, h, r)
    green = col[:, 1] / np.maximum(col.sum(1), 1)
    i, side, d = road(x, z, L)
    # broadleaf crowns are greener than spruces; along the made-up forest road the spruce wins
    near = (zone[i] == 2) & (d < 45)
    kind = np.where(green > np.where(near, 0.409, 0.390), BROAD, SPRUCE)
    kind[(kind == SPRUCE) & (lum > 104) & (green > 0.372) & (h > 9)] = LARCH
    print('crowns', len(x), 'broadleaf', (kind == BROAD).mean().round(2), 'larch', (kind == LARCH).sum())

    y = ground(x, z)
    off = d - half[i]                                                     # from the edge of the asphalt
    inner = np.where(np.sign(side) == np.sign(kap[i]), np.clip((np.abs(kap[i]) - 0.008) * 160, 0, 3.5), 0)
    keep = off > 2.5 + inner                                              # clear road, and sight round the bends
    # no crown may hang into the road: tall trees get a high crown (see plant), small ones have to go
    keep &= ~((off < r * 0.85) & (h < 13) & (off < 4.2))
    deck = (zone[i] == 1) & (d < half[i] + 5.5)
    keep &= ~deck | (y + h < ry[i] - 3)
    X = [np.c_[x, z, h, r, kind][keep]]
    print('cleared for the road', (~keep).sum())

    # the forest road is made up, so its forest edge is too: rows of trees behind the verge, close
    # together in front, wider behind, wherever real crowns leave a gap
    s = np.nonzero(zone == 2)[0]; s = s[(s > 4004) & (s < 5215)]
    line = L['line'] - MID; t = np.roll(line, -1, 0) - np.roll(line, 1, 0); t /= np.hypot(*t.T)[:, None]
    have = [tuple(v) for v in X[0][:, :2]]
    grid = {}
    for p in have: grid.setdefault((int(p[0] // 4), int(p[1] // 4)), []).append(p)
    def free(px, pz, gap):
        a, b = int(px // 4), int(pz // 4)
        return all((px - q[0]) ** 2 + (pz - q[1]) ** 2 > gap * gap for u in (a - 1, a, a + 1) for v in (b - 1, b, b + 1) for q in grid.get((u, v), ()))
    new = []
    for lo, hi, gap, tries in ((2.9, 4.6, 3.3, 5), (5.2, 9, 3.4, 7), (9, 16, 3.6, 9), (16, 28, 4.0, 11)):
        for m in s:
            for q in range(tries):
                if RNG.random() > 0.16: continue
                sg = 1 if RNG.random() < 0.5 else -1
                a = RNG.uniform(lo, hi) + half[m]
                if np.sign(kap[m]) == sg and abs(kap[m]) > 0.008: a += min(3.5, (abs(kap[m]) - 0.008) * 160)
                px, pz = line[m, 0] - t[m, 1] * sg * a, line[m, 1] + t[m, 0] * sg * a
                if s[-1] - m < 90 and RNG.random() < (90 - (s[-1] - m)) / 90: continue          # thins out into the meadow
                if not free(px, pz, gap * RNG.uniform(0.85, 1.25)): continue
                # the loop at the end of the descent comes back on itself: keep clear of the other branch too
                grid.setdefault((int(px // 4), int(pz // 4)), []).append((px, pz))
                tall = np.clip(RNG.normal(23.5, 4), 13.5, 32) * (0.92 if lo < 5 else 1)
                k = SPRUCE if RNG.random() < 0.84 else BROAD
                if k == BROAD: tall *= 0.85
                new.append((px, pz, tall, tall * (0.115 if k == SPRUCE else 0.17) + 0.4, k))
    new = np.array(new)
    i2, _, d2 = road(new[:, 0], new[:, 1], L)
    new = new[d2 > half[i2] + 2.6]
    X.append(new); print('planted along the forest road', len(new))

    # young trees and bushes at the foot of the forest edge, both along the forest road and where real
    # trees stand by the mountain road
    A = np.concatenate(X); T = cKDTree(A[:, :2]); low = []
    for m in range(0, len(line), 1):
        if zone[m] in (1, 3): continue
        for sg in (-1, 1):
            if RNG.random() > (0.42 if zone[m] == 2 and m < 5215 else 0.22): continue
            a = half[m] + 2.7 + RNG.gamma(2.0, 2.2)
            px, pz = line[m, 0] - t[m, 1] * sg * a, line[m, 1] + t[m, 0] * sg * a
            if len(T.query_ball_point((px, pz), 9)) < 3: continue
            bush = RNG.random() < 0.5
            tall = RNG.uniform(1.0, 2.6) if a < half[m] + 4 else RNG.uniform(1.4, 4.6)
            if np.sign(kap[m]) == sg and abs(kap[m]) > 0.008: tall = min(tall, 1.0)
            low.append((px, pz, tall, tall * (0.55 if bush else 0.26), BUSH if bush else YOUNG))
    low = np.array(low); i3, _, d3 = road(low[:, 0], low[:, 1], L); low = low[d3 > half[i3] + 2.4]
    X.append(low); print('young trees and bushes', len(low))

    A = np.concatenate(X); A = A[walls_free(A)]; x, z, h, r, k = A.T; k = k.astype(np.uint8)
    small = h < 4.6
    k[small & (k == BROAD)] = BUSH; k[small & (k == SPRUCE)] = YOUNG; k[small & (k == LARCH)] = YOUNG
    # beside the road nothing grown stands on bare rock, and on a slope the foot goes in deep enough that
    # its lower side does not hang in the air
    w = np.arange(8) / 8 * 2 * np.pi; foot = np.clip(0.10 + 0.024 * h, 0.15, 0.8)
    y = finished(x, z); low = np.min([finished(x + np.cos(v) * foot, z + np.sin(v) * foot) for v in w], axis=0)
    i4, _, d4 = road(x, z, L); keep = ((y - low) / foot < 1.15) | (d4 > half[i4] + 60) | (h < 1.2)
    print('on rock beside the road, dropped', int((~keep).sum()))
    x, z, h, r, k, low = (v[keep] for v in (x, z, h, r, k, low))
    out = dict(x=x.astype(np.float32), z=z.astype(np.float32), y=low.astype(np.float32), height=h.astype(np.float32),
               radius=r.astype(np.float32), kind=k)
    np.savez(f'{WORK}/trees.npz', **out)
    print('trees', len(x), {n: int((k == v).sum()) for n, v in dict(spruce=0, broadleaf=1, larch=2, young=3, bush=4).items()})


# geometry variants, as in web/js/race/forest.js, with the crown radius per metre of height they are built with
EDGE, MIDDLE, TALL, SAPLING, BEECH, BEECH_TALL, MAPLE, HAZEL = range(8)
SHAPE = np.array([0.155, 0.125, 0.105, 0.24, 0.27, 0.185, 0.22, 0.55])
SUN = np.array([-0.82364, 0.30902, 0.47553])                             # as in web/js/race/light.js


def plant():
    T = np.load(f'{WORK}/trees.npz'); L = np.load(f'{WORK}/line.npz')
    x, z, y, h, r, k = [T[n].astype(np.float64) for n in ('x', 'z', 'y', 'height', 'radius', 'kind')]; k = k.astype(int)
    n = len(x)
    # the canopy as it is planted now: cleared for the road, filled along the forest road
    C = np.array(canopy()); i, side, d = road(x, z, L); off = d - L['half'][i]
    zz, xx = np.mgrid[0:N, 0:N]
    line = ((L['line']) / CELL).astype(int); cut = np.zeros((N, N), bool); cut[line[:, 1], line[:, 0]] = True
    C[ni.distance_transform_edt(~cut) < 6.4 / CELL] = 0
    for a in np.nonzero((L['zone'][i] == 2) & (d < 40) | (h < 4.6))[0]:                       # crowns drawn as cones
        q = int(r[a] * 1.2 / CELL) + 1; cx, cz = int((x[a] + MID) / CELL), int((z[a] + MID) / CELL)
        if min(cx, cz) < q or max(cx, cz) >= N - q: continue
        gy, gx = np.mgrid[-q:q + 1, -q:q + 1]; c = h[a] * np.clip(1 - np.hypot(gx, gy) * CELL / (r[a] * 1.3), 0, 1) ** 0.7
        w = C[cz - q:cz + q + 1, cx - q:cx + q + 1]; np.maximum(w, c, out=w)
    del zz, xx
    C = ni.gaussian_filter(C, 1.2).astype(np.float32)
    H = np.load(f'{WORK}/height.npy').astype(np.float32) - BASE
    top = lambda px, pz: at(C, px, pz, CELL)
    gnd = lambda px, pz: ni.map_coordinates(H, [pz + MID, px + MID], order=1, mode='nearest')

    # how open is it around the tree, and up to what height do its neighbours shade it?
    open_, near = np.zeros(n), np.zeros(n)
    for a in np.linspace(0, 2 * np.pi, 10, endpoint=False):
        for e in (2.5, 5.5):
            c = top(x + np.cos(a) * (r + e), z + np.sin(a) * (r + e)); open_ += (c < 0.42 * h) / 20; near += c / 20
    u = SUN[[0, 2]] / np.hypot(SUN[0], SUN[2]); rise = SUN[1] / np.hypot(SUN[0], SUN[2]); shade = np.full(n, -99.0)
    for s in np.r_[np.arange(2.0, 60, 1.5), np.arange(60, 700, 12)]:
        s_ = s + r * 0.6; px, pz = x + u[0] * s_, z + u[1] * s_
        shade = np.maximum(shade, gnd(px, pz) + (0.86 * top(px, pz) if s < 60 else 8) - s_ * rise - y)
    v = np.empty(n, int); con = (k == SPRUCE) | (k == LARCH)
    v[con] = np.where(open_ > 0.42, EDGE, np.where(open_ > 0.12, MIDDLE, TALL))[con]
    v[con & (off < r * 1.05 + 0.6) & (h > 12)] = MIDDLE; v[con & (off < r * 0.8) & (h > 14)] = TALL
    v[k == BROAD] = np.where(open_ > 0.35, BEECH, BEECH_TALL)[k == BROAD]
    v[(k == BROAD) & (off < r * 0.9) & (h > 13)] = BEECH_TALL
    pick = RNG.random(n); v[(k == BROAD) & (v == BEECH) & (pick < 0.45)] = MAPLE; v[(k == BROAD) & (v == BEECH_TALL) & (pick < 0.18)] = MAPLE
    v[k == YOUNG] = SAPLING; v[k == BUSH] = HAZEL
    width = np.clip(r / (h * SHAPE[v]), 0.78, 1.35)
    # near the road a crown keeps out of the way of cars and cameras
    width = np.where(off < 12, np.minimum(width, np.maximum(0.7, (off + 1.2) / (h * SHAPE[v]))), width)
    # tint: 0 dark and blue .. 255 light and yellow; larches at the light end
    P = np.asarray(Image.open(f'{WORK}/photo.jpg').convert('RGB').resize((3000, 3000), Image.BOX), np.float32)
    lum = at(ni.uniform_filter(P.mean(2), 5), x, z, 1.0)
    tint = np.clip(105 + (lum - np.median(lum)) * 0.9 + RNG.normal(0, 26, n), 0, 215); tint[k == LARCH] = 255

    # chunks of 100 m, the big trees of each first: a phone draws the beginning of the list only
    cx, cz = ((x + MID) // 100).astype(int), ((z + MID) // 100).astype(int); big = RNG.random(n) * 0.6 + h / 60
    o = np.lexsort((-big, cx, cz)); key = (cz * 30 + cx)[o]; ids, start = np.unique(key, return_index=True)
    q16 = lambda a: np.clip(np.round(a), 0, 65535).astype('<u2').tobytes(); q8 = lambda a: np.clip(np.round(a), 0, 255).astype('u1').tobytes()
    blob = b''.join([q16((x[o] + MID) * 20), q16((z[o] + MID) * 20), q16((y[o] + 100) * 50), q8(h[o] * 5), q8(width[o] * 128), q8(v[o]), q8(tint[o]),
                     q8(np.clip(shade / h, 0, 1.25)[o] * 200), q8(np.clip(near / h, 0, 1.25)[o] * 200)])
    open(f'{OUT}/trees.bin', 'wb').write(blob)
    json.dump({'count': n, 'chunk': 100, 'ids': ids.tolist(), 'start': start.tolist()}, open(f'{OUT}/trees.json', 'w'), separators=(',', ':'))
    print('variants', np.bincount(v), 'bytes', len(blob), 'chunks', len(ids), 'shaded share', np.percentile(np.clip(shade / h, 0, 1.25), [10, 50, 90]).round(2))
    cover(C, P)


def cover(C, P):
    """What grows on the ground, 2 m pixels on the rectangle of ground.bin. R: grass, G: forest floor,
    B: how lush the grass is (short brown pasture .. tall green)."""
    g = json.load(open(f'{ROOT}/web/assets/course/ground.json')); w, d = g['nx'] * g['step'], g['nz'] * g['step']
    j, i = np.mgrid[0:int(d / 2), 0:int(w / 2)]; px, pz = g['x0'] + (i + 0.5) * 2, g['z0'] + (j + 0.5) * 2
    A = ni.uniform_filter(P, (3, 3, 1)); c = [at(A[..., q], px, pz, 1.0) for q in range(3)]; lum = sum(c) / 3
    forest = np.clip(at(ni.uniform_filter((np.asarray(C) > 4).astype(np.float32), 11), px, pz, CELL) * 1.6 - 0.35, 0, 1)
    plant_ = ((c[0] + c[1]) / 2 - c[2]) / np.maximum(lum, 1)                       # vegetation is yellow or green, stone and tar are grey
    veg = np.clip((plant_ - 0.035) / 0.07, 0, 1); veg = np.maximum(veg, forest)
    house = ni.zoom(houses()[::5, ::5].astype(np.float32), 1, order=0); built = at(ni.maximum_filter(house, 2), px, pz, 2.0) > 0.3
    veg[built] = 0
    lush = np.clip(((c[1] - c[0]) / np.maximum(lum, 1) + 0.02) / 0.16, 0, 1)
    out = np.dstack([veg * (1 - forest), forest * ~built, lush]); out = ni.gaussian_filter(out, (0.7, 0.7, 0))
    Image.fromarray((out * 255).astype('u1')).save(f'{OUT}/cover.webp', quality=82, method=6)
    Image.fromarray((out * 255).astype('u1')).save(f'{WORK}/cover.png')
    print('cover', out.shape, os.path.getsize(f'{OUT}/cover.webp') // 1024, 'KB', out.mean((0, 1)).round(2))


if __name__ == '__main__':
    steps = sys.argv[3:] or ['trees', 'plant']
    os.makedirs(OUT, exist_ok=True)
    for s in steps:
        globals()[s]()
