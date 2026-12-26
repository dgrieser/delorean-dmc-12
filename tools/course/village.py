"""Build the village, the viaduct and the walls of the race course.

    python -I tools/course/village.py <download dir> <work dir> <layer dir> [plan|mesh|textures ...]

Needs line.npz and height.npy (layout.py), bare.npy (terrain.py ground), the city model (fetch.py lod2), the
surfaces of village_tex.py and the pictures of village_props.py, both in <layer dir>; `mesh` also needs yards.npy (terrain.py maps, which
in turn needs houses.npz: run `plan` first, then terrain.py walls). Writes houses.npz and walls.npz to the work
dir, and village.bin.gz, solids.json and the texture sheets to web/assets/course/village.
"""
import gzip, json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from PIL import Image, ImageDraw, ImageFont
from multiprocessing import Pool as Pool_
from embreex import rtcore_scene
from embreex.mesh_construction import TriangleMesh
from shapely.geometry import Point
from shapely.strtree import STRtree
import village_plan as plan
import village_kit as K
import village_house as VH
import village_things as things
from village_mesh import *

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OUT = f'{ROOT}/web/assets/course/village'
SUN = np.array([-0.7006, 0.5878, 0.4045]); SUN /= np.linalg.norm(SUN)
NEAR, MID = 34, 230                              # houses nearer to the road than this get level 0 / level 1
Q = 500                                          # steps per metre in the file


class Ground:
    """The finished terrain, as the game sees it."""
    def __init__(self, bare=None):
        g = json.load(open(f'{ROOT}/web/assets/course/ground.json'))
        self.g, self.h = g, np.fromfile(f'{ROOT}/web/assets/course/ground.bin', '<u2')[:g['nx'] * g['nz']].reshape(g['nz'], g['nx']) / 100 + g['base']
        if bare: self.h = np.load(bare).astype(float)

    def __call__(self, x, z):
        g = self.g; x, z = np.broadcast_arrays(np.atleast_1d(np.asarray(x, float)), np.atleast_1d(np.asarray(z, float)))
        u, v = np.clip((x - g['x0']) / g['step'], 0, g['nx'] - 1.001), np.clip((z - g['z0']) / g['step'], 0, g['nz'] - 1.001)
        i, j = u.astype(int), v.astype(int); a, b = u - i, v - j; H = self.h
        return (H[j, i] * (1 - a) + H[j, i + 1] * a) * (1 - b) + (H[j + 1, i] * (1 - a) + H[j + 1, i + 1] * a) * b


# --- light -------------------------------------------------------------------------------------------
class Rays:
    def __init__(self, tris):
        self.scene = rtcore_scene.EmbreeScene(); TriangleMesh(self.scene, tris.astype(np.float32))

    def hit(self, o, d, far):
        out = np.empty(len(o), bool)
        for i in range(0, len(o), 2_000_000):
            k = slice(i, i + 2_000_000)
            out[k] = self.scene.run(o[k].astype(np.float32), d[k].astype(np.float32), np.full(len(o[k]), far, np.float32), query='OCCLUDED') >= 0
        return out


def hemisphere(n):
    i = np.arange(n) + .5; r = np.sqrt(i / n); a = i * 2.39996323
    return np.c_[r * np.cos(a), r * np.sin(a), np.sqrt(1 - i / n)]


def bake(p, n, rays, land=None, sun=True, count=48, reach=22.0):
    """Share of open sky (with some light thrown back) and of the sun at points p with normals n."""
    if not len(p): return np.zeros(0), np.zeros(0)
    a = np.cross(n, np.where(np.abs(n[:, 1:2]) < .9, [[0., 1, 0]], [[1., 0, 0]])); a /= np.linalg.norm(a, axis=1, keepdims=True); b = np.cross(n, a)
    rng = np.random.default_rng(1); turn = rng.random(len(p)) * 2 * np.pi; ct, st = np.cos(turn)[:, None], np.sin(turn)[:, None]
    a, b = a * ct + b * st, b * ct - a * st
    vis = np.zeros(len(p))
    for d in hemisphere(count):
        w = a * d[0] + b * d[1] + n * d[2]
        h = rays.hit(p, w, reach)
        if land is not None: h |= land.hit(p, w, 1.0)
        vis += ~h
    vis /= count
    s = np.zeros(len(p))
    if sun:
        t = unit(np.cross(SUN, UP)); u = np.cross(SUN, t)
        for x, y in ((0, 0), (.012, 0), (-.012, .004), (0, .012), (.004, -.012)):
            w = np.broadcast_to(unit(SUN + t * x + u * y), p.shape)
            h = rays.hit(p, w, 400.)
            if land is not None: h |= land.hit(p, w, 2500.)
            s += ~h / 5
        s *= np.clip((n @ SUN) * 30 + .5, 0, 1)
    return .2 + .8 * vis, s


