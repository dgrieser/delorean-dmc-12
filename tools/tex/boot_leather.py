"""Generate a tile of fine, lightly burnished shifter leather (48 mm square)."""
from pathlib import Path

import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter
from scipy.spatial import cKDTree

out = Path(__file__).resolve().parents[2] / 'web/assets/tex/cabin'
rng = np.random.default_rng(1981)
size = 512
y, x = np.indices((size, size))


def noise(scale):
    n = gaussian_filter(rng.normal(size=x.shape), scale, mode='wrap')
    return n / n.std()


# Irregular pebbling. Warp the grain at two scales and vary the depth of
# the channels to break up the continuous lines between neighbouring cells.
u = x + noise(9)*2 + noise(1.7)*.4
v = y + noise(8)*1.8 + noise(1.5)*.35
period = np.array([size, size*.82])
tree = cKDTree(rng.random((1650, 2))*period, boxsize=period)
a, b = tree.query(np.dstack((u, v*.82)) % period, k=2)[0].transpose(2, 0, 1)
valleys = np.exp(-.6*(b-a)) * np.clip(.78 + noise(6)*.31, .12, 1)
pores = gaussian_filter(rng.random(x.shape) < .014, .64, mode='wrap', output=float)
h = noise(9)*.3 - a*.065 - valleys*1.1 - pores*1.9 + noise(.6)*.08
h = gaussian_filter(h, .58, mode='wrap')
dx = (np.roll(h, 1, axis=1)-np.roll(h, -1, axis=1))*.5
dy = (np.roll(h, -1, axis=0)-np.roll(h, 1, axis=0))*.5
n = np.dstack((dx, dy, np.ones_like(h)))
n /= np.linalg.norm(n, axis=2, keepdims=True)
r = np.clip(.78 + valleys*.17 + pores*.22 + noise(13)*.045 - h*.055, .58, 1)
Image.fromarray(np.uint8(127.5*n+127.5)).save(out/'boot_n.jpg', quality=94, subsampling=0)
Image.fromarray(np.uint8(r*255)).save(out/'boot_r.jpg', quality=91)
