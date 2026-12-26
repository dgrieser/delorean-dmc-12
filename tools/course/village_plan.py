"""Where houses and walls stand: the real buildings of Bad Oberdorf (LoD2 city model, see fetch.py),
moved or dropped where the race road needs room, and the retaining walls the road asks for.

World coordinates: x east, y up (metres above sea level minus 820), z south.
"""
import json, os, pickle, sys
import xml.etree.ElementTree as ET
import numpy as np
from scipy.ndimage import gaussian_filter, gaussian_filter1d, map_coordinates
from scipy.spatial import cKDTree
from shapely.affinity import translate
from shapely.geometry import Point, Polygon
from shapely.ops import unary_union
from shapely.strtree import STRtree

NS = {'g': 'http://www.opengis.net/gml', 'b': 'http://www.opengis.net/citygml/building/1.0', 'n': 'http://www.opengis.net/citygml/generics/1.0'}
VERGE = 1.2                                      # level strip beside the asphalt (terrain.py)
CLEAR = 1.3                                      # nothing solid nearer to the asphalt than this
VIEW = 1250                                      # houses further from the road than this are left out


class Course:
    def __init__(self, work):
        L = np.load(f'{work}/line.npz')
        self.line, self.y, self.bank, self.half = L['line'] - 1500, L['y'] - 820, L['bank'], L['half']
        self.zone, self.kappa, self.n = L['zone'], L['kappa'], len(L['y'])
        t = np.roll(self.line, -1, 0) - np.roll(self.line, 1, 0)
        self.t = t / np.hypot(*t.T)[:, None]
        self.right = np.c_[-self.t[:, 1], self.t[:, 0]]
        self.tree = cKDTree(self.line)
        self.H = np.load(f'{work}/height.npy').astype(np.float64) - 820
        self.S = gaussian_filter(self.H, 0.8)

    def natural(self, x, z):
        return map_coordinates(self.S, [np.asarray(z) + 1500, np.asarray(x) + 1500], order=1, mode='nearest')

    def ground(self, x, z):
        """The terrain once the road has been dug in or banked up (same rule as terrain.py)."""
        x, z = np.atleast_1d(np.asarray(x, float)), np.atleast_1d(np.asarray(z, float))
        g = self.natural(x, z)
        d, i = self.tree.query(np.c_[x, z])
        side = ((np.c_[x, z] - self.line[i]) * self.right[i]).sum(1)
        edge = self.half[i] + VERGE
        road = self.y[i] - self.bank[i] * np.clip(side, -edge, edge) - 0.06
        away = np.clip(d - edge, 0, None)
        low = np.where(self.zone[i] == 1, -1e9, road - away * 0.62)
        return np.where(d < 60, np.clip(g, low, road + away * 1.0), g)

    def place(self, s, lateral, up=0.0):
        """Point(s) at metre s, `lateral` to the right, `up` above the road surface."""
        s, lateral = np.asarray(s, float), np.asarray(lateral, float)
        i = np.floor(s).astype(int); f = s - i
        a, b = i % self.n, (i + 1) % self.n
        mix = lambda v: v[a] + (v[b] - v[a]) * (f[..., None] if v.ndim > 1 else f)
        p, r = mix(self.line), mix(self.right)
        r = r / np.linalg.norm(r, axis=-1, keepdims=True)
        q = p + r * lateral[..., None]
        return np.stack([q[..., 0], mix(self.y) - mix(self.bank) * lateral + up, q[..., 1]], -1)


