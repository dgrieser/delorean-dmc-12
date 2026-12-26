# Terrain and road of the race course

Made by `tools/course/terrain.py` and `tools/course/light.py`; drawn by `web/js/race/terrain.js` and `road.js`.

| File | What |
| --- | --- |
| `../ground.gz` | heights along the course, 1 m grid, 1 cm steps, packed. What is drawn, driven on and stood on. `../ground.bin` is the same unpacked, for the tools only |
| `far.gz` | heights of the whole 3 x 3 km, 4 m grid, packed the same way |
| `near.webp`, `far.webp` | colour of the bare ground: aerial photo without trees, houses, shadows and the old road |
| `cover.webp` | R forest floor, G rock and scree, B paths and yards |
| `layers.webp`, `relief.jpg` | seven photographic grounds below each other: colour relative to its mean; normal x, normal y, height |
| `street.webp`, `street-relief.jpg` | the same for asphalt, granite setts and pavement |
| `wear.webp` | R sealed cracks and seams, G newer and older asphalt, B open cracks; 8 m wide, 64 m long (own work) |
| `marks.bin` | per metre of the lap: pavement left, pavement right, kind of centre line, braking |
| `light.webp`, `light.json` | baked light, 1 m per pixel: R sun, G open sky, B sun past the hills alone |
| `*-s.*` | half size, for phones |

## Sources

- Terrain model (DGM1), surface model (DOM20) and aerial photos (DOP40): Bayerische Vermessungsverwaltung,
  www.geodaten.bayern.de, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), edited.
- Photographic grounds, all CC0:
  - [ambientCG](https://ambientcg.com): Grass004, Ground003, Ground067, Rock023, Asphalt023S, PavingStones070
  - [Poly Haven](https://polyhaven.com): grass_path_2, rocks_ground_01, asphalt_04, square_cobblestone

## Rebuild

`python -I tools/course/terrain.py <work dir> ground`, then `maps`, `marks`, `wear`, and `layers <dir with the CC0 pictures, 2K>`
(files named `<name>_Color.jpg` or `<name>_Diffuse.jpg` and so on). `python -I tools/course/light.py <work dir>` comes last,
after trees or houses have changed.