def light_mesh(A, rays, land, o=np.zeros(3), sun=True, **k):
    d = A['mid'] - A['p']; l = np.linalg.norm(d, axis=1, keepdims=True)
    p = A['p'] + d / np.maximum(l, 1e-6) * np.minimum(l * .5, .07) + A['nrm'] * .025
    ao, s = bake(p + o, A['nrm'] / np.maximum(np.linalg.norm(A['nrm'], axis=1, keepdims=True), 1e-6), rays, land, sun, **k)
    A['vis'], A['sun'] = ao * A['ao'], s


# --- fittings ----------------------------------------------------------------------------------------
def make_kit(key, lite):
    k = key[0]
    if k == 'win': return K.window(key[1], bool(key[2]), key[3], lite, len(str(key)))
    if k == 'door': return K.door(key[1], lite)
    if k == 'rail': return K.rail(key[1], flowers=key[2], lite=lite)
    if k == 'fence': return K.fence(key[1], lite)
    if k == 'wood': return K.woodpile()
    if k == 'maypole': return K.maypole(lite=lite)
    if hasattr(things, k): return things.build(key, lite)
    return getattr(K, k)()


def kit_light(key, m):
    """Shade of a fitting in its usual surroundings: a wall with a hole, a balcony floor, the ground."""
    o = Mesh(); k = key[0]
    if k == 'win' or k == 'door' and key[1] != 'barn':
        W, H = K.SIZES[key[1]][:2] if k == 'win' else K.DOORS[key[1]]; z = -K.REVEAL
        for x0, x1, y0, y1 in ((-5, -W / 2, -3, 5), (W / 2, 5, -3, 5), (-W / 2, W / 2, H, 5), (-W / 2, W / 2, -3, 0)): o.flat([(x0, y0, 0), (x1, y0, 0), (x1, y1, 0), (x0, y1, 0)], 0, (1, 1, 1))
        for q in (((-W / 2, 0), (W / 2, 0)), ((W / 2, 0), (W / 2, H)), ((W / 2, H), (-W / 2, H)), ((-W / 2, H), (-W / 2, 0))): o.flat([(*q[0], 0), (*q[1], 0), (*q[1], z), (*q[0], z)], 0, (1, 1, 1))
        o.flat([(-W / 2, 0, z - .01), (W / 2, 0, z - .01), (W / 2, H, z - .01), (-W / 2, H, z - .01)], 0, (1, 1, 1))
    elif k in ('door', 'wood', 'inn_sign', 'roses', 'number', 'bicycle', 'bins', 'churns'): o.flat([(-5, -3, -.04), (5, -3, -.04), (5, 6, -.04), (-5, 6, -.04)], 0, (1, 1, 1))
    if k == 'rail': o.flat([(-3, 0, -1.1), (3, 0, -1.1), (3, 0, .05), (-3, 0, .05)], 0, (1, 1, 1))
    elif k not in ('win', 'inn_sign', 'number'): o.flat([(-9, 0, -9), (9, 0, -9), (9, 0, 9), (-9, 0, 9)], 0, (1, 1, 1))
    tr = [q['p'][q['t']] for q in m.parts + o.parts]
    A = m.arrays(); light_mesh(A, Rays(np.concatenate(tr)), None, sun=False, count=96); A['sun'] = np.ones(len(A['p']))
    return A


# --- pictures ----------------------------------------------------------------------------------------
lin = lambda v: np.where(v <= 0.04045, v / 12.92, ((v + 0.055) / 1.055) ** 2.4)
srgb = lambda v: np.where(v <= 0.0031308, v * 12.92, 1.055 * np.clip(v, 1e-9, None) ** (1 / 2.4) - 0.055)