def parse(files):
    out = []
    for f in files:
        for _, el in ET.iterparse(f):
            if el.tag != '{%s}Building' % NS['b']:
                continue
            r = {'id': el.get('{%s}id' % NS['g']), 'roof': int(el.findtext('b:roofType', '9999', NS) or 9999), 'use': el.findtext('b:function', '', NS)}
            for a in el.findall('n:stringAttribute', NS):
                k = {'HoeheDach': 'top', 'HoeheGrund': 'base', 'NiedrigsteTraufeDesGebaeudes': 'eave'}.get(a.get('name'))
                if k:
                    r[k] = float(a.findtext('n:value', '0', NS)) - 820
            for kind, key in (('WallSurface', 'walls'), ('RoofSurface', 'roofs'), ('GroundSurface', 'floor')):
                r[key] = []
                for w in el.iter('{%s}%s' % (NS['b'], kind)):
                    for p in w.iter('{%s}Polygon' % NS['g']):
                        q = np.array(p.find('.//g:posList', NS).text.split(), float).reshape(-1, 3)[:-1]
                        r[key].append(np.c_[q[:, 0] - 603000 - 1500, q[:, 2] - 820, 5264000 - q[:, 1] - 1500])
            out.append(r)
            el.clear()
    return out


def clearance(c, P):
    """How far a footprint reaches into the strip kept free beside the asphalt, and which way is out."""
    q = np.vstack([np.c_[P.exterior.segmentize(0.5).xy]])
    d, i = c.tree.query(q)
    k = int(np.argmin(d - c.half[i]))
    away = q[k] - c.line[i[k]]
    return c.half[i[k]] + CLEAR - d[k], away / max(np.hypot(*away), 1e-6), int(i[k])


def houses(dl, work, c):
    cache = f'{work}/lod2.pkl'
    if not os.path.exists(cache):
        pickle.dump(parse(sorted(f'{dl}/{f}' for f in os.listdir(dl) if f.startswith('lod2_') and f.endswith('.gml'))), open(cache, 'wb'))
    out = []
    for h in pickle.load(open(cache, 'rb')):
        if not h['roofs'] or not h['floor'] or h['top'] - h['base'] < 1.7:
            continue
        P = unary_union([Polygon(f[:, [0, 2]]).buffer(0.01) for f in h['floor']])
        if P.geom_type != 'Polygon':
            P = max(P.geoms, key=lambda g: g.area)
        h['P'] = Polygon(P.exterior)
        d, i = c.tree.query([P.centroid.x, P.centroid.y])
        h['d'], h['s'] = d, int(i)
        if d < VIEW and h['P'].area > 7:
            out.append(h)
    # room for the road: move a house up to 4 m out of the way, drop what would need more
    keep = []
    for h in out:
        if h['d'] < 60:
            moved = np.zeros(2)
            for _ in range(12):
                need, away, _i = clearance(c, h['P'])
                if need <= 0:
                    break
                moved += away * (need + 0.05)
                h['P'] = translate(h['P'], *(away * (need + 0.05)))
            need, _, h['s'] = clearance(c, h['P'])
            if need > 0 or np.hypot(*moved) > 4:
                print('dropped', h['id'][-7:], 's', h['s'], 'area %.0f' % h['P'].area)
                continue
            if moved.any():
                print('moved', h['id'][-7:], 's', h['s'], '%.1f m' % np.hypot(*moved))
                for part in h['roofs'] + h['walls'] + h['floor']:
                    part[:, [0, 2]] += moved
        keep.append(h)
    # a moved house may now stand in its neighbour's shed
    tree, gone = STRtree([h['P'] for h in keep]), set()
    for i, h in enumerate(keep):
        for j in tree.query(h['P']):
            if j > i and i not in gone and j not in gone and h['P'].intersection(keep[j]['P']).area > 0.3 * min(h['P'].area, keep[j]['P'].area):
                gone.add(i if h['P'].area < keep[j]['P'].area else int(j))
    keep = [h for i, h in enumerate(keep) if i not in gone]
    for h in keep:
        e = np.c_[h['P'].exterior.segmentize(1.0).xy]
        h['foot'] = float(c.ground(e[:, 0], e[:, 1]).min())
        h['dist'] = float((c.tree.query(e)[0]).min())
    print(len(keep), 'houses,', sum(h['dist'] < 45 for h in keep), 'within 45 m of the road')
    return keep


