"""Shape the real terrain to the course and export what the game stands on.

    python -I tools/course/terrain.py <work dir> ground | walls | maps | layers | wear | marks

ground  needs <work dir>/line.npz and height.npy (layout.py), writes web/assets/course/ground.{json,bin}:
        heights on a regular 1 m grid (uint16, metres = value / 100 + base), rows running south; ground.gz is
        the same, packed for the game, and <work dir>/{bare,ground}.npy the same in metres (world y)
walls   needs bare.npy and walls.npz (village.py plan): fills up the land behind the retaining walls and writes
        the ground files again, bare.npy excepted
maps    needs photo.jpg, canopy.npy, trees.npz (forest.py trees) and houses.npz (village.py), writes what covers the ground:
        terrain/{near,far}.webp (colour of the bare ground, from the aerial photo without its trees and
        shadows), terrain/cover.webp (R forest floor, G rock and scree, B paths and yards) and
        terrain/far.gz (heights of the whole 3 x 3 km, 4 m grid); also <work dir>/yards.npy, the paved ground
        of the village, for village.py
layers  terrain.py <work dir> layers <dir with the CC0 pictures>: packs the photographic grounds
wear    cracks, seams and repairs of the asphalt
marks   where the village has pavements and the road a solid centre line (needs houses.npz)
"""
import gzip, json, os, sys
import numpy as np
from scipy.ndimage import gaussian_filter, map_coordinates, zoom
from scipy.spatial import cKDTree

WORK = sys.argv[1]
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OUT = f'{ROOT}/web/assets/course'
ORIGIN = (1500, 1500, 820)
X0, Z0, NX, NZ, STEP = -620, -800, 1481, 1761, 1.0
VERGE = 1.2                                      # level strip beside the asphalt
CUT = {0: 2.6, 1: 1.5, 2: 1.25, 3: 1.2}           # steepest slope above the road, by zone: where the road is real
FILL = {0: 1.3, 1: 0.8, 2: 0.66, 3: 0.8}         # the terrain model already has its walls and banks


def noise(shape, cell, seed):
    """Smooth random field, about -1..1, features `cell` metres wide."""
    r = np.random.default_rng(seed)
    n = (int(shape[0] / cell) + 4, int(shape[1] / cell) + 4)
    a = zoom(r.normal(size=n), cell, order=3)[:shape[0], :shape[1]]
    return np.clip(a / 1.6, -1.3, 1.3)


def smin(a, b, k):
    h = np.clip(0.5 + 0.5 * (b - a) / np.maximum(k, 1e-6), 0, 1)
    return b + (a - b) * h - k * h * (1 - h)


def pack(h, path):
    """A height grid for the browser: second differences, low and high bytes apart, gzip (Course.unpack)."""
    d = h.astype(np.int32); d[:, 1:] -= h[:, :-1].astype(np.int32)
    e = d.copy(); e[1:] -= d[:-1]
    e = e.astype(np.int16).astype(np.int32); z = ((e << 1) ^ (e >> 31)).astype(np.uint16)
    open(path, 'wb').write(gzip.compress(np.r_[(z & 255).astype(np.uint8).ravel(), (z >> 8).astype(np.uint8).ravel()].tobytes(), 9, mtime=0))