def firewood(S, n=170):
    """Split logs stacked for the winter, their ends towards us: fitted cells with dark gaps, tiles across."""
    from scipy.ndimage import gaussian_filter
    from scipy.spatial import cKDTree
    r = np.random.default_rng(5); m = 3; N = S * m; P = r.random((n, 2)); shift = np.array([(x, y) for x in (-1, 0, 1) for y in (-1, 0, 1)])
    yy, xx = np.mgrid[0:N, 0:N]; q = np.c_[xx.ravel(), yy.ravel()] / N
    for _ in range(4):                                          # even out the cells, but not quite
        _, k = cKDTree((P[None] + shift[:, None]).reshape(-1, 2)).query(q[::7]); k %= n
        c = np.array([q[::7][k == i].mean(0) if (k == i).any() else P[i] for i in range(n)]); near = np.hypot(*(c - P).T) < .06; P = np.where(near[:, None], P + (c - P) * .55, P) % 1
    e = gaussian_filter(r.normal(size=(2, N, N)), (0, 9, 9), mode='wrap'); e /= e.std(); q2 = q + np.c_[e[0].ravel(), e[1].ravel()] * .0022
    d, k = cKDTree((P[None] + shift[:, None]).reshape(-1, 2)).query(q2, k=2); at = (P[None] + shift[:, None]).reshape(-1, 2)[k[:, 0]]
    other = (P[None] + shift[:, None]).reshape(-1, 2)[k[:, 1]]; w = np.einsum('ij,ij->i', (at + other) / 2 - q2, (other - at) / np.linalg.norm(other - at, axis=1, keepdims=True)); k = k[:, 0] % n
    heart = P[k] + r.normal(0, .022, (n, 2))[k]; v = q2 - at + (at - P[k]) * 0; o = r.normal(0, .035, (n, 2))[k]; rad = np.hypot(*(v - o).T); a = np.arctan2(*(v - o).T)
    tone = np.array([(.47, .30, .155), (.40, .25, .13), (.54, .37, .21), (.33, .22, .13), (.42, .32, .22)])[r.integers(5, size=n)] * r.uniform(.75, 1.15, (n, 1))
    c = tone[k] * (1 + .13 * np.sin(rad * 620 + 2 * np.sin(a * 3 + k)))[:, None]                          # growth rings
    split = np.abs(np.sin(a * 1.0 + k * 1.7)) * rad; c *= np.where((split < .0016) & (rad < .055), .35, 1)[:, None]    # a crack from drying
    c *= (.80 + .20 * np.clip(w / .012, 0, 1))[:, None]; bark = (k % 3 > 0) & (w < .0085); c[bark] = c[bark] * .15 + np.array([.085, .06, .04]) * .85
    c *= np.clip((w - .0025) / .0035, .03, 1)[:, None] * r.uniform(.72, 1, n)[k][:, None]
    c = c.reshape(S, m, S, m, 3).mean((1, 3)); g = gaussian_filter(r.normal(size=(S, S)), .7); c *= (1 + .10 * g / g.std())[..., None]
    return Image.fromarray((srgb(np.clip(c, 0, 1)) * 255).astype(np.uint8))


def atlas(layers):
    S = 1024; A = Image.new('RGB', (S, S), (128, 128, 128)); d = ImageDraw.Draw(A)
    w = Image.open(f'{layers}/windows.png').convert('RGB')
    # brighter cloth, darker rooms: daylight falls on the curtains, not on the back wall
    v = np.asarray(w).astype(float) / 255; v = np.clip(v * 1.12, 0, 1) ** 1.12
    A.paste(Image.fromarray((v * 255).astype(np.uint8)).resize((S, 640), Image.LANCZOS), (0, 0))
    A.paste(firewood(320), (0, 640))
    d.rectangle((320, 640, 480, 960), fill=(150, 152, 156))      # solar panel: frame, cells, wires
    for i in range(6):
        for j in range(10):
            x, y = 325 + i * 25.3, 646 + j * 31.0
            d.rectangle((x, y, x + 24, y + 29.6), fill=(14, 20 + (i * 7 + j * 5) % 5, 40 + (i * 5 + j * 3) % 7))
            for k in (8, 16): d.line((x + k, y, x + k, y + 29), fill=(38, 46, 62))
    f = lambda n, s: ImageFont.truetype(f'/usr/share/fonts/truetype/dejavu/{n}.ttf', s)
    d.rectangle((512, 640, 640, 772), fill=(0, 105, 62)); d.ellipse((514, 644, 638, 768), fill=(0, 105, 62)); d.ellipse((521, 651, 631, 761), fill=(244, 208, 26))
    d.text((576, 706), 'H', font=f('DejaVuSans-Bold', 92), fill=(0, 105, 62), anchor='mm')
    d.rectangle((640, 640, 768, 770), fill=(196, 160, 72)); d.rectangle((646, 646, 762, 764), fill=(24, 58, 38))
    # a stag's head on the inn's shield
    c = (232, 206, 130)
    d.polygon([(692, 708), (716, 708), (711, 742), (704, 750), (697, 742)], fill=c); d.polygon([(692, 710), (676, 702), (690, 716)], fill=c); d.polygon([(716, 710), (732, 702), (718, 716)], fill=c)
    for s in (-1, 1):
        d.line([(704 + s * 7, 708), (704 + s * 16, 690), (704 + s * 30, 676), (704 + s * 32, 656)], fill=c, width=4)
        for a, b in (((704 + s * 14, 693), (704 + s * 10, 672)), ((704 + s * 25, 681), (704 + s * 22, 658)), ((704 + s * 30, 674), (704 + s * 44, 664))): d.line([a, b], fill=c, width=3)
    d.ellipse((768, 640, 896, 768), fill=(236, 232, 218)); d.ellipse((772, 644, 892, 764), outline=(30, 30, 34), width=4)
    for i in range(12):
        a = i * np.pi / 6; r0 = 44 if i % 3 else 38
        d.line((832 + np.sin(a) * r0, 704 - np.cos(a) * r0, 832 + np.sin(a) * 54, 704 - np.cos(a) * 54), fill=(30, 30, 34), width=5 if i % 3 == 0 else 3)
    d.line((832, 704, 832 + 30, 704 + 6), fill=(150, 112, 30), width=7); d.line((832, 704, 832 - 26, 704 + 40), fill=(150, 112, 30), width=5)
    d.rectangle((500, 780, 1020, 880), fill=(233, 226, 206))
    d.text((760, 830), 'Gasthof Hirsch', font=f('DejaVuSerif-Bold', 62), fill=(70, 38, 22), anchor='mm')
    d.rectangle((860, 980, 1024, 1024), fill=(255, 255, 255))
    for i in range(24):                                         # house numbers, white on blue enamel
        x, y = 500 + i % 12 * 30, 896 + i // 12 * 32
        d.rectangle((x, y, x + 29, y + 31), fill=(225, 226, 222)); d.rectangle((x + 2, y + 2, x + 27, y + 29), fill=(16, 38, 104)); d.text((x + 15, y + 16), str(i * 2 + 1 + i % 3), font=f('DejaVuSans-Bold', 17), fill=(240, 240, 236), anchor='mm')
    return A


