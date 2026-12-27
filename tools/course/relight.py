"""Rebuild lighting from the published 36-degree meshes without the original survey.
Writes tree shade and mountain light corrections. Skip this step when rebuilding
from the full survey and orthophotos with forest.py and mountains.py.

    python -I tools/course/relight.py <empty work dir>
    python -I tools/course/light.py <same work dir>

The packed trees retain crown sizes but merge spruce and larch. The outlines
and heights of houses are estimated from the distant building meshes.
"""
import gzip
import json
from pathlib import Path
import sys

import numpy as np
from scipy.ndimage import zoom, map_coordinates, gaussian_filter
from scipy.spatial import ConvexHull
from scipy.interpolate import LinearNDInterpolator

sys.path.insert(0, str(Path(__file__).resolve().parent))
from light import SUN, crowns

src = Path(__file__).resolve().parents[2] / 'web/assets/course'
work = Path(sys.argv[1])
work.mkdir(parents=True, exist_ok=True)
if any(work.iterdir()):
    raise SystemExit('Choose an empty directory to preserve the original survey')

grid = json.loads((src / 'ground.json').read_text())
ground = np.fromfile(src / 'ground.bin', '<u2').reshape(grid['nz'], grid['nx'])
np.save(work / 'ground.npy', ground.astype('f') / 100 + grid['base'])
line = np.fromfile(src / 'line.bin', '<f4').reshape(-1, 7)
np.savez(work / 'line.npz', line=line[:, [0, 2]] + 1500, y=line[:, 1] + 820, half=line[:, 5], zone=line[:, 6])

# Undo the packed height grid's second differences (Course.unpack).
lo, hi = np.frombuffer(gzip.decompress((src / 'terrain/far.gz').read_bytes()), 'u1').reshape(2, 751, 751)
z = lo.astype('i') + 256 * hi.astype('i')
far = ((z >> 1) ^ -(z & 1)).cumsum(0).cumsum(1).astype('u2')
np.save(work / 'height.npy', zoom(far.astype('f') / 80 + 780, 3001 / 751, order=1))

n = json.loads((src / 'forest/trees.json').read_text())['count']
trees = (src / 'forest/trees.bin').read_bytes()
x, z, y = np.frombuffer(trees, '<u2', n * 3).reshape(3, n).astype('f')
h, width, variant = np.frombuffer(trees, 'u1', n * 3, n * 6).reshape(3, n)
r = np.array([.155, .125, .105, .24, .27, .185, .22, .55])[variant] * h / 5 * width / 128
np.savez(work / 'trees.npz', x=x / 20 - 1500, z=z / 20 - 1500, y=y / 50 - 100, height=h / 5,
         radius=r, kind=np.array([0, 0, 0, 3, 1, 1, 1, 4])[variant])

# Decode only the positions from village.js's component streams.
data = gzip.decompress((src / 'village/village.bin.gz').read_bytes())
end = 4 + int.from_bytes(data[:4], 'little')
header = json.loads(data[4:end])
s = header['streams']['s_pos']
lo, hi = np.frombuffer(data, 'u1', 6 * s['n'], end + s['at']).reshape(2, 3, -1)
pos = (lo + hi.astype('<u2') * 256).cumsum(1).astype('<i2').T / header['q']
points, start, eave, ridge = [], [0], [], []
for item in header['items']:
    if item['k'] != 'house':
        continue
    first, count, *_ = next(part for part in reversed(item['l']) if part[1])
    p = pos[first:first + count] + item['o']
    footprint = p[:, [0, 2]]
    if np.linalg.matrix_rank(footprint - footprint[0]) < 2:
        continue
    points.extend(footprint[ConvexHull(footprint).vertices])
    start.append(len(points))
    ridge.append(p[:, 1].max())
    eave.append(np.percentile(p[:, 1], 60))
np.savez(work / 'houses.npz', points=points, start=start, eave=eave, ridge=ridge)

# Cast rays through the recovered canopy in packed tree order, as in
# forest.plant. Preserve species, random variation and the open-sky channel.
def shade_trees():
    t = np.load(work / 'trees.npz')
    x, z, y, h, r = (t[key] for key in ('x', 'z', 'y', 'height', 'radius'))
    g = np.load(work / 'height.npy') - 820
    top = crowns(g.shape, -1500, -1500, work)[0]
    top = gaussian_filter(np.maximum(top, g), 0.8)
    shade = np.zeros_like(y)
    for d in np.r_[np.arange(2, 60, 1.5), np.arange(60, 700, 12)]:
        step = (d + r * 0.6) / np.hypot(SUN[0], SUN[2])
        at = [z + 1500 + step * SUN[2], x + 1500 + step * SUN[0]]
        blocker = map_coordinates(top if d < 60 else g, at, order=1, mode='constant', cval=-1000)
        shade = np.maximum(shade, blocker - step * SUN[1] - y)
    data = bytearray(trees)
    data[10*n:11*n] = np.round(np.clip(shade / h, 0, 1.25) * 200).astype('u1').tobytes()
    (src / 'forest/trees.bin').write_bytes(data)


def unpack(name):
    path = src / 'sky' / f'far_{name}.bin'
    data = path.read_bytes()
    n, m = map(int, np.frombuffer(data, '<u4', 2))
    u, t, y = np.frombuffer(data, '<u2', n * 3, 8).reshape(-1, 3).T
    a = (u / 65535 - 0.5) * 2 * np.pi
    rim = 1450 / np.maximum(abs(np.cos(a)), abs(np.sin(a)))
    dist = rim * (32000 / rim) ** (t / 65535)
    xyz = np.c_[dist * np.cos(a), y / 20 - 500, dist * np.sin(a)]
    start = 8 + ((n * 6 + 3) // 4) * 4
    idx = np.frombuffer(data, '<u2', m, start).reshape(-1, 3)
    return path, data[:start + 2*m], xyz, idx


def shade_peaks(name, terrain):
    # The source atlas contains the original shading. Bake the ratio of
    # two irradiances into a compact RGB vertex stream, preserving fine
    # details and avoiding another lossy encode of the photographs.
    path, data, p, idx = unpack(name)
    a, b, c = p[idx].transpose(1, 0, 2)
    face = np.cross(b - a, c - a)
    normals = np.zeros_like(p)
    for col in idx.T:
        np.add.at(normals, col, face)
    normals /= np.maximum(np.linalg.norm(normals, axis=1, keepdims=True), 1e-6)
    x, y, z = p.T
    horizon = np.zeros_like(y)
    for d in np.geomspace(30, 3500, 32):
        h = terrain(x - 0.8660254 * d, z + 0.5 * d)
        horizon = np.maximum(horizon, (h - y - 6) / d)

    def irradiance(sun, color):
        above = sun[1] / np.hypot(sun[0], sun[2]) - horizon
        vis = np.clip(above / 0.08 + 0.5, 0, 1)
        direct = vis * np.clip(normals @ sun, 0, 1)
        return [0.9, 1.08, 1.62] + direct[:, None] * color

    old = irradiance(np.array([-0.7006, 0.5878, 0.4045]), np.array([1, 0.90, 0.75]) * 4.7)
    new = irradiance(SUN, np.array([1, 0.795, 0.55]) * 8.15)
    scale = np.clip(new / old, 0.38, 1.75)
    path.write_bytes(data + np.round(scale * 128).astype('u1').tobytes())


shade_trees()
points = unpack('full')[2]
surface = LinearNDInterpolator(points[:, [0, 2]], points[:, 1], fill_value=-1000)
for size in ('full', 'lite'):
    shade_peaks(size, surface)
