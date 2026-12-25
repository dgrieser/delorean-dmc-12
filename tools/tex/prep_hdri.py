"""Prepare Poly Haven HDRIs (CC0) for the viewer's photographic scenes (the studio is procedural:
tools/tex/studio_env.py).

For each environment: turn the panorama so its key light (sun / lamp / softbox) sits at a chosen
azimuth round the car, clamp that light out of the map, measure the clamped energy and its direction
(-> a DirectionalLight with matching irradiance, so shadows come from the real light), write a
Radiance .hdr for lighting and reflections and sRGB JPEG backdrops for the projected ground.

Only the light around the brightest spot becomes the DirectionalLight (`cone`): in a night square a
dozen lamps clip, and the mean direction of all of them points at the empty sky. The other lamps
stay in the map, where they belong as reflections, clamped at `lamps` so they do not sparkle.

Backdrops are projected onto a flat floor by web/js/groundproj.js. So that walls, posts and trees stand
upright instead of being smeared over it, `ground` lists where the photo's ground ends: pairs of
(azimuth, degrees below the horizon[, degrees the top of what stands there reaches above it]) read off
the source panorama. They are written to env.json as (azimuth in the turned map, metres, top),
together with the capture height they were computed for.

Direction convention matches three.js equirect lookup (u = atan2(z, x) / 2pi + 0.5, top row = +Y).
usage: python3 prep_hdri.py <src_dir> <dst_dir> [name ...] [name=id:clamp:k[:azimuth] ...]
       (without names: every scene, the alternatives included)
       (k = '-' for no backdrop, azimuth in degrees from +X (car front) towards +Z (car right));
       <src_dir>[/<id>]/<id>_8k.hdr, _4k or _2k is used, the largest that is there
"""
import json, os, sys
import cv2
import numpy as np

# name: Poly Haven id, clamp (key light level left in the map), k (backdrop scale), and optionally
#   azimuth  put the key light here (degrees, +X = car front, 90 = car right)
#   yaw      or turn the map by this
#   cone     half angle round the brightest spot that counts as the key light
#   key      (source azimuth, elevation): where to look for the key light, if it is not the brightest one
#   lamps    clamp for everything outside the cone (None = keep)
#   overhead key light from straight above with this share of what the map itself puts on the floor, for
#            softboxes too large to cut out: they stay in the map, the light is there for its shadow
#   gain     (r, g, b) for the whole map: level and white balance
#   curve    'soft' = highlight-compressed backdrop (decoded in groundproj.js), 'clip' = srgb(L * k)
#   cap      brightest backdrop value of the 'soft' curve: L = cap / (1 - cap) / k
#   env      width of the lighting map
#   bg       widths of the backdrops (the first gets the plain name, the others _bg_<width>)
#   budget   largest backdrop file, bytes: the JPEG quality goes down from `quality` until it fits
#   height   capture height of the photo, m
#   stand    (source azimuth, metres): where the car stands, seen from the photo's centre (0 m if missing)
#   ground   [(source azimuth, degrees below the horizon[, top above it]), ...]: where the ground ends
ROOFTOP = [(-179, 2.7, 4), (-160, 2.2, 7), (-144, 2.2, 9), (-141, 3.4, 12), (-129, 7.3, 11), (-120, 10.8, 9), (-110, 13.8, 7.5),
           (-100, 16.2, 6), (-90, 18.2, 4), (-80, 19.6, 2.5), (-70, 20.4, 1.5), (-57, 20.4, 0.5), (-53.1, 20.15, 0.5), (-53, 1.8, 6),
           (-43, 1.8, 7), (-41, 2.0, 7), (-32, 2.0, 7), (-30, 2.4, 7), (0, 3.3, 6), (15, 3.9, 6), (58, 3.9, 8), (59, 4.0, 14), (74, 5.3, 16),
           (82, 4.6, 14), (86, 5.0, 16), (100, 4.9, 18), (130, 4.9, 25), (150, 4.4, 20), (160, 3.9, 16), (170, 3.2, 8)]