def shoot(m, layers, W, H, px, py, y0=0.0, x0=None):
    """A fitting seen straight on: colour times shade, and coverage. Rays along -z, 2 x 2 per pixel."""
    A = m.arrays(); tri = A['p'][A['t']]; sc = rtcore_scene.EmbreeScene(); TriangleMesh(sc, tri.astype(np.float32))
    ss = 2; X, Y = np.meshgrid((np.arange(px * ss) + .5) / (px * ss) * W - W / 2, y0 + H - (np.arange(py * ss) + .5) / (py * ss) * H)
    o = np.c_[X.ravel(), Y.ravel(), np.full(X.size, 5.)].astype(np.float32); d = np.tile(np.float32([0, 0, -1]), (len(o), 1))
    r = sc.run(o, d, query='INTERSECT')
    col, cov = np.zeros((len(o), 3)), r >= 0; k = r[cov]; T = A['t'][k]; P = A['p'][T]; q = o[cov].astype(float)
    a, b, c = P[:, 0, :2], P[:, 1, :2], P[:, 2, :2]; den = cross2(b - a, c - a); den = np.where(np.abs(den) < 1e-12, 1e-12, den)
    w1 = cross2(q[:, :2] - a, c - a) / den; w2 = cross2(b - a, q[:, :2] - a) / den; w = np.c_[1 - w1 - w2, w1, w2]
    mixv = lambda v: (v[T] * (w[..., None] if v.ndim > 1 else w)).sum(1)
    uv, lay, tint, ao = mixv(A['uv']), A['mat'][T[:, 0], 0].astype(int), mixv(A['tint']), mixv(A['vis'] if 'vis' in A else A['ao'])
    out = np.zeros((len(k), 3))
    for l in np.unique(lay):
        t = layers[l]; s = t.shape[0]; h = lay == l
        out[h] = t[np.floor(uv[h, 1] * s).astype(int) % s, np.floor(uv[h, 0] * s).astype(int) % s] * (4 if l < ATLAS else 1)
    n = mixv(A['nrm']); shade = ao * (.62 + .38 * np.clip(n[:, 2] * .8 + n[:, 1] * .5, 0, 1))
    glass = A['mat'][T[:, 0], 1] == GLASS
    col[cov] = out * tint * shade[:, None]; g = np.flatnonzero(cov)[glass]; col[g] = col[g] * .75 + np.array([.035, .045, .06])
    f = lambda v: v.reshape(py * ss, px * ss, -1).reshape(py, ss, px, ss, -1).mean((1, 3))
    a = f(cov.astype(float)); return f(col) / np.maximum(a, 1e-3), a


