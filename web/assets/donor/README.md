# Imported DeLorean

Source: user-supplied `1981-dmc-delorean.zip`, nested `source/FINAL_MODEL_DMC12.zip`,
`FINAL_MODEL_DMC12.fbx` and its texture PNGs.

- Archive SHA-256: `7b4d01a7a130bc47cc4cd4340300e12eb7207b6a35ac2869f2b2b68fe8cdcec2`
- FBX SHA-256: `9ff4e8a6c1e2d9884f6670d7c20e38ea036275ec17f5ae1e9259297cc536f1b9`
- No author or license document was included in the supplied archive.

`tools/model/build_donor.py` imports this exact source in Blender and creates the viewer rig.
It preserves the source body geometry, UVs and split normals, separates moving panels along the
existing surface seams, and copies the diffuse and normal maps used by `config.json`.
The missing right front marker lens is reflected from the left. Wipers and live dashboard
faces are supplied by the viewer. The bonnet turns about its front edge, as on the real car.
The steering wheel is welded across export seams, reconstructed into quads where possible,
and subdivided twice in Blender. Smooth normals round the rim and padded spokes while
retaining the source UV atlas and steering pivot. Other donor geometry keeps its source normals.

The gear boot receives the same smoothing while retaining its folded leather atlas; its
knob is replaced by a rounded runtime mesh attached to the existing moving shifter pivot.
The console deck retains its geometry with a matte vinyl finish and fine-scale grain.

Door trim is assigned as whole UV patches inside the actual painted door outline. Seat-belt
anchors, seat adjusters, dashboard end trim and patches extending beyond that outline stay
on the body. `tools/model/donor_doors.py` closes each painted skin with a steel backing and
continuous front, rear, lower and roof returns, preserving the glass opening and exterior
seam. The old overlapping return strips are omitted. The skin plus generated backing must
form a closed two-manifold mesh before export. Section-based offsets avoid spikes caused
by extruding the source's tiny folded lips.

Studio views 03, 05, 06 and 07 guide the exposed steel ends, thin rubber perimeter seal,
latch plates and warning-light placement. Front and bottom amber lights and the rear red
light mount directly on each donor door's returns and retain the existing lamp controls.
The latch hardware is visual geometry, not a mechanical latch simulation.
`node tools/doortest.mjs` checks cavity-blocking rays and clear window apertures on both
doors at closed, half-open and fully open poses.

Dashboard artwork is redrawn from the user-supplied `US CLUSTER.jpg`,
`DSC01135-HDR-1-1200x800.jpg`, `1981-delorean-dmc-12-6.avif` and
`car_100002_14.webp` / `car_100002_15.webp` references, with the metric cluster
photos used to cross-check panel construction. The viewer keeps its existing US units.
The baked instrument quad (interior component 121) becomes a plain backing; live gauges
sit in front. Interior components 84–87 and 92–93 are replaced by the detailed radio at
the corrected `RadioFace_Pivot`. Its face is generated from vectors, not enlarged atlas pixels.
The radio retains its existing power-dependent display; the added knobs and buttons are visual details.

`web/js/console.js` replaces the native low-resolution HVAC, vent, switch and ashtray detail
assemblies. It uses the studio interior close-ups (`10_interior_radio_hvac.jpg`,
`11_interior_console_gauge.jpg`), the supplied stock-radio photo, and
`ref/Delorean_early_1981_clock.jpg`. The stock layout is kept rather than the studio car's
aftermarket boost gauge: dimmer knob and clock ahead of the lever, cigar lighter behind it, then
five rockers (door locks, windows, rear-window heating) and the sliding ashtray cover. HVAC artwork
is drawn at 2000 x 1060; molded controls and vent slats are geometry, batched by material. The clock
runs with the key at Acc or On, and the HVAC legends follow the light switch and dimmer.
Moving parts stay separate nodes, which `web/js/controls.js` poses from the vehicle's state.

`tools/model/donor_controls.py` rebuilds the dashboard and what the driver handles: padded top with
glovebox lid, demister slots and speaker grilles, wrinkled passenger roll, binnacle, column shroud,
two stalks, ignition lock with key and fob, bonnet and engine-cover releases, pedal area, handbrake
with its release button, sun visors, dome-lamp switch and interior mirror. Each moving part has a
pivot whose own axes lie along the part; `config.json` lists axis, range and meaning under
`controls`. The blank legends on the stalks and visors (`stalk_print_*`, `visor_placard_*`) are drawn
at run time by `web/js/prints.js`.

