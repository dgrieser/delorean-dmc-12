# Forest: sources

| File | Made from | By |
| --- | --- | --- |
| `trees.bin`, `trees.json`: 90,000 trees with place, height, width, colour, kind and shade; `cover.webp`: what grows on the ground | Surface model (DOM20), terrain model (DGM1) and aerial photographs (DOP40) of the [Bayerische Vermessungsverwaltung](https://www.geodaten.bayern.de), CC BY 4.0, changed: trees found in the difference of the two models, cleared from the road, planted along the made-up forest road | `tools/course/forest.py` |
| `conifer.webp`, `conifer_n.webp`: branches and bark of Norway spruce | Twigs and bark of [Fir Tree 01](https://polyhaven.com/a/fir_tree_01), Poly Haven, CC0, set along generated branches | `tools/course/forest_sprays.py`, `forest_cards_spruce.py`, `forest_atlas.py` |
| `broad.webp`, `broad_n.webp`: boughs of beech, maple and hazel, two barks | Leaves [LeafSet024](https://ambientcg.com/view?id=LeafSet024), [LeafSet010](https://ambientcg.com/view?id=LeafSet010), [LeafSet014](https://ambientcg.com/view?id=LeafSet014), bark [Bark007](https://ambientcg.com/view?id=Bark007), ambientCG, CC0, on generated twigs | `forest_cards_leaves.py`, `forest_atlas.py` |
| `plants.webp`, `plants_n.webp`: grass, flowers, ferns, nettles, shrubs | [Grass Medium 01](https://polyhaven.com/a/grass_medium_01), [Grass Medium 02](https://polyhaven.com/a/grass_medium_02), [Dandelion 01](https://polyhaven.com/a/dandelion_01), [Celandine 01](https://polyhaven.com/a/celandine_01), [Fern 02](https://polyhaven.com/a/fern_02), [Nettle Plant](https://polyhaven.com/a/nettle_plant), [Shrub 04](https://polyhaven.com/a/shrub_04), Poly Haven, CC0; seed heads [Foliage002](https://ambientcg.com/view?id=Foliage002), [Foliage003](https://ambientcg.com/view?id=Foliage003), ambientCG, CC0; umbels, daisies, clover and sage are modelled by the script | `forest_cards_plants.py`, `forest_atlas.py` |
| `floor.webp`, `floor_n.webp`, `floor.bin`: mossy rocks, a fallen trunk, a stump | [Rock Moss Set 01](https://polyhaven.com/a/rock_moss_set_01), [Rock Moss Set 02](https://polyhaven.com/a/rock_moss_set_02), [Dead Tree Trunk 02](https://polyhaven.com/a/dead_tree_trunk_02), [Tree Stump 01](https://polyhaven.com/a/tree_stump_01), Poly Haven, CC0, thinned out | `forest_floor.py`, `forest_atlas.py` |
| `cards.json`: where each picture lies in its atlas | | `forest_atlas.py` |

`_n` = normal (red, green) and shade between the leaves (blue). `_s` = half size, for phones, which do without the
normals of trees and plants.

`tools/course/forest_cards.py` lists the commands in their order; `forest_fetch.py` downloads the CC0 sources.
The pictures of whole trees for the distance are not files: the game takes them itself when a race is loaded.
