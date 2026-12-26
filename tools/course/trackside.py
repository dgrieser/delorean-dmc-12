"""Choose the places of the race's television cameras.

    python -I tools/course/trackside.py <work dir>

Needs line.npz, ground.npy, trees.npz, houses.npz, walls.npz and sight.npy (garden hedges, village.py) in the
work directory, and the solids of village and roadside. Tries many places
beside the road and in the slopes round the viaduct, looks along the ground, over walls, between trees and
houses, and picks the row of cameras that keeps the car in sight round the whole lap with the fewest cuts.
Writes web/js/race/trackside.js.
"""
import json, os, sys
import numpy as np
from scipy.ndimage import maximum_filter
from skimage.draw import polygon

WORK = sys.argv[1]
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
X0, Z0 = -620, -800                                  # corner of ground.npy, 1 m cells
STEP, REACH = 6, 230                                 # metres between tested places of the car; longest shot
FIRST = 6767 - 96                                    # the first camera sees the whole grid

d = np.load(f'{WORK}/line.npz'); xy = d['line'] - 1500; n = len(xy); y = d['y'] - 820; half = d['half']; zone = d['zone']; bank = d['bank']
tan = np.roll(xy, -1, 0) - np.roll(xy, 1, 0); tan /= np.linalg.norm(tan, axis=1)[:, None]
right = np.stack([-tan[:, 1], tan[:, 0]], 1)
ground = np.load(f'{WORK}/ground.npy'); NZ, NX = ground.shape

# ---- everything that hides a car, as heights above sea of a 1 m map
top = ground.copy()
def cells(x, z): return np.clip(np.round(z - Z0).astype(int), 0, NZ - 1), np.clip(np.round(x - X0).astype(int), 0, NX - 1)
h = np.load(f'{WORK}/houses.npz')
for i in range(len(h['start']) - 1):
    p = h['points'][h['start'][i]:h['start'][i + 1]]
    j, k = polygon(p[:, 1] - Z0, p[:, 0] - X0, top.shape); top[j, k] = np.maximum(top[j, k], h['ridge'][i])
t = np.load(f'{WORK}/trees.npz')
for tx, tz, ty, th, tr in zip(t['x'], t['z'], t['y'], t['height'], t['radius']):
    if not (X0 < tx < X0 + NX and Z0 < tz < Z0 + NZ): continue
    r = int(np.ceil(tr)); a, b = int(round(tz - Z0)), int(round(tx - X0)); s = slice(max(0, a - r), a + r + 1), slice(max(0, b - r), b + r + 1)
    if top[s].size: top[s] = np.maximum(top[s], ty + th * 0.85)
if os.path.exists(f'{WORK}/walls.npz'):
    w = np.load(f'{WORK}/walls.npz'); q = xy[w['s'] % n] + right[w['s'] % n] * (np.abs(w['lateral']) * w['side'])[:, None]
    j, k = cells(q[:, 0], q[:, 1]); np.maximum.at(top, (j, k), w['top'])
# the road itself is open, up to the verge
road = np.zeros_like(top, bool); deck = np.full(top.shape, -999.0)
for off in np.arange(-5.4, 5.5, 0.5):
    m = np.abs(off) < half + 0.8; q = xy + right * off; j, k = cells(q[:, 0], q[:, 1])
    road[j[m], k[m]] = True; deck[j[m], k[m]] = np.maximum(deck[j[m], k[m]], (y - bank * off)[m])
via = zone == 1
open_ = road & (deck < ground + 3); top[open_] = np.minimum(top[open_], deck[open_] + 0.05)
# rails, straw, hedges and fences stand on the verge: they hide a car from low places
def stand(x, z, h):
    j, k = cells(x, z); np.maximum.at(top, (j, k), np.maximum(ground[j, k], np.where(road[j, k] & (deck[j, k] < ground[j, k] + 3), deck[j, k], -999)) + h)
for name in ('village', 'roadside'):
    for v in (lambda q: q['items'] if isinstance(q, dict) else q)(json.load(open(f'{ROOT}/web/assets/course/{name}/solids.json'))):
        if not isinstance(v, dict) or v['height'] < 0.5 or v.get('kind') in ('gantry', 'flagpole') or v['s0'] > v['s1']: continue
        s = np.arange(v['s0'], v['s1'] + 0.5, 0.5); i = s.astype(int) % n; q = xy[i] + right[i] * v['side'] * (np.maximum(v['lateral'], half[i] + 0.9) + 0.2)[:, None]
        ok = ~via[i]; stand(q[ok, 0], q[ok, 1], v['height'])
if os.path.exists(f'{WORK}/sight.npy'):
    for ax, az, bx, bz, h in np.load(f'{WORK}/sight.npy'): f = np.linspace(0, 1, max(2, int(np.hypot(bx - ax, bz - az) * 2))); stand(ax + (bx - ax) * f, az + (bz - az) * f, h)
bridge = np.where(road & (deck >= ground + 3), deck, -999.0)                       # hides what is below it, not what is on it
close = maximum_filter(top - ground, size=5)                                       # height of things within 2 m

