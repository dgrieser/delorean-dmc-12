# Cars of the race

Everything here is made from files that are already in this repository or by the game itself. Nothing was
downloaded, and the sounds of the race (`web/js/race/sound.js`) are computed in the browser.

| File | What it is | Made from | By |
| --- | --- | --- | --- |
| `race.json`, `race.bin` | the DeLorean in four levels of detail (85k, 38k, 16k and 4k triangles), its wheels and the shapes that cast its shadow | `web/assets/donor/car.*` and `wheels.*` (credits below) | `tools/model/race_car.py` |
| `seat.json`, `seat.bin` | shorter index lists for the full car: the triangles that can be seen from the driver's seat or in the mirrors | the same donor files and a view list from `tools/model/seat_view.mjs` | `tools/model/race_car.py --seat` |
| `probes.json`, `probes.webp` | what the steel reflects: 338 small views all round, one every 20 m of the lap | pictures of the course, taken by the game | `tools/course/probes.mjs` |

The wheels come from ["DeLorean wheels"](https://sketchfab.com/3d-models/delorean-wheels-813336c9381a4772a8a1ed1e7c6fae42)
by [Peter_D](https://sketchfab.com/better_peter), licensed [CC BY 4.0](http://creativecommons.org/licenses/by/4.0/); they
were simplified and merged for the race. The body comes from the imported car, whose source is noted in the
credits of the main README.

Start numbers, roundels, stripes and sun strips are drawn by `web/js/race/car-looks.js` when the race loads.

## Making them again

The web server must be running on port 8123 for the two browser tools. Call them from `tools/`.

```sh
python tools/model/race_car.py                       # about a minute, up to 8 GB of memory
cd tools && node model/seat_view.mjs view.json       # after a change to the cabin or to the seat camera
python model/race_car.py --seat view.json
node course/probes.mjs                               # after every change to the scenery or the sun
```
