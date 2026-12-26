"""Prepare the photographed sky of the course (Poly Haven, CC0) for web/js/race/sky.js.

    python -I tools/course/sky.py <kloofendal_48d_partly_cloudy_puresky_8k.hdr>

The panorama is turned so that its sun stands at the azimuth of the course's one sun and squeezed in
height from 48 to 36 degrees. The sun itself is taken out: the DirectionalLight and the disc drawn by the
sky shader stand in for it. Only the half above the horizon is kept: rows run evenly from 0 to 90 degrees,
columns from azimuth -180 to 180 (atan2(z, x)), values are srgb(x / (1 + x)) with x = radiance * SCALE.
"""
import os, sys
import cv2
import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OUT = f'{ROOT}/web/assets/course/sky'
SUN = np.array([-0.7006, 0.5878, 0.4045]); SUN /= np.linalg.norm(SUN)
CLAMP, SCALE = 4.0, 0.8


def main():
    img = cv2.imread(sys.argv[1], cv2.IMREAD_ANYDEPTH | cv2.IMREAD_COLOR).astype(np.float32)
    H, W = img.shape[:2]
    Y = img @ np.array([0.0722, 0.7152, 0.2126], np.float32)
    r, c = np.unravel_index(cv2.GaussianBlur(np.minimum(Y, 5e3), (0, 0), 6).argmax(), Y.shape)
    sun_el, sun_az = 90 - (r + 0.5) / H * 180, (c + 0.5) / W * 360 - 180
    want_el, want_az = np.degrees(np.arcsin(SUN[1])), np.degrees(np.arctan2(SUN[2], SUN[0]))
    # no sun: soft clamp by luminance, then the ring of over-bright cloud round it loses its hard edge
    lum = np.maximum(Y, 1e-6); k = np.where(lum > CLAMP * 0.5, (CLAMP - (CLAMP * 0.5) ** 2 / np.maximum(lum, CLAMP * 0.5)) / lum, 1)
    img *= np.minimum(k, 1)[..., None]
    w, h = 8192, 2048
    el = 90 - (np.arange(h) + 0.5) / h * 90
    # source height for a height in the course's sky: 48 -> 36 degrees, straight below that, easing to the zenith
    s = np.interp(el, [0, want_el * 0.6, want_el, 60, 90], [1.2, 1.2 + (sun_el - 1.2) * 0.6, sun_el, sun_el + (90 - sun_el) * 0.53, 90])
    s = cv2.GaussianBlur(s.astype(np.float32).reshape(-1, 1), (1, 201), 40, borderType=cv2.BORDER_REPLICATE).ravel()
    az = (np.arange(w) + 0.5) / w * 360 - 180
    u = ((az - want_az + sun_az + 180) % 360) / 360 * W - 0.5
    mx, my = np.meshgrid(u.astype(np.float32), ((90 - s) / 180 * H - 0.5).astype(np.float32))
    pad = cv2.copyMakeBorder(img, 0, 0, 2, 2, cv2.BORDER_WRAP)
    sky = cv2.remap(pad, mx + 2, my, cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE).clip(0)
    x = sky * SCALE; x = x / (1 + x)
    x = np.where(x <= 0.0031308, 12.92 * x, 1.055 * np.power(x, 1 / 2.4) - 0.055)
    rng = np.random.default_rng(1)
    os.makedirs(OUT, exist_ok=True)
    for name, ww, hh, q in (('sky.jpg', 8192, 2048, 90), ('sky_lite.jpg', 2560, 512, 91)):
        p = cv2.resize(x.astype(np.float32), (ww, hh), interpolation=cv2.INTER_AREA) if ww != w else x
        p = np.clip(p * 255 + rng.uniform(-0.5, 0.5, p.shape), 0, 255)       # dither: the blue must not band
        cv2.imwrite(f'{OUT}/{name}', (p + 0.5).astype(np.uint8), [cv2.IMWRITE_JPEG_QUALITY, q, cv2.IMWRITE_JPEG_PROGRESSIVE, 1, cv2.IMWRITE_JPEG_OPTIMIZE, 1])
        print(name, os.path.getsize(f'{OUT}/{name}'))
    # how much light the sky gives a level surface
    e = np.radians(el); dom = (2 * np.pi / w) * (np.pi / 2 / h) * np.cos(e) * np.sin(e)
    print('sun was at', sun_el, sun_az, 'now', want_el, want_az, 'sky irradiance rgb', (sky[..., ::-1] * dom[:, None, None]).sum((0, 1)).round(3))
    print('horizon', sky[-60:-20].mean((0, 1))[::-1].round(3))


main()