ZOLLHOF = [(-179, 8.0), (-170, 7.9), (-150, 6.6), (-140, 5.2), (-126, 4.4), (-125.9, 2.6), (-100, 2.9), (-75, 2.6), (-73, 1.6),
           (-62, 2.4), (-50, 5.1), (-40, 5.6), (-25, 6.1), (-5, 6.0), (0, 4.4), (4, 3.2), (12, 4.2), (20, 5.4), (30, 7.5), (40, 8.9),
           (50, 9.8), (60, 10.5), (70, 11.2), (82, 11.5), (90, 12.5), (95, 13.7), (105, 13.4), (117, 12.4), (122, 11.0), (135, 9.0),
           (137, 7.0), (150, 5.4), (160, 3.2), (168, 3.0), (170, 5.6), (176, 6.2)]
HANGAR = [(-179, 3.4, 14), (-170, 3.9, 22), (-163, 3.9, 22), (-155, 2.6, 20), (-150, 1.6, 20), (-140, 1.6, 18), (-115, 1.6, 14),
          (-100, 1.8, 14), (-88, 1.6, 12), (-80, 1.8, 14), (-65, 2.2, 16), (-53, 2.6, 24), (-45, 2.6, 20), (-25, 2.2, 18), (0, 2.0, 16),
          (30, 1.9, 12), (35, 2.1, 12), (52, 2.6, 14), (64, 3.2, 13), (90, 3.5, 12), (113, 3.4, 11), (126, 3.0, 12), (140, 3.4, 20),
          (157, 4.2, 22), (174, 3.2, 22)]
SCENES = {
    # golden hour on a desert road between mountains, sun 6 degrees up: the road runs along the car, the
    # sun stands behind it in the opening view
    'sunset': dict(id='goegap_road', clamp=6.0, k=0.35, yaw=194.0, bg=(8192, 4096)),
    # old airfield, low warm sun from the side, hangar and poplars behind the car in the opening view
    'day': dict(id='derelict_airfield_02', clamp=6.0, k=0.35, yaw=100.0, ground=HANGAR, bg=(8192, 4096)),
    # riverside promenade at blue hour: the lit city across the water behind the car in the opening view,
    # sodium lamps on the paving
    'dusk': dict(id='neuer_zollhof', clamp=2.5, k=0.7, yaw=208.0, cap=0.93, ground=ZOLLHOF, bg=(8192, 4096)),
    # rooftop car park at night: purple sky, floodlights, dark tarmac; parked along the building
    'night': dict(id='rooftop_night', clamp=7.0, k=0.7, yaw=-32.0, lamps=60.0, cap=0.93, height=1.45, stand=(121, 3.6),
                    ground=ROOFTOP, bg=(8192, 4096)),
    # photo studios, lighting only (k=None): the rooms are too small and full of stands to stand in, but
    # their softboxes draw long clean highlights on the steel. White balance to neutral with `gain`.
    'softbox': dict(id='wooden_studio_08', clamp=1e9, k=None, overhead=0.5, gain=(1.21, 1.0, 0.70)),
    'softbox_b': dict(id='ferndale_studio_11', clamp=12.0, k=None, key=(94, 27), lamps=60.0),
    # runners-up
    'sunset_b': dict(id='sunset_in_the_chalk_quarry', clamp=4.0, k=0.35, yaw=194.0, bg=(8192, 4096)),
    'day_b': dict(id='nowhere_road', clamp=1.5, k=0.8, yaw=77.0, bg=(8192, 4096)),
}
DEFAULTS = dict(azimuth=None, yaw=0.0, cone=12.0, lamps=None, env=1024, bg=(4096,), quality=88, curve='soft', cap=0.96,
                gain=(1, 1, 1), height=1.6, ground=None, stand=None, budget=3_000_000,
                overhead=None, key=None)


def dirs(h, w):
    v = 1.0 - (np.arange(h) + 0.5) / h
    u = (np.arange(w) + 0.5) / w
    lat = ((v - 0.5) * np.pi).astype(np.float32)
    phi = ((u - 0.5) * 2 * np.pi).astype(np.float32)
    L, P = np.meshgrid(lat, phi, indexing='ij')
    d = np.stack([np.cos(P) * np.cos(L), np.sin(L), np.sin(P) * np.cos(L)], -1)
    domega = (2 * np.pi / w) * (np.pi / h) * np.cos(L)
    return d, domega


