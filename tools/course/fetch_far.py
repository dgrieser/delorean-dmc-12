"""Download what the mountains around the course are made from (tools/course/mountains.py).

Bavaria: terrain 1 m (kept as 5 m means, tile by tile) and aerial photos, Bayerische Vermessungsverwaltung,
CC BY 4.0. Everything else: Copernicus DEM GLO-30 (free with attribution) and the orthophoto of
basemap.at (CC BY 4.0) south and east of the border.

    python -I tools/course/fetch_far.py <download dir>
"""
import io, math, os, sys, urllib.error, urllib.request
from concurrent.futures import ThreadPoolExecutor
import numpy as np
import tifffile

OUT = sys.argv[1]
AGENT = {'User-Agent': 'course-builder/1.0'}
DGM = 'https://download1.bayernwolke.de/a/dgm/dgm1/{}_{}.tif'
WMS = ('https://geoservices.bayern.de/od/wms/dop/v1/dop40?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS=by_dop40c&STYLES='
       '&CRS=EPSG:25832&FORMAT=image/jpeg&BBOX={},{},{},{}&WIDTH={}&HEIGHT={}')
BASEMAP = 'https://maps.wien.gv.at/basemap/bmaporthofoto30cm/normal/google3857/{}/{}/{}.jpeg'
COPERNICUS = ('https://copernicus-dem-30m.s3.amazonaws.com/Copernicus_DSM_COG_10_N47_00_E010_00_DEM/'
              'Copernicus_DSM_COG_10_N47_00_E010_00_DEM.tif')
CENTRE = (604500, 5262500)                        # world x = 0, z = 0
RINGS = [('near', 6000, 2.0), ('mid', 13000, 5.0), ('far', 32000, 16.0)]          # half width, metres per pixel
TILES = [(15, 8500), (14, 15000), (13, 32000)]                                     # basemap.at zoom, half width


def get(url, tries=3):
    for k in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=AGENT), timeout=90) as r:
                return r.read()
        except urllib.error.HTTPError as e:
            if e.code in (400, 403, 404):
                return None
        except Exception:
            if k == tries - 1:
                raise


def lonlat(e, n, zone=32):
    """UTM (GRS80) -> degrees; series good to well under a metre."""
    a, f, k0 = 6378137.0, 1 / 298.257222101, 0.9996
    e2 = f * (2 - f); ep = e2 / (1 - e2); x = e - 500000.0; M = n / k0
    mu = M / (a * (1 - e2 / 4 - 3 * e2 ** 2 / 64 - 5 * e2 ** 3 / 256))
    e1 = (1 - math.sqrt(1 - e2)) / (1 + math.sqrt(1 - e2))
    p = (mu + (3 * e1 / 2 - 27 * e1 ** 3 / 32) * np.sin(2 * mu) + (21 * e1 ** 2 / 16 - 55 * e1 ** 4 / 32) * np.sin(4 * mu)
         + 151 * e1 ** 3 / 96 * np.sin(6 * mu))
    C = ep * np.cos(p) ** 2; T = np.tan(p) ** 2; N = a / np.sqrt(1 - e2 * np.sin(p) ** 2)
    R = a * (1 - e2) / (1 - e2 * np.sin(p) ** 2) ** 1.5; D = x / (N * k0)
    lat = p - N * np.tan(p) / R * (D ** 2 / 2 - (5 + 3 * T + 10 * C - 4 * C ** 2 - 9 * ep) * D ** 4 / 24)
    lon = (D - (1 + 2 * T + C) * D ** 3 / 6) / np.cos(p)
    return np.degrees(lon) + zone * 6 - 183, np.degrees(lat)


def mercator(lon, lat, z):
    s = 2.0 ** z
    return (lon + 180) / 360 * s, (1 - np.arcsinh(np.tan(np.radians(lat))) / np.pi) / 2 * s


def dgm(job):
    e, n = job; path = f'{OUT}/dgm5_{e}_{n}.npy'
    if os.path.exists(path):
        return
    raw = get(DGM.format(e, n))
    if raw is None:
        return
    page = tifffile.TiffFile(io.BytesIO(raw)).pages[0]
    part = page.asarray().astype(np.float32); part = np.where(part < -100, np.nan, part)
    tie = page.tags['ModelTiepointTag'].value                    # tiles on the border are cut to size
    i, j = int(round(tie[3] - e * 1000)), int(round((n + 1) * 1000 - tie[4]))
    h = np.full((1000, 1000), np.nan, np.float32); h[j:j + part.shape[0], i:i + part.shape[1]] = part
    np.save(path, h.reshape(200, 5, 200, 5).mean((1, 3)))


def main():
    os.makedirs(OUT, exist_ok=True)
    if not os.path.exists(f'{OUT}/n47e010.tif'):
        open(f'{OUT}/n47e010.tif', 'wb').write(get(COPERNICUS))
    pics = []
    for name, half, res in RINGS:
        n = int(round(2 * half / res)); parts = -(-n // 2000); step = n // parts
        for j in range(parts):
            for i in range(parts):
                x0, y1 = CENTRE[0] - half + i * step * res, CENTRE[1] + half - j * step * res
                pics.append((f'{OUT}/by_{name}_{j}_{i}.jpg', WMS.format(x0, y1 - step * res, x0 + step * res, y1, step, step)))
    for z, half in TILES:
        c = [mercator(*lonlat(CENTRE[0] + a * half, CENTRE[1] + b * half), z) for a in (-1, 1) for b in (-1, 1)]
        for ty in range(int(min(p[1] for p in c)), int(max(p[1] for p in c)) + 1):
            for tx in range(int(min(p[0] for p in c)), int(max(p[0] for p in c)) + 1):
                pics.append((f'{OUT}/at_{z}_{ty}_{tx}.jpg', BASEMAP.format(z, ty, tx)))

    def picture(job):
        path, url = job
        if not os.path.exists(path):
            raw = get(url)
            if raw:
                open(path, 'wb').write(raw)
    with ThreadPoolExecutor(6) as pool:
        list(pool.map(picture, pics))
        print('photos', len(pics), flush=True)
        list(pool.map(dgm, [(e, n) for e in range(598, 611) for n in range(5256, 5269)]))
    print('files', len(os.listdir(OUT)))


if __name__ == '__main__':
    main()