# ---- places to stand
cand = []
for s in range(0, n, 10):
    if via[s]: continue
    for side in (-1, 1):
        for off in (2.4, 4.5, 7.5, 12):
            p = xy[s] + right[s] * side * (half[s] + off); j, k = cells(p[0], p[1])
            if road[j, k]: continue
            for up in (1.5, 3.2, 6.5):
                if close[j, k] > max(0.9, up - 1.6): continue
                cand.append((p[0], ground[j, k] + up, p[1], up))
        # where the trees stand up to the road: a post on the verge
        p = xy[s] + right[s] * side * (half[s] + 0.75)
        for up in (1.4, 2.7, 4.2): cand.append((p[0], y[s] - bank[s] * side * (half[s] + 0.75) + up, p[1], up))
mid = xy[via]
for gx in range(int(mid[:, 0].min()) - 130, int(mid[:, 0].max()) + 130, 9):
    for gz in range(int(mid[:, 1].min()) - 130, int(mid[:, 1].max()) + 130, 9):
        j, k = cells(gx, gz)
        if np.min(np.hypot(mid[:, 0] - gx, mid[:, 1] - gz)) < 14: continue
        for up in (2.5, 9, 18):
            if close[j, k] <= max(0.9, up - 2.5): cand.append((gx, ground[j, k] + up, gz, up))
cand = np.array(cand); print(len(cand), 'places')

# ---- who sees what
S = np.arange(0, n, STEP); m = len(S); car = np.stack([xy[S, 0], y[S] + 0.75, xy[S, 1]], 1); face = tan[S]
Q = np.zeros((len(cand), m), np.float32)
frac = np.linspace(0.015, 0.985, 150)
for c0 in range(0, len(cand), 200):
    C = cand[c0:c0 + 200, None, :3]; D = car[None] - C; dist = np.linalg.norm(D, axis=2)
    I, J = np.nonzero((dist < REACH) & (dist > 4))
    P = C[I, 0][:, None] + D[I, J][:, None] * frac[None, :, None]
    j, k = cells(P[..., 0], P[..., 2]); over = P[..., 1]
    clear = (over > top[j, k] + 0.15) & ~((over < bridge[j, k] + 0.1) & (over > bridge[j, k] - 3))
    seen = clear.mean(1) > 0.993
    dd = dist[I, J]; front = -(D[I, J][:, 0] * face[J, 0] + D[I, J][:, 2] * face[J, 1]) / dd       # 1: it comes straight at us
    steep = np.abs(D[I, J][:, 1]) / dd
    good = np.interp(dd, [4, 9, 60, 130, REACH], [0.75, 1.0, 1.0, 0.62, 0.3]) * (0.86 + 0.14 * front) * np.where(steep > 0.5, 0.7, 1)
    Q[c0 + I, J] = np.where(seen, good, -1.6)
    far = np.ones((len(C), m), bool); far[I, J] = False; Q[c0:c0 + 200][far] = -1.6
Q[:] = np.where(Q > 0, Q - 0.012 * (cand[:, 3:4] > 5) + 0.05 * (cand[:, 3:4] < 2), Q)
# the bridge is worth a wide shot from the slopes
near = np.array([np.min(np.hypot(mid[:, 0] - c[0], mid[:, 1] - c[2])) for c in cand])
Q[:, via[S]] += np.where(Q[:, via[S]] > 0, 0.55 * ((near > 30) & (near < 150))[:, None], 0)
blind = S[Q.max(0) < 0]; print('seen from nowhere:', blind.tolist())

# ---- the best row of cameras, one lap from FIRST on
start = FIRST // STEP; roll = (start + np.arange(m)) % m; Q = Q[:, roll]
PRE = np.concatenate([np.zeros((len(cand), 1)), np.cumsum(Q, 1)], 1)
CUT, LMIN, LMAX = 11, 15, 72
best = np.full(m + 1, -1e9); best[0] = 0; back = [None] * (m + 1)
for e in range(LMIN, m + 1):
    a = np.arange(max(0, e - LMAX), e - LMIN + 1); use = np.nonzero(Q[:, e - 1] > 0)[0]
    if not len(use): continue
    v = best[a][None] + PRE[use, e][:, None] - PRE[use][:, a]; k = np.unravel_index(np.argmax(v), v.shape)
    best[e] = v[k] - CUT; back[e] = (use[k[0]], a[k[1]])
end = m
while back[end] is None: end -= 1
row = []
while end > 0: c, a = back[end]; row.append((c, a, end)); end = a
row.reverse(); total = sum((Q[c, a:b] > 0).sum() for c, a, b in row) / m
print(len(row), 'cameras, car in sight %.1f %% of the lap' % (100 * total))
out = ['// Places of the television cameras, made by tools/course/trackside.py: world metres, and the part of the lap each films.', 'export const TRACKSIDE = [']
for i, (c, a, b) in enumerate(row):
    f, g = int(S[roll[a]]), int(S[roll[b % m]]) if b < m else int(S[roll[0]])
    q = cand[c]; print(f'{f:5d}-{g:5d}  up {q[3]:4.1f}  seen {(Q[c, a:b] > 0).mean():.2f}  nearest {np.min(np.linalg.norm(car[roll[a:b]] - q[:3], axis=1)):.0f} m')
    out.append(f'  {{ x: {q[0]:.1f}, y: {q[1]:.1f}, z: {q[2]:.1f}, from: {f}, to: {g} }},')
open(f'{ROOT}/web/js/race/trackside.js', 'w').write('\n'.join(out + ['];', '']))