def save_houses(work, H):
    pts = [np.c_[h['P'].exterior.xy][:-1] for h in H]
    np.savez(f'{work}/houses.npz', points=np.vstack(pts).astype(np.float32), start=np.cumsum([0] + [len(p) for p in pts]).astype(np.int32),
             base=np.array([h['base'] for h in H], np.float32), foot=np.array([h['foot'] for h in H], np.float32),
             eave=np.array([h['eave'] for h in H], np.float32), ridge=np.array([h['top'] for h in H], np.float32),
             id=np.array([h['id'] for h in H]))


# Retaining walls. `cut`: holds the hillside back, face towards the road. `fill`: carries the road, face
# towards the valley, top level with the verge. One row per metre.
def runs(mask, shortest, join):
    i = np.flatnonzero(np.diff(np.r_[0, mask.astype(int), 0]))
    out = []
    for a, b in zip(i[::2], i[1::2]):
        if out and a - out[-1][1] <= join:
            out[-1][1] = b
        else:
            out.append([a, b])
    return [(int(a), int(b)) for a, b in out if b - a >= shortest]


def retaining(c, ground):
    """`ground`: the finished terrain (village.Ground)."""
    rows, wid = [], 0
    s = np.arange(c.n)
    for side in (-1, 1):
        edge = c.half + VERGE
        q = lambda o: (c.line + c.right * (side * (edge + o))[:, None]).T
        road = c.y - c.bank * side * edge
        for kind in ('cut', 'fill'):
            if kind == 'cut':
                # as high as the hillside was a little behind the face, but no higher than a mason would go
                h = np.maximum(c.natural(*q(0.6)), c.natural(*q(1.5)) - 0.35) - road
                # the wall holds something back: it ends where the finished land behind it stays low
                h = np.minimum(h, gaussian_filter1d(np.max([ground(*q(o)) for o in (0.9, 1.4, 1.9, 2.4)], axis=0) - road, 1.5) + 0.12)
                m = h > np.where(c.zone == 2, 1.9, 1.7)
                m &= (c.zone != 2) | (np.sin(s * 2 * np.pi / 176 + side) > -0.15)          # long cuttings: rock and wall take turns
            else:
                h = road - np.minimum(ground(*q(0.9)), ground(*q(1.6)) + 0.4)
                m = (h > 0.9) & (road - ground(*q(2.4)) > 2.0)
            m &= (c.zone != 1) & (c.zone != 3)
            for a, b in runs(m, 14, 7):
                k = np.arange(a, b)
                top = gaussian_filter1d(np.clip(h[k], 0.7, 4.4), 4)
                ramp = np.clip((np.minimum(k - a, b - 1 - k) + .5) / min(16, (b - a) / 3), 0, 1)
                if kind == 'cut':
                    top = -0.15 + (top + 0.15) * ramp       # both ends run down into the ground
                    rows += [(wid, x, side, edge[x] + 0.05, 0, road[x] - 0.6, road[x] + t) for x, t in zip(k, top)]
                else:
                    foot = np.minimum(ground(*q(0.5)), ground(*q(1.5)))[k]
                    rows += [(wid, x, side, edge[x] + 0.05, 1, min(f - 0.8, road[x] - 0.8), road[x] - 0.03) for x, f in zip(k, foot)]
                wid += 1
    rows = np.array(rows, np.float64)
    print(wid, 'retaining walls,', len(rows), 'm, of them', int((rows[:, 4] == 0).sum()), 'm above the road')
    return rows


def save_walls(work, W):
    np.savez(f'{work}/walls.npz', wall=W[:, 0].astype(np.int32), s=W[:, 1].astype(np.int32), side=W[:, 2].astype(np.int32), lateral=W[:, 3].astype(np.float32),
             kind=W[:, 4].astype(np.int32), foot=W[:, 5].astype(np.float32), top=W[:, 6].astype(np.float32))
    for w in np.unique(W[:, 0]):
        r = W[W[:, 0] == w]
        print('wall %d %s side %d s %d-%d height %.1f..%.1f' % (w, ('cut', 'fill')[int(r[0, 4])], r[0, 2], r[0, 1], r[-1, 1], (r[:, 6] - r[:, 5]).min(), (r[:, 6] - r[:, 5]).max()))
