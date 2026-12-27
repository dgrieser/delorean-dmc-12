# Sky and distant mountains: sources

| File | Made from | By |
| --- | --- | --- |
| `sky.jpg`, `sky_lite.jpg` (phone) | [Kloofendal 48d Partly Cloudy (Pure Sky)](https://polyhaven.com/a/kloofendal_48d_partly_cloudy_puresky), Poly Haven, CC0. Sun taken out, turned to azimuth 240 degrees and lowered to 36 degrees | `tools/course/sky.py` |
| `far_full.bin`, `far_lite.bin` (phone): shape of the land from 1.45 km to 32 km around the course | Digitales Geländemodell 1 m (DGM1), Bayerische Vermessungsverwaltung - [www.geodaten.bayern.de](https://geodaten.bayern.de/opengeodata/), CC BY 4.0, reduced to 5 m; elsewhere Copernicus DEM GLO-30 | `tools/course/mountains.py` |
| `far.jpg`, `far_lite.jpg` (phone): colour with sun, shade and sky light painted in | Digitale Orthophotos 40 cm (DOP40), Bayerische Vermessungsverwaltung - [www.geodaten.bayern.de](https://geodaten.bayern.de/opengeodata/), CC BY 4.0; south and east of the border the orthophoto of [basemap.at](https://basemap.at), CC BY 4.0. Both coarsened, matched in colour and relit | `tools/course/mountains.py` |

Copernicus DEM: produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH
2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved.

The race remaps the sky to an 18° sun. The shipped meshes include a per-vertex lighting
correction for the original mountain photographs, computed by `tools/course/relight.py`.
A full survey build uses `mountains.py` to bake the new light directly into the textures.

Downloads for the mountains: `tools/course/fetch_far.py`.
