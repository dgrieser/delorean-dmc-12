"""Download the photographed and scanned plants that the forest is made of, all CC0.

usage: python3 -I tools/course/forest_fetch.py <work dir>
Poly Haven models (.blend and textures) go to <work dir>/ph/<name>, ambientCG photographs to <work dir>/acg/<name>.
"""
import io, json, os, sys, urllib.request, zipfile

AGENT = {'User-Agent': 'course-builder/1.0'}
MODELS = ['fir_tree_01', 'fern_02', 'grass_medium_01', 'grass_medium_02', 'dandelion_01', 'celandine_01', 'nettle_plant',
          'shrub_04', 'rock_moss_set_01', 'rock_moss_set_02', 'dead_tree_trunk_02', 'tree_stump_01']
PHOTOS = ['LeafSet024', 'LeafSet010', 'LeafSet014', 'Foliage002', 'Foliage003', 'Bark007']


def get(url, path):
    if os.path.exists(path) and os.path.getsize(path) > 0: return
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with urllib.request.urlopen(urllib.request.Request(url, headers=AGENT), timeout=110) as r, open(path + '.part', 'wb') as f:
        while block := r.read(1 << 20): f.write(block)
    os.replace(path + '.part', path)


def inside(name):
    """names inside downloads are not to be trusted"""
    assert '..' not in name and not name.startswith('/') and '\\' not in name, name
    return name


out = sys.argv[1]
for m in MODELS:
    files = json.load(urllib.request.urlopen(urllib.request.Request(f'https://api.polyhaven.com/files/{m}', headers=AGENT), timeout=40))
    f = files['blend']['2k']['blend']; get(f['url'], f'{out}/ph/{m}/{m}.blend')
    for n, x in f['include'].items(): get(x['url'], f'{out}/ph/{m}/{inside(n)}')
    print(m, flush=True)
for p in PHOTOS:
    d = f'{out}/acg/{p}'
    if os.path.isdir(d): continue
    z = zipfile.ZipFile(io.BytesIO(urllib.request.urlopen(urllib.request.Request(f'https://ambientcg.com/get?file={p}_2K-JPG.zip', headers=AGENT), timeout=110).read()))
    for n in z.namelist():
        if n.endswith('.jpg'): os.makedirs(d, exist_ok=True); open(f'{d}/{os.path.basename(inside(n))}', 'wb').write(z.read(n))
    print(p, flush=True)
