"""The real mountains round the course: one mesh from 1.45 km out to 32 km, with its light baked in.

    python -I tools/course/mountains.py <download dir (fetch_far.py)> <work dir> <cache dir> [step ...]

Steps: rasters (heights and photo on world grids), light (sun, clouds' shadows and open sky for the one
fixed sun), mesh (triangles where the eye can tell), paint (textures). World axes as everywhere in the
course: x east, z south, metres from grid (1500, 1500); heights less 820 m.
"""
import glob, json, os, sys
import cv2
import numpy as np
import tifffile
from scipy.ndimage import gaussian_filter, map_coordinates
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OUT = f'{ROOT}/web/assets/course/sky'
CENTRE, BASE = (604500, 5262500), 820.0
SUN = np.array([-0.82364, 0.30902, 0.47553]); SUN /= np.linalg.norm(SUN)
HOLE, REACH = 1450.0, 32000.0                    # inner square (half width) and outer radius
GRIDS = {'near': (7000, 5.0), 'far': (34000, 25.0)}      # half width, metres per cell
SUN_E = np.array([1.0, 0.795, 0.55]) * 8.15      # calibrated to the low sun in sky.js
SKY_E = np.array([0.90, 1.08, 1.62])


def lonlat(e, n):
    a, f, k0 = 6378137.0, 1 / 298.257222101, 0.9996
    e2 = f * (2 - f); ep = e2 / (1 - e2); x = e - 500000.0
    mu = n / k0 / (a * (1 - e2 / 4 - 3 * e2 ** 2 / 64 - 5 * e2 ** 3 / 256))
    e1 = (1 - np.sqrt(1 - e2)) / (1 + np.sqrt(1 - e2))
    p = (mu + (3 * e1 / 2 - 27 * e1 ** 3 / 32) * np.sin(2 * mu) + (21 * e1 ** 2 / 16 - 55 * e1 ** 4 / 32) * np.sin(4 * mu)
         + 151 * e1 ** 3 / 96 * np.sin(6 * mu))
    C = ep * np.cos(p) ** 2; T = np.tan(p) ** 2; N = a / np.sqrt(1 - e2 * np.sin(p) ** 2)
    R = a * (1 - e2) / (1 - e2 * np.sin(p) ** 2) ** 1.5; D = x / (N * k0)
    lat = p - N * np.tan(p) / R * (D ** 2 / 2 - (5 + 3 * T + 10 * C - 4 * C ** 2 - 9 * ep) * D ** 4 / 24)
    lon = (D - (1 + 2 * T + C) * D ** 3 / 6) / np.cos(p)
    return np.degrees(lon) + 9, np.degrees(lat)


def mercator(lon, lat, z):
    s = 2.0 ** z
    return (lon + 180) / 360 * s, (1 - np.arcsinh(np.tan(np.radians(lat))) / np.pi) / 2 * s


def axes(name):
    half, res = GRIDS[name]; n = int(2 * half / res)
    return (np.arange(n) + 0.5) * res - half


def sample(img, name, x, z, order=1):
    """value of a world raster at world places"""
    half, res = GRIDS[name]
    c = [(z + half) / res - 0.5, (x + half) / res - 0.5]
    if img.ndim == 2:
        return map_coordinates(img, c, order=order, mode='nearest')
    return np.stack([map_coordinates(img[..., k], c, order=order, mode='nearest') for k in range(img.shape[2])], -1)


