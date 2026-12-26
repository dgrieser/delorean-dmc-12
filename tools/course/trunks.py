"""Tree trunks a car can hit: the grown trees beside the road, taken from the forest's own list.

    python -I tools/course/trunks.py <work dir>

Reads trees.npz (tools/course/forest.py) and line.npz, writes web/assets/course/trunks.json:
[x, z, radius] per trunk, world metres, read by web/js/race/solids.js. Run it again after the forest.
"""
import json, os, sys
import numpy as np
from scipy.spatial import cKDTree

WORK, ROOT = sys.argv[1], os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
REACH = 15                                      # metres from the edge of the asphalt; no car gets further
T, L = np.load(f'{WORK}/trees.npz'), np.load(f'{WORK}/line.npz')
d, i = cKDTree(L['line'] - 1500.0).query(np.c_[T['x'], T['z']])
grown = np.isin(T['kind'], (0, 1, 2)) & (T['height'] > 5)      # young trees and bushes give way
m = grown & (d - L['half'][i] < REACH)
r = 0.06 + 0.011 * T['height'][m]               # stem at the height of a bumper
out = [[round(float(a), 1), round(float(b), 1), round(float(c), 2)] for a, b, c in zip(T['x'][m], T['z'][m], r)]
with open(f'{ROOT}/web/assets/course/trunks.json', 'w') as f:
    json.dump(out, f, separators=(',', ':'))
print(len(out), 'trunks, nearest', round(float((d - L['half'][i])[m].min()), 1), 'm from the asphalt')
