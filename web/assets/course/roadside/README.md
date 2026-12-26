# Roadside: sources

| File | Made from | By |
| --- | --- | --- |
| `skin.webp`, `skin-s.webp` (phone): colour of 11 surfaces, one below the other | wood: [Rough Wood](https://polyhaven.com/a/rough_wood), bark: [Knotted Pine Bark](https://polyhaven.com/a/knotted_pine_bark), rock: [Rock Boulder Dry](https://polyhaven.com/a/rock_boulder_dry), all Poly Haven, CC0. Steel, straw, hay, cut logs, paint, signs, boards and cloth are drawn by the script | `tools/course/roadside_tex.py` |
| `relief.webp`, `relief-s.webp` (phone): red, green = normal, blue = roughness | the same | `tools/course/roadside_tex.py` |
| `roadside.json`: what stands where | the course, its ground and trees; placed by rules | `tools/course/roadside.py` |
| `solids.json`: what a car can hit. `segments` [x0, z0, x1, z1, half thickness], `circles` [x, z, radius], and `items`, the same along the road { s0, s1, side, lateral, height, kind } | the same | `tools/course/roadside.py` |

Lettering on signs and boards: D-DIN by Datto, Inc. and Anton by Vernon Adams, both SIL Open Font License 1.1.
Only pictures of the letters are used, no font is delivered.

The signs follow the German road traffic regulations (StVO), whose signs are official works free of copyright.
The race, its boards and flags are invented; no real sponsor or brand is shown.