def painted(layers, kits):
    """Elevations for the middle distance and whole storeys for the far one."""
    E = np.full((1024, 1024, 3), .03); done = {}
    green, brown, white, dark = (.035, .105, .055), (.140, .068, .034), (.72, .71, .68), (.130, .068, .036)
    for key, c in VH.CELLS.items():
        if key[0] == 'win': m = kits(('win', key[1], key[2], 0)); t = (dark if key[3] is True else white, green if key[3] == 'green' else brown)
        elif key[0] == 'door': m = kits(('door', key[1])); t = ({'garage': (.60, .59, .56), 'barn': (.11, .065, .035)}.get(key[1], (.17, .085, .04)),) * 2
        else:
            m = Mesh(); [m.merge(kits(('rail', 0, 0)), np.array([x, 0, 0.])) for x in (-1, 0, 1)]; t = ((.5, .5, .5),) * 2
        n = Mesh(); n.merge(m, np.zeros(3), tints=t)
        col, a = shoot(n, layers, VH.EW, VH.EH, 256, 244, -.10 if key[0] != 'rail' else .02)
        if key[0] == 'rail': col, a = shoot(n, layers, 2.6, .96, 244, 90, .03); full = np.zeros((244, 256, 3)); full[154:244, 6:250] = col * a + .02 * (1 - a); full[:, :6] = full[:, 6:7]; full[:, 250:] = full[:, 249:250]; full[:154] = full[154:155]; col, a = full, np.ones((244, 256, 1))
        done[key] = (col, a)
        cy, cx = c // 4 * 256 + 6, c % 4 * 256
        bg = col[a[..., 0] > .5].mean(0) if (a > .5).any() else .1
        E[cy:cy + 244, cx:cx + 256] = col * a + bg * (1 - a)
    R = np.zeros((1024, 1024, 3)); rng = np.random.default_rng(4)
    pick = lambda *k: done.get(k) or next(v for q, v in done.items() if q[0] == 'win')
    for name, row in VH.ROW.items():
        lay = {'wood': BOARDS, 'woodbalcony': BOARDS, 'shingle': SHINGLE}.get(name, PLASTER); ref = .75 if lay == PLASTER else .13
        t = layers[lay]; sx, sy = SIZE[lay]
        yy, xx = np.mgrid[0:256, 0:2048]; u, v = xx / 2048 * 21.6 / sx, yy / 256 * 2.75 / sy
        base = t[(v * 1024).astype(int) % 1024, (u * 1024 * round(21.6 / sx) / (21.6 / sx)).astype(int) % 1024].copy()
        for b in range(8):
            x0 = b * 256; key = {'green': ('win', 'M', 1, 'green'), 'brown': ('win', 'M', 1, 'brown'), 'bare': ('win', 'M', 0, True), 'wood': ('win', 'M', 0, False), 'balcony': ('win', 'M', 0, True), 'woodbalcony': ('win', 'M', 0, False), 'shingle': ('win', 'M', 0, False), 'ground': ('win', 'M', 0, False)}[name]
            if 'balcony' in name and b % 3 == 1: key = ('win', 'D', 0, name == 'balcony')
            col, a = pick(*key); s = 2.7 / 256
            iw, ih = int(VH.EW / s), int(VH.EH / s)
            f = lambda q: np.asarray(Image.fromarray(np.clip(q * 255, 0, 255).astype(np.uint8)).resize((iw, ih), Image.BOX)).astype(float) / 255
            C, M = f(np.sqrt(np.clip(col, 0, 1))) ** 2, f(np.repeat(a, 3, 2))
            sill = (.92 if key[1] != 'D' else .04) - .10; y1 = 256 - int(sill / (2.75 / 256)); y0 = y1 - ih; cut = max(0, iw - 256) // 2
            C, M = C[:, cut:cut + 256], M[:, cut:cut + 256]; w = C.shape[1]; k0 = max(0, -y0); ox = x0 + (256 - w) // 2
            tgt = base[y0 + k0:y1, ox:ox + w]; C, M = C[k0:k0 + len(tgt)], M[k0:k0 + len(tgt)]
            tgt[:] = tgt * (1 - M) + np.clip(C / (4 * ref), 0, 1) * M
        if 'balcony' in name:
            col, _ = done[('rail',)]; rail = np.tile(np.asarray(Image.fromarray((np.sqrt(np.clip(col[154:244, 6:250] * .11 / .5, 0, 1)) * 255).astype(np.uint8)).resize((128, 92), Image.BOX)).astype(float) / 255, (1, 16, 1)) ** 2
            base[256 - 94:256 - 2] = np.clip(rail / (4 * ref), 0, 1)
            g = np.asarray(Image.open(f'{sys.argv[3]}/geranium.png').resize((205, 46), Image.LANCZOS)).astype(float) / 255; g = np.tile(g, (1, 10, 1))[:, :2048]
            base[256 - 112:256 - 66] = base[256 - 112:256 - 66] * (1 - g[..., 3:]) + np.clip(lin(g[..., :3]) / (4 * ref), 0, 1) * g[..., 3:]
            base[:40] *= np.linspace(.55, 1, 40)[:, None, None]
        R[row * 128:row * 128 + 128] = base.reshape(128, 2, 1024, 2, 3).mean((1, 3))
    return E, R


