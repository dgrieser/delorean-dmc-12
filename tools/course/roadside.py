"""Where everything beside the road stands: rails, posts, signs, fences, and the dressing of the race.

    python -I tools/course/roadside.py <work dir>

Reads line.npz, height.npy, photo.jpg and what the forest and village builders wrote (trees.npz, houses.npz,
walls.npz), and web/assets/course/ground.*. Writes web/assets/course/roadside/roadside.json (web/js/race/roadside.js
builds the things and sets them on the ground) and solids.json (what a car can hit).

Directions are angles a in the x, z plane, (cos a, sin a): for signs the side that is read looks that way.
"""
import json, os, sys
import cv2
import numpy as np
from scipy.ndimage import binary_closing, gaussian_filter, gaussian_filter1d
from scipy.spatial import cKDTree

WORK = sys.argv[1]
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
COURSE = f'{ROOT}/web/assets/course'; OUT = f'{COURSE}/roadside'
R = np.random.default_rng(308)
L = np.load(f'{WORK}/line.npz')
P = L['line'] - 1500.0; Y = L['y'] - 820.0; K = L['kappa']; HALF = L['half']; ZONE = L['zone']; BANK = L['bank']; n = len(P)
T = np.roll(P, -1, 0) - np.roll(P, 1, 0); T /= np.hypot(*T.T)[:, None]; RIGHT = np.c_[-T[:, 1], T[:, 0]]
KS = gaussian_filter1d(K, 5, mode='wrap')
MOUNTAIN, VIADUCT, FOREST, VILLAGE = range(4)
VERGE = 1.2
# where another way leaves the road: from, to, side, and whether the race closes it with a barrier
WAYS = [(180, 214, 1, 0), (260, 292, 1, 1), (1000, 1024, 1, 1), (1036, 1050, -1, 0), (1326, 1350, -1, 0), (1654, 1672, -1, 0), (2084, 2114, 1, 1),
        (3182, 3206, -1, 1), (6592, 6626, -1, 1), (6646, 6662, -1, 0)]

g = json.load(open(f'{COURSE}/ground.json')); G = np.fromfile(f'{COURSE}/ground.bin', '<u2').reshape(g['nz'], g['nx']) / 100 + g['base']


def ground(x, z):
    u, v = (np.asarray(x) - g['x0']) / g['step'], (np.asarray(z) - g['z0']) / g['step']
    return cv2.remap(G.astype(np.float32), np.atleast_2d(u).astype(np.float32), np.atleast_2d(v).astype(np.float32), cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE).reshape(np.shape(x))


def place(s, lateral):
    i = np.round(s).astype(int) % n; f = np.asarray(s) - np.round(s)
    return P[i] + T[i] * np.atleast_1d(f)[:, None] + RIGHT[i] * np.atleast_1d(lateral)[:, None] if np.ndim(s) else P[i] + T[i] * f + RIGHT[i] * lateral


def angle(v):
    return float(np.arctan2(v[..., 1], v[..., 0]))


def raster(name, default):
    p = f'{WORK}/{name}'
    return np.load(p, allow_pickle=True) if os.path.exists(p) else default


# ---- what is in the way ------------------------------------------------------------------------------------
trees = raster('trees.npz', None)
TREE = np.c_[trees['x'], trees['z']] if trees is not None else np.zeros((1, 2)) + 1e6
TREE_H = trees['height'] if trees is not None else np.zeros(1); TREE_R = trees['radius'] if trees is not None else np.zeros(1)
near_tree, road_tree = cKDTree(TREE), cKDTree(P)
houses = raster('houses.npz', None)
house = np.zeros((3000, 3000), np.uint8)
if houses is not None:
    for a, b in zip(houses['start'][:-1], houses['start'][1:]):
        cv2.fillPoly(house, [np.round(houses['points'][a:b] + 1500).astype(np.int32)], 1)
away_house = cv2.distanceTransform(1 - house, cv2.DIST_L2, 5)
photo = cv2.resize(cv2.imread(f'{WORK}/photo.jpg'), (3000, 3000), interpolation=cv2.INTER_AREA)[..., ::-1].astype(np.float32) / 255
canopy = np.zeros((3000, 3000), np.uint8)
for (x, z), r in zip(TREE, TREE_R):
    cv2.circle(canopy, (int(x + 1500), int(z + 1500)), max(1, int(round(r))), 1, -1)
sat = photo[..., 1] - photo[..., 2]
grass = ((sat > 0.02) & (photo.mean(-1) > 0.25) & (canopy == 0) & (house == 0)).astype(np.float32)
grass = gaussian_filter(grass, 4)


def pick(img, x, z):
    return img[np.clip(np.round(np.asarray(z) + 1500).astype(int), 0, 2999), np.clip(np.round(np.asarray(x) + 1500).astype(int), 0, 2999)]


used = []                                         # (x, z, r) of what already stands


