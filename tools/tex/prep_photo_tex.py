"""Prepare the CC0 texture sets (ambientCG, Poly Haven) for the viewer: web/assets/tex/{cabin,ground}.

usage: python3 -I tools/tex/prep_photo_tex.py <dir with 1K sets> <dir with 2K sets> [dst = web/assets/tex]

1K sets: Leather037, Plastic004, Plastic012A, Carpet012, Fabric063, Asphalt025A (ambientCG);
2K set: concrete_floor_worn_001 (Poly Haven). Each lies in <dir>/<set>/<name>_<Color|Roughness|...>.jpg.

Every set keeps its scan's relief; colour is neutralised so that the material colour decides the hue,
and roughness is moved to the range of the real part. Normal maps are OpenGL (+Y up). Colour maps are
sRGB, all others linear. All of it wraps, filters work on the torus.
"""
import glob, os, sys
import cv2
import numpy as np

A, B = sys.argv[1:3]
DST = sys.argv[3] if len(sys.argv) > 3 else os.path.join(os.path.dirname(os.path.abspath(__file__)), '../../web/assets/tex')


def load(root, pid, kind, grey=False):
    p = [f for f in glob.glob(f'{root}/{pid}/*_{kind}.jpg')][0]
    m = cv2.imread(p, cv2.IMREAD_COLOR).astype(np.float32)[..., ::-1] / 255
    return m[..., 0] if grey else m


def save(use, name, m, q=90):
    os.makedirs(f'{DST}/{use}', exist_ok=True)
    m = (np.clip(m, 0, 1) * 255 + 0.5).astype(np.uint8)
    if m.ndim == 3:
        m = np.ascontiguousarray(m[..., ::-1])
    # 4:4:4 for maps whose channels are data
    samp = cv2.IMWRITE_JPEG_SAMPLING_FACTOR_420 if name.endswith('_c') else cv2.IMWRITE_JPEG_SAMPLING_FACTOR_444
    cv2.imwrite(f'{DST}/{use}/{name}.jpg', m, [cv2.IMWRITE_JPEG_QUALITY, q, cv2.IMWRITE_JPEG_SAMPLING_FACTOR, samp, cv2.IMWRITE_JPEG_OPTIMIZE, 1])


def lin(x):
    return np.where(x <= 0.04045, x / 12.92, ((x + 0.055) / 1.055) ** 2.4)


def srgb(x):
    x = np.clip(x, 0, 1)
    return np.where(x <= 0.0031308, 12.92 * x, 1.055 * np.power(x, 1 / 2.4) - 0.055)


def low(m, su, sv):
    """wrapping gaussian blur, sigmas in pixels along U and V"""
    h, w = m.shape
    fu, fv = np.fft.rfftfreq(w)[None], np.fft.fftfreq(h)[:, None]
    return np.fft.irfft2(np.fft.rfft2(m) * np.exp(-2 * np.pi ** 2 * ((su * fu) ** 2 + (sv * fv) ** 2)), s=m.shape).astype(np.float32)


def flat(m, s):
    """remove blotches larger than s pixels, keep the mean"""
    return m - low(m, s, s) + m.mean()


def to(m, mean, sd):
    return (m - m.mean()) / max(m.std(), 1e-6) * sd + mean


def neutral(c, level, tint=(1, 1, 1), contrast=1.0, even=0):
    """colour scan -> one hue at a mean linear albedo, with the scan's own light and dark"""
    Y = lin(c) @ np.float32([0.2126, 0.7152, 0.0722])
    if even:
        Y = np.maximum(flat(Y, even), 0)
    Y = (Y / Y.mean()) ** contrast
    return srgb((Y * level / Y.mean())[..., None] * np.float32(tint))


def level_normal(n):
    """take out a constant tilt of the scan"""
    v = n * 2 - 1
    v[..., :2] -= v[..., :2].mean((0, 1))
    v /= np.linalg.norm(v, axis=-1, keepdims=True)
    return v * 0.5 + 0.5


# seats, dash cover, gear boot: small even pebble
save('cabin', 'hide_n', level_normal(load(A, 'Leather037', 'NormalGL')))
save('cabin', 'hide_r', to(load(A, 'Leather037', 'Roughness', 1), 0.50, 0.07))
# moulded dash plastic: grain of one scan, calm wear of another (its own is a dirty wall)
save('cabin', 'plastic_n', level_normal(load(A, 'Plastic004', 'NormalGL')))
save('cabin', 'plastic_r', to(load(A, 'Plastic012A', 'Roughness', 1), 0.58, 0.035))
# cut pile carpet, charcoal
save('cabin', 'carpet_c', neutral(load(A, 'Carpet012', 'Color'), 0.045, (1, 1, 1.02), 0.9, 96))
save('cabin', 'carpet_n', level_normal(load(A, 'Carpet012', 'NormalGL')))
# headliner: fine knit, mid grey to be tinted
save('cabin', 'headliner_c', neutral(load(A, 'Fabric063', 'Color'), 0.18, (1, 1, 1), 0.8, 96))
save('cabin', 'headliner_n', level_normal(load(A, 'Fabric063', 'NormalGL')))
# showroom floor (web/js/stage.js): tone, roughness and slope of sealed concrete in one map, each around 0.5
c, r, n = (load(B, 'concrete_floor_worn_001', k) for k in ('Color', 'Roughness', 'NormalGL'))
pack = lambda m: cv2.resize(0.5 + np.clip((m - m.mean()) / m.std() * 0.133, -0.5, 0.5).astype(np.float32), (1024, 1024), interpolation=cv2.INTER_AREA)
save('ground', 'concrete', np.stack([pack(c @ np.float32([0.299, 0.587, 0.114])), pack(r[..., 0]), pack(n[..., 0] - n[..., 1])], -1), 88)
save('ground', 'asphalt_c', load(A, 'Asphalt025A', 'Color'))
save('ground', 'asphalt_n', level_normal(load(A, 'Asphalt025A', 'NormalGL')))
save('ground', 'asphalt_r', load(A, 'Asphalt025A', 'Roughness', 1))