`tools/model/donor_trim.py` rebuilds the trim around it: leather door panels with stitched seams,
armrests, pull cups with release levers, demist vents, lock plungers and the mirror joystick
(`MirrorSwitch_L_Pivot`); A-pillar covers, headliner, quarter trims with speaker grilles, carpeted
sills with ribbed step plates, rear bulkhead and shelf, and the doorway seal. Parts on the doors are
children of the door pivots. Both modules skip the donor components they replace (`SKIP_*` lists).

Phong materials are mapped to PBR by surface type. The steel's material/opacity image is not
used as a normal map (the FBX connects it incorrectly). Glass and mirror shading are assigned
explicitly. The engine's lower service cover and upper louvres open together through the
existing Engine Cover control. This is a viewer rig, not an animation supplied with the FBX.

The interior, engine, chassis and badge atlases use alpha cutouts (`alphaTest: 0.5`),
including the transparent white backgrounds around knobs, pedals and decals. These
materials retain opaque depth writes; glass uses blending separately. The body's livery
image is not used: nose and tail are plain silver, a shade darker than the steel. The swatch
image paints every plastic part the same dead black, so the build gives bumpers (graphite) and
trim their own materials, and it paints the tyre lettering out of the wheel atlas.
The native roof diffuser has its own `cabin_lens` material, using the interior atlas as
an emission map so its lens pattern and dark border remain visible. Dome On/Off/Door
drives both the diffuser and the cabin light computed in the shaders (`web/js/lamp-optics.js`).
`node tools/donor-materialtest.mjs` checks rendered transparent and opaque texels from all
four atlases, including white cabin lettering, against the viewer's live materials.

`car.json`/`car.bin` and `wheels.json`/`wheels.bin` are generated by `tools/pack.py`.
These are separate from the preserved procedural assets one directory above.

