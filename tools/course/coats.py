"""Generate the six coat strips for meadow-models.js, with a white strip for plain vertex colours.
Run python3 tools/course/coats.py from any directory. Requires NumPy and Pillow.
"""
from pathlib import Path
import numpy as np
from PIL import Image

rng = np.random.default_rng(515)
W, H = 512, 256
y, x = np.mgrid[0:H, 0:W] / np.array([H, W])[:, None, None]


def noise(w, h):
    src = Image.fromarray(rng.standard_normal((h, w)).astype('f'))
    return np.asarray(src.resize((W, H), Image.Resampling.BICUBIC))


def blend(a, b, amount):
    t = np.clip(amount, 0, 1)[:, :, None]
    return np.asarray(a) * (1 - t) + np.asarray(b) * t


def coat(i, colour):
    silk = noise(160, 224) * .03 + noise(350, 144) * .04 + noise(W, H) * .043
    ripple = noise(9, 6) * .07 + noise(30, 21) * .034 + noise(87, 51) * .023
    v = y + .14 * ripple + .04 * silk
    if i < 3:
        # White stockings and underline. Fleckvieh, black pied and a warm solid brown.
        white = ((.24 if i < 2 else .12) - v) * 55 + .5
        if i < 2:
            patch = noise(6, 4) + noise(13, 9) * .5 + noise(26, 18) * .19 + ripple + silk
            white = np.maximum(white, (patch - (.42 if i == 0 else -.05)) * 12)
        rgb = blend(colour, [230, 219, 196], white)
    else:
        rgb = blend(colour, [65, 41, 28], (v - .69) * 4.3)
        if i == 5:
            # Offset rows of pale spots fade into the flanks of the juvenile.
            dots = np.zeros_like(y)
            for row in range(4):
                for u in np.arange(.16, .80, .05):
                    dx = x - u - .024 * (row % 2) + rng.normal(0, .009)
                    dy = v - .65 - row * .047 + .04 * np.sin(u * 8) + rng.normal(0, .013)
                    dots = np.maximum(dots, (1 - (dx / .013)**2 - (dy / .016)**2) * rng.uniform(.3, 1.8))
            rgb = blend(rgb, [245, 220, 175], dots)
        rump = (1 - ((x - .115) / .16)**2 - ((v - .72) / .16)**2) * 8
        rgb = blend(rgb, [222, 192, 151], np.maximum(rump, (.53 - v) * 23))
    return rgb * (1 + silk + ripple)[:, :, None]


colours = [[141, 63, 31], [40, 35, 32], [152, 100, 64], [125, 78, 44], [159, 92, 48], [171, 94, 44]]
strips = [coat(i, colour) for i, colour in enumerate(colours)]
# A neutral band for fur on the neck and face followed by plain white.
grain = rng.normal(244, 12, size=(48, W, 1))
strips.append(np.repeat(grain, 3, axis=2))
strips.append(np.full((16, W, 3), 255))
atlas = np.clip(np.vstack(strips), 0, 255).astype('uint8')
out = Path(__file__).resolve().parents[2] / 'web/assets/course/forest/coats.webp'
Image.fromarray(atlas).save(out, quality=82, method=6)