def carve(px, pz, ground, L, reach=45, piece=60):
    """Ground height at the grid points once the road has been dug in or banked up. Every piece of the lap
    says how high the ground beside it may stand; where hairpins run side by side all of them count."""
    line, y, half, bank, zone, n = L['line'], L['y'], L['half'], L['bank'], L['zone'], len(L['line'])
    t = np.roll(line, -1, 0) - np.roll(line, 1, 0)
    t /= np.hypot(*t.T)[:, None]
    low, high = np.full(ground.shape, -1e9), np.full(ground.shape, 1e9)
    centre, nearest, plane, kind = np.full(ground.shape, 1e9), np.full(ground.shape, 1e9), np.zeros(ground.shape), np.zeros(ground.shape, np.int8)
    x0, z0 = px[0, 0], pz[0, 0]
    # the viaduct ends in pieces of its own: the banks beside it then close round its abutments
    stops = sorted({*range(0, n, piece), n, *(np.flatnonzero(np.diff((zone == 1).astype(int))) + 1)})
    for a, b in zip(stops, stops[1:]):
        i = np.arange(a, b + 1) % n
        i = i[(zone[i] == 1) == (zone[a] == 1)]
        p = line[i]
        c = np.r_[p.min(0) - reach, p.max(0) + reach]
        sl = np.s_[max(0, int(c[1] - z0)):int(c[3] - z0) + 1, max(0, int(c[0] - x0)):int(c[2] - x0) + 1]
        q = np.c_[px[sl].ravel(), pz[sl].ravel()]
        d, k = cKDTree(p).query(q)
        k = i[k]
        r = q - line[k]
        along = np.einsum('ij,ij->i', r, t[k])
        grade = (y[(k + 1) % n] - y[k - 1]) / 2
        side = -r[:, 0] * t[k, 1] + r[:, 1] * t[k, 0]             # + = right of the driving direction
        edge = half[k] + VERGE
        road = y[k] + grade * np.clip(along, -0.6, 0.6) - bank[k] * np.clip(side, -edge, edge) + np.where((zone[k] == 3) & (d > half[k]), 0.04, -0.05)
        away = np.clip(d - edge, 0, None)
        cut, fill = (np.array([v[z] for z in range(4)])[zone[k]] for v in (CUT, FILL))
        shp = ground[sl].shape
        lo = np.where(zone[k] == 1, -1e9, road - away * fill - 0.03 * away ** 2).reshape(shp)    # the viaduct leaves the gorge alone
        hi = (road + away * cut + 0.03 * away ** 2).reshape(shp)
        low[sl], high[sl] = np.maximum(low[sl], lo), np.minimum(high[sl], hi)
        d, away, road = d.reshape(shp), away.reshape(shp), road.reshape(shp)
        m = d < centre[sl]
        centre[sl] = np.where(m, d, centre[sl]); nearest[sl] = np.where(m, away, nearest[sl]); plane[sl] = np.where(m, road, plane[sl])
        kind[sl] = np.where(m, zone[k].reshape(shp), kind[sl])
    # torn between a low and a high road: the closer one wins
    torn = low > high
    k = np.minimum(0.7, nearest * 0.35)
    out = smin(ground, high, k)
    out = -smin(-out, -np.where(torn, -1e9, low), k)
    dug = np.clip(ground - high, 0, 8) * (nearest < 40)
    # broken rock in the faces that were cut
    rough = 0.28 * noise(ground.shape, 3, 5) + 0.16 * noise(ground.shape, 2, 6)
    out += rough * np.clip(dug / 1.5, 0, 1) * np.clip((nearest - 0.6) / 1.4, 0, 1)
    # banks are never as even as the road
    banked = np.clip(np.where(low > -1e8, low, ground) - ground, 0, 6)
    out += (0.24 * noise(ground.shape, 9, 7) + 0.07 * noise(ground.shape, 3, 8)) * np.clip(banked / 1.5, 0, 1) * np.clip((nearest - 1) / 3, 0, 1)
    # shallow ditch below rising ground
    rise = gaussian_filter(out, 2.5) - plane
    ditch = 0.30 * np.exp(-((nearest - 1.3) / 0.65) ** 2) * np.clip((rise - 0.15) / 0.5, 0, 1) * ((kind == 0) | (kind == 2))
    out -= ditch
    # the strip beside the asphalt is level, then the land takes over within 2.5 m. What stands here is also
    # what is drawn (terrain.js) and driven on (Course.surface), so it all has to be in these heights
    t = np.clip(nearest / 2.5, 0, 1)
    out = np.where(kind != 1, plane * (1 - t) + out * t, out)
    return out, nearest


def export(g):
    np.save(f'{WORK}/ground.npy', g.astype(np.float32))
    base = float(np.floor(g.min()))
    h = np.round((g - base) * 100).astype('<u2')
    h.tofile(f'{OUT}/ground.bin'); pack(h, f'{OUT}/ground.gz')
    json.dump({'x0': X0, 'z0': Z0, 'nx': NX, 'nz': NZ, 'step': STEP, 'base': base}, open(f'{OUT}/ground.json', 'w'))


