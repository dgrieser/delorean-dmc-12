"""Download the open geodata the race course is built from.

Source: Bayerische Vermessungsverwaltung, www.geodaten.bayern.de, CC BY 4.0. UTM zone 32N
(EPSG:25832), 1 km tiles named by their south-west corner in kilometres.

    python3 -I tools/course/fetch.py <download dir> [dgm1] [dom20] [lod2] [photo]
"""
import os, sys, urllib.request
from concurrent.futures import ThreadPoolExecutor

HOST = 'https://download1.bayernwolke.de/a'
WMS = 'https://geoservices.bayern.de/od/wms/dop/v1/dop40'
EAST, NORTH = range(603, 606), range(5261, 5264)
AGENT = {'User-Agent': 'course-builder/1.0'}


def fetch(job):
    url, path = job
    if os.path.exists(path) and os.path.getsize(path) > 1000:
        return path, 'kept'
    with urllib.request.urlopen(urllib.request.Request(url, headers=AGENT), timeout=100) as r, open(path + '.part', 'wb') as f:
        while block := r.read(1 << 20):
            f.write(block)
    os.replace(path + '.part', path)
    return path, f'{os.path.getsize(path) / 1e6:.1f} MB'


def main():
    out, kinds = sys.argv[1], set(sys.argv[2:]) or {'dgm1', 'photo'}
    os.makedirs(out, exist_ok=True)
    jobs = []
    for e in EAST:
        for n in NORTH:
            if 'dgm1' in kinds:
                jobs.append((f'{HOST}/dgm/dgm1/{e}_{n}.tif', f'{out}/dgm1_{e}_{n}.tif'))
            if 'dom20' in kinds:
                jobs.append((f'{HOST}/dom20/DOM/32{e}_{n}_20_DOM.tif', f'{out}/dom20_{e}_{n}.tif'))
            if 'photo' in kinds:                                   # 0.5 m per pixel
                box = f'{e}000,{n}000,{e + 1}000,{n + 1}000'
                jobs.append((f'{WMS}?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS=by_dop40c&STYLES=&CRS=EPSG:25832'
                             f'&BBOX={box}&WIDTH=2000&HEIGHT=2000&FORMAT=image/jpeg', f'{out}/photo_{e}_{n}.jpg'))
    if 'lod2' in kinds:                                            # buildings come in 2 km tiles
        for e in range(EAST[0] - EAST[0] % 2, EAST[-1] + 1, 2):
            for n in range(NORTH[0] - NORTH[0] % 2, NORTH[-1] + 1, 2):
                jobs.append((f'{HOST}/lod2/citygml/{e}_{n}.gml', f'{out}/lod2_{e}_{n}.gml'))
    with ThreadPoolExecutor(4) as pool:
        for path, note in pool.map(fetch, jobs):
            print(os.path.basename(path), note)


main()
