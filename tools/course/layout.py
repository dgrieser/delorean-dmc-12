"""Lay the race course out on the real terrain of Bad Hindelang (see fetch.py).

    python -I tools/course/layout.py <download dir> <work dir>

The climb is the real Jochstrasse (traced from the photo and the 1 m terrain model), the village
part runs on real streets of Bad Oberdorf. A viaduct over the gorge and the forest road down the
east flank are made up to close the loop; the route search keeps them within a road builder's
gradient and close to the ground. Writes <work dir>/line.npz, preview pictures
and web/assets/course/line.{json,bin}, one record per metre of the lap.

Grid: x = metres east of 603000, y = metres south of 5264000. World: x east, z south, y up.
"""
import heapq, json, os, sys
import numpy as np, osqp, tifffile
from PIL import Image, ImageDraw
from scipy.interpolate import splev, splprep
from scipy import sparse
from scipy.ndimage import distance_transform_edt, gaussian_filter, gaussian_filter1d, map_coordinates
from skimage.graph import route_through_array

DL, WORK = sys.argv[1], sys.argv[2]
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
ORIGIN = (1500, 1500, 820)                       # grid x, grid y and metres above sea level of the world's zero point
EAST, NORTH = (603, 604, 605), (5261, 5262, 5263)

# lower Jochstrasse and hairpins, in driving direction
CLIMB = [(1112, 1497), (1127, 1512), (1132, 1530), (1130, 1560), (1140, 1583), (1160, 1597), (1200, 1610), (1240, 1617), (1290, 1633),
         (1320, 1636), (1345, 1645), (1372, 1649), (1398, 1648), (1412, 1660), (1422, 1683), (1440, 1697), (1480, 1697), (1520, 1688),
         (1545, 1670), (1575, 1645), (1600, 1633), (1650, 1634), (1680, 1632), (1705, 1617), (1722, 1590), (1712, 1572), (1697, 1573),
         (1685, 1590), (1675, 1612), (1660, 1621), (1640, 1612), (1610, 1606), (1565, 1601), (1540, 1613), (1510, 1632), (1493, 1627),
         (1486, 1600), (1490, 1575), (1510, 1567), (1535, 1557), (1550, 1540), (1551, 1510), (1538, 1492), (1500, 1470), (1460, 1445),
         (1440, 1420), (1420, 1413), (1395, 1412), (1378, 1390), (1370, 1350), (1345, 1330), (1305, 1315), (1270, 1285), (1235, 1250),
         (1215, 1237), (1180, 1245), (1150, 1230), (1137, 1200), (1145, 1175), (1165, 1167), (1190, 1180), (1205, 1195), (1250, 1203),
         (1310, 1225), (1370, 1255), (1400, 1250), (1425, 1228), (1455, 1220), (1480, 1235), (1505, 1265), (1530, 1273), (1547, 1255),
         (1543, 1235), (1520, 1220), (1490, 1190), (1440, 1175), (1400, 1165), (1370, 1140), (1340, 1120), (1325, 1085), (1305, 1048),
         (1265, 1042), (1230, 1020), (1195, 1000), (1187, 970), (1205, 955), (1230, 960), (1245, 990), (1280, 1013), (1325, 1013),
         (1350, 1040), (1380, 1070), (1430, 1075), (1480, 1098), (1499, 1080), (1495, 1050), (1470, 1045), (1420, 1040), (1390, 1015),
         (1376, 990), (1385, 970), (1405, 965), (1425, 985), (1450, 1010), (1490, 1017), (1530, 1013), (1580, 1030), (1620, 1065),
         (1640, 1100), (1650, 1140), (1680, 1180), (1720, 1215), (1752, 1222)]
VIADUCT = [(1752, 1222), (1800, 1224), (1850, 1222), (1900, 1224), (1945, 1238), (1985, 1270), (2008, 1310), (2013, 1345)]
LAND, LAND_DIR = (2013, 1345), (0.0, 1.0)
MEET, MEET_DIR = (1640, 1792), (-1.0, -0.1)
VILLAGE = [(1612, 1786), (1596, 1774), (1575, 1770), (1558, 1777), (1550, 1800), (1540, 1830), (1522, 1860), (1515, 1888), (1500, 1905), (1470, 1920),
           (1445, 1940), (1425, 1970), (1410, 1988), (1390, 1992), (1355, 1988), (1342, 1970), (1335, 1952), (1310, 1947), (1280, 1941),
           (1271, 1922), (1272, 1870), (1270, 1830), (1255, 1800), (1235, 1770), (1215, 1748), (1180, 1725), (1140, 1705), (1115, 1680),
           (1092, 1650), (1083, 1625), (1083, 1590), (1087, 1560), (1090, 1525), (1098, 1504)]
