# Village, houses, viaduct and retaining walls

Everything here is written by `tools/course/village.py`; do not edit by hand.

| File | Content |
| --- | --- |
| `village.bin.gz` | meshes in three levels of detail, fittings (windows, doors, balconies, fences ...) and their places |
| `surface_*.webp`, `relief_*.webp` | texture layers one below the other: colour, and normal (red, green) with roughness (blue) |
| `leaves.webp` | geraniums, petunias, flower beds and the edge of a clipped hedge |
| `*_s*.webp` | the same for phones |
| `solids.json` | what a car can hit: walls, fences and hedges along the road, outlines of houses, fountain, trailers and tractors, lamp posts |

## Build

    blender -b -P tools/course/village_props.py -- <layer dir>
    python -I tools/course/village_tex.py <texture dir> <layer dir>
    python -I tools/course/village.py <download dir> <work dir> <layer dir> plan|mesh [textures]

`plan` writes only `houses.npz` and `walls.npz` to the work directory. `mesh` needs the final ground of the
terrain (`web/assets/course/terrain`) and has to run again when the ground or the road changes. Order: `plan`, then
`terrain.py <work dir> maps` (it needs `houses.npz` and writes `yards.npy`, the paved ground), then `mesh`.

## Sources

- Footprints, eaves, ridges and roof faces: 3D building models LoD2, Bayerische Vermessungsverwaltung,
  www.geodaten.bayern.de, CC BY 4.0. Changed: a few houses moved out of the way of the road, one left out,
  facades, colours and fittings invented. The chapel at the entrance of the village, the inn's name, fences,
  hedges, maypole, fountain and bus stop are invented too.
- Textures from Poly Haven (polyhaven.com), CC0: white_stucco_02, old_planks_02, weathered_plank_siding,
  grey_roof_01, roof_09, grey_roof_tiles, rustic_stone_wall, rustic_stone_wall_02, concrete_layers_02,
  fine_grained_wood. Evened out and turned to neutral grey; the colours come from the meshes.
- Windows with curtains, flowers and hedge: modelled and rendered for this project. Firewood and house numbers: drawn by `village.py`.
- Lettering: DejaVu fonts (free licence), drawn into the texture.