def lum(img):
    return img[..., 0] * 0.2126 + img[..., 1] * 0.7152 + img[..., 2] * 0.0722


def srgb(x):
    x = np.clip(x, 0, 1)
    return np.where(x <= 0.0031308, 12.92 * x, 1.055 * np.power(x, 1 / 2.4) - 0.055)


def encode(img, k, curve, cap):
    """backdrop pixels, 0..1. 'soft' squeezes the highlights (x / (1 + x)) instead of clipping them, so
    the sun, lamps and lit clouds keep their brightness in 8 bits; groundproj.js undoes it in the
    shader. `cap` limits how bright they come back."""
    x = img * k
    return srgb(np.minimum(x / (1 + x), cap) if curve == 'soft' else x)


def resize(img, w):
    if img.shape[1] == w:
        return img
    return cv2.resize(img, (w, w // 2), interpolation=cv2.INTER_AREA if img.shape[1] > w else cv2.INTER_CUBIC)


def turn(img, deg):
    """rotate the panorama about +Y: what was at azimuth a is now at a + deg"""
    return np.roll(img, int(round(deg / 360 * img.shape[1])), axis=1)


def split_key(img, clamp, cone, lamps, at=None):
    """-> map without the key light, its mean direction and its irradiance at normal incidence"""
    h, w = img.shape[:2]
    d, dom = dirs(h, w)
    Y = lum(img)
    over = np.maximum(Y - clamp, 0) * dom
    peak = cv2.GaussianBlur(over, (0, 0), w / 720, borderType=cv2.BORDER_REPLICATE)
    c = d[np.unravel_index(int(peak.argmax()), peak.shape)] if at is None else np.array(at)
    inside = d @ c >= np.cos(np.radians(cone))
    hot = (Y > clamp) & inside
    scale = np.where(hot, clamp / np.maximum(Y, 1e-6), 1.0)
    exc = img * (1 - scale)[..., None]
    wgt = lum(exc) * dom
    E = (exc * dom[..., None]).reshape(-1, 3).sum(0, dtype=np.float64)
    kd = (d * wgt[..., None]).reshape(-1, 3).sum(0, dtype=np.float64)
    if wgt.sum() > 0:
        kd /= np.linalg.norm(kd)
    else:                                    # nothing over the clamp: a token light from above (the viewer divides by its luma)
        kd, E = np.array([0, 1.0, 0]), np.full(3, 1e-3)
    out = img * scale[..., None]
    if lamps:
        s = np.where(~inside & (Y > lamps), lamps / np.maximum(Y, 1e-6), 1.0)
        out = out * s[..., None]
    return out, kd, E


def shadow(rest, kd, E):
    """how much light the floor loses where the key light is blocked: the opacity of a real shadow"""
    d, dom = dirs(*rest.shape[:2])
    sky = float((lum(rest) * np.maximum(d[..., 1], 0) * dom).sum())
    sun = float(E @ [0.2126, 0.7152, 0.0722]) * max(float(kd[1]), 0)
    return round(sun / max(sun + sky, 1e-6), 3)


def source(src, pid):
    for res in ('8k', '4k', '2k'):
        for p in (os.path.join(src, pid, f'{pid}_{res}.hdr'), os.path.join(src, f'{pid}_{res}.hdr')):
            if os.path.exists(p):
                return p
    raise SystemExit(f'{pid}: no .hdr in {src} (https://polyhaven.com/a/{pid})')


def prepare(name, spec, src, dst):
    s = {**DEFAULTS, **spec}
    img = cv2.imread(source(src, s['id']), cv2.IMREAD_ANYDEPTH | cv2.IMREAD_COLOR)[..., ::-1].astype(np.float32)
    img *= np.float32(s['gain'])
    small = resize(img, 2048) if img.shape[1] > 4096 else img      # 8k maps: light from a 2k copy
    yaw = s['yaw']
    if s['azimuth'] is not None:
        _, kd, _ = split_key(small, s['clamp'], s['cone'], None)
        yaw = s['azimuth'] - np.degrees(np.arctan2(kd[2], kd[0]))
    img, small = turn(img, yaw), turn(small, yaw)
    at = None
    if s['key']:
        a, e = np.radians(s['key'][0] + yaw), np.radians(s['key'][1])
        at = (np.cos(a) * np.cos(e), np.sin(e), np.sin(a) * np.cos(e))
    env, kd, E = split_key(small, s['clamp'], s['cone'], s['lamps'], at)
    cv2.imwrite(os.path.join(dst, f'{name}.hdr'), np.ascontiguousarray(resize(env.astype(np.float32), s['env'])[..., ::-1]))
    if s['overhead']:
        d, dom = dirs(*env.shape[:2])
        kd = np.array([0.05, 0.99875, 0.0])
        E = s['overhead'] * (env * (np.maximum(d[..., 1], 0) * dom)[..., None]).reshape(-1, 3).sum(0, dtype=np.float64)
    Y = lum(small)
    el, az = np.degrees(np.arcsin(kd[1])), np.degrees(np.arctan2(kd[2], kd[0]))
    entry = {'keyDir': [float(x) for x in kd], 'keyIrradiance': [float(x) for x in E],
             'keyLuma': float(E @ [0.2126, 0.7152, 0.0722]), 'keyElevation': round(float(el), 2), 'keyAzimuth': round(float(az), 2),
             'meanRadiance': float(Y.mean()), 'shadow': shadow(env, kd, E), 'yaw': round(float(yaw), 2),
             'source': s['id'], 'license': 'CC0 (Poly Haven)'}
    if s['k']:
        for i, w in enumerate(s['bg']):
            bg = (encode(resize(img, w), s['k'], s['curve'], s['cap'])[..., ::-1] * 255 + 0.5).astype(np.uint8)
            fn = f'{name}_bg.jpg' if i == 0 else f'{name}_bg_{w}.jpg'
            for q in range(s['quality'], 40, -3):
                jpg = cv2.imencode('.jpg', np.ascontiguousarray(bg), [cv2.IMWRITE_JPEG_QUALITY, q, cv2.IMWRITE_JPEG_PROGRESSIVE, 1,
                                                                      cv2.IMWRITE_JPEG_OPTIMIZE, 1])[1].tobytes()
                if len(jpg) <= s['budget']:
                    break
            with open(os.path.join(dst, fn), 'wb') as f:
                f.write(jpg)
        entry['backdropScale'] = s['k']
        if s['curve'] == 'soft':
            entry['backdropCurve'] = 'soft'
        entry['height'] = s['height']
        if s['stand']:
            a, m = np.radians(s['stand'][0] + yaw), s['stand'][1]
            entry['offset'] = [round(float(-m * np.cos(a)), 2), round(float(-m * np.sin(a)), 2)]
        if s['ground']:
            g = sorted(((a + yaw + 180) % 360 - 180, s['height'] / np.tan(np.radians(e)), *top) for a, e, *top in s['ground'])
            entry['ground'] = [[round(float(x), 2) for x in p] for p in g]
    return entry


if __name__ == '__main__':
    SRC, DST = sys.argv[1], sys.argv[2]
    os.makedirs(DST, exist_ok=True)
    want = []
    for a in sys.argv[3:]:
        name, _, rest = a.partition('=')
        if rest:
            fn, clamp, k, *az = rest.split(':')
            SCENES[name] = dict(id=fn, clamp=float(clamp), k=None if k == '-' else float(k), azimuth=float(az[0]) if az else None)
        want.append(name)
    path = os.path.join(DST, 'env.json')
    meta = json.load(open(path)) if os.path.exists(path) else {}
    for name in want or SCENES:
        meta[name] = prepare(name, SCENES[name], SRC, DST)
        print(name, json.dumps(meta[name]))
    json.dump(meta, open(path, 'w'), separators=(',', ':'))