GRADE = 0.088                                    # steepest gradient of the new road


def load():
    H = np.zeros((3000, 3000), np.float32)
    P = np.zeros((3000, 3000, 3), np.uint8)
    for i, e in enumerate(EAST):
        for j, n in enumerate(NORTH):
            r, c = (2 - j) * 1000, i * 1000
            H[r:r + 1000, c:c + 1000] = tifffile.imread(f'{DL}/dgm1_{e}_{n}.tif')[:1000, :1000]
            P[r:r + 1000, c:c + 1000] = np.asarray(Image.open(f'{DL}/photo_{e}_{n}.jpg').convert('RGB').resize((1000, 1000), Image.BOX))
    return H, P


def snap(points, cost, jitter=7):
    """Follow the real road: move each waypoint to the cheapest cell nearby, join them by cheapest paths."""
    fixed = []
    for x, y in points:
        w = cost[y - jitter:y + jitter + 1, x - jitter:x + jitter + 1]
        yy, xx = np.mgrid[-jitter:jitter + 1, -jitter:jitter + 1]
        k = np.unravel_index(np.argmin(w + 0.02 * np.hypot(xx, yy)), w.shape)
        fixed.append((x - jitter + k[1], y - jitter + k[0]))
    path = []
    for (x0, y0), (x1, y1) in zip(fixed, fixed[1:]):
        bx, by = max(0, min(x0, x1) - 25), max(0, min(y0, y1) - 25)
        w = cost[by:max(y0, y1) + 26, bx:max(x0, x1) + 26]
        p, _ = route_through_array(w, (y0 - by, x0 - bx), (y1 - by, x1 - bx), fully_connected=True, geometric=True)
        path += [(x + bx, y + by) for y, x in p[:-1]]
    return path + [fixed[-1]]