def remap(img, u, v):
    flat = u.ndim == 1                           # OpenCV takes at most 32766 rows
    if flat:
        n = len(u); w = -(-n // 4096) * 4096; u, v = (np.pad(q, (0, w - n), mode='edge').reshape(-1, 4096) for q in (u, v))
    out = cv2.remap(img, u.astype(np.float32), v.astype(np.float32), cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
    return out.reshape(-1, *out.shape[2:])[:n] if flat else out


# ---- heights and photo on world grids -------------------------------------------------------------------
# the Austrian photo is bluer and flatter: per channel (b, g, r) its middle, stretch, and the Bavarian middle
AT_FIT = np.float32([[0.255, 0.278, 0.243], [1.45, 1.25, 1.35], [0.255, 0.335, 0.295]])


class Photo:
    """Bavarian aerial photo where there is one, the Austrian one elsewhere; `foot` = metres per texel wanted."""
    BY = [('near', 6000, 2.0), ('mid', 13000, 5.0), ('far', 32000, 16.0)]
    AT = [(15, 8300, 3.2), (14, 14800, 6.5), (13, 31500, 13.0)]

    def __init__(self, dl):
        self.by, self.at = {}, {}
        for name, half, res in self.BY:
            t = {tuple(map(int, os.path.basename(p)[:-4].split('_')[2:])): cv2.imread(p) for p in glob.glob(f'{dl}/by_{name}_*.jpg')}
            n = max(k[0] for k in t) + 1; s = next(iter(t.values())).shape[0]
            m = np.zeros((n * s, n * s, 3), np.uint8)
            for (j, i), im in t.items():
                m[j * s:(j + 1) * s, i * s:(i + 1) * s] = im
            # beyond the border the sheet is blank: large white areas, other than snow
            res1 = 2 * half / (n * s); lab, idx, st, _ = cv2.connectedComponentsWithStats((m.min(-1) > 251).astype(np.uint8), connectivity=4)
            big = np.isin(idx, 1 + np.nonzero(st[1:, 4] * res1 ** 2 > 4e6)[0]).astype(np.uint8)
            blank = cv2.dilate(big, np.ones((5, 5)))
            self.by[name] = (np.dstack([m, blank * 255]), half, res1, res)
        for zoom, half, res in self.AT:
            t = {tuple(map(int, os.path.basename(p)[:-4].split('_')[2:])): cv2.imread(p) for p in glob.glob(f'{dl}/at_{zoom}_*.jpg')}
            t = {k: v for k, v in t.items() if v is not None}
            j0, i0 = min(k[0] for k in t), min(k[1] for k in t); j1, i1 = max(k[0] for k in t) + 1, max(k[1] for k in t) + 1
            m = np.full(((j1 - j0) * 256, (i1 - i0) * 256, 3), 255, np.uint8)
            for (j, i), im in t.items():
                m[(j - j0) * 256:(j - j0 + 1) * 256, (i - i0) * 256:(i - i0 + 1) * 256] = im
            self.at[zoom] = (m, half, i0, j0, res)

    def __call__(self, x, z, foot):
        """-> sRGB 0..1 (r, g, b)"""
        out = np.zeros((*x.shape, 3), np.float32); have = np.zeros(x.shape, bool); hole = np.zeros(x.shape, np.float32)
        r = np.maximum(abs(x), abs(z))
        for name, (_, half, res, rate) in self.by.items():
            use = ~have & (r < half - 20) & ((foot < rate * 2.2) | (name == 'far'))
            if use.any():
                m = self.pyramid(self.by[name][0], np.median(foot[use]) / res); k = self.by[name][0].shape[0] / m.shape[0]
                got = remap(m, (x[use] + half) / res / k - 0.5, (z[use] + half) / res / k - 0.5).reshape(-1, 4)
                out[use] = got[:, :3] / 255; hole[use] = got[:, 3] > 8; have |= use
        lon, lat = lonlat(x + CENTRE[0], CENTRE[1] - z)
        at = np.zeros_like(out); have = np.zeros(x.shape, bool)
        for zoom, (m0, half, i0, j0, res) in self.at.items():
            use = ~have & (r < half) & ((foot < res * 1.8) | (zoom == 13)) & (hole > 0)
            if use.any():
                m = self.pyramid(m0, np.median(foot[use]) / res); k = m0.shape[0] / m.shape[0]
                tx, ty = mercator(lon[use], lat[use], zoom)
                at[use] = remap(m, (tx - i0) * 256 / k - 0.5, (ty - j0) * 256 / k - 0.5).reshape(-1, 3) / 255; have |= use
        self.austria = hole > 0
        at = np.clip((at - AT_FIT[0]) * AT_FIT[1] + AT_FIT[2], 0, 1)
        return np.where(hole[..., None] > 0, at, out)[..., ::-1]

    def pyramid(self, m, ratio):
        while ratio > 1.6 and m.shape[0] > 256:
            m = cv2.resize(m, (m.shape[1] // 2, m.shape[0] // 2), interpolation=cv2.INTER_AREA); ratio /= 2
        return m


def rasters(dl, work, cache):
    cop = tifffile.imread(f'{dl}/n47e010.tif')
    for name in GRIDS:
        a = axes(name); x, z = np.meshgrid(a, a)
        lon, lat = lonlat(x + CENTRE[0], CENTRE[1] - z)
        h = map_coordinates(cop, [(48 - lat) * 3600, (lon - 10) * 3600], order=1, mode='nearest').astype(np.float32)
        half, res = GRIDS[name]
        # 1 m terrain model where there is one, faded into the coarse one over 150 m
        fine = np.full((13 * 200, 13 * 200), np.nan, np.float32)             # 598..611 E, 5256..5269 N
        for p in glob.glob(f'{dl}/dgm5_*.npy'):
            e, n = map(int, os.path.basename(p)[5:-4].split('_'))
            fine[(5268 - n) * 200:(5269 - n) * 200, (e - 598) * 200:(e - 597) * 200] = np.load(p)
        u, v = (x + CENTRE[0] - 598000) / 5 - 0.5, (5269000 - (CENTRE[1] - z)) / 5 - 0.5
        ok = np.isfinite(fine)
        w = cv2.distanceTransform(np.pad(ok, 1).astype(np.uint8), cv2.DIST_L2, 5)[1:-1, 1:-1] * 5
        w = np.clip(w / 150, 0, 1)
        f = remap(np.where(ok, fine, 0), u, v); wx = cv2.remap(w.astype(np.float32), u.astype(np.float32), v.astype(np.float32), cv2.INTER_LINEAR, borderValue=0)
        good = cv2.remap(ok.astype(np.float32), u.astype(np.float32), v.astype(np.float32), cv2.INTER_LINEAR, borderValue=0) > 0.999
        wx = np.where(good, wx, 0)
        wx = wx * wx * (3 - 2 * wx)
        h = h * (1 - wx) + np.where(good, f, 0) * wx - BASE
        np.save(f'{cache}/h_{name}.npy', h.astype(np.float32)); np.save(f'{cache}/fine_{name}.npy', wx.astype(np.float32))
        P = Photo(dl)
        rgb = P(x, z, np.full(x.shape, res))
        np.save(f'{cache}/rgb_{name}.npy', (rgb * 255).astype(np.uint8)); np.save(f'{cache}/at_{name}.npy', P.austria)
        cv2.imwrite(f'{cache}/rgb_{name}.jpg', cv2.resize((rgb[..., ::-1] * 255).astype(np.uint8), (1400, 1400), interpolation=cv2.INTER_AREA))
        s = cv2.resize(h, (1400, 1400), interpolation=cv2.INTER_AREA); gz, gx = np.gradient(s, 2 * half / 1400)
        n = np.stack([-gx, np.ones_like(gx), -gz], -1); n /= np.linalg.norm(n, axis=-1, keepdims=True)
        cv2.imwrite(f'{cache}/shade_{name}.jpg', np.clip(n @ SUN, 0, 1) * 255)
        print(name, h.shape, h.min(), h.max())


def load(cache, name):
    return {k: np.load(f'{cache}/{k}_{name}.npy') for k in ('h', 'fine', 'rgb', 'at')}


def linear(c):
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4).astype(np.float32)


def noise(x, z, size, seed=0, octaves=4):
    """smooth noise 0..1 at world places, `size` metres across"""
    out, amp, tot = 0, 1.0, 0
    for o in range(octaves):
        g = np.random.default_rng(seed + o).random((256, 256)).astype(np.float32)
        s = size / 2 ** o
        u, v = (np.asarray(x, np.float32) / s) % 256, (np.asarray(z, np.float32) / s) % 256
        i, j = np.floor(u).astype(int), np.floor(v).astype(int); a, b = u - i, v - j
        a, b = a * a * (3 - 2 * a), b * b * (3 - 2 * b); i2, j2 = (i + 1) % 256, (j + 1) % 256; i, j = i % 256, j % 256
        out = out + amp * ((g[j, i] * (1 - a) + g[j, i2] * a) * (1 - b) + (g[j2, i] * (1 - a) + g[j2, i2] * a) * b)
        tot += amp; amp *= 0.5
    return out / tot


def normals(h, res):
    gz, gx = np.gradient(h, res)
    n = np.stack([-gx, np.ones_like(gx), -gz], -1).astype(np.float32)
    return n / np.linalg.norm(n, axis=-1, keepdims=True)


# ---- light ----------------------------------------------------------------------------------------------
def light(dl, work, cache):
    F = load(cache, 'far')
    for name in GRIDS:
        half, res = GRIDS[name]; G = load(cache, name); a = axes(name); x, z = np.meshgrid(a, a)
        lin = linear(G['rgb'] / np.float32(255)); y = lin @ np.array([0.2126, 0.7152, 0.0722], np.float32)
        srgb = G['rgb'].astype(np.float32) / 255; sy = srgb.mean(-1)
        wood = np.clip((0.36 - sy) / 0.12, 0, 1) * np.clip((srgb[..., 1] - srgb[..., 0] + 0.012) / 0.03, 0, 1)
        wood = gaussian_filter(wood, 6 / res if res < 6 else 0.4)
        # the terrain model has no trees, the coarse surface model has
        top = G['h'] + G['fine'] * wood * 21 * (0.55 + 0.9 * noise(x, z, 38, 5, 3))
        n = normals(gaussian_filter(G['h'], 1.0), res)

        def at(px, pz):
            inside = (abs(px) < half - res) & (abs(pz) < half - res)
            v = cv2.remap(top, ((px + half) / res - 0.5).astype(np.float32), ((pz + half) / res - 0.5).astype(np.float32), cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
            if name == 'far':
                return v
            hf, rf = GRIDS['far']
            o = cv2.remap(F['h'], ((px + hf) / rf - 0.5).astype(np.float32), ((pz + hf) / rf - 0.5).astype(np.float32), cv2.INTER_LINEAR)
            return np.where(inside, v, o)
        # sun: how far the ridge line towards it stays below the ray
        horiz = np.hypot(SUN[0], SUN[2]); slope = SUN[1] / horiz; dx, dz = SUN[0] / horiz, SUN[2] / horiz
        up = np.full(x.shape, -9, np.float32); d = res * 1.5
        while d < 2600:
            up = np.maximum(up, (at(x + dx * d, z + dz * d) - G['h'] - 2 - wood * G['fine'] * 14) / d); d *= 1.07 if d > 60 else 1.25
        sun = np.clip((slope - up) / 0.035 + 0.5, 0, 1); sun = sun * sun * (3 - 2 * sun)
        sky = np.zeros(x.shape, np.float32); K = 12
        for k in range(K):
            t = 2 * np.pi * (k + 0.5) / K; hor = np.zeros(x.shape, np.float32); d = max(res * 2, 25)
            while d < 4000:
                hor = np.maximum(hor, (at(x + np.cos(t) * d, z + np.sin(t) * d) - G['h'] - 3 - wood * G['fine'] * 14) / d); d *= 1.6
            sky += 1 / (1 + hor * hor) / K
        # what the photo's own sun did to the slopes, taken back by half: fit brightness against the normal
        relit = np.ones(x.shape, np.float32)
        for land in (False, True):
            m = (G['at'] == land) & (wood < 0.2) & (y > 0.02) & (y < 0.5)
            if m.sum() < 5000:
                continue
            A = n[m]; b = np.log(y[m]); w = np.linalg.lstsq(np.c_[A[:, 0], A[:, 2], A[:, 1]], b, rcond=None)[0]
            print(name, 'Austria' if land else 'Bavaria', 'photo sun azimuth', np.degrees(np.arctan2(w[0], -w[1])).round(), 'strength', np.hypot(w[0], w[1]).round(2))
            f = np.clip(np.exp(-0.6 * (n[..., 0] * w[0] + n[..., 2] * w[1])), 0.6, 1.8)
            relit = np.where(G['at'] == land, f, relit)
        clouds = noise(x + 900, z - 400, 2600, 40, 4); clouds = np.clip((clouds - 0.56) / 0.05, 0, 1) * np.clip((np.maximum(abs(x), abs(z)) - 2300) / 1200, 0, 1)
        nl = np.clip(n @ SUN.astype(np.float32), 0, 1); nl = nl * (1 - wood * 0.55) + (0.42 + 0.25 * nl) * wood * 0.55
        s = sun * nl * (1 - 0.8 * clouds)
        out = (SUN_E * s[..., None] + SKY_E * (sky * (0.5 + 0.5 * n[..., 1]))[..., None] + SUN_E * np.array([0.05, 0.065, 0.03]) * (0.4 * sky)[..., None]) * relit[..., None]
        np.save(f'{cache}/e_{name}.npy', out.astype(np.float16)); np.save(f'{cache}/top_{name}.npy', top.astype(np.float32)); np.save(f'{cache}/wood_{name}.npy', (wood * 255).astype(np.uint8))
        p = tone(lin, out)
        cv2.imwrite(f'{cache}/lit_{name}.jpg', cv2.resize(np.clip(p[..., ::-1] * 1.5, 0, 1) ** (1 / 2.2) * 255, (1400, 1400), interpolation=cv2.INTER_AREA))


def tone(lin, e):
    """radiance of the ground: the photo's colours, a little deeper, under the course's light"""
    g = (lin @ np.array([0.2126, 0.7152, 0.0722], np.float32))[..., None]
    c = np.clip(g + (lin - g) * 1.35, 0, 1) * np.clip(0.62 + g * 1.2, 0, 1.05)
    return c * e / np.pi


# ---- polar map: columns = azimuth -180..180, rows from the hole outwards ----------------------------------
def rim(th):
    return HOLE / np.maximum(abs(np.cos(th)), abs(np.sin(th)))


def place(th, t):
    r = rim(th) * (REACH / rim(th)) ** t
    return np.cos(th) * r, np.sin(th) * r, r


def warp(t):                                     # texture row: more of them for the near slopes
    return 1 - (1 - t) ** 1.5


def field(cache, key, x, z, held={}):
    r = np.maximum(abs(x), abs(z)); out = None
    for name in ('far', 'near'):
        if (key, name) not in held:
            held[key, name] = np.load(f'{cache}/{key}_{name}.npy').astype(np.float32)
        v = held[key, name]; half, res = GRIDS[name]
        s = cv2.remap(v, ((x + half) / res - 0.5).astype(np.float32), ((z + half) / res - 0.5).astype(np.float32), cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
        if out is None:
            out = s
        else:
            w = np.clip((half - 100 - r) / 600, 0, 1); out = out * (1 - (w if s.ndim == 2 else w[..., None])) + s * (w if s.ndim == 2 else w[..., None])
    return out


def seen(cache, work, W, H):
    """0..1 on the polar grid: can it be seen from the road; and does it stand against what is behind it?"""
    L = np.load(f'{work}/line.npz'); line = L['line'] - 1500; y = L['y'] - (BASE if L['y'].mean() > 500 else 0)
    th = (np.arange(W) + 0.5) / W * 2 * np.pi - np.pi; t = (np.arange(H) + 0.5) / H
    T, V = np.meshgrid(th, t); X, Z, R = place(T, V)
    vis = np.zeros((H, W), np.float32); edge = np.zeros((H, W), np.float32)
    w2, h2 = 2400, 900
    for i in range(0, len(y), 270):
        for up in (2.0, 12.0, 60.0):             # from the car, from a camera on a crane, from a helicopter
            a = (np.arange(w2) + 0.5) / w2 * 2 * np.pi - np.pi; r = 60 * (REACH * 1.05 / 60) ** ((np.arange(h2) + 0.5) / h2)
            A, RR = np.meshgrid(a, r); px, pz = line[i, 0] + np.cos(A) * RR, line[i, 1] + np.sin(A) * RR
            # near the road only the bare ground hides anything: the forest there has gaps
            near = np.maximum(abs(px), abs(pz)) < HOLE
            el = (np.where(near, field(cache, 'h', px, pz), field(cache, 'top', px, pz)) - y[i] - up) / RR
            run = np.maximum.accumulate(el, 0); v = (el >= run - 0.006).astype(np.float32)
            nxt = np.roll(v, -1, 0); nxt[-1] = 0; e = v * (1 - nxt)
            dx, dz = X - line[i, 0], Z - line[i, 1]; rr = np.hypot(dx, dz); aa = np.arctan2(dz, dx)
            mu = ((aa + np.pi) / (2 * np.pi) * w2 - 0.5).astype(np.float32); mv = (np.log(rr / 60) / np.log(REACH * 1.05 / 60) * h2 - 0.5).astype(np.float32)
            vis = np.maximum(vis, cv2.remap(cv2.dilate(v, np.ones((3, 3))), mu, mv, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE))
            edge = np.maximum(edge, cv2.remap(cv2.dilate(e, np.ones((3, 3))), mu, mv, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE))
    return vis, edge


def mesh(dl, work, cache):
    from scipy.interpolate import LinearNDInterpolator
    from scipy.spatial import Delaunay
    W, H = 4096, 1280
    T, V = np.meshgrid((np.arange(W) + 0.5) / W * 2 * np.pi - np.pi, (np.arange(H) + 0.5) / H)
    X, Z, R = place(T, V); top = field(cache, 'top', X, Z)
    vis, edge = seen(cache, work, W, H)
    np.save(f'{cache}/vis.npy', vis)
    cv2.imwrite(f'{cache}/vis.jpg', np.dstack([vis * 90, vis * 200, edge * 255]).astype(np.uint8))
    print('seen', (vis > 0.5).mean().round(3), 'edges', (edge > 0.5).mean().round(3), flush=True)
    weight = np.where(vis > 0.3, 1, 0.05) * (1 + 3 * (edge > 0.3)) / R
    asp = np.log(REACH / 1700)                    # height of the plane, so that triangles are round on the ground
    q = np.c_[T.ravel(), V.ravel() * asp].astype(np.float64)
    seam = np.linspace(0, 1, 60)
    gt, gv = np.meshgrid(np.linspace(-np.pi, np.pi, 97), np.linspace(0, 1, 14) ** 1.0)
    pts = np.r_[np.c_[gt.ravel(), gv.ravel()], np.c_[np.full(60, -np.pi), seam], np.c_[np.full(60, np.pi), seam],
                np.c_[np.linspace(-np.pi, np.pi, 721), np.zeros(721)], np.c_[np.linspace(-np.pi, np.pi, 181), np.ones(181)]]
    pts = np.unique(pts.round(7), axis=0)

    def height(p):
        x, z, _ = place(p[:, 0:1], p[:, 1:2]); return field(cache, 'top', x, z)[:, 0]
    y = height(pts); done = {}
    goals = {'lite': 10000, 'full': 34000}
    for it in range(40):
        D = Delaunay(pts * [1, asp]); f = LinearNDInterpolator(D, y)(q)
        err = abs(np.nan_to_num(f - top.ravel())) * weight.ravel()
        for g in list(goals):
            if len(pts) >= goals[g]:
                done[g] = (pts.copy(), y.copy(), D.simplices.copy(), float(np.percentile(err, 99.5))); del goals[g]
        print(it, len(pts), 'angular error 99.5%', np.degrees(np.percentile(err, 99.5)).round(4), flush=True)
        if not goals:
            break
        tri = D.find_simplex(q); order = np.argsort(err); best = np.full(len(D.simplices), -1); best[tri[order]] = order
        best = best[best >= 0]; best = best[err[best] > 0]
        room = min(goals.values()) - len(pts); n = min(len(best), max(300, int(len(pts) * 0.45)), max(room, 1))
        best = best[np.argsort(-err[best])[:n]]
        new = np.c_[q[best, 0], q[best, 1] / asp]; pts = np.r_[pts, new]; y = np.r_[y, top.ravel()[best]]
    wide = cv2.dilate(vis, np.ones((31, 31))) > 0.2
    for g, (p, h, tri, _) in done.items():
        c = p[tri]; look = np.zeros(len(tri), bool)
        for w in ([1 / 3] * 3, [1, 0, 0], [0, 1, 0], [0, 0, 1], [.5, .5, 0], [0, .5, .5], [.5, 0, .5], [.6, .2, .2], [.2, .6, .2], [.2, .2, .6]):
            m = (c * np.array(w)[None, :, None]).sum(1)
            look |= wide[np.clip((m[:, 1] * H).astype(int), 0, H - 1), np.clip(((m[:, 0] + np.pi) / 2 / np.pi * W).astype(int), 0, W - 1)]
        area = (c[:, 1, 0] - c[:, 0, 0]) * (c[:, 2, 1] - c[:, 0, 1]) - (c[:, 2, 0] - c[:, 0, 0]) * (c[:, 1, 1] - c[:, 0, 1])
        tri = np.where((area < 0)[:, None], tri[:, [0, 2, 1]], tri)[look & (abs(area) > 1e-12)]        # seen from above, front faces
        # far ones first: behind the far plane depth no longer sorts them
        tri = tri[np.argsort(-p[tri][:, :, 1].mean(1), kind='stable')]
        used, idx = np.unique(tri, return_inverse=True)
        order = np.argsort(np.argsort(-p[used][:, 1], kind='stable')); keep = used[np.argsort(-p[used][:, 1], kind='stable')]
        idx = order[idx.reshape(-1)]
        p2, h2 = p[keep], h[keep].copy()
        h2[p2[:, 1] < 1e-6] -= 7                  # tuck the rim under the course's own ground
        v = np.c_[(p2[:, 0] / (2 * np.pi) + 0.5) * 65535, p2[:, 1] * 65535, (h2 + 500) * 20].round().clip(0, 65535).astype('<u2')
        with open(f'{OUT}/far_{g}.bin', 'wb') as f:
            f.write(np.array([len(v), len(idx)], '<u4').tobytes()); f.write(v.tobytes()); f.write(b'' if v.size % 2 == 0 else b'\0\0')
            f.write(idx.astype('<u4' if len(v) > 65535 else '<u2').tobytes())
        print(g, len(v), 'vertices', len(idx) // 3, 'triangles', os.path.getsize(f'{OUT}/far_{g}.bin'))


# ---- the picture on it --------------------------------------------------------------------------------------
def paint(dl, work, cache):
    P = Photo(dl); W, H = 8192, 2048
    vis = np.load(f'{cache}/vis.npy')
    out = np.zeros((H, W, 3), np.float32)
    for x0 in range(0, W, 1024):
        th = (np.arange(x0, x0 + 1024) + 0.5) / W * 2 * np.pi - np.pi; v = (np.arange(H) + 0.5) / H; t = 1 - (1 - v) ** (1 / 1.5)
        T, V = np.meshgrid(th, t); X, Z, R = place(T, V)
        rgb = P(X, Z, R * 2 * np.pi / W)
        out[:, x0:x0 + 1024] = tone(linear(rgb), field(cache, 'e', X, Z))
        print(x0, end=' ', flush=True)
    # what nobody sees need not be downloaded
    m = cv2.dilate(vis, np.ones((25, 25))); mv = ((1 - (1 - (np.arange(H) + 0.5) / H) ** (1 / 1.5)) * vis.shape[0] - 0.5)
    mx, my = np.meshgrid((np.arange(W) + 0.5) / W * vis.shape[1] - 0.5, mv)
    m = np.clip(cv2.remap(m, mx.astype(np.float32), my.astype(np.float32), cv2.INTER_LINEAR) * 2, 0, 1)[..., None]
    soft = cv2.GaussianBlur(out, (0, 0), 24)
    out = out * m + soft * (1 - m)
    x = out * 2; x = x / (1 + x); x = np.where(x <= 0.0031308, 12.92 * x, 1.055 * np.power(np.maximum(x, 1e-9), 1 / 2.4) - 0.055)
    x = x[::-1]                                   # first row = far edge, so that v runs outwards with flipY
    for name, w, q in (('far.jpg', W, 84), ('far_lite.jpg', 2560, 88)):
        im = np.clip(cv2.resize(x.astype(np.float32), (w, w // 4), interpolation=cv2.INTER_AREA)[..., ::-1] * 255 + 0.5, 0, 255).astype(np.uint8)
        cv2.imwrite(f'{OUT}/{name}', im, [cv2.IMWRITE_JPEG_QUALITY, q, cv2.IMWRITE_JPEG_PROGRESSIVE, 1, cv2.IMWRITE_JPEG_OPTIMIZE, 1])
        print(name, os.path.getsize(f'{OUT}/{name}'))


STEPS = {'rasters': rasters, 'light': light, 'mesh': mesh, 'paint': paint}

if __name__ == '__main__':
    DL, WORK, CACHE = sys.argv[1:4]
    os.makedirs(OUT, exist_ok=True); os.makedirs(CACHE, exist_ok=True)
    for s in sys.argv[4:] or STEPS:
        STEPS[s](DL, WORK, CACHE)