def free(p, r, road=0.5, tree=0.35, house=1.0, others=0.2):
    """nothing within r of p: no trunk, no house, no road closer than `road`, none of our own things"""
    p = np.asarray(p, float); d, i = road_tree.query(p, k=40)
    if (d - HALF[i] - r).min() < road - 0.02 or near_tree.query(p)[0] < r + tree or pick(away_house, *p) < r + house:
        return False
    return all(np.hypot(p[0] - x, p[1] - z) > r + q + others for x, z, q in used)


def runs(m, shortest, gap):
    """stretches of the closed lap where m holds: [from, to), `to` may pass the end of the lap"""
    m = np.asarray(m, bool)
    if m.all():
        return [(0, n)]
    s0 = int(np.nonzero(~m)[0][0]); w = np.roll(m, -s0); d = np.diff(np.r_[0, w.astype(int), 0]); out = []
    for a, b in zip(np.nonzero(d == 1)[0], np.nonzero(d == -1)[0]):
        if out and a - out[-1][1] <= gap:
            out[-1][1] = b
        else:
            out.append([a, b])
    return [(int((a + s0) % n), int((a + s0) % n + b - a)) for a, b in out if b - a >= shortest]


def in_way(s, side, pad=0):
    return any(a - pad <= s % n <= b + pad and sd == side for a, b, sd, _ in WAYS)


# ---- bends and speed: which corners deserve bales, boards and signs ----------------------------------------
def bends():
    out, i = [], 0; sg = np.where(abs(K) > 1 / 90, np.sign(K), 0).astype(int)
    while i < n:
        j = i
        while j < n and sg[j] == sg[i]:
            j += 1
        if sg[i]:
            out.append(dict(a=i, b=j, right=sg[i] > 0, turn=abs(np.degrees(K[i:j].sum())), r=1 / abs(KS[i:j]).max(), zone=int(ZONE[i])))
        i = j
    return out


BENDS = bends()
v = np.minimum(np.sqrt(9.0 / np.maximum(abs(KS), 1e-4)), 46.0)
for _ in range(2):
    for i in range(n):
        v[(i + 1) % n] = min(v[(i + 1) % n], np.sqrt(v[i] ** 2 + 2 * 3.8))
for _ in range(2):
    for i in range(n - 1, -1, -1):
        v[i] = min(v[i], np.sqrt(v[(i + 1) % n] ** 2 + 2 * 8.0))

items, solids, segments, circles = {}, [], [], []


def add(kind, p, a, *more):
    items.setdefault(kind, []).append([round(float(p[0]), 2), round(float(p[1]), 2), round(float(a), 3), *[round(float(q), 3) for q in more]])


def solid(kind, s0, s1, side, lateral, height, thick=0.12):
    """a stretch along the road; also as line segments on the ground"""
    solids.append(dict(s0=round(float(s0 % n), 1), s1=round(float(s1 % n), 1), side=int(side), lateral=round(float(np.mean(lateral)), 2), height=height, kind=kind))
    step = 4.0 if abs(KS[np.arange(int(s0), int(s1) + 1) % n]).max() < 1 / 80 else 1.5       # a chord cuts the bend
    s = np.arange(s0, s1 + 0.01, step) if s1 - s0 > step else np.array([s0, s1])
    if s[-1] < s1: s = np.r_[s, s1]
    lat = np.interp(s, np.linspace(s0, s1, np.size(lateral)), np.atleast_1d(lateral)) if np.size(lateral) > 1 else np.full(len(s), float(np.squeeze(lateral)))
    q = np.array([place(a, side * b) for a, b in zip(s, lat)])
    segments.extend([[*np.round(a, 2).tolist(), *np.round(b, 2).tolist(), thick] for a, b in zip(q[:-1], q[1:])])


def stand(kind, p, r, height, s=None, side=0, lateral=0):
    circles.append([round(float(p[0]), 2), round(float(p[1]), 2), round(r, 2)]); used.append((p[0], p[1], r))
    if s is not None:
        solids.append(dict(s0=round(float((s - r) % n), 1), s1=round(float((s + r) % n), 1), side=int(side), lateral=round(float(lateral), 2), height=height, kind=kind))


# ---- guard rails ---------------------------------------------------------------------------------------------
walls = raster('walls.npz', None)
cutting = {1: np.zeros(n, bool), -1: np.zeros(n, bool)}
if walls is not None:
    for s, sd, k, lat in zip(walls['s'], walls['side'], walls['kind'], walls['lateral']):
        if k == 0:
            cutting[int(sd)][s % n] = True
S = np.arange(n)
drop = {}
for side in (1, -1):
    e = HALF + VERGE
    drop[side] = np.array([Y - ground(*(P + RIGHT * (side * (e + o))[:, None]).T) for o in (2.5, 5.0, 9.0)])