def walls():
    L, W, g = np.load(f'{WORK}/line.npz'), np.load(f'{WORK}/walls.npz'), np.load(f'{WORK}/bare.npy').astype(np.float64)
    line = L['line'] - ORIGIN[0]; t = np.roll(line, -1, 0) - np.roll(line, 1, 0); t /= np.hypot(*t.T)[:, None]; n = len(line)
    old = g.copy()
    for side in (-1, 1):
        m = (W['kind'] == 0) & (W['side'] == side); top, lat = np.full(n, np.nan), np.full(n, np.nan)
        top[W['s'][m] % n], lat[W['s'][m] % n] = W['top'][m], np.abs(W['lateral'][m])
        x, z = np.meshgrid(X0 + np.arange(NX) * STEP, Z0 + np.arange(NZ) * STEP)
        d, i = cKDTree(line).query(np.c_[x.ravel(), z.ravel()], distance_upper_bound=16)
        k = np.flatnonzero(np.isfinite(d)); i = i[k]; q = np.c_[x.ravel()[k], z.ravel()[k]] - line[i]
        off = side * (-q[:, 0] * t[i, 1] + q[:, 1] * t[i, 0]) - lat[i]
        # the slope of a cell must not come out in front of the wall, so it starts more than a cell behind it
        y = top[i] + 0.08 + 0.25 * np.clip(off - 1.3, 0, 1.6) - np.clip(off - 4, 0, None)
        use = (off > 1.3) & (off < 8) & np.isfinite(y); g.ravel()[k[use]] = np.maximum(g.ravel()[k[use]], y[use])
    export(g); up = g - old
    print(f'behind the walls: {int((up > 0.05).sum())} m2 raised, {up[up > 0.05].mean():.2f} m on average, most {up.max():.2f} m')


def ground():
    L = np.load(f'{WORK}/line.npz')
    H = np.load(f'{WORK}/height.npy').astype(np.float64)
    zz, xx = np.mgrid[0:NZ, 0:NX].astype(np.float64)
    px, pz = X0 + xx * STEP + ORIGIN[0], Z0 + zz * STEP + ORIGIN[1]
    r, c = Z0 + ORIGIN[1], X0 + ORIGIN[0]
    g0 = gaussian_filter(H, 0.6)[r:r + NZ, c:c + NX]
    g, away = carve(px, pz, g0, L)
    g -= ORIGIN[2]; g0 = g0 - ORIGIN[2]
    np.save(f'{WORK}/bare.npy', g.astype(np.float32)); np.save(f'{WORK}/away.npy', away.astype(np.float32)); export(g)
    near = away < 40
    gz, gx = np.gradient(g)
    s = np.hypot(gx, gz)
    print(f'ground {NX} x {NZ}, {g.min():.1f}..{g.max():.1f} m; moved {np.abs(g - g0)[near].mean():.2f} m on average within 40 m, slope 99 % {np.percentile(s[near], 99):.2f} max {s[near].max():.2f}')


def fill(colour, good, levels=9):
    """Close the gaps between good pixels from what lies around them, near things first."""
    c, w = [colour * good[..., None]], [good.astype(np.float32)]
    half = lambda a: (a[::2, ::2] + a[1::2, ::2] + a[::2, 1::2] + a[1::2, 1::2]) / 4
    pad = lambda a: np.pad(a, [(0, a.shape[0] % 2), (0, a.shape[1] % 2)] + [(0, 0)] * (a.ndim - 2), mode='edge')
    for _ in range(levels):
        c.append(half(pad(c[-1]))); w.append(half(pad(w[-1])))
    out = c[-1] / np.maximum(w[-1], 1e-4)[..., None]
    for k in range(levels - 1, -1, -1):
        up = np.repeat(np.repeat(out, 2, 0), 2, 1)
        up = gaussian_filter(up, (1, 1, 0))[:c[k].shape[0], :c[k].shape[1]]
        a = np.clip(w[k] * 1.6, 0, 1)[..., None]
        out = c[k] / np.maximum(w[k], 1e-4)[..., None] * a + up * (1 - a)
    return out