# --- file --------------------------------------------------------------------------------------------
class File:
    """Streams of small integers, differences instead of values where neighbours are alike, gzip."""
    def __init__(self): self.meta, self.blobs, self.at = {}, [], 0

    def put(self, name, a, kind, delta=False):
        a = np.asarray(a); dt = {'i2': np.int16, 'u2': np.uint16, 'u4': np.uint32, 'i1': np.int8, 'u1': np.uint8, 'f4': np.float32}[kind]
        a = a.astype(dt); comps = a.shape[1] if a.ndim > 1 else 1; b = a.reshape(-1, comps)
        if delta: b = np.vstack([b[:1], np.diff(b, axis=0)]).astype(dt)
        raw = b.T.copy()                                        # component by component
        if dt not in (np.int8, np.uint8): raw = np.frombuffer(raw.tobytes(), np.uint8).reshape(-1, raw.itemsize).T.copy()    # and byte by byte
        data = raw.tobytes(); self.meta[name] = dict(at=self.at, kind=kind, n=len(b), c=comps, delta=int(delta)); self.blobs.append(data); self.at += len(data)

    def save(self, path, extra):
        head = json.dumps({**extra, 'streams': self.meta}, separators=(',', ':')).encode(); head += b' ' * (-(len(head) + 4) % 4)
        raw = len(head).to_bytes(4, 'little') + head + b''.join(self.blobs)
        open(path, 'wb').write(gzip.compress(raw, 9, mtime=0)); return len(raw), os.path.getsize(path)


class Pool:
    def __init__(self): self.V, self.T, self.nv, self.nt = [], [], 0, 0

    def add(self, A, o=np.zeros(3), step=1):
        """Returns [first vertex, vertices, first index, indices]. A larger step rounds more and packs better."""
        if A is None or not len(A['t']): return [0, 0, 0, 0]
        tiled = A['mat'][:, :1] < ATLAS; uv = A['uv'] * 1024; uv = np.where(tiled, np.round(uv / (4 * step)) * 4 * step, np.round(uv / 2) * 2) if step > 1 else uv
        p = np.round((A['p'] - o) * Q / step) * step; assert np.abs(p).max() < 32767, np.abs(p).max() / Q
        n = A['nrm'] / np.maximum(np.linalg.norm(A['nrm'], axis=1, keepdims=True), 1e-6)
        r = [self.nv, len(p), self.nt * 3, len(A['t']) * 3]
        self.V.append(dict(pos=p, nrm=np.c_[np.round(n * 127), A['mat'][:, 2]], uv=np.clip(np.round(uv), -32768, 32767), mat=np.c_[A['mat'][:, 0], A['mat'][:, 1], np.round(A['vis'] * 255), np.round(A['sun'] * 255)],
                           tint=np.c_[np.round(np.sqrt(np.clip(A['tint'], 0, 1)) * 255), np.round(np.clip(A['dirt'], 0, 1) * 255)]))
        self.T.append(A['t']); self.nv += len(p); self.nt += len(A['t']); return r

    def write(self, f, name):
        V = {k: np.concatenate([v[k] for v in self.V]) for k in self.V[0]}
        f.put(name + 'pos', V['pos'], 'i2', True); f.put(name + 'nrm', V['nrm'], 'i1'); f.put(name + 'uv', V['uv'], 'i2', True); f.put(name + 'mat', V['mat'], 'u1'); f.put(name + 'tint', V['tint'], 'u1')
        f.put(name + 'idx', np.concatenate(self.T).ravel(), 'u2', True)


def run_build(i): return _build(i)