RAIL = {}                                         # side -> lateral of the front face for every metre, nan where there is none
bale_front = {1: np.zeros(n), -1: np.zeros(n)}
hair = [b for b in BENDS if b['zone'] != VILLAGE and ((b['turn'] > 110 and b['r'] < 34) or (b['turn'] > 84 and b['r'] < 17))]
for b in hair:                                    # straw stands before the rail on the outside: the rail steps back
    side = -1 if b['right'] else 1; b['side'] = side; b['s0'], b['s1'] = b['a'] + 2, b['b'] + 4
    w = np.zeros(n); w[np.arange(b['s0'] - 3, b['s1'] + 4) % n] = 1; bale_front[side] = np.maximum(bale_front[side], w)
rails = []
for side in (1, -1):
    d = drop[side]; outer = KS * side < -1 / 70
    m = ((d[0] > 1.5) | (d[1] > 2.6) | (d[2] > 4.5) | (outer & (d[1] > 1.1))) & ~cutting[side]
    m &= np.isin(ZONE, (MOUNTAIN, FOREST))
    for a, b, sd, _ in WAYS:
        if sd == side: m[a:b] = False
    lat = np.full(n, np.nan); back = gaussian_filter1d(bale_front[side], 4, mode='wrap') * 0.68
    for a, b in runs(m, 26, 24):
        k = np.arange(a, b) % n
        if any(in_way(s, side) or cutting[side][s % n] or ZONE[s % n] in (VIADUCT, VILLAGE) for s in range(a, b)):
            ok = np.array([not (in_way(s, side) or ZONE[s % n] in (VIADUCT, VILLAGE)) for s in range(a, b)])
            k = k[ok]
        lat[k] = (HALF + 0.56 + back)[k]
    RAIL[side] = lat
    for a, b in runs(np.isfinite(lat), 20, 0):
        k = np.arange(a, b + 1); q = lat[k % n]; q = np.where(np.isfinite(q), q, lat[(b - 1) % n]) + 0.05
        joins = [bool(ZONE[(a - 4) % n] == VIADUCT), bool(ZONE[(b + 4) % n] == VIADUCT)]          # runs into the viaduct's own rail
        rails.append(dict(s0=int(a), side=side, lat=np.round(q[::2], 2).tolist(), ends=[int(not j) for j in joins]))
        solid('rail', a + (0 if joins[0] else 5), b - (0 if joins[1] else 5), side, q[::2] + 0.03, 0.75, 0.08)
print('rails', len(rails), sum(len(r['lat']) * 2 for r in rails), 'm')


def railed(s, side, pad=0):
    return any(np.isfinite(RAIL[side][(int(s) + o) % n]) for o in (-pad, 0, pad))


# ---- straw at the hairpins ----------------------------------------------------------------------------------
def bale_row(s0, s1, side, high, lateral=0.79):
    """small bales end to end on the outside; `high` layers, the upper one with gaps"""
    s = s0; k = 0
    while s < s1:
        i = int(round(s)) % n; stretch = 1 - KS[i] * side * (HALF[i] + lateral); step = 0.99 / max(stretch, 0.3)
        p = place(s + step / 2, side * (HALF[i] + lateral + R.uniform(-0.03, 0.03)))
        if not in_way(s, side) and near_tree.query(p)[0] > 0.7:
            a = angle(T[int(round(s + step / 2)) % n]); add('bale', p, a + R.normal(0, 0.05), 0)
            if high > 1 and R.random() < 0.86: add('bale', p, a + R.normal(0, 0.07), 1)
        s += step; k += 1
    solid('straw', s0, s1, side, HALF[np.linspace(s0, s1, max(2, int((s1 - s0) * 2))).round().astype(int) % n] + lateral, 0.36 * high, 0.24)      # the road is wider in bends


for b in hair:
    m = (b['s0'] + b['s1']) / 2; long = b['s1'] - b['s0']
    # three groups with openings between them, thickest where a car that brakes too late arrives
    for f0, f1, high in ((0.10, 0.52, 2), (0.56, 0.78, 2), (0.82, 1.0, 1)):
        bale_row(b['s0'] + long * f0, b['s0'] + long * f1, b['side'], high)
print('hairpins', [(b['a'], round(b['turn']), round(b['r'])) for b in hair], 'bales', len(items.get('bale', [])))

# ---- closed side roads ------------------------------------------------------------------------------------------
for a, b, side, closed in WAYS:
    if not closed: continue
    c = (a + b) / 2; i = int(c) % n
    for f in (-1, 0, 1):
        s = c + f * 2.9; p = place(s, side * (HALF[int(s) % n] + 2.6 + abs(f) * 0.25)); add('barrier', p, angle(RIGHT[int(s) % n] * -side) + f * 0.12 * side)
        used.append((*p, 1.0))
    solid('barrier', c - 4.2, c + 4.2, side, HALF[i] + 2.7, 1.0, 0.1)