def maps():
    from PIL import Image, ImageDraw
    from scipy.ndimage import binary_closing, binary_opening, distance_transform_edt, label as ndlabel, maximum_filter, median_filter
    os.makedirs(f'{OUT}/terrain', exist_ok=True)
    Image.MAX_IMAGE_PIXELS = None
    P = 3000                                                      # one pixel per metre is what the ground colour needs
    photo = np.asarray(Image.open(f'{WORK}/photo.jpg').convert('RGB').resize((P, P), Image.BOX)).astype(np.float32) / 255
    lin = np.where(photo > 0.04045, ((photo + 0.055) / 1.055) ** 2.4, photo / 12.92)
    canopy = np.load(f'{WORK}/canopy.npy', mmap_mode='r')
    tall = np.asarray(Image.fromarray(np.asarray(canopy[:, :])).resize((P, P), Image.BOX))
    top = np.asarray(Image.fromarray(maximum_filter(np.asarray(canopy), 3)).resize((P, P), Image.NEAREST))
    H = np.load(f'{WORK}/height.npy').astype(np.float32)
    gz, gx = np.gradient(gaussian_filter(H, 1.2)); slope = np.hypot(gx, gz)

    # houses, widened: roofs and what they hide
    hs, im = np.load(f'{WORK}/houses.npz'), Image.new('1', (P, P)); d = ImageDraw.Draw(im)
    pts, start = hs['points'] + 1500, hs['start']
    for a, b in zip(start, start[1:]):
        if b - a > 2: d.polygon([tuple(p) for p in pts[a:b]], fill=1)
    roof = maximum_filter(np.asarray(im).astype(np.uint8), 5) > 0

    lum = lin @ np.array([0.2126, 0.7152, 0.0722], np.float32)
    cover = maximum_filter(np.maximum(tall, top * 0.6), 3) > 0.9
    good = ~cover & ~roof
    for _ in range(3):                                            # cast shadows: much darker than the open ground around
        w = gaussian_filter(good.astype(np.float32), 14)
        mean = gaussian_filter(lum * good, 14) / np.maximum(w, 1e-3)
        good &= (lum > mean * 0.62) & (lum > 0.028)
    good = -maximum_filter(-(good.astype(np.int8)), 3) > 0

    mx, mn = photo.max(2), photo.min(2)
    sat = (mx - mn) / np.maximum(mx, 1e-3)
    green = photo[..., 1] - photo[..., 0]
    grey = np.clip((0.20 - sat) / 0.07, 0, 1) * np.clip((mx - 0.36) / 0.10, 0, 1) * np.clip((0.035 - green) / 0.02, 0, 1)
    built = np.clip(gaussian_filter(roof.astype(np.float32), 25) * 9, 0, 1)
    flat = np.clip((0.55 - slope) / 0.2, 0, 1)
    # tracks and yards are narrow or near houses; big grey areas on a slope are scree
    wide = gaussian_filter(grey * good, 9) / np.maximum(gaussian_filter(good.astype(np.float32), 9), 0.05)
    big = np.clip((wide - 0.35) / 0.25, 0, 1) * (1 - built)
    stone = grey * big * np.clip((slope - 0.28) / 0.15, 0, 1)         # pale flat fields are cut hay
    path = median_filter(grey * flat * (1 - big), 3) * good
    path = np.maximum(path, np.clip((fill(path[..., None], good, 4)[..., 0] - 0.72) / 0.12, 0, 1) * built * ~good)

    # the course road is drawn separately: nothing of the old one may show beside it
    L = np.load(f'{WORK}/line.npz')
    m = np.ones((P, P), np.uint8); q = np.round(L['line']).astype(int); m[q[:, 1], q[:, 0]] = 0
    off = distance_transform_edt(m)
    zone = np.zeros((P, P), np.uint8); zone[q[:, 1], q[:, 0]] = L['zone']
    idx = distance_transform_edt(m, return_distances=False, return_indices=True)
    zone = zone[idx[0], idx[1]]
    by = np.clip((11 - off) / 3, 0, 1) * (zone != 3)
    path *= 1 - by
    stone *= 1 - np.clip((13 - off) / 4, 0, 1)
    stone = np.maximum(stone, np.clip((slope - 0.95) / 0.45, 0, 1))
    clean = good & (path < 0.35) & (by < 0.2)

    # village: the real street is under the race road, but not exactly, and its rest would lie beside the kerb as
    # a grey fringe. Yards and side streets stay where they open onto the road; what the photo only shows
    # shaded, what slopes and what is a sliver becomes garden
    t = np.roll(L['line'], -1, 0) - np.roll(L['line'], 1, 0); t /= np.hypot(*t.T)[:, None]
    right = np.c_[-t[:, 1], t[:, 0]]; n = len(t)
    inside = lambda a, x, z: a[np.clip(np.round(z).astype(int), 0, P - 1), np.clip(np.round(x).astype(int), 0, P - 1)]
    land = np.load(f'{WORK}/ground.npy').astype(np.float32); gz, gx = np.gradient(gaussian_filter(land, 1.5))
    even = np.ones((P, P), bool); even[Z0 + 1500:Z0 + 1500 + NZ, X0 + 1500:X0 + 1500 + NX] = np.hypot(gx, gz) < 0.17
    m = np.zeros((P, P), np.uint8); vq = q[L['zone'] == 3]; m[vq[:, 1], vq[:, 0]] = 1
    reach, at = distance_transform_edt(1 - m, return_indices=True); town = reach < 75
    hard = binary_closing(town & (grey * (1 - big) > 0.45) & (photo.max(2) > 0.36) & ~cover, np.ones((5, 5))) | (roof & (path > 0.5))
    hard = binary_opening(hard & even & (distance_transform_edt(~roof) < 16) & (by < 0.05), np.ones((3, 3)))      # further from a house it is cut hay
    stay = np.zeros((P, P), bool)
    for side in (-1, 1):
        k = np.arange(n); e = L['half'] + VERGE
        run = np.mean([inside(hard, *(L['line'] + right * (side * (e + d))[:, None]).T) for d in (1, 2, 3, 4, 5, 6)], axis=0) * (L['zone'] == 3)
        gate = binary_opening(gaussian_filter(run, 1.0) > 0.7, np.ones(4))                  # where one can drive in
        print('ways in, side', side, int(gate.sum()), 'm of', int((L['zone'] == 3).sum()))
        for d in np.arange(-2.5, 6.6, 0.5):
            x, z = np.round(L['line'][gate] + right[gate] * (side * (e[gate] + d))[:, None]).astype(int).T; stay[z, x] = True
    stay = maximum_filter(stay.astype(np.uint8), 3) > 0
    edge = np.zeros((P, P)); idx2 = at[0] * P + at[1]; lut = np.zeros(P * P, np.float32); lut[vq[:, 1] * P + vq[:, 0]] = L['half'][L['zone'] == 3]
    edge = reach - lut[idx2]                                                                  # metres from the asphalt
    yard = hard & ((edge > VERGE + 6.2) | stay)
    label, count = ndlabel(yard); size = np.bincount(label.ravel()); size[0] = 0; yard = size[label] > 28
    # rounded corners, clean edges: the shader draws the border where this passes one half
    yard = np.clip((gaussian_filter(yard.astype(np.float32), 1.6) - 0.5) * 3 + 0.5, 0, 1)
    f = np.clip((75 - reach) / 10, 0, 1); path = np.where(town, path * (1 - f) + yard * f, path)
    stone *= 1 - f * np.clip((1.1 - slope) / 0.3, 0, 1)
    np.save(f'{WORK}/yards.npy', np.round(np.where(town, yard, 0) * 255).astype(np.uint8))
    Image.fromarray(np.round(np.where(town, yard, 0) * 255).astype(np.uint8)[1450:2060, 1000:1720]).save(f'{WORK}/yards.png')
    grown = town & (path < 0.4)

    # forest floor lies where the game plants its trees (forest.py), not where the photo has any
    trees = np.load(f'{WORK}/trees.npz'); im = Image.new('1', (P, P)); d = ImageDraw.Draw(im)
    for x, z, r in zip(*(trees[k][trees['height'] > 5] for k in ('x', 'z', 'radius'))):
        d.ellipse([x + 1500 - r, z + 1500 - r, x + 1500 + r, z + 1500 + r], fill=1)
    wood = np.clip(gaussian_filter(np.asarray(im).astype(np.float32), 5) * 2.4 - 0.75, 0, 1)
    wood *= np.clip((off - 4) / 4, 0, 1)

    # colour: what is open ground keeps the photo; gaps are filled from open ground of the same sort
    ground_c = fill(lin, clean | (good & (path > 0.35)), 8)
    meadow = fill(lin, clean, 9)
    ground_c = np.where(((by > 0.05) | grown & ~clean)[..., None], meadow, ground_c)
    # the photo is hazy and cold: bring open meadow to the measured colour of mown alpine grass (linear)
    ref = (clean & (sat > 0.2) & (slope < 0.6))
    mean = lin[ref].mean(0); target = np.array([0.088, 0.112, 0.036])
    haze = np.percentile(lin[good], 0.5, axis=0) * 0.6
    gain = target / (mean - haze)
    tint = lambda c: np.clip((c - haze) * gain, 0, 1)
    grass = tint(ground_c)
    l = grass @ np.array([0.2126, 0.7152, 0.0722])
    grass = np.clip(l[..., None] + (grass - l[..., None]) * 1.12, 0.004, 1)
    stony = np.clip(np.maximum(stone, path), 0, 1)[..., None]
    lg = tint(fill(lin, good, 6)) @ np.array([0.2126, 0.7152, 0.0722])
    light = np.clip(lg * (1.15 - 0.35 * built * (path > stone)), 0.09, 0.40)
    grass = grass * (1 - stony) + stony * np.array([1.03, 1.0, 0.93]) * light[..., None]
    floor = np.array([0.046, 0.048, 0.024]) * (0.75 + 0.5 * gaussian_filter(noise((P, P), 12, 3), 2)[..., None])
    out = grass * (1 - wood[..., None]) + wood[..., None] * floor
    srgb = lambda c: np.where(c > 0.0031308, 1.055 * np.maximum(c, 1e-6) ** (1 / 2.4) - 0.055, 12.92 * c)
    # stored brighter than it is, for the sake of 8 bits: the shader halves it
    pic = lambda a: Image.fromarray(np.round(np.clip(srgb(np.clip(a * 2, 0, 1)), 0, 1) * 255).astype(np.uint8))
    box = (X0 + 1500, Z0 + 1500, X0 + 1500 + NX, Z0 + 1500 + NZ)
    pic(out).crop(box).resize((1536, 1792), Image.LANCZOS).save(f'{OUT}/terrain/near.webp', quality=86, method=6)
    pic(out).resize((1024, 1024), Image.BOX).save(f'{OUT}/terrain/far.webp', quality=84, method=6)
    # smooth weights scale well
    c = np.dstack([wood, gaussian_filter(stone, 0.8), np.where(town, path, gaussian_filter(path, 0.7))])
    cv = Image.fromarray(np.round(np.clip(c, 0, 1) * 255).astype(np.uint8))
    cv.crop(box).resize((1024, 1024), Image.LANCZOS).save(f'{OUT}/terrain/cover.webp', quality=88, method=6)
    np.save(f'{WORK}/wood.npy', wood.astype(np.float32))
    pic(out).resize((1500, 1500)).save(f'{WORK}/bare.jpg', quality=90); cv.resize((1500, 1500)).save(f'{WORK}/cover.jpg', quality=90)

    # the whole square, 4 m grid; row and column 750 repeat the edge of the data
    far = np.pad(gaussian_filter(H, 1.6), ((0, 1), (0, 1)), mode='edge')[::4, ::4] - ORIGIN[2]
    near = np.load(f'{WORK}/ground.npy')[::4, ::4]
    a, b = (Z0 + 1500) // 4, (X0 + 1500) // 4
    far[a:a + near.shape[0], b:b + near.shape[1]] = near
    pack(np.round((far + 40) * 80).astype('<u2'), f'{OUT}/terrain/far.gz')
    print('meadow in the photo', mean.round(3), 'far', far.shape, far.min(), far.max(), {f: os.path.getsize(f'{OUT}/terrain/{f}') // 1024 for f in os.listdir(f'{OUT}/terrain')})


# photographic grounds (terrain/README.md) in the order of the shader's layers; the last number says how much
# of the picture's own large patches stays, for things that repeat too plainly
LAYERS = [('Grass004', 1.0), ('Ground003', 0.6), ('Ground067', 0.6), ('grass_path_2', 0.7), ('Rock023', 0.8), ('rocks_ground_01', 1.0), ('asphalt_04', 0.35)]
STREET = [('Asphalt023S', 0.2), ('PavingStones070', 0.8), ('square_cobblestone', 0.8)]      # road.js: asphalt, setts, pavement


def layers():
    """Two strips of square tiles, one below the other: colour relative to the tile's mean (0.25 = mean, linear,
    with the hollows darkened) and normal x, normal y, height."""
    from PIL import Image
    src = sys.argv[3]
    def read(name, *kinds):
        for k in kinds:
            for ext in ('jpg', 'png'):
                p = f'{src}/{name}_{k}.{ext}'
                if os.path.exists(p):
                    return Image.open(p)
    toned = lambda c: np.where(c > 0.0031308, 1.055 * np.maximum(c, 1e-6) ** (1 / 2.4) - 0.055, 12.92 * c)
    for size, tag, (out, pick) in ((n, t, o) for n, t in ((1024, ''), (512, '-s')) for o in ((('layers', 'relief'), LAYERS), (('street', 'street-relief'), STREET))):
        cols, nors = [], []
        for name, keep in pick:
            get = lambda *k: np.asarray(read(name, *k).convert('RGB').resize((size, size), Image.LANCZOS)).astype(np.float32) / 255
            c = get('Color', 'Diffuse'); c = np.where(c > 0.04045, ((c + 0.055) / 1.055) ** 2.4, c / 12.92)
            wide = np.dstack([gaussian_filter(c[..., i], size / 9, mode='wrap') for i in range(3)])
            c = c / (wide ** (1 - keep) * c.mean((0, 1)) ** keep)
            ao = read(name, 'AmbientOcclusion', 'AO')
            if ao is not None:
                c *= (0.45 + 0.55 * np.asarray(ao.convert('L').resize((size, size), Image.LANCZOS)).astype(np.float32) / 255)[..., None]
            c /= c.mean((0, 1))
            h = np.asarray(read(name, 'Displacement').convert('F').resize((size, size), Image.LANCZOS)).astype(np.float32)
            h -= gaussian_filter(h, size / 6, mode='wrap')
            lo, hi = np.percentile(h, [1, 99]); h = np.clip((h - lo) / (hi - lo), 0, 1)
            n = get('NormalGL', 'nor_gl')
            cols.append(np.clip(toned(np.clip(c * 0.25, 0, 1)), 0, 1)); nors.append(np.dstack([n[..., 0], n[..., 1], h]))
        pack = lambda a: Image.fromarray(np.round(np.vstack(a) * 255).astype(np.uint8))
        pack(cols).save(f'{OUT}/terrain/{out[0]}{tag}.webp', quality=80, method=6)
        pack(nors).save(f'{OUT}/terrain/{out[1]}{tag}.jpg', quality=72, subsampling=0, optimize=True)
        print(out[0], size, [os.path.getsize(f'{OUT}/terrain/{f}{tag}.{e}') // 1024 for f, e in zip(out, ('webp', 'jpg'))], 'KB')


def marks():
    """One record per metre of the lap: pavement on the left, on the right (0..255), centre line
    (0 none, 128 dashed, 255 solid), braking (how much rubber the tyres have left here)."""
    from scipy.ndimage import binary_closing, binary_opening, gaussian_filter1d, maximum_filter1d
    from shapely import STRtree, points
    from shapely.geometry import Polygon
    L, hs = np.load(f'{WORK}/line.npz'), np.load(f'{WORK}/houses.npz')
    line, half, zone, kap, n = L['line'], L['half'], L['zone'], L['kappa'], len(L['line'])
    t = np.roll(line, -1, 0) - np.roll(line, 1, 0); t /= np.hypot(*t.T)[:, None]
    right = np.c_[-t[:, 1], t[:, 0]]
    P, a = hs['points'] + 1500, hs['start']
    tree = STRtree([Polygon(P[i:j]) for i, j in zip(a, a[1:]) if j - i > 2])
    out = np.zeros((n, 4))
    ring = lambda f, m, k: f(np.concatenate([m, m, m]), np.ones(k))[n:2 * n]
    for c, side in enumerate((-1, 1)):
        q = points(line + right * side * (half + 0.6)[:, None])
        idx, d = tree.query_nearest(q, return_distance=True, all_matches=False)
        near = np.full(n, 99.0); near[idx[0]] = d
        m = ring(binary_opening, ring(binary_closing, (near < 5.5) & (zone == 3), 31), 15) & (zone == 3)
        out[:, c] = gaussian_filter1d(m.astype(float), 0.5, mode='wrap')
    g = (np.roll(L['y'], -8) - np.roll(L['y'], 8)) / 16
    crest = (np.roll(g, 15) - np.roll(g, -15)) > 0.055
    tight = maximum_filter1d((np.abs(kap) > 1 / 42) | crest, 31, mode='wrap')
    solid = ring(binary_opening, ring(binary_closing, tight | (zone == 1), 25), 25)
    out[:, 2] = np.where(zone == 3, 0, np.where(solid, 1, 0.5))
    # tyres bite before the bends, in both directions
    out[:, 3] = np.clip(gaussian_filter1d(maximum_filter1d((np.abs(kap) > 1 / 26).astype(float), 45, mode='wrap'), 9, mode='wrap'), 0, 1)
    np.round(np.clip(out, 0, 1) * 255).astype(np.uint8).tofile(f'{OUT}/terrain/marks.bin')
    print('pavement left', int((out[:, 0] > .5).sum()), 'm, right', int((out[:, 1] > .5).sum()), 'm; solid line', int((out[:, 2] > .9).sum()), 'm')


def wear():
    """What sixty metres of traffic, frost and road menders leave on 8 m of asphalt. Tiles lengthwise.
    R bitumen (sealed cracks, seams), G newer or older asphalt (0.5 = as laid), B open cracks, 15.6 mm per pixel."""
    from PIL import Image, ImageDraw
    W, N, S = 512, 4096, 4                                          # drawn four times as fine
    r = np.random.default_rng(12)
    m = 512 / 8 * S                                                # pixels per metre
    seal, open_, tone = (Image.new('L', (W * S // 2, N * S // 2), v) for v in (0, 0, 128))
    m /= 2
    draw = {k: ImageDraw.Draw(v) for k, v in (('seal', seal), ('open', open_), ('tone', tone))}
    H = N * S // 2

    def line(where, pts, width, value=255):
        for dy in (-H, 0, H):                                      # wraps round
            q = [(x * m, y * m + dy) for x, y in pts]
            draw[where].line(q, fill=value, width=max(1, int(round(width * m))), joint='curve')

    def crack(x, y, a, length, turn=0.35, step=0.10):
        pts, bend = [(x, y)], 0
        for _ in range(int(length / step)):
            bend = bend * 0.6 + r.normal() * turn
            b = a + bend
            x += np.cos(b) * step; y += np.sin(b) * step
            pts.append((x, y))
        return pts

    # the seam where the two halves of the road were laid against each other
    seam = [(4.13 + 0.03 * np.sin(y * 0.6) + 0.02 * np.sin(y * 1.7 + 1), y) for y in np.arange(0, 64.01, 0.25)]
    for a, b, w in ((3, 8, 0.03), (21, 29, 0.028), (44, 49, 0.03)):
        line('seal', [p for p in seam if a <= p[1] <= b], w)
    line('open', seam, 0.010, 110)
    # old repairs with their cut edges
    for x, y, w, l, v in ((1.0, 5, 1.5, 3.2, 96), (4.6, 12, 2.1, 1.5, 158), (0.9, 24, 2.6, 6.5, 104), (5.0, 33, 1.3, 2.1, 90), (0.6, 47, 6.8, 1.1, 100), (5.2, 53, 1.6, 4.6, 150), (2.2, 40.5, 0.9, 1.2, 92)):
        c = [(x, y), (x + w, y + r.normal() * 0.05), (x + w + r.normal() * 0.04, y + l), (x + r.normal() * 0.04, y + l), (x, y)]
        draw['tone'].polygon([(a * m, b * m) for a, b in c], fill=v)
        line('seal', c, 0.028, 215)
    # cracks across, most of them sealed
    for y in np.cumsum(r.uniform(3.5, 9, 20)):
        if y > 62: break
        x0 = r.choice([0.2, 4.0, 0.4]); p = crack(x0, y, r.normal() * 0.12, r.uniform(2.5, 7.4), 0.42)
        if r.random() < 0.7: line('seal', p, r.uniform(0.028, 0.05)); line('open', p, 0.01, 120)
        else: line('open', p, 0.014, 230)
        for q in p[::7]:
            if r.random() < 0.30: line('open', crack(*q, r.choice([-1.57, 1.57]) + r.normal() * 0.4, r.uniform(0.2, 1.1), 0.5), 0.010, 190)
    # along the wheel tracks
    for x in (1.3, 2.7, 5.3, 6.7, 0.5, 7.5):
        y = r.uniform(0, 12)
        while y < 60:
            l = r.uniform(1.5, 8); p = crack(x + r.normal() * 0.15, y, 1.57 + r.normal() * 0.05, l, 0.22)
            if r.random() < 0.25: line('seal', p, r.uniform(0.022, 0.04))
            else: line('open', p, 0.012, 200)
            y += l + r.uniform(5, 22)
    # crazing: a net of fine cracks where the ground has given way
    for cx, cy, rad in ((0.9, 19, 0.8), (6.9, 28, 0.9), (1.2, 58, 0.7), (6.8, 8.5, 0.6)):
        from scipy.spatial import Voronoi
        p = r.normal(size=(70, 2)) * rad * (0.6, 1.4) + (cx, cy); v = Voronoi(p)
        for a, b in v.ridge_vertices:
            if a >= 0 and b >= 0 and np.hypot(*((v.vertices[a] - (cx, cy)) / (1, 2.2))) < rad:
                line('open', [tuple(v.vertices[a]), tuple(v.vertices[b])], 0.009, 200)
    f = lambda im: np.asarray(im.resize((W, N), Image.LANCZOS)).astype(np.float32) / 255
    g = f(tone)
    tile = lambda cell, seed: gaussian_filter(np.random.default_rng(seed).normal(size=(N, W)), cell, mode=('wrap', 'nearest'))
    streak = tile((90, 7), 1); blot = tile((26, 22), 2); g += 0.035 * streak / streak.std() + 0.03 * blot / blot.std()
    out = np.dstack([f(seal), g, f(open_)])
    Image.fromarray(np.round(np.clip(out, 0, 1) * 255).astype(np.uint8)).save(f'{OUT}/terrain/wear.webp', quality=82, method=6)
    print('wear', os.path.getsize(f'{OUT}/terrain/wear.webp') // 1024, 'KB')


if __name__ == '__main__':
    {'ground': ground, 'walls': walls, 'maps': maps, 'layers': layers, 'wear': wear, 'marks': marks}[sys.argv[2]]()