Exhaust pipes and silencer use dark grey rough steel instead of the pale nickel
swatch. Frame components have a separate grey coated finish instead of sharing
white plastic with cabin trim. Lower engine castings retain their texture and
normal maps with a darker metallic finish. These overrides live in `build_donor.py`.
The backing visible above the exhaust tips is charcoal, and the outer mounting
supports use the frame's grey finish. Radiator and muffler brackets retain a
muted gold metallic finish: the [radiator bracket photo](https://www.deloreango.com/us/radiator-support-bracket-rh.html)
matches the donor geometry, and page 28 of the
[DeLorean Millennium Concours Handbook](https://img1.wsimg.com/blobby/go/b55bc70e-923b-4ddc-9f6f-90e4df0ddf7f/downloads/Millennium%20Concours%20Handbook.pdf?ver=1654888112508)
specifies yellow/gold zinc plating for muffler brackets. The local non-studio
rear photo `ref/De_Lorean_DMC-12_2014-05_rear.jpg` supplies the overall finish reference.

The sun visors and their clips remain on the fixed windshield header. Each door
opening has a closed sill and jamb return following the original skin seam,
with a continuous rubber seal and front/rear striker plates. These fixed pieces
bridge the exterior edge to the cabin trim, closing gaps below the sill and
behind the rear jamb. `tools/doortest.mjs` checks both openings and verifies that
the visors stay fixed while the doors move.

`donor_hinges.py` builds paired roof hinges, interleaved knuckles, mounting leaves,
bolts, the roof channel and torsion-bar detail. Their axis follows the roof slope
and matches the door pivot. Dedicated `StrutBody_L/R` and `StrutDoor_L/R` anchors
place the animated gas springs on physical brackets; the original model retains
its existing anchor positions. The rear jamb includes a bare-metal flange with
fasteners and a raised striker housing, following the open-door studio photos.
The door test also checks that both strut ends meet their mounts throughout the
tested opening poses. Hardware is visual; no mechanical stress model is implied.

`donor_cabin.py` replaces the stock donor seat shells with the Recaro-style seats
visible in `ref/studio/12_interior_seat.jpg`: separate headrests and metal posts,
a continuous shoulder/bolster frame with broad padded faces, a curved lumbar
insert with four shallow compressed stitch channels, piping,
individual stitches, embroidered-style lettering, recline wheels and release
handles. Existing rail locations and belt anchor positions set their fit in the
cabin. Belt receivers have separate red release buttons and recessed mouths.
Close-up details include slotted backrest releases, rounded recline knobs, hinge
straps and bolts, headrest collars, rear-panel binding and individual stitches.
Shallow leather creases and cushion compression are geometric; the embroidered
wordmark has fine thread bands and a small bump relief. Curved 47 mm belt
webbing follows the fixed quarter mounts, with bound edges and open metal latch
tongues. Obsolete donor door pulls and seat adjusters are omitted to prevent
floating duplicate hardware beside the rebuilt seats.
Studio 07 sets the lower seating height and 31-degree backrest rake. Headrests
have their own near-upright frame; thinner lower cushions rise six degrees at
the front. Thigh supports taper into a wider, squarer front cushion, and the
headrests have taller faces and thinner side profiles. Shoulder joins terminate
at the perimeter stitching. The driver seat sits 10 cm farther forward, as in
the side photo.
Upholstery texture splits are welded only in the AO bake proxy to prevent
triangular shading seams. The seats are visual geometry; their adjusters do
not add interactive controls.

The same module adds leather door-pull loops. Pulls
have dedicated pivots: the attachment moves with the door while the loop hangs
down. The door test verifies this at closed, halfway and fully open poses.
Windshield, door glass, toll-window aperture, quarter-glass and rear-window seals
follow the welded glass boundaries. Existing doorway seals use the new rubber
finish. Floor carpet, belt webbing and light-grey upper door headlining receive
separate materials instead of sharing the low-resolution interior atlas.
The blank rear plate is replaced by a standard-size plate with a rounded backing
and mounting screws, reusing the studio Michigan artwork already generated by
`materials.js` for the original car.

`donor_fittings.py` adds the studio car's right-front wing aerial: a rubber
gasket, metal mounting nut, three telescoping sections and collars. The base
is projected onto the wing mesh. Rear-glass heater traces and edge conductors
follow the curved, tapered window, with terminal tabs and short leads. Three
washer-backed cross-head screws sit on the louvre's rear rail and move with it.

Inside, fitted carpet mats follow the floor and toe-board transition, with
raised textile binding and individual stitches. The grey dashboard-end texture
discs are replaced by dark transfer ducts with recessed throats and rolled
rubber lips, as visible with the doors open in studio 05/06. Brake, clutch,
accelerator and footrest cards are replaced by solid pads with rounded edges,
steel backings and raised rubber grip ribs. Moving pads remain children of their
original pedal pivots; the footrest stays fixed to the body.
Dashboard-end cheeks remain fixed around the ducts instead of lifting with the
doors; the door test checks their transforms at all three opening poses.
Closed dark backing at both windshield-header corners joins the fixed header,
A-pillar trim and jamb returns. These small caps use the surrounding fixed
geometry's local envelope, blocking background leaks with the doors raised.
The door test checks the reported sightlines at closed, half-open and open poses.

The donor's exterior steel is shaded as bare brushed stainless: grain along the car's
length, reflections stretched across it (`brushedSteel` in `web/js/materials.js`). Leather, plastic,
carpet and headliner cloth use CC0 scans at their real size; see `web/assets/env/NOTES.md`. The old
brushed diffuse map is no longer loaded by the viewer. Fascia, lights, decals and other
atlas-mapped parts keep their original UVs. Glass uses the viewer's thin-glass
shader to reduce diffuse haze while retaining reflections.

`donor_ao.py` bakes short-range vertex occlusion in Blender for closed and open
door poses. The viewer blends the two using the existing door-open uniform.
Glass and lamp lenses do not block the bake. Soft ambient shading grounds seams,
seat cushions and cabin fittings without darkening direct illumination. The
build performs both bakes by default; `--no-ao` skips them for geometry previews.
Use the default build for final assets, then repack `donor-car.glb` as above.
The imported model also uses radius-aware PCF shadows, allowing the existing
studio softbox radius to soften cabin shadows; the original model keeps its
previous filter. Thin steel jamb flanges omit vertex AO because their sparse,
overlapping geometry otherwise produces visible triangular patches.
