"""Tiling surfaces of the village and the bridges, from CC0 photographs (Poly Haven, 1k: Diffuse, nor_gl,
Rough, AO as <source dir>/<id>_{d,n,r,a}.jpg).

    python -I tools/course/village_tex.py <source dir> <layer dir>

One square picture per layer: <n>_c.png colour, evened out and neutral on average (the mesh carries the
tint), <n>_n.png with the slope in R and G and the roughness in B. Mean colour is 0.25 linear, so the
shader multiplies by four.
"""
import os, sys
import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter

SIZE = 1024
# layer: source, share of its own hue kept, large blotches kept, depth of the cavities, slope, roughness offset
LAYERS = [('white_stucco_02', 0.5, 0.35, 0.8, 0.9, 0.05),                # 0 plaster
          ('old_planks_02', 0.8, 0.75, 1.0, 1.0, 0.0),                   # 1 upright boards
          ('weathered_plank_siding', 0.7, 0.8, 1.0, 1.0, 0.0),           # 2 lying boards
          ('grey_roof_01', 0.6, 0.55, 1.0, 1.0, 0.0),                    # 3 shingles
          ('roof_09', 0.75, 0.55, 1.0, 1.0, 0.0),                        # 4 pantiles
          ('grey_roof_tiles', 0.35, 0.5, 1.0, 1.0, 0.0),                 # 5 concrete tiles
          ('rustic_stone_wall', 0.55, 0.6, 1.0, 1.1, 0.0),               # 6 dressed limestone
          ('rustic_stone_wall_02', 0.6, 0.6, 1.0, 1.0, 0.0),             # 7 dry stone
          ('concrete_layers_02', 0.8, 0.8, 0.8, 1.0, 0.0),               # 8 concrete
          ('fine_grained_wood', 0.6, 0.6, 0.8, 1.0, 0.0)]                # 9 planed wood
lin = lambda v: np.where(v <= 0.04045, v / 12.92, ((v + 0.055) / 1.055) ** 2.4)
srgb = lambda v: np.where(v <= 0.0031308, v * 12.92, 1.055 * np.clip(v, 1e-9, None) ** (1 / 2.4) - 0.055)


def picture(path):
    return np.asarray(Image.open(path).convert('RGB').resize((SIZE, SIZE), Image.LANCZOS)).astype(np.float64) / 255


def main():
    src, out = sys.argv[1], sys.argv[2]
    os.makedirs(out, exist_ok=True)
    for k, (name, hue, blotch, cavity, slope, rough) in enumerate(LAYERS):
        c = lin(picture(f'{src}/{name}_d.jpg'))
        c = np.stack([c[..., i] / np.maximum(c[..., i].mean(), 1e-4) for i in range(3)], -1)
        big = np.stack([gaussian_filter(c[..., i], SIZE / 9, mode='wrap') for i in range(3)], -1)
        c = c / big ** (1 - blotch)
        grey = c.mean(-1, keepdims=True)
        c = grey + (c - grey) * hue
        ao = picture(f'{src}/{name}_a.jpg')[..., :1]
        c = c * (1 - cavity * 0.75 * (1 - ao / ao.max()))
        c = np.clip(c / c.mean() * 0.25, 0, 1)
        Image.fromarray((srgb(c) * 255 + 0.5).astype(np.uint8)).save(f'{out}/{k}_c.png')
        n = picture(f'{src}/{name}_n.jpg') * 2 - 1
        r = picture(f'{src}/{name}_r.jpg')[..., 0]
        n = np.stack([n[..., 0] * slope, n[..., 1] * slope, np.clip(r + rough, 0.05, 1) * 2 - 1], -1)
        Image.fromarray(np.clip(n * 127.5 + 127.5, 0, 255).astype(np.uint8)).save(f'{out}/{k}_n.png')
        print(k, name, 'rough %.2f' % r.mean(), 'contrast %.2f' % (c.std() / 0.25))


main()