# ---- start and finish ---------------------------------------------------------------------------------------------
off = float(max(HALF[0] + 1.15, HALF[0] + 1.15))
for side in (1, -1):
    q = off + (0.9 if railed(0, side, 3) else 0); p = place(0.0, side * q); stand('gantry', p, 0.14, 7.0, 0, side, q); items.setdefault('gantry', []).append(q)
    # flags along the start straight
    for s in (-46, -31, -16, 16, 31, 46):
        q2 = HALF[s % n] + (2.0 if railed(s, side, 2) else 1.7); p = place(s, side * q2)
        if free(p, 0.1): add('flagpole', p, angle(T[s % n]), (abs(s) // 15) % 3); stand('flagpole', p, 0.06, 5.0, s, side, q2)
    for s0 in (-14.0, 4.0):
        if not railed(s0 + 5, side): bale_row(s0, s0 + 9, side, 2)
        else: bale_row(s0, s0 + 9, side, 1, 0.80) if np.nanmin(RAIL[side][np.arange(int(s0) - 1, int(s0) + 11) % n]) > HALF[0] + 1.1 else None

# ---- signs of the race ---------------------------------------------------------------------------------------------
marks = []
i = 0
while i < n:                                      # braking zones: from the fastest point down to the slowest
    if v[i] >= v[(i - 1) % n] and v[i] > v[(i + 1) % n]:
        j = i
        while v[(j + 1) % n] < v[j % n] and j < i + 400: j += 1
        marks.append((i, j, (v[i] - v[j % n]) * 3.6, v[i] * 3.6)); i = j
    i += 1
heavy = sorted([m for m in marks if m[2] > 42 and ZONE[m[1] % n] != VILLAGE], key=lambda m: -m[2])[:9]
print('braking', [(m[1], round(m[2]), round(m[3])) for m in sorted(heavy, key=lambda m: m[1])])


def roadside_spot(s, side, r=0.12, first=None, reach=2.2):
    """a free place for a post at s, as close to the road as the rules allow (behind the rail if there is one)"""
    i = int(round(s)) % n; q = first if first is not None else (float(RAIL[side][i]) - HALF[i] + 0.42 if np.isfinite(RAIL[side][i]) else 1.35)
    while q < reach + 1.3:
        if free(place(s, side * (HALF[i] + q)), r): return HALF[i] + q
        q += 0.25
    return None


signs = []                                        # (s, side): no two stand closer than 14 m, each must be read on its own


def post_sign(kind, s, side, back=False, r=0.12, solidpost=True, **k):
    if in_way(s, side) or any(sd == side and abs((s - o + n / 2) % n - n / 2) < 14 for o, sd in signs): return False
    q = roadside_spot(s, side, r, **k)
    if q is None: return False
    signs.append((s, side))
    i = int(round(s)) % n; p = place(s, side * q); a = angle(T[i] if back else -T[i]) - side * 0.06 * (-1 if back else 1)
    add('sign', p, a, kind); (stand if solidpost else lambda *z: used.append((*p, r)))('sign', p, 0.05, 2.5, s, side, q)
    return True


SIGN = {k: i for i, k in enumerate(['50', '30', '60', 'nopass', 'left', 'right', 'sleft', 'sright', 'down', 'up', 'rocks', 'priority', 'b308', 'station',
                                    'village', 'jochpass', 'oberjoch', '150', '100', '50m', 'closed'])}
for a, b, dv, _ in heavy:
    for d, k in ((150, '150'), (100, '100'), (50, '50m')):
        s = b - d - 6
        if s < a - 60 or (ZONE[s % n] in (VIADUCT, VILLAGE)): continue
        for t in (0, 3, -3, 6, -6):
            if post_sign(SIGN[k], s + t, 1, r=0.3): break

posts = 0
for b in sorted(hair, key=lambda b: b['a']):      # a marshal at every hairpin, on the outside before the straw
    if posts >= 8: break
    side = b['side']
    for s in (b['s0'] - 6, b['s0'] - 10, b['s0'] - 15, b['s0'] - 20):
        i = s % n; q = HALF[i] + (float(RAIL[side][i]) - HALF[i] + 1.4 if np.isfinite(RAIL[side][i]) else 2.3); p = place(s, side * q)
        if in_way(s, side, 4) or ZONE[i] != ZONE[b['a']] or abs(float(ground(*p)) - Y[i]) > 0.9 or not free(p, 0.8): continue
        posts += 1; add('marshal', p, angle(-T[i]) + side * 0.5, posts, side); used.append((*p, 1.3)); circles.append([round(float(p[0]), 2), round(float(p[1]), 2), 0.5]); break

# ---- curve boards -----------------------------------------------------------------------------------------------------
for b in BENDS:
    if b['zone'] == VILLAGE or b['turn'] < 62 or b['r'] > 38: continue
    side = -1 if b['right'] else 1; long = b['b'] - b['a']; count = 3 if b['turn'] < 100 else 5 if b['turn'] < 170 else 7
    for k in range(count):
        s = b['a'] + long * (0.12 + 0.80 * k / (count - 1)); i = int(round(s)) % n
        if in_way(s, side, 1): continue
        q = HALF[i] + max(1.55, (float(RAIL[side][i]) - HALF[i] + 0.55) if np.isfinite(RAIL[side][i]) else 0)
        p = place(s, side * q)
        if not free(p, 0.1, others=0.45): continue
        # read by a driver some way before it: turned towards where he comes from; the back shows the other direction the same
        eye = P[int(s - min(26, 0.7 * b['r'] + 9)) % n]; add('chevron', p, angle(eye - p), 1 if b['right'] else -1, angle(P[int(s + min(26, 0.7 * b['r'] + 9)) % n] - p)); stand('sign', p, 0.05, 1.6, s, side, q)

# ---- traffic signs ----------------------------------------------------------------------------------------------------
post_sign(SIGN['oberjoch'], 236, 1, r=0.4) or post_sign(SIGN['oberjoch'], 228, 1, r=0.4)
for k, s, side, back in [('village', 5552, 1, 0), ('village', 6640, -1, 1), ('up', 96, 1, 0), ('60', 128, 1, 0), ('nopass', 330, 1, 0), ('jochpass', 6716, 1, 0), ('rocks', 3395, 1, 0), ('rocks', 4560, 1, 0),
                         ('60', 1110, 1, 0), ('down', 4060, 1, 0), ('station', 1235, 1, 0), ('station', 2420, 1, 0), ('b308', 355, 1, 0), ('down', 3420, -1, 1), ('50', 5505, 1, 0), ('30', 5605, 1, 0), ('60', 6735, 1, 0),
                         ('60', 5240, -1, 1), ('nopass', 1420, -1, 1), ('sleft', 2020, 1, 0), ('sright', 2500, 1, 0), ('sleft', 2890, 1, 0)]:
    for t in (0, 4, -4, 8, -8, 13, -13):
        if post_sign(SIGN[k], s + t, side, bool(back), r=0.55 if k in ('village', 'jochpass') else 0.3): break
    else: print('no place for', k, s)
last = -999
for j, b in enumerate(BENDS):                     # warnings before bends, at most one in 260 m
    if b['zone'] == VILLAGE or b['turn'] < 60 or b['a'] - last < 260: continue
    pair = j + 1 < len(BENDS) and BENDS[j + 1]['right'] != b['right'] and BENDS[j + 1]['a'] - b['b'] < 40
    s = b['a'] - 72
    if ZONE[s % n] == VIADUCT or ZONE[s % n] == VILLAGE: continue
    for t in (0, 5, -5, 10, -10, 16, -16):
        if post_sign(SIGN[('sright' if b['right'] else 'sleft') if pair else ('right' if b['right'] else 'left')], s + t, 1, r=0.35): last = b['a']; break
    if j % 2 == 0:                                # and for those who drive the other way: here seen from behind
        for t in (0, 6, 12, 18):
            if post_sign(SIGN['right' if not b['right'] else 'left'], b['b'] + 60 + t, -1, True, r=0.35): break

# ---- hiking signs, benches, cross, stones -----------------------------------------------------------------------------
for s, side, k in ((1030, 1, 0), (2118, 1, 1), (3178, -1, 2), (1323, -1, 3), (4240, -1, 0), (5262, -1, 1)):
    for t in (0, 3, -3, 6, 9, -6, 12):
        q = roadside_spot(s + t, side, 0.3, first=2.1, reach=4)
        if q and not in_way(s + t, side):
            p = place(s + t, side * q); add('hike', p, angle(-RIGHT[int(s + t) % n] * side), k); stand('sign', p, 0.06, 2.6, s + t, side, q); break


def level(s, side, q0, q1, long=2.0, tol=0.45):
    i = np.arange(int(s - long), int(s + long) + 1) % n; e = np.array([ground(*(P[i] + RIGHT[i] * (side * (HALF[i] + q))[:, None]).T) - Y[i] for q in np.linspace(q0, q1, 4)])
    return np.ptp(e) < tol and abs(e.mean()) < 1.3


seats = 0
for s in list(range(905, 1320, 6)) + list(range(1700, 2140, 6)) + list(range(3100, 3460, 6)) + list(range(5050, 5545, 6)) + list(range(20, 640, 6)):
    if seats and min(abs(s - q) for q in at) < 260: continue
    for side in (1, -1):
        if drop[side][2][s % n] < 1.0 or railed(s, side, 2) or in_way(s, side, 2) or not level(s, side, 1.8, 3.4): continue
        p = place(s, side * (HALF[s % n] + 2.5))
        if free(p, 0.9):
            at = [*(at if seats else []), s]; seats += 1; add('bench', p, angle(RIGHT[s % n] * side)); used.append((*p, 1.1)); circles.append([*np.round(p, 2).tolist(), 0.6]); break
print('benches', seats)
spots = []
for s in range(0, n, 5):                          # one wayside cross, where a meadow is widest and the ground flattest
    if ZONE[s] not in (MOUNTAIN, FOREST) or 6600 < s or s < 90: continue
    for side in (1, -1):
        for q in (3.0, 3.8, 4.6):
            p = place(s, side * (HALF[s] + q)); rise = abs(float(ground(*p)) - Y[s])
            if not railed(s, side, 2) and not in_way(s, side, 3) and not cutting[side][s] and rise < 1.2 and pick(grass, *p) > 0.4 and free(p, 0.7): spots.append((pick(grass, *place(s, side * (HALF[s] + 14))) - 0.5 * rise - 0.05 * q, s, side, q))
if spots:
    _, s, side, q = max(spots); p = place(s, side * (HALF[s] + q)); add('cross', p, angle(-RIGHT[s] * side)); stand('cross', p, 0.15, 3.2, s, side, HALF[s] + q); print('cross', s, side, 'of', len(spots))
for k in range(1, 7):                             # kilometre stones
    for t in range(0, 40, 4):
        s = k * 1000 - 40 + t
        if ZONE[s % n] in (VIADUCT, VILLAGE) or in_way(s, 1): continue
        q = roadside_spot(s, 1, 0.15, first=(1.0 if not railed(s, 1) else None))
        if q: add('stone', place(s, q), angle(-T[s % n]) - 0.5, k); stand('stone', place(s, q), 0.14, 0.6, s, 1, q); break

# ---- delineator posts ---------------------------------------------------------------------------------------------------
def spacing(r):
    return float(np.interp(r, [18, 30, 50, 100, 200, 400], [7, 9, 13, 21, 32, 50]))


s = 12.0
while s < n - 6:
    i = int(s) % n
    if ZONE[i] in (MOUNTAIN, FOREST):
        for side in (1, -1):
            if in_way(s, side) or any(a <= s <= b for a, b in ((-6, 6),)): continue
            rail = np.isfinite(RAIL[side][i]); q = float(RAIL[side][i]) + 0.13 if rail else HALF[i] + 0.55
            if bale_front[side][i] and not rail: q = HALF[i] + 1.25
            p = place(s, side * q)
            if near_tree.query(p)[0] < 0.4 or any(np.hypot(p[0] - x, p[1] - z) < q2 + 0.12 for x, z, q2 in used): continue
            items.setdefault('post', []).append([round(s, 1), side, round(q, 2), int(rail)])
    s += spacing(1 / max(abs(KS[i]), 1e-4))
print('posts', len(items['post']))
for s in range(1440, 3660, 40):                   # snow poles on the upper half
    for side in (1, -1):
        q = float(RAIL[side][s]) + 0.32 if np.isfinite(RAIL[side][s]) else HALF[s] + 1.0
        p = place(s, side * q)
        if not in_way(s, side) and near_tree.query(p)[0] > 0.5 and not any(np.hypot(p[0] - x, p[1] - z) < q2 + 0.1 for x, z, q2 in used):
            add('snowpole', p, R.uniform(0, 6.28), R.normal(0, 0.03), R.normal(0, 0.03))

# ---- fences round the pastures --------------------------------------------------------------------------------------------
fences = []


def pocket(p, i, side):
    """a post stands so close before a fence at p that a car would wedge itself between the two"""
    d = p - np.array([c[:2] for c in circles]); out, along = d @ RIGHT[i] * side, abs(d @ T[i])
    return bool(((along < 6) & (out > -0.2) & (out < 2.6)).any())


for side in (1, -1):
    e = HALF + 3.1
    m = np.ones(n, bool)
    for o in (0, 4, 8):
        x, z = (P + RIGHT * (side * (e + o))[:, None]).T; m &= pick(grass, x, z) > 0.55
    x, z = (P + RIGHT * (side * e)[:, None]).T; m &= abs(ground(x, z) - Y) < 2.6
    lo, hi = (ground(*(P + RIGHT * (side * (e + o))[:, None]).T) for o in (-1.0, 1.2)); m &= abs(hi - lo) < 1.35      # not along a rock face
    m &= pick(away_house, x, z) > 3; m &= ~cutting[side]
    m &= np.array([(np.hypot(*(P[road_tree.query([a, b], k=60)[1]] - [a, b]).T) - HALF[road_tree.query([a, b], k=60)[1]]).min() > 2.4 for a, b in zip(x, z)])
    m &= np.isin(ZONE, (MOUNTAIN, FOREST))
    for a, b in runs(m, 34, 8):
        k = np.arange(a, b, 3 if (len(fences) % 2) else 5); pts = []
        for q in k:
            if in_way(q, side, 2): continue
            for o in (0, 0.4, 0.8, 1.3, 1.8, 2.3, 2.8):
                p = place(int(q) % n, side * (HALF[int(q) % n] + 3.1 + o))
                if near_tree.query(p)[0] > 0.45 and not pocket(p, int(q) % n, side): pts.append(p); break
        if len(pts) > 6:
            kind = 'wood' if len(fences) % 2 else 'electric'; fences.append(dict(kind=kind, p=np.round(pts, 2).tolist()))
            if kind == 'wood':
                segments.extend([[*np.round(p, 2).tolist(), *np.round(q, 2).tolist(), 0.06] for p, q in zip(pts[:-1], pts[1:]) if np.hypot(*(q - p)) < 7])
                solids.append(dict(s0=int(a), s1=int(b % n), side=side, lateral=round(float(HALF[a % n] + 3.1), 2), height=1.1, kind='fence'))
print('fences', [(f['kind'], len(f['p'])) for f in fences])

# ---- logs, boulders --------------------------------------------------------------------------------------------------------
stacks = []
for s in list(range(4010, 4860, 4)) + list(range(2700, 3000, 4)) + list(range(1360, 1440, 4)):
    if len(stacks) >= 7 or any(abs(s - q) < 95 for q in stacks): continue
    for side in (1, -1):
        i = s % n
        if railed(s, side, 3) or in_way(s, side, 5) or cutting[side][i] or abs(KS[i]) > 1 / 60: continue
        # level ground, or a bank that rises behind the pile: it leans there and its foot is on the road's side
        q = next((HALF[i] + o for o in (2.7, 3.1, 3.6, 4.2) if (lambda e: -0.5 < e[0] < 0.9 and -0.25 < e[1] - e[0] < 1.5)([float(ground(*place(s, side * (HALF[i] + o + w)))) - Y[i] for w in (-0.9, 0.9)])
                  and all(free(place(s + w, side * (HALF[i] + o)), 0.85, tree=0.1) for w in (-1.8, 0, 1.8))), None)
        if q is None: continue
        p = place(s, side * q)
        t = angle(T[i]); add('logs', p, t, R.integers(1, 1000), side); stacks.append(s)
        c, d = np.cos(t), np.sin(t); q0, q1 = p - [c * 2.5, d * 2.5], p + [c * 2.5, d * 2.5]; used.extend([(*q0, 0.9), (*p, 1.2), (*q1, 0.9)])
        segments.append([*np.round(q0, 2).tolist(), *np.round(q1, 2).tolist(), 0.95]); solids.append(dict(s0=s - 2.5, s1=s + 2.5, side=side, lateral=round(float(q - 0.95), 2), height=1.5, kind='logs')); break
print('log piles', stacks)
count = 0
for _ in range(9000):
    if count >= 130: break
    s = R.uniform(0, n); i = int(s); side = R.choice([1, -1])
    if ZONE[i] not in (MOUNTAIN, FOREST) or railed(s, side, 2) or in_way(s, side, 2) or bale_front[side][i]: continue
    size = float(np.clip(R.lognormal(-0.75, 0.45), 0.22, 1.3)); q = HALF[i] + VERGE + size * 0.55 + abs(R.normal(0, 2.6)); p = place(s, side * q)
    up = -drop[side][1][i]
    if up < -1.5 or (up < 0.4 and R.random() < 0.7) or cutting[side][i] and q < HALF[i] + 6 or not free(p, size * 0.6, road=1.0, tree=0.2): continue
    add('rock', p, R.uniform(0, 6.28), size, R.integers(0, 6)); used.append((*p, size * 0.6)); count += 1
    if size > 0.45: circles.append([*np.round(p, 2).tolist(), round(size * 0.5, 2)])
    for _ in range(R.integers(0, 4)):
        a, d = R.uniform(0, 6.28), size * R.uniform(0.7, 1.6); w = p + [np.cos(a) * d, np.sin(a) * d]
        if free(w, 0.1, road=0.9, others=0): add('rock', w, R.uniform(0, 6.28), size * R.uniform(0.18, 0.4), R.integers(0, 6))
print('rocks', len(items['rock']))

# ---- hay on the meadows ------------------------------------------------------------------------------------------------------
gz, gx = np.gradient(gaussian_filter(np.load(f'{WORK}/height.npy').astype(np.float32), 4)); steep = np.hypot(gx, gz)
far_road = cv2.distanceTransform((1 - cv2.dilate((lambda a: [cv2.circle(a, (int(x + 1500), int(z + 1500)), 5, 1, -1) for x, z in P] and a)(np.zeros((3000, 3000), np.uint8)), np.ones((3, 3)))).astype(np.uint8), cv2.DIST_L2, 5)
field = (gaussian_filter(grass, 6) > 0.8) & (steep < 0.24) & (far_road > 9) & (far_road < 85) & (away_house > 9)
lab, idx, st, _ = cv2.connectedComponentsWithStats(field.astype(np.uint8), connectivity=4)
fields = sorted([k for k in range(1, lab) if st[k, 4] > 1500], key=lambda k: -st[k, 4])[:7]
hay = 0
for f in fields:
    zz, xx = np.nonzero(idx == f); a0 = R.uniform(0, np.pi)
    want = min(16, int(len(zz) / 330)); got = []
    for _ in range(900):
        if len(got) >= want: break
        k = R.integers(len(zz)); p = np.array([xx[k] - 1500.0, zz[k] - 1500.0]) + R.uniform(0, 1, 2)
        if any(np.hypot(*(p - q)) < 13 for q in got) or not free(p, 1.0, road=6, tree=2, house=6): continue
        got.append(p); add('hay', p, a0 + R.normal(0, 0.25), R.uniform(0.92, 1.06)); stand('hay', p, 0.7, 1.3); hay += 1
print('hay', hay, 'on', len(fields), 'fields', [tuple(int(q) for q in st[k, :5]) for k in fields])

# ---- power lines ---------------------------------------------------------------------------------------------------------------
lines = []
best = []
for _ in range(60000):
    a = R.uniform([-560, -420], [560, 620]); t = R.uniform(0, 2 * np.pi); count = R.integers(6, 12); step = R.uniform(38, 46)
    q = a + np.arange(count)[:, None] * step * np.array([np.cos(t), np.sin(t)])
    if (abs(q[:, 0]) > 600).any() or (abs(q[:, 1]) > 760).any(): continue
    d = pick(far_road, *q.T)
    if (d < 4).any() or d.mean() > 75 or (pick(away_house, *q.T) < 9).any() or near_tree.query(q)[0].min() < 3.5: continue
    w = np.linspace(0, 1, count * 12)[:, None] * (q[-1] - q[0]) + q[0]
    if (pick(canopy, *w.T) > 0).mean() > 0.015 or (pick(away_house, *w.T) < 4).any() or (steep[np.round(q[:, 1] + 1500).astype(int), np.round(q[:, 0] + 1500).astype(int)] > 0.7).any(): continue
    crosses = (pick(far_road, *w.T) < 1).any(); best.append((count * step - d.mean() * 1.5 + 60 * crosses, q))
best.sort(key=lambda b: -b[0])
for score, q in best:
    if len(lines) == 2: break
    if lines and np.hypot(*(np.array(lines[0]).mean(0) - q.mean(0))) < 330: continue
    lines.append(np.round(q, 2).tolist()); [stand('pole', p, 0.14, 8.0) for p in q]
print('power lines', len(best), [(p[0], p[-1]) for p in lines])

os.makedirs(OUT, exist_ok=True)
json.dump(dict(rails=rails, fences=fences, lines=lines, **items), open(f'{OUT}/roadside.json', 'w'), separators=(',', ':'))
json.dump(dict(items=solids, segments=segments, circles=circles), open(f'{OUT}/solids.json', 'w'), separators=(',', ':'))
print({k: len(q) for k, q in items.items()}, 'solids', len(solids), len(segments), len(circles), os.path.getsize(f'{OUT}/roadside.json'), os.path.getsize(f'{OUT}/solids.json'))

# nothing solid may stand closer to any stretch of the road than half a metre
q = np.array([[a + (c - a) * f, b + (d - b) * f, r] for a, b, c, d, r in segments for f in (0, 0.25, 0.5, 0.75, 1)] + [[x, z, r] for x, z, r in circles])
d, i = road_tree.query(q[:, :2], k=12); gap = (d - HALF[i]).min(1) - q[:, 2]
for k in np.argsort(gap)[:6]: print('  ', gap[k].round(2), q[k].round(2), 'at', i[k, 0])
print('closest solid', gap.min().round(2), 'under 0.5 m:', int((gap < 0.48).sum()), np.unique(i[gap < 0.48, 0] // 10 * 10)[:20])

# a plan to check it by
im = cv2.imread(f'{WORK}/photo.jpg'); C = lambda p: tuple(int(q) for q in (np.asarray(p) + 1500) * 2)
for r in rails:
    q = np.array([C(place(r['s0'] + 2 * k, r['side'] * w)) for k, w in enumerate(r['lat'])]); cv2.polylines(im, [q.reshape(-1, 1, 2)], False, (255, 255, 0), 2)
for f in fences: cv2.polylines(im, [np.array([C(p) for p in f['p']]).reshape(-1, 1, 2)], False, (0, 140, 255) if f['kind'] == 'wood' else (0, 255, 255), 2)
for l in lines: cv2.polylines(im, [np.array([C(p) for p in l]).reshape(-1, 1, 2)], False, (255, 0, 255), 2)
col = dict(bale=(0, 220, 255), sign=(0, 0, 255), chevron=(80, 80, 255), hay=(0, 255, 160), logs=(40, 90, 160), rock=(200, 200, 200), bench=(255, 100, 0), marshal=(0, 120, 255), hike=(0, 255, 0), cross=(255, 255, 255), stone=(255, 0, 0), barrier=(120, 0, 255))
for k, c in col.items():
    for q in items.get(k, []): cv2.circle(im, C(q[:2]), 5 if k != 'bale' else 2, c, -1)
cv2.imwrite(f'{WORK}/roadside.jpg', cv2.resize(im[1300:4700, 1700:4300], None, fx=0.75, fy=0.75, interpolation=cv2.INTER_AREA))
