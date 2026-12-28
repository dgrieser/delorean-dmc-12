# delorean-dmc-12

An interactive, browser-based DeLorean DMC-12 showing the supplied FBX car, rigged to the
existing controls. The earlier procedural body, cabin and engine remain available through
`?model=original`, including fitted donor mirrors and Peter_D's wheels.

## Run it

Live: <https://dgrieser.github.io/delorean-dmc-12/> (GitHub Pages, deployed from `web/` on every
push to `main` that touches it, see `.github/workflows/pages.yml`).

Locally:

```bash
cd web
python3 -m http.server 8000
# open http://localhost:8000
```

three.js 0.170 loads from jsDelivr, so the page needs internet access. Add `?env=` with
`showroom` (default), `studio`, `day`, `sunset`, `dusk` or `night` to start in a scene,
`?rain=0.5` to start in the rain (0 to 1), `?race` to start with the race,
or `?lite` to force the lighter mode used on phones.

## What you can do

| Area | Controls |
|---|---|
| **Cameras** | Orbit, free roam (WASD/QE, Shift = fast, drag to look), driver seat, passenger seat, cinematic. Touch free roam: one finger looks, two fingers pan sideways/up/down, pinch moves closer/farther. Seat views: drag to look, pinch or scroll to zoom. Both seats follow the wipers, windows, lights, fan, radio, glovebox and visors. Use the panel to look toward either door, the bonnet, engine cover, gear lever, handbrake, indicators or horn. Presets show the engine bay, front trunk, wheel, open doorway and ignition key. It hides behind the wheel hub, so the driver leans over to it, also when the key is turned from the panel or with K. |
| **Body** | Gull-wing doors with a torsion-bar + gas-strut model, bonnet (hinged at the nose, as on the real car) and louvred engine cover on gas struts. Panels swing, settle and latch, with sound. |
| **Cabin controls** | Every control is a separate part that moves the way the real one does, and works in 3D: tap, hold or drag it. The panel buttons and keys move the same parts. See the table below. |
| **Ignition** | Off → Acc → On → Start (hold). The key turns through its four positions with the fob swinging from it, the starter cranks, the V6 fires with a cold-start fast idle that settles as the coolant warms. Rev limiter at 6400 rpm. |
| **Instruments** | 85 mph speedometer with a km/h inner scale and odometer, 8000 rpm tach, volts, coolant, oil pressure and fuel. Each needle has its own dynamics (fast magnetic movements, slow bimetal ones). Bulb check at key-on, plus warning lamps (brake, oil, charge, door, fuel, beam, indicators), panel illumination, console clock and radio display. |
| **Lights** | Park, low and high beam whose sealed-beam pattern falls on road, walls and rain; on main beam all four lamps burn on their high coils and the low coils go out. Flash-to-pass, indicators and hazards at 85 flashes/min with relay clicks, brake and reverse lamps, side markers, door-edge lamps, and a dome lamp that stays on for ten seconds after the doors close. The bulbs have warm-up and cool-down time. |
| **Rain and wipers** | Dry, rain or heavy rain: drops land on the glass, merge and run, the ground gets wet and mirrors the car. Interval, low (45/min) and high (60/min) wipes clear what the blades pass over; the washer sprays from the arms and is followed by three strokes. The motor needs the ignition; without it the blades stop where they are. |
| **Mirrors** | Both door mirrors and the interior mirror show the real scene from the viewer's eye position. The interior mirror tilts to its night position; the door mirrors turn with the joystick in the driver's door. |
| **Race** | The yellow Race button or `G`: laps against up to five other DeLoreans on a mountain road in the Allgäu, with touch, gamepad or keyboard. See [The race](#the-race). |
| **Scenes** | Showroom: a dark hall with a softbox ceiling, light strips and a worn concrete floor that reflects the car. Studio: a white cyclorama under a car-photography light set that turns with the camera like the photographer's. Day, sunset, dusk and night are photographic HDRIs projected onto the ground, with a shadow-casting key light measured from the photo. |
| **Trim** | Grey or black hide interior. |

What the driver does on a DMC-12, and what moves here:

| Function | Control |
|---|---|
| Lights off / parking / low | Round push button left of the HVAC mode knob, pushed in steps |
| Main beam, flash | Left stalk pushed away (latched), pulled towards the wheel (sprung) |
| Indicators, horn | Left stalk up = right, down = left, cancelled by the steering wheel; horn: push the end of the left stalk |
| Hazard lights | Round push button right of the mode knob |
| Wipers, washer | Right stalk one / two notches up = slow / fast, tapped down = interval; washer: push the end of the stalk |
| Ignition | Key on the right of the steering column: tap for the next position, hold at On to crank, tap at On to turn it back |
| Gears | Clutch pedal, then the lever dragged through its gate: R, 1-2, 3-4 and 5 lie side by side; it is lifted over a stop into reverse |
| Handbrake | Lever beside the door sill; its button is pressed to let it down |
| Windows, rear heater, door locks | Rockers on the centre console, plungers in the door panels |
| Doors, bonnet, engine cover | Release levers in the door cups, under the dash and behind the driver |
| Heater, radio, instrument lighting | Mode, temperature and fan knobs; volume and tuning knobs; dimmer knob ahead of the gear lever |
| Glovebox, ashtray, visors, trip meter, cigar lighter, dome lamp | The part itself |

Sources are the 1981 owner's manual, the workshop and training manuals and the
[DeLorean owners' knowledge base](https://delorean.smartertrack.com/kb/). `web/js/controls.js`
holds the mapping.

Press `?` for the keyboard map. Drag **Controls** to resize the panel or tap it to fold or
unfold. The header keeps the race flag, language, sound, help and visibility buttons within
reach when folded. Use **EN** or **DE** to override the browser language. The choice is saved
on this device. **Body** includes the switch between black and grey leather.

## Sound and radio

Sound is on by default and starts on the first interaction allowed by the browser.
Use the speaker button in the panel or race, or press **M**. They share one setting
until you reload the page. The reset arrow restores the garage, including the browser
language and panel height. Race options and best times are kept. Try the starter from the driver's seat and again behind the car.

The stock PRV sound is an approximation. The original effects and radio music were generated
with the Sound plugin (Audiogen). Bird calls use blackbird, robin, chaffinch and great tit phrases
from mittwald-game. Impacts layer a short chassis resonance under the material and panel sounds. The engine layers are designed sounds, not field recordings
of a particular car. The Web Audio model in `web/js/prv.js` blends four engine loops by RPM
and throttle with the PRV's alternating 150° and 90° firing intervals, induction, valve gear
and starter. The listening position, doors and windows change the balance between the cabin
and the outside world. The showroom adds short reflections from the walls.
The horn pairs the original generated sample at about 404 Hz with a second layer at about 500 Hz.
Each note has its own attack and release.

The effects in `web/assets/audio/` are packed as mono FLAC files. The end positions in
`web/js/samples.js` count frames at 32 kHz. Sound loads the shared car effects once.
The race adds a separate set of road, impact, landscape and starting signal sounds.

Press **Y** for radio power or **Shift+Y** to scan in either mode. Powering up again selects
the next station. Try 88.5 MHz for rock, 98.5 for synth pop and 105.1 for soul. Each station
loops a 32-second instrumental and keeps its place while you tune away. The display
follows the scan, with white noise and tuning sweeps between stations and
partial reception one click away. The radio draws accessory power and cuts out while cranking.

Choose rain before entering the race or use `?race&rain=0.8`. Wiper speed follows the preset
in the race. Listen for spray on asphalt, grit on the shoulder, grass in the meadows, and
the front and rear wheels crossing the viaduct joints. Water is audible near the gorge and
village fountain. Engine reflections change between the forest, open slopes and village.
As you pass each pasture, a cow calls from the herd. Two calls made with the Sound plugin
alternate, with direction, volume and pitch following the camera's movement past the cow.

## The race

One closed lap of 6.8 km at Bad Hindelang with 221 m of climb: up the hairpins of the real Jochstrasse,
over a viaduct across the gorge, down a fast forest road and through the village of Bad Oberdorf. Terrain,
hairpins, village streets and houses follow the official survey of Bavaria; the viaduct and the forest
road are made up to close the loop. Choose one to three laps, none to five opponents and one of three
levels. Opponents adjust how hard they drive to keep the field together. The game operates the clutch
and shifts the five-speed for you. Traction control, ABS, gentle stability help and a light pull along the road are always on. A warning sign
announces each sharp bend with a speed for it; the plate turns red when it is time to brake.

| | Keyboard | Gamepad | Touch |
|---|---|---|---|
| Steer | ← → or A D | left stick, d-pad | left thumb: slide pad, arrow buttons or tilting the phone |
| Accelerate, brake | ↑ ↓ or W S, Space brakes | RT or A, LT or B or X | pedals under the right thumb, automatic acceleration on request |
| Handbrake slide | F | X | both pedals |
| Instant replay | V | pause menu | pause menu |
| Camera, look back | C, B | Y, LB | camera button |
| Back to the road, horn | R, H | View, RB | button when off road or stuck |
| Pause and settings | P, Esc | Menu | pause button |

Tap the handbrake as you turn in, then release it and steer out of the slide.
Drive off the road and explore the surrounding terrain. The car can roll over and stays intact.
Trees and buildings beyond the roadside have solid trunks and walls. Recovery is manual. Press R or tap **Back to the road** to return to the last safe stretch.
Cattle and deer walk between grazing spots, chew and look up as the car passes. Their movements
follow the race clock, including in slow motion and when you rewind. Look for paragliders over the valley.
Shortcuts do not advance the lap. Bales, signs and markers can fly loose, and guardrails retain dents until you restart.

Press V during a race or choose **Instant replay** from pause or results. The replay starts
nine seconds back and keeps up to thirty seconds. Drag the timeline to scrub, tap the skip
buttons to jump five seconds, or tap the camera and speed buttons to cycle views and playback rates.
Action opens by default and changes angles for slides, jumps and impacts. Choose **Free**
to orbit the car by dragging and zoom with the wheel or a pinch, even while paused.
Trackside and the driving views remain available. Speeds cycle through 1×, ½×, ¼×, ⅛×,
2× and 8×. On a gamepad, press A to play or pause, Y to change camera, X to change speed
or left and right to skip two seconds.
V, Esc, the B button or Exit returns to the race or menu.

The pause menu’s **Speed effects** switch adds motion blur at the edges from 54 km/h
and subtle camera vibration above 112 km/h. It starts on and remembers your choice. The system’s reduced
motion setting suppresses both effects.

Braking at a standstill engages reverse. Views: chase, far, bonnet, bumper, cockpit and trackside television.
All cars use the demo's stainless finish, trim and plate, with simplified exterior meshes for racing.
The stock torque curve and gearing follow the [DMC-12 owner's manual](https://europartsinc.com/dmc/DMC-12_Owners_Manual.pdf#page=39)
(130 hp at 5500 rpm, 208 Nm at 2750 rpm). Warm idle is 775 rpm per the
[technical manual](https://www.europartsinc.com/dmc/DMC_Technical.pdf#page=115).
The flat-road test covers 60 mph in about 10 seconds and the quarter mile in 17.8 seconds.
The [period Road & Track test](https://www.roadandtrack.com/car-culture/classic-cars/reviews/a27099/1982-delorean-dmc-12-road-test/)
reported 10.5 and 17.9 seconds. Stock lap records are saved separately from the old prototype times.

How the course is made (`tools/course/`, from open geodata):

```
fetch.py, fetch_far.py           downloads: 1 m terrain, surface model, aerial photos, 3D buildings
layout.py                        traces the real road, searches the made-up road under a gradient limit,
                                 solves the height profile; writes web/assets/course/line.*
terrain.py, mountains.py         ground carved for the road, ground maps; mountains out to 32 km
forest.py                        finds the real trees in the surface model, tree and plant pictures
coats.py                         coat patterns for cattle, calves, deer and fawns
village.py, village_*.py         houses from the 3D building model, viaduct, retaining walls
roadside.py, roadside_tex.py     rails, posts, signs, straw bales, start gantry
sky.py, light.py, probes.mjs     sky, baked sun and shade, reflections along the lap
relight.py                       rebuild the afternoon lighting from the published meshes without the survey
trackside.py, trunks.py          television cameras; tree trunks a car can hit
```

After moving walls, run `village.py ... plan`, `terrain.py ... walls` and `village.py ... mesh` first. After moving
trees, houses or walls, run in this order: `forest.py`, then `trunks.py`, `roadside.py`, `trackside.py` and
`terrain.py ... maps`, then `light.py`, last `probes.mjs`. The arguments are at the top of each script.
Pictures of surfaces and plants are separate downloads, listed in `web/assets/course/*/README.md`.

`web/js/race/race.js` ties the parts together: `course.js` (the road as data), `world.js` and its parts
`terrain.js`, `road.js`, `forest*.js`, `meadows.js`, `meadow-models.js`, `village.js`, `roadside.js`, `sky.js`; `physics.js`, `rivals.js` and
`game.js` (driving, opponents, rules; no rendering, so they run in Node); `input.js`, `touch.js`, `hud.js`,
`cams.js`; `garage.js`, `car-looks.js`, `reflections.js`, `effects.js`, `sound.js`. Nothing of it is downloaded
before a race starts.

`node tools/racetest.mjs` tests driving, opponents and rules without a browser. `node tools/raceuitest.mjs`
plays the race in the browser with keys, touch and a simulated gamepad. With the repository
served on port 8123, `node tools/audiotest.mjs` checks the engine at multiple sample rates,
the worklet and fallback, and levels in the live demo and race mixes.

## Imported model

The imported car uses its own body, interior, engine, wheels and UV textures. Doors (including
mirrors, glass and inner cards), bonnet and its liner, engine covers, steering wheel, pedals,
shifter and handbrake have been separated and parented to the interactive rig. The upper and
lower engine covers open together. Wipers, instruments, displays and door warning
lamps are supplied by the viewer. The dashboard, steering column, stalks, key, visors, interior
mirror and releases come from `tools/model/donor_controls.py`; pillar covers, headliner, door
panels, sills, rear bulkhead and shelf from `tools/model/donor_trim.py`. Wheelbase, tyre radii and window travel follow this
car's geometry.

The default URL opens the imported car. `?model=original` opens our procedural model;
`?model=donor` selects the imported one explicitly. Switching models reloads the viewer.
Original assets and the original build pipeline are preserved. The photographic calibration
and lighting-fit tools still select the original model by default; use `QS='&model=donor'`
with `tools/ref/shots.mjs` to render the imported car from those cameras.

To rebuild the imported assets, extract `source/FINAL_MODEL_DMC12.zip` from the supplied
`1981-dmc-delorean.zip`, then extract its FBX and textures into one directory. From the repo root:

```bash
blender -b --python-exit-code 1 -P tools/model/build_donor.py -- /path/to/FINAL_MODEL_DMC12.fbx
python3 tools/pack.py tools/out/donor-car.glb web/assets/donor/car
python3 tools/pack.py tools/out/donor-wheels.glb web/assets/donor/wheels
```

The importer verifies the source hash, preserves UVs and split normals, translates the source
Phong materials to PBR, and writes a part-selection audit to `tools/out/donor-rig-audit.json`.
Its checked-in output is under `web/assets/donor/`. `tools/model/donor_doors.py` adds closed
steel door returns, seals, latch plates and warning lamps fitted to the donor skin outline.
Whole trim patches outside the door outline and fixed cabin hardware stay on the body.
Door pulls use a pinned Blender cloth bake (`tools/model/bake_door_pull.py`), with
leather thickness, edge stitching and a two-screw clamp. The viewer keeps them hanging
under gravity and flattens the loop beside the seat when closed; there is no live cloth solver.
The checked-in `door_pull_cloth.json` makes ordinary car builds independent of simulation.
Donor camera eye positions follow the Recaro seating position.
Source and texture notes are in `web/assets/donor/README.md`.

With the repo served on port 8123, `node tools/modeltest.mjs` tests both models' controls via
their URLs. Set `CHROME` or `URL` to override the browser executable or page.
`node tools/cameratest.mjs` sends real browser touch gestures to check free movement,
pinch zoom, gesture cancellation, seat/orbit behavior and desktop camera controls. It also looks at
the car from all sides and heights in every scene: nothing of the set may come between.
`node tools/motiontest.mjs` compares the picture during a turn with the finished still image, at full
and at lowered resolution, and counts stray dots along seams and edges. It also checks for false
shadows on the showroom wall and race hillside. Run it again with `--gl` to cover OpenGL as well as Vulkan.
Returning from a seat to Orbit restores an exterior view centred on the car, including
after driving away from the origin. Toll-window buttons and `[` / `]` switch ignition
on when needed, without starting the engine. `node tools/windowtest.mjs` checks both
panes through touch and keyboard controls on both models.
Lowered panes are clipped at the door entry, so glass disappears inside the door
instead of projecting through its outer skin; clipping follows each gull-wing door.
`node tools/doortest.mjs` checks that both door boxes block views into their cavities while
leaving the window openings clear, at closed, half-open and open poses.
`node tools/lighttest.mjs` checks lighting through the UI on both models, including rendered
lens brightness, indicator cycles and sides, hazards with ignition off, brake/reverse lamps,
and cabin/door controls. Use `URL='http://localhost:8123/web/?lite=1'` to check phone rendering.
Indicators require **Ignition → On**; the engine can remain stopped. Hazards also work with ignition off.
`node tools/dashtest.mjs` checks all six moving needles, odometer updates, warning/backlight
textures and radio power on both models. The reference-drawn US cluster uses a 4096-pixel
canvas; the imported car's cassette radio has a 2048-pixel face, physical knobs/buttons and
a 1024-pixel segmented display. Artwork lives in `web/js/instrument-face.js` and `web/js/radio.js`.
The imported car's centre console is rebuilt in `web/js/console.js`: a 2000-pixel HVAC face,
dished knobs, recessed vent slats, instrument dimmer, cigar lighter, window/lock/defrost rockers,
sliding ashtray cover and gear knob. The clock uses a 1024-pixel segmented display in the recess
beside the dimmer. HVAC printing follows the light switch and dimmer;
`dashtest.mjs` checks this and clock power. `node tools/controltest.mjs` operates every cabin
control, checks which way the part really moves, follows the gear lever through its gate, and
presses the controls with the pointer from the driver's seat.
The leather gear boot has four sewn panels and overlapping folds that descend into a
rounded opening in the console. Studio 09/11 and the other interior references guide
its shape. `tools/model/bake_gear_boot.py` uses Blender cloth with a pinned hem/collar,
self-collision and a recessed floor, then smooths fine solver corrugation. The
cloth pattern puts extra slack into the side panels and keeps the inner fold low,
so the leather gathers near the console instead of forming a raised cuff.
The baked `gear_boot_cloth.json` feeds `donor_boot.py`; rerun the bake before rebuilding the donor
when changing the cloth setup. The viewer only flexes the baked mesh with the lever.
`node tools/gearboottest.mjs` checks all six gears, neutral and the console opening.

## How our procedural model is built

```
tools/model/sdf.py, extract.py   SDF primitives, sparse marching cubes, crease refinement,
                                 attribute-aware decimation (meshoptimizer via gltfpack)
tools/model/body.py              body shell: crease line, leaned flanks, wedge nose, fastback,
                                 wheel arches, panel regions (doors, bonnet, cover, glass)
tools/model/details.py           quad sealed-beam headlamps, grille + DMC badge, tail-lamp grid,
                                 louvres, markers, liners, exhaust, lettering
tools/model/mirrors.py           extracted donor mirrors fitted to the window mounts;
                                 exact reflected mesh for the opposite door
tools/model/interior.py          seats, dash + binnacle, console, door cards, steering wheel,
                                 pedals, shifter, handbrake, carpets, seals
tools/model/engine.py            PRV V6 engine bay, front luggage compartment
tools/model/build_edges.py       door edge walls, aperture jambs and rounded rubber seals
tools/model/rear.py              rear fittings, lamp surrounds and visible running gear
tools/model/wheels.py            Blender: procedural wheel assemblies, discs, calipers
tools/model/wheels_pd.py         Blender: fits Peter_D's wheels and tyres into those assemblies
tools/model/assemble.py          Blender: assembles all parts, pivots, bakes two AO sets
                                 (doors shut / open) into vertex attributes, exports glTF
tools/pack.py                    quantised, delta-coded, gzip container (web/assets/*.bin)
tools/tex/                       procedural textures, CC0 scan import; prep_hdri.py (outdoor HDRIs),
                                 studio_env.py + studio_fit.py (studio light sets fitted to the photos)
tools/ref/                       reference-photo calibration, renders from the photo cameras, overlays
web/js/                          viewer, see below
```

```
web/js/main.js                   start-up, frame loop, resolution governor
web/js/post.js                   HDR pipeline: ambient occlusion, bloom, tone curve, grading, merging of
                                 moving frames, and the resting image, which keeps refining
                                 (anti-aliasing, depth of field)
web/js/shading.js, materials.js  brushed steel, box-projected reflections, cabin light, surfaces
web/js/env.js, stage.js,         scenes; showroom and floor reflection; photo backdrops on the ground
       groundproj.js
web/js/car.js, controls.js       panels, wheels, pedals and gear lever; cabin controls and 3D picking
web/js/wheel-blur.js             fins and lettering of spinning wheels averaged over a turn
web/js/console.js, radio.js,     console, radio, instruments and printed legends
       dash.js, prints.js
web/js/lamps.js, lamp-optics.js  bulbs and switches; lens optics, beam pattern, glare
web/js/rain.js, wet.js,          rain on glass, paint and ground; wipers and washer; rain sound
       wipers.js, rain-audio.js
web/js/mirrors.js                live mirrors
web/js/race/                     the race, see above
web/js/sim.js, audio.js,         vehicle simulation, sound, cameras, panel and keys
       cameras.js, ui.js
```

The picture is redrawn only while something moves. At rest it accumulates up to 48 slightly
shifted frames and then stops, which also keeps a phone cool. While things move, each frame is merged
with the ones before it, moved to where their surfaces are now (temporal anti-aliasing and upsampling).
The final pass sharpens edges and uses a fixed dither to keep smooth skies free of banding.
In the race the renderer tracks each car separately. A short shutter gives nearby scenery a hint of
motion while keeping the player's car and the road ahead sharp. Reduced motion turns this blur off.
The scene resolution follows frame time and returns to full size for stills. On desktop the renderer
combines frames at display resolution even when the scene resolution drops during a demanding race.

The showroom's walls and ceiling can only be seen from inside. From above or outside, the camera looks
straight through them at the car.

To rebuild the assets (needs Blender 4 or 5, Python with numpy/scipy/scikit-image/trimesh/Pillow, and
`npm install` in `tools/`):

```bash
cd tools/model
python3 build_shell.py && python3 build_trim.py && python3 build_details.py
python3 build_interior.py && python3 build_engine.py && python3 build_edges.py
blender -b -P wheels_pd.py -- <downloaded "DeLorean wheels" glb>   # or wheels.py for the procedural set
python3 manifest.py
blender -b -P assemble.py -- ../../web/assets/dmc12_raw.glb --ao
cd .. && python3 pack.py ../web/assets/dmc12_raw.glb ../web/assets/car
python3 pack.py out/wheels.glb ../web/assets/wheels
```

`python3 tools/b64split.py <dir>` writes a text-only copy of `web/` (binary payloads as base64
chunks, which `web/js/fetchbin.js` falls back to) for hosts that only serve text and images.

Dimensions follow published figures: wheelbase 2413 mm, track 1590/1588 mm, height 1140 mm.
Everything else is measured from the studio set in `ref/studio/` (see its README):
`tools/ref/calibrate.py` calibrates the eight photos against each other (a bundle adjustment on
the wheel centres and ~25 body landmarks such as lamp corners, markers, the antenna base and the
windscreen corners, with the wheelbase setting the scale), and the body's profiles, plan taper,
windscreen rake, beltline, sail twist, wheel-arch shapes and flares, lamp layout, louvre panel
and bumper bands were read off the calibrated views (the top view gives the plan) and
back-projected into the car frame. The open-door angle was fitted to the door silhouettes, and
the studio light sets (`tools/tex/studio_env.py`) to the photos' stainless tones by
`tools/tex/studio_fit.py`: a parameter fit on measured panel patches, then a gain map over the
directions the panels reflect, from every stainless pixel (`REFL=1 node tools/ref/shots.mjs`
renders those directions). To check the model against the photos:

```bash
python3 -m http.server 8123 &                        # from the repo root
node tools/ref/shots.mjs /tmp/shots                  # the viewer from each photo's camera
python3 tools/ref/compare.py /tmp/shots /tmp/cmp     # photo/render stacks and overlays
node tools/ref/check_rear.mjs                       # rear parts, materials and lamp controls
```

The reference car sits lower than a stock US car on low-profile tyres (wheel centres 271 / 298 mm
above the floor); the model follows it (`STANCE` and `R_F` / `R_R` in `tools/model/body.py`, the
tyre squash in `web/js/car.js`). It has the later bonnet without a fuel flap and Recaro seats; the
model keeps the stock PRV V6 under its engine cover (the photographed car is turbocharged).
The nose and tail panels have a darker finish than the stainless body, with seams on the
flanks behind the corners. The bonnet ends at a split ahead of which the nose panel runs on
to a brow over the lamps (`r_nose` / `r_tail` in `body.py`). The nose uses the `fascia` weight
in `web/js/materials.js`; the rear fascia has a separate smooth satin paint material without
brushed-steel grain. The bumpers and rear valance are graphite grey, with a darker satin
finish on the air dam. At the front, the wing, lower steel strip and air dam share a continuous
rising edge (`front_lower_edge` in `body.py`); the nose cheeks slope forward beneath the rounded
brow, and the recessed chin has rolled corners. These profiles follow the side and front
three-quarter studio views. The upper nose corners taper smoothly into the brow without a
local bulge above the outer lamps. A defined upper edge and a single rounded lower return
join the nose to the bumper ledge. Mirrors have tapered housings, slanted pivot joints,
rounded mounting covers and triangular sails that follow the door skin. Their extraction
bounds include the complete inboard mounting surface.

The open doors include latch plates, front amber and rear red warning lamps, pull loops,
speaker recesses and aperture seals. Their visible gas struts track both mounting points
through the full opening motion. Roof panel corners share the same rounded outline in the
skin, trim and jambs. The windscreen glass and frit extend to the roof header; the builder
rejects a truncated sampling outline. Door-window seals sit above the steel edge; the upper
rear window corners use a shared continuous curve in the steel, glass, seal and inner frame.
The mirrors are extracted from the user-supplied `1981-dmc-delorean.zip`: housing,
glass, pivot and mounting base only (2,909 triangles per side). The assembly is aligned
to the window edge and its contact surface fitted to the curved door. Housing and glass
geometry retain the donor dimensions; the broad glass face uses planar reflection normals.
Both sides come from one mesh, reflected with corrected winding and normals.
`python tools/model/test_mirrors.py` checks extraction bounds, geometry, preserved head shape,
door contact, glass clearance and exact reflection. Source meshes, UVs and extraction
provenance live in `tools/model/assets/`; normal builds do not need the donor archive.
The front jambs stop outside the windscreen opening. Closed-door strut mounts stay under the
sail skin. Rear bumper and vent-strip heights follow the calibrated low rear view;
the twin exhausts pass through a shared central cutout, with the engine and frame exposed
underneath. Each louvre blade is a continuous, slightly crowned solid. The rear grilles have cross braces
and perimeter lips. Their surfaces use shorter triangles
for the vertex AO bake so shadows do not break into large triangular patches.
The rear quarter windows have four curved fins at each aft tip, a recessed black backing,
and glass ending at a curved divider. The windows follow straight rails with rounded tips and blend into a curved
shoulder. The upper sail edge continues straight in plan across the tail-panel seam;
the raked rear return blends in below the lower window rail. The shoulder meets that rail
with a continuous surface. Both wheel-arch flares grow towards their crowns to keep the
overhead outlines smooth; their liners follow the widened lips without changing the openings.
The front arches have a narrow pressed lip blended into the broader wing flare, and the
rubbing-strip ends follow the opening with a small reveal. Finer stainless grain keeps these
contours visible at the reference viewing distances. The tail-panel seams have a consistent rake and a slight convex bow. The front
bumper and steel strip are level across the car, with sloping side returns. The lower rear
apron follows the quarter-panel edge, with a rolled bottom, hose reliefs and a separate seal.
The thin silver band below the bumper has six rounded slots and a central exhaust cutout.
Rear lamps have separate gaskets, rounded grille ribs standing 8 mm ahead of the recessed
fluted lenses, perimeter screw lips and reflector bowls. The fascia rolls into its upper
deck and lower ledge; the bumper and silver band share their rounded corner outline. The
lower apron is a continuous curved shell through the rear corners and side returns.
The plate cassette includes raised pads, a border, fasteners and downward-facing lamps that
follow the parking lights. The bumper wordmark follows the original vector letter outlines, with recessed faces,
rounded moulded bevels and a fine surrounding groove.

`tools/model/rear.py` adds the visible underside fittings from studio views 05/06: a ribbed
casting and sump, pulley faces and belt, engine-cradle plates, suspension links, dampers,
springs, corrugated driveshaft boots and braided hoses with blue fittings. These are visual
reconstructions of the exposed parts; the upper engine remains the stock PRV model. Engine
castings and pipes are no longer clipped at the body floor. Louvre perimeter seals and
fasteners move with the engine cover. The underside is an open perimeter return, so the gaps
between blades show the rear window and engine bay rather than an opaque backing pan. The front intake uses a square wire alpha mask, with a recessed
radiator and retaining rails; its transparent proxy is excluded from the solid AO bake.

## Credits

- Race course: terrain, aerial photos and buildings by the
  [Bayerische Vermessungsverwaltung](https://www.geodaten.bayern.de), licensed
  [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/deed.de), edited; aerial photos south of the border by
  [basemap.at](https://basemap.at), CC BY 4.0. Distant mountains outside Bavaria: Copernicus DEM, produced using
  Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018, provided under
  COPERNICUS by the European Union and ESA; all rights reserved. Ground, plants, building materials and sky: CC0 from
  [Poly Haven](https://polyhaven.com) and [ambientCG](https://ambientcg.com); lists in
  `web/assets/course/*/README.md`.

- Wheels and tyres: ["DeLorean wheels"](https://sketchfab.com/3d-models/delorean-wheels-813336c9381a4772a8a1ed1e7c6fae42)
  by [Peter_D](https://sketchfab.com/better_peter), licensed
  [CC BY 4.0](http://creativecommons.org/licenses/by/4.0/). Decimated for the web and fitted to
  the car's hubs and brakes (`tools/model/wheels_pd.py`); textures re-encoded as JPEG.
- Outdoor HDRI environments and the showroom's concrete: CC0 from [Poly Haven](https://polyhaven.com);
  leather, plastic, carpet, headliner cloth and asphalt: CC0 scans from
  [ambientCG](https://ambientcg.com). Titles and authors: `web/assets/env/NOTES.md`. The showroom
  and studio environments are generated.
- Stainless, leather and carpet maps of the procedural model: CC0 scans from ambientCG
  (Metal009, Leather026, Carpet012), converted by `tools/tex/import_cc0.py`.

- Rear bumper wordmark: DeLorean Motor Company, vector reproduction by Kilyann Le Hen
  ([Wikimedia Commons](https://commons.wikimedia.org/wiki/File:Delorean_DMC-12_Logo.svg),
  PD-textlogo). Source and geometry-mask details: `tools/model/assets/README.md`.

- Imported car and the original model’s door mirrors: extracted from the user-supplied `1981-dmc-delorean.zip`. Source file,
  component selection, hashes and material notes: `tools/model/assets/mirrors.json`.