def descend(S, keep_out):
    """Way down on the smoothed terrain S from the viaduct to the village. The state is cell, heading and the
    height of the road itself, which may leave the ground by a cutting or an embankment that costs money."""
    CELL, DIRS, STEP, LAYER = 7.5, 24, 15.0, 1.5
    ang = np.arange(DIRS) * 2 * np.pi / DIRS
    head = lambda d: int(round(np.arctan2(d[1], d[0]) / (2 * np.pi) * DIRS)) % DIRS
    gy, gx = np.gradient(S)
    hv = lambda x, y: float(S[int(y), int(x)])
    key = lambda x, y, a, h: (int(x // CELL), int(y // CELL), a, int(h // LAYER))
    gx1, gy1, ga, gh = *MEET, head(MEET_DIR), hv(*MEET)
    est = lambda x, y, h: 1.15 * max(np.hypot(x - gx1, y - gy1), (h - gh) / GRADE)
    start = (*map(float, LAND), head(LAND_DIR), hv(*LAND))
    heap, back, tie = [(est(start[0], start[1], start[3]), 0, 0.0, start, None)], {}, 0
    moves = [(np.cos(ang + t / 2 * 2 * np.pi / DIRS) * STEP, np.sin(ang + t / 2 * 2 * np.pi / DIRS) * STEP, t) for t in (-4, -3, -2, -1, 0, 1, 2, 3, 4)]
    while heap:
        _, _, g, (x, y, a, h), parent = heapq.heappop(heap)
        k = key(x, y, a, h)
        if k in back:
            continue
        back[k] = (parent, (x, y))
        if np.hypot(x - gx1, y - gy1) < 14 and abs((a - ga + DIRS // 2) % DIRS - DIRS // 2) <= 2 and abs(h - gh) < 2.5:
            out = [MEET]
            while k:
                k, p = back[k]
                out.append(p)
            return out[::-1]
        for mx, my, turn in moves:                           # tightest: 60 degrees on 15 m, a 14 m radius
            nx, ny, b = x + mx[a], y + my[a], (a + turn) % DIRS
            i, j = int(ny), int(nx)
            if not (1600 < nx < 2330 and 1240 < ny < 2300) or keep_out[i, j]:
                continue
            side = abs(-my[a] * gx[i, j] + mx[a] * gy[i, j]) / STEP
            for grade in (GRADE, GRADE * 0.5, 0.0):
                m = h - grade * STEP
                dig = m - S[i, j]
                if abs(dig) > 6.5 or key(nx, ny, b, m) in back:
                    continue
                c = g + STEP * (1 + 0.6 * side + 0.05 * dig * dig + 0.04 * turn * turn)
                tie += 1
                heapq.heappush(heap, (c + est(nx, ny, m), tie, c, (nx, ny, b, m), k))
    raise SystemExit('no way down within the gradient')


def resample(p, step=1.0, closed=True):
    q = np.vstack([p, p[:1]]) if closed else p
    s = np.r_[0, np.cumsum(np.hypot(*np.diff(q, axis=0).T))]
    n = int(round(s[-1] / step))
    t = np.linspace(0, s[-1], n, endpoint=not closed)
    return np.c_[np.interp(t, s, q[:, 0]), np.interp(t, s, q[:, 1])]


def curvature(p):
    d1 = (np.roll(p, -1, 0) - np.roll(p, 1, 0)) / 2
    d2 = np.roll(p, -1, 0) - 2 * p + np.roll(p, 1, 0)
    return (d1[:, 0] * d2[:, 1] - d1[:, 1] * d2[:, 0]) / np.maximum(1e-6, np.hypot(*d1.T) ** 3)


def main():
    H, P = load()
    np.save(f'{WORK}/height.npy', H)
    rgb = P.astype(np.float32) / 255
    sat = rgb.max(2) - rgb.min(2)
    gy, gx = np.gradient(gaussian_filter(H, 1.2))
    slope = np.hypot(gx, gy)
    dark = np.clip(0.42 - rgb.mean(2), 0, 1)
    cost = 0.08 + gaussian_filter(2.2 * np.clip(sat - 0.05, 0, 0.3) + 1.6 * np.clip(slope - 0.10, 0, 0.6) + 1.2 * dark, 1.5)
    # on the hillside the road is a smooth shelf in the terrain model, visible even below the trees: keep to its middle
    shelf = distance_transform_edt(gaussian_filter(np.hypot(*np.gradient(H)), 0.7) < 0.17)
    ledge = 0.05 + 1.5 * np.clip(slope - 0.10, 0, 0.6) + 0.5 * np.clip(1 - shelf / 3.6, 0, 1) ** 2 + 0.3 * np.clip(shelf - 5, 0, 4)
    climb, village = snap(CLIMB, ledge), snap(VILLAGE, cost)

    keep_out = np.zeros(H.shape, bool)                      # the climb and its slopes
    for x, y in climb[::4]:
        keep_out[max(0, y - 22):y + 23, max(0, x - 22):x + 23] = True
    S = gaussian_filter(H, 5)
    down = descend(S, keep_out)

    parts = [('climb', climb), ('viaduct', VIADUCT[1:-1]), ('forest', down), ('village', village)]
    pts, tag = [], []
    for name, part in parts:
        q = resample(np.array(part, float), 4.0, closed=False) if len(part) > 8 else np.array(part, float)
        pts.append(q); tag += [name] * len(q)
    p = np.vstack(pts)
    # smoothing spline: 0.7 m of freedom on the traced road, more where the line is ours
    weight = np.array([{'climb': 1 / 0.8, 'viaduct': 1 / 3.0, 'forest': 1 / 4.0, 'village': 1 / 0.9}[t] for t in tag])
    tck, u = splprep(np.vstack([p, p[:1]]).T, w=np.r_[weight, weight[0]], s=len(p) * 1.0, per=True, k=3)
    fine = np.array(splev(np.linspace(0, 1, 30000, endpoint=False), tck)).T
    line = resample(fine, 1.0)
    # no bend tighter than about 11 m: relax only where needed
    for _ in range(400):
        k = np.abs(curvature(line))
        if k.max() < 1 / 11.0:
            break
        m = gaussian_filter1d((k > 1 / 11.5).astype(float), 5, mode='wrap')[:, None]
        soft = gaussian_filter1d(line, 4, axis=0, mode='wrap')
        line = resample(line + np.clip(m * 3, 0, 1) * (soft - line), 1.0)
    n = len(line)
    ground = map_coordinates(H, [line[:, 1], line[:, 0]], order=1)
    near = lambda q: int(np.argmin(np.hypot(*(line - np.array(q, float)).T)))
    a, b = near(VIADUCT[0]), near(LAND)

    # height profile: as close to the ground as a stiff beam with limited gradient can be
    f1 = near(MEET)
    traced = np.ones(n, bool); traced[a:f1] = False
    keep = np.where(traced, 1.0, 0.02); keep[a:b] = 0
    steep = np.full(n, 0.118); steep[a:b] = 0.088
    # canopy and passing walls leave spikes in the terrain model: distrust ground that leaves the line's own trend
    trend = gaussian_filter1d(ground, 25, mode='wrap')
    keep[traced & (np.abs(ground - trend) > 1.6)] = 0
    I = sparse.identity(n, format='csc')
    D1 = sparse.csc_matrix((np.ones(n), (np.arange(n), (np.arange(n) + 1) % n)), (n, n)) - I
    D2 = D1.T @ D1
    solver = osqp.OSQP()
    solver.setup(sparse.triu(sparse.diags(keep) + 1500 * (D2.T @ D2), format='csc'), -keep * (ground - 900), D1, -steep, steep,
                 verbose=False, eps_abs=1e-5, eps_rel=1e-6, max_iter=40000, polishing=True)
    y = solver.solve().x + 900

    kap = gaussian_filter1d(curvature(line), 5, mode='wrap')
    bank = np.clip(kap * 2.2, -0.065, 0.065)                # crossfall towards the inside, at most 6.5 %
    zone = np.zeros(n, np.uint8)                            # 0 open mountain road, 1 viaduct, 2 forest road, 3 village
    zone[a:b] = 1; zone[b:f1] = 2; zone[f1:] = 3
    half = np.where(zone == 3, 3.25, 3.7).astype(float)
    half = gaussian_filter1d(half + np.clip((np.abs(kap) - 1 / 40) * 22, 0, 0.9), 12, mode='wrap')     # wider in tight bends
    # the lap starts on the straight after the village
    start = near((1190, 1607))
    roll = lambda v: np.roll(v, -start, axis=0)
    line, y, ground, kap, bank, zone, half = map(roll, (line, y, ground, kap, bank, zone, half))
    np.savez(f'{WORK}/line.npz', line=line, y=y, ground=ground, kappa=kap, bank=bank, zone=zone, half=half)

    g = np.roll(y, -1) - y
    print(f'length {n} m, height {y.min():.0f}-{y.max():.0f} m, climb {np.clip(g, 0, None).sum():.0f} m, '
          f'gradient {g.min() * 100:.1f}..{g.max() * 100:.1f} %, tightest radius {1 / np.abs(kap).max():.1f} m')
    for i, t in enumerate(('open', 'viaduct', 'forest', 'village')):
        m = zone == i
        print(f'  {t:8s} {m.sum():5d} m  gradient {g[m].min() * 100:6.1f}..{g[m].max() * 100:5.1f} %  cut/fill {(y - ground)[m].min():6.1f}..{(y - ground)[m].max():5.1f} m')

    out = f'{ROOT}/web/assets/course'
    os.makedirs(out, exist_ok=True)
    rec = np.c_[line[:, 0] - ORIGIN[0], y - ORIGIN[2], line[:, 1] - ORIGIN[1], kap, bank, half, zone].astype('<f4')
    rec.tofile(f'{out}/line.bin')
    json.dump({'length': n, 'fields': ['x', 'y', 'z', 'kappa', 'bank', 'half', 'zone'], 'origin': ORIGIN,
               'zones': ['mountain', 'viaduct', 'forest', 'village'],
               'credit': 'Terrain, aerial photos and buildings: Bayerische Vermessungsverwaltung, www.geodaten.bayern.de, CC BY 4.0 (edited)'},
              open(f'{out}/line.json', 'w'), indent=1)

    x0, y0, x1, y1, z = 1000, 900, 2300, 2150, 1.35
    im = Image.fromarray(P[y0:y1, x0:x1]).resize((int((x1 - x0) * z), int((y1 - y0) * z)), Image.LANCZOS)
    d = ImageDraw.Draw(im)
    colour = [(255, 220, 0), (0, 220, 255), (90, 255, 90), (255, 90, 200)]
    for i in range(n):
        q, r = (line[i] - (x0, y0)) * z, (line[(i + 1) % n] - (x0, y0)) * z
        d.line([*q, *r], fill=colour[zone[i]], width=2)
        if i % 250 == 0:
            d.ellipse([*(q - 4), *(q + 4)], fill=(255, 0, 0)); d.text((q[0] + 5, q[1] - 5), f'{i}:{y[i]:.0f}', fill=(255, 255, 255))
    im.save(f'{WORK}/plan.png')
    pr = Image.new('RGB', (1700, 420), 'white'); d = ImageDraw.Draw(pr)
    px = lambda i, v: (i / n * 1700, 410 - (v - 800) * 1.55)
    for i in range(0, n - 2, 2):
        d.line([px(i, ground[i]), px(i + 2, ground[i + 2])], fill=(150, 110, 70)); d.line([px(i, y[i]), px(i + 2, y[i + 2])], fill=tuple(int(c * 0.7) for c in colour[zone[i]]), width=2)
    pr.save(f'{WORK}/profile.png')


main()