def main():
    dl, work, layerdir = sys.argv[1:4]; want = set(sys.argv[4:]) or {'plan', 'mesh', 'textures'}
    c = plan.Course(work); H = plan.houses(dl, work, c)
    import village_street as street, village_bridge as bridge
    tp = f'{work}/trees.npz'; H = street.adjust(c, H, np.c_[np.load(tp)['x'], np.load(tp)['z']] if os.path.exists(tp) else None)
    ground = Ground(); plan.save_houses(work, H); W = plan.retaining(c, Ground(f'{work}/bare.npy'))
    if want == {'plan'}: plan.save_walls(work, W); return
    tree = STRtree([h['P'] for h in H])
    near_road = lambda x, z: (lambda q: q[0] - c.half[q[1]])(c.tree.query([x, z]))
    def build(i):
        h = H[i]; tail = h['id'].split('_')[-1]; r = np.random.default_rng(int(tail) if tail.isdigit() else i)
        def blocked(x, z, y):
            p = Point(x, z); return any(j != i and H[j]['top'] > y and H[j]['P'].buffer(.05).contains(p) for j in tree.query(p))
        e = np.array(h['P'].centroid.coords[0]); _, k = c.tree.query(e)
        if h['id'] == street.CHAPEL: return street.chapel(h, ground)
        it = VH.house(h, r, blocked, near_road, ground, unit(c.line[k] - e), h.get('style'), 0 if h['dist'] < NEAR else 1 if h['dist'] < MID else 2 if h['dist'] < 300 else 3)
        it.near, it.h = h['dist'], {k: v for k, v in h.items() if k in ('id', 'P', 's', 'dist', 'inn')}; return it
    global _build; _build = build
    with Pool_(8) as pool: items = pool.map(run_build, range(len(H)), 16)
    print(len(items), 'houses built;', {s: sum(i.style == s for i in items) for s in {i.style for i in items}})
    extra, solids = street.build(c, items, ground, near_road, work)
    items += extra; more, walls = bridge.build(c, W, ground); items += more
    plan.save_walls(work, W); np.save(f'{work}/sight.npy', np.array(things.SIGHT, np.float32))
    for it in items:
        if it.near > NEAR and it.kind == 'house': it.fit = []

    # light
    first = lambda it: next((m for m in it.lod if m.parts), None)
    occ = Rays(np.concatenate([q['p'][q['t']] for it in items for m in [first(it)] if m for q in m.parts]))
    gx, gz = np.meshgrid(np.arange(-620, 858, 6.), np.arange(-800, 798, 6.)); gy = ground(gx.ravel(), gz.ravel()).reshape(gx.shape)
    P = np.stack([gx, gy - .1, gz], -1); land = Rays(np.concatenate([np.stack([P[:-1, :-1], P[1:, :-1], P[:-1, 1:]], 2).reshape(-1, 3, 3), np.stack([P[1:, :-1], P[1:, 1:], P[:-1, 1:]], 2).reshape(-1, 3, 3)]))
    solid, leaf, table = Pool(), Pool(), []
    keys = sorted({f['kit'] for it in items for f in it.fit}, key=str); number = {k: i for i, k in enumerate(keys)}
    fits = {k: [] for k in ('kit', 'pos', 'yaw', 'more', 'ta', 'tb')}; nf = 0
    for it in items:
        parts = [m.arrays() for m in it.lod]; leaves = [m.arrays() for m in it.leaf]
        allp = np.concatenate([a['p'] for a in parts if a is not None]); o = np.round((allp.min(0) + allp.max(0)) / 2, 2)
        row = dict(o=[round(float(v), 2) for v in o], r=round(float(np.linalg.norm(allp - o, axis=1).max()) + (.6 if it.fit else 0), 2), k=it.kind, l=[], g=[])
        if it.kind == 'street': row['x'] = 900 if any(f['kit'][0] == 'maypole' for f in it.fit) else 320
        if it.kind == 'house': row['n'] = round(float(it.near))
        for lv, a in enumerate(parts):
            if a is not None: light_mesh(a, occ, land, count=48 if lv < 2 else 24)
            row['l'].append(solid.add(a, o, (2, 2, 4)[lv]))
        for a in leaves:
            if a is not None: light_mesh(a, occ, land, count=16); a['sun'] = np.minimum(1, a['sun'] + .1)
            row['g'].append(leaf.add(a, o))
        if it.fit:
            p = np.array([f['pos'] for f in it.fit]); yw = np.array([f['yaw'] for f in it.fit]); n = np.c_[np.sin(yw), np.zeros(len(yw)), np.cos(yw)]
            if it.kind == 'street': n = np.tile(UP, (len(n), 1))        # what stands free sees the whole sky
            ao, _ = bake(p + n * .35 + [0, .6, 0], n, occ, land, False, 48)
            for f, a in zip(it.fit, ao):
                fits['kit'].append(number[f['kit']]); fits['pos'].append(np.round((f['pos'] - o) * Q)); fits['yaw'].append(np.round(np.angle(np.exp(1j * f['yaw'])) / np.pi * 32000))
                fits['more'].append([np.round(f['sx'] * 100), np.round(a * 255), f['variant'], 128 + np.round(np.clip(f.get('shear', 0.), -.31, .31) * 400)]); fits['ta'].append(np.round(np.sqrt(np.clip(f['a'], 0, 1)) * 255)); fits['tb'].append(np.round(np.sqrt(np.clip(f['b'], 0, 1)) * 255))
        row['f'] = [nf, len(it.fit)]; nf += len(it.fit); table.append(row)
    kitpool, kitleaf, kits = Pool(), Pool(), []
    cache = {}
    def kit(key):
        if key not in cache: cache[key] = make_kit(key, False)[0]
        return cache[key]
    for k in keys:
        e = dict(n='_'.join(map(str, k)), l=[], g=[])
        for lite in (False, True):
            m, l = make_kit(k, lite); e['l'].append(kitpool.add(kit_light(k, m)))
            a = l.arrays()
            if a is not None: a['vis'], a['sun'] = np.ones(len(a['p'])), np.ones(len(a['p']))
            e['g'].append(kitleaf.add(a))
        kits.append(e)
    f = File(); solid.write(f, 's_'); leaf.write(f, 'l_'); kitpool.write(f, 'k_'); kitleaf.write(f, 'm_')
    f.put('fkit', fits['kit'], 'u2'); f.put('fpos', fits['pos'], 'i2', True); f.put('fyaw', fits['yaw'], 'i2'); f.put('fmore', fits['more'], 'u1'); f.put('fa', fits['ta'], 'u1'); f.put('fb', fits['tb'], 'u1')
    os.makedirs(OUT, exist_ok=True)
    raw, gz = f.save(f'{OUT}/village.bin.gz', dict(q=Q, items=table, kits=kits))
    print('items', len(items), 'solid', solid.nv, 'vertices', solid.nt, 'triangles; leaf', leaf.nt, '; kits', len(keys), kitpool.nt, '; fittings', nf, '; file %.1f MB, packed %.2f MB' % (raw / 1e6, gz / 1e6))
    lv = lambda i: sum(t['l'][i][3] // 3 for t in table); print('triangles by level', [lv(i) for i in range(3)], 'fittings expanded', sum(kits[number[f['kit']]]['l'][0][3] // 3 for it in items for f in it.fit))
    solids_all = solids + walls + street.house_solids(c, items); json.dump(solids_all, open(f'{OUT}/solids.json', 'w'), separators=(',', ':')); print(len(solids_all), 'solids')

    if 'textures' in want:
        L = {i: lin(np.asarray(Image.open(f'{layerdir}/{i}_c.png').convert('RGB')).astype(float) / 255) for i in range(10)}
        h = lin(np.asarray(Image.open(f'{layerdir}/hedge.png').convert('RGB')).astype(float) / 255); L[HEDGE] = np.clip(h * .25 * 2.9, 0, 1)
        A = atlas(layerdir); L[ATLAS] = lin(np.asarray(A).astype(float) / 255)
        E, R = painted(L, kit); L[ELEV], L[ROWS] = E, R
        for size, tag, qc, qn in ((1024, '', 77, 74), (512, '_s', 78, 78)):
            col = np.concatenate([np.clip(L[i], 0, 1) for i in range(14)]) ; col = Image.fromarray((srgb(col) * 255 + .5).astype(np.uint8))
            nrm = [Image.open(f'{layerdir}/{i}_n.png').convert('RGB') for i in range(10)]
            hn = np.asarray(Image.open(f'{layerdir}/hedge_n.png').convert('RGB')).copy(); hn[..., 2] = 150; nrm.append(Image.fromarray(hn))
            half = lambda im, n, w=512: im if size == 1024 else im.resize((w, w * n), Image.LANCZOS)
            for part, (a, b) in enumerate(((0, 7), (7, 14))): half(col.crop((0, a * 1024, 1024, b * 1024)), b - a).save(f'{OUT}/surface{tag}_{part}.webp', quality=qc, method=6)
            for part, (a, b) in enumerate(((0, 6), (6, 11))):
                im = Image.new('RGB', (1024, 1024 * (b - a))); [im.paste(n, (0, 1024 * k)) for k, n in enumerate(nrm[a:b])]; half(im, b - a, 320).save(f'{OUT}/relief{tag}_{part}.webp', quality=qn, method=6)
            lf = Image.new('RGBA', (1024, 1024)); [lf.paste(Image.open(f'{layerdir}/{k}.png').convert('RGBA').resize((1024, 256), Image.LANCZOS), (0, i * 256)) for i, k in enumerate(('geranium', 'petunia', 'bed', 'fringe'))]
            a = np.asarray(lf).copy(); solidc = a[..., 3] > 128                        # colour runs on under the clear parts, or edges turn dark
            from scipy.ndimage import distance_transform_edt
            _, (iy, ix) = distance_transform_edt(~solidc, return_indices=True); a[..., :3] = a[iy, ix, :3]
            lf = Image.fromarray(a); (lf if size == 1024 else lf.resize((512, 512), Image.BOX)).save(f'{OUT}/leaves{tag}.webp', quality=84, method=6, exact=True)
        print({f: round(os.path.getsize(f'{OUT}/{f}') / 1e6, 2) for f in sorted(os.listdir(OUT))})


if __name__ == '__main__':
    main()
