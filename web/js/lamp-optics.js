// Optics of the car's lamps: what a lens looks like (lit and unlit) and where its light goes.
//
//  - sealed beams and tail lamps are traced in the fragment shader: the view ray is bent by the
//    moulded lens, bounces round the silvered bowl and leaves again. One quad's worth of pixels
//    gives real depth, and the lit filament shows up in every flute the way it does in glass.
//  - the headlamp beams are one measured-looking intensity map, evaluated by whatever they fall on
//    (floor, walls, photo backdrop, haze). The car's own materials never pay for them.
//  - cabin lamps only exist in CABIN materials, so they cannot leak through the roof or floor.
import * as THREE from 'three';
import { SHADE, bindShade } from './shading.js';

const lin = (r, g, b) => new THREE.Color().setRGB(r, g, b, THREE.LinearSRGBColorSpace);
const v3 = (...a) => new THREE.Vector3(...a), v4 = (...a) => new THREE.Vector4(...a);

// ---- shared state ---------------------------------------------------------------------------
// The tangent of the half angle the beam map covers.
const BEAM_SPAN = 0.84;
export const CABIN_LAMPS = 4, SPILLS = 5;
export const LAMP = {
  tBeam: { value: null },                               // rgb: low beam, a: high beam (peak = 1)
  uBeamI: { value: new THREE.Vector2(0, 0) },           // peak intensity of one lamp: low, high
  uBeamCol: { value: v3(1, 0.90, 0.74) },               // ~3000 K halogen against the scenes' white point
  uBeamPos: { value: v3(2.03, 0.595, 0.60) },           // car frame; mirrored for the other side
  uCabPos: { value: Array.from({ length: CABIN_LAMPS }, () => v4(0, 0, 0, 0.0004)) },   // xyz car frame, w source radius^2
  uCabDir: { value: Array.from({ length: CABIN_LAMPS }, () => v4(0, -1, 0, 1)) },       // axis, w = how directional (0..1)
  uCabCol: { value: Array.from({ length: CABIN_LAMPS }, () => v3(0, 0, 0)) },
  uCabOn: { value: 0 },
  uCabFill: { value: v3(0, 0, 0) },                     // irradiance those lamps leave on every surface after a few bounces
  uSpill: { value: Array.from({ length: SPILLS }, () => v4(0, 0, 0, 1)) },              // small lamps: car frame, w = faces front / rear
  uSpillCol: { value: Array.from({ length: SPILLS }, () => v3(0, 0, 0)) },
  uSpillOn: { value: 0 },
  uWet: { value: 0 },
};

// ---- beam map ---------------------------------------------------------------------------------
// Candela distribution of the lamps, normalised. Angles in degrees: h to the kerb side, v up.
// Low beam: hot spot just under a sharp cut-off that climbs 15 degrees on the kerb side.
export function beamMap(N = 512) {
  const data = new Uint16Array(N * N * 4), H = THREE.DataUtils.toHalfFloat;
  const g = (x, s) => Math.exp(-(x / s) * (x / s));
  const step = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const h = Math.atan(((i + 0.5) / N * 2 - 1) * BEAM_SPAN) * 180 / Math.PI;
    const v = Math.atan(((j + 0.5) / N * 2 - 1) * BEAM_SPAN) * 180 / Math.PI;
    // the lens flutes overlap many filament images; their edges leave faint upright streaks
    const streak = 1 + 0.07 * Math.sin(h * 1.9 + 0.6) * Math.sin(h * 0.73 + 2.1) + 0.05 * Math.sin(h * 4.3 + v * 0.2);
    const cut = h < 0.4 ? -0.55 : Math.min(-0.55 + (h - 0.4) * 0.268, 1.9);
    const below = 1 - step(cut - 0.30, cut + 0.22, v);
    let low = g(h - 2.2, 5.2) * g(v + 1.5, 1.7) + 0.24 * g(h - 1, 15) * g(v + 3.0, 2.9) + 0.060 * g(h, 23) * g(v + 8, 6.5);
    low = low * below * streak + 0.0045 * g(h, 18) * g(v, 9);
    const high = (g(h, 4.2) * g(v - 0.1, 2.1) + 0.20 * g(h, 12) * g(v + 0.6, 3.6) + 0.035 * g(h, 21) * g(v + 5, 7)) * streak;
    // fade out before the edge of the map
    const rim = 1 - step(0.82, 1, Math.max(Math.abs((i + 0.5) / N * 2 - 1), Math.abs((j + 0.5) / N * 2 - 1)));
    const k = (j * N + i) * 4;
    data[k] = data[k + 1] = data[k + 2] = H(low * rim); data[k + 3] = H(high * rim);
  }
  const t = new THREE.DataTexture(data, N, N, THREE.RGBAFormat, THREE.HalfFloatType);
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

// Irradiance on a plane facing lamp `side` (-1 / +1), at P in the car's frame. `to` points at the lamp.
const BEAM = /* glsl */`
#ifndef DMC_BEAM_FN
#define DMC_BEAM_FN
uniform sampler2D tBeam; uniform vec2 uBeamI; uniform vec3 uBeamCol; uniform vec3 uBeamPos;
float dmcBeamCd( vec3 dir ) {
  if ( dir.x < 0.05 ) return 0.0;
  vec4 b = texture2D( tBeam, dir.zy / ( dir.x * ${(2 * BEAM_SPAN).toFixed(3)} ) + 0.5 );
  return b.r * uBeamI.x + b.a * uBeamI.y;
}
vec3 dmcBeam( vec3 P, float side, out vec3 to ) {
  vec3 d = P - uBeamPos * vec3( 1.0, 1.0, side );
  float r2 = dot( d, d );
  to = - d * inversesqrt( r2 );
  return uBeamCol * ( dmcBeamCd( d ) / ( r2 + 0.02 ) );
}
#endif
`;

// ---- shader chunks ---------------------------------------------------------------------------
// Adds two things to three's standard materials, both compiled in only where they apply:
//  DMC_BEAM  surfaces the headlamps shine on (Lamps marks the scenery)
//  CABIN     trim inside the car: cabin lamps, and the street or sun light behind tinted glass
let installed = false;
export function installLampShading() {
  if (installed) return;
  installed = true;
  Object.assign(SHADE, LAMP);                       // bindShade() hands these to every material
  const C = THREE.ShaderChunk;
  C.lights_physical_pars_fragment += /* glsl */`
#ifdef DMC_BEAM
${BEAM}
#endif
#if defined( CABIN ) && defined( USE_ENVMAP )
uniform vec4 uCabPos[ ${CABIN_LAMPS} ]; uniform vec4 uCabDir[ ${CABIN_LAMPS} ]; uniform vec3 uCabCol[ ${CABIN_LAMPS} ]; uniform vec3 uCabFill; uniform float uCabOn;
// soft shadow of the dashboard (a box, car frame) between P and a lamp: keeps the footwells dark
float dmcDash( vec3 P, vec3 L ) {
  vec3 d = L - P, s = sign( d ) * max( abs( d ), vec3( 1e-4 ) );
  vec3 a = ( vec3( 0.30, 0.56, -0.62 ) - P ) / s, b = ( vec3( 0.86, 0.72, 0.62 ) - P ) / s;
  vec3 lo = min( a, b ), hi = max( a, b );
  float t0 = max( max( lo.x, lo.y ), max( lo.z, 0.0 ) ), t1 = min( min( hi.x, hi.y ), min( hi.z, 1.0 ) );
  return 1.0 - 0.94 * smoothstep( 0.0, 0.16, t1 - t0 );
}
#endif
`;
  // Light that reaches the trim has crossed tinted glass. Moulded vinyl also has a grain far below
  // a pixel; without widening the lobe, a low lamp ahead turns the whole dash top into a mirror.
  C.lights_fragment_begin = C.lights_fragment_begin.replace('getDirectionalLightInfo( directionalLight, directLight );', /* glsl */`getDirectionalLightInfo( directionalLight, directLight );
		#if defined( CABIN ) && defined( USE_ENVMAP )
		directLight.color *= mix( 1.0, 0.62, glassIn );
		material.roughness = mix( ownRough, max( ownRough, 0.86 ), glassIn * smoothstep( 0.25, 0.5, ownRough ) );
		#endif`)
    .replace('IncidentLight directLight;', `IncidentLight directLight;
#if defined( CABIN ) && defined( USE_ENVMAP )
	float glassIn = dmcInside( dmcWorldPos() ), ownRough = material.roughness;
#endif`)
    .replace('#if ( NUM_RECT_AREA_LIGHTS > 0 )', `#if defined( CABIN ) && defined( USE_ENVMAP )
	material.roughness = ownRough;
#endif
#if ( NUM_RECT_AREA_LIGHTS > 0 )`);
  C.lights_fragment_end = /* glsl */`
#if defined( CABIN ) && defined( USE_ENVMAP ) && defined( RE_Direct )
	if ( uCabOn > 0.0 ) {
		vec3 cabP = ( uCarInv * vec4( dmcWorldPos(), 1.0 ) ).xyz;
		float cabIn = glassIn;
		#ifdef RE_IndirectDiffuse
		irradiance += uCabFill * ( cabIn * mix( 0.35, 1.0, smoothstep( 0.30, 0.75, cabP.y ) ) );
		#endif
		mat3 cabR = mat3( viewMatrix ) * transpose( mat3( uCarInv ) );
		for ( int i = 0; i < ${CABIN_LAMPS}; i ++ ) {
			if ( cabIn <= 0.0 || uCabCol[ i ].r + uCabCol[ i ].g <= 0.0 ) continue;
			// the last lamp stands for a pair, one in each footwell
			vec3 at = uCabPos[ i ].xyz; if ( i == 3 ) at.z *= sign( cabP.z );
			vec3 d = at - cabP; float r2 = dot( d, d ); vec3 l = d * inversesqrt( r2 );
			float cone = mix( 1.0, smoothstep( 0.0, 0.75, - dot( l, uCabDir[ i ].xyz ) ), uCabDir[ i ].w );
			directLight.direction = cabR * l;
			directLight.color = uCabCol[ i ] * ( cabIn * cone * dmcDash( cabP, at ) / ( r2 + uCabPos[ i ].w ) );
			directLight.visible = true;
			if ( dot( geometryNormal, directLight.direction ) > 0.0 ) { RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight ); }
		}
	}
#endif
#if defined( DMC_BEAM ) && defined( RE_Direct )
	if ( uBeamI.x + uBeamI.y > 0.0 ) {
		vec3 beamP = ( vec4( - vViewPosition, 0.0 ) * viewMatrix ).xyz + cameraPosition, beamTo;
		beamP = ( uCarInv * vec4( beamP, 1.0 ) ).xyz;
		mat3 beamR = mat3( viewMatrix ) * transpose( mat3( uCarInv ) );
		for ( int i = 0; i < 2; i ++ ) {
			directLight.color = dmcBeam( beamP, i == 0 ? -1.0 : 1.0, beamTo );
			directLight.direction = beamR * beamTo; directLight.visible = true;
			if ( dot( geometryNormal, directLight.direction ) > 0.0 ) { RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight ); }
		}
	}
#endif
` + C.lights_fragment_end;
}

// Surfaces that catch the headlamp beams: call once per scenery material.
export function receiveBeams(material) {
  if (!material.isMeshStandardMaterial || material.defines.DMC_BEAM !== undefined) return;
  material.defines = { ...material.defines, DMC_BEAM: '' };
  material.needsUpdate = true;
}

// The number plate under its two lamps: bright at the upper corners, fading down the plate.
export function plateLight(material) {
  const level = { value: 0 }, base = material.onBeforeCompile, key = material.customProgramCacheKey;
  material.onBeforeCompile = (sh, renderer) => {
    base.call(material, sh, renderer);
    Object.assign(sh.uniforms, { uPlate: level, uCarInv: SHADE.uCarInv });
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform mat4 uCarInv; varying vec3 vPlateP;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPlateP = ( uCarInv * modelMatrix * vec4( position, 1.0 ) ).xyz;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uPlate; varying vec3 vPlateP;')
      .replace('#include <emissivemap_fragment>', /* glsl */`#include <emissivemap_fragment>
        if ( uPlate > 0.0 ) for ( float s = -1.0; s < 2.0; s += 2.0 ) {
          vec3 d = vec3( -2.050, 0.866, 0.127 * s ) - vPlateP; float r2 = dot( d, d );
          totalEmissiveRadiance += diffuseColor.rgb * vec3( 1.0, 0.74, 0.44 ) * ( uPlate * max( dot( d, vec3( -0.957, 0.289, 0.0 ) ), 0.0 ) * inversesqrt( r2 ) / ( r2 + 0.007 ) );
        }`);
  };
  material.customProgramCacheKey = () => key.call(material) + '-plate';
  material.needsUpdate = true;
  return level;
}

// ---- lens mouldings ----------------------------------------------------------------------------
const lensMaps = [];
// Slope map of a sealed beam's lens: R, G = slope to the side / up, B = mean square slope (so a
// distant lens, whose flutes are smaller than a pixel, turns into a diffuser instead of clear glass).
function lensMap(high, W = 1024, H = 576) {
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
  g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle';
  const text = (s, x, y, px, w = 700) => { g.font = `${w} ${px}px "Arial Narrow", "Barlow Semi Condensed", Arial, sans-serif`; g.fillText(s, x * W, y * H); };
  text('HALOGEN', 0.5, 0.525, 26); text(high ? '1A1' : '2A1', 0.40, 0.066, 30); text('SEALED BEAM', 0.66, 0.066, 24); text('DOT', 0.24, 0.066, 24);
  g.lineWidth = 3; g.strokeStyle = '#fff'; g.strokeRect(0.365 * W, 0.034 * H, 0.07 * W, 0.064 * H);
  const px = g.getImageData(0, 0, W, H).data, ink = (x, y) => px[(Math.min(H - 1, Math.max(0, y)) * W + Math.min(W - 1, Math.max(0, x))) * 4] / 255;
  // rows of optics as on a real 165 x 100 lamp: [bottom of the row, blocks: [right edge, flutes, fan, tilt]]
  const K = high ? 0.55 : 1;
  const rows = [
    [0.125, [[1, 46, 0.55, 0.02]]],
    [0.315, [[0.30, 9, 0.95, 0.10], [0.70, 22, 0.50, 0], [1, 9, 0.95, -0.10]]],
    [0.500, [[0.27, 7, 1.10, 0.16], [0.38, 6, 0.55, 0], [0.62, 1, 0.05, 0], [0.73, 6, 0.55, 0], [1, 7, 1.10, -0.16]]],
    [0.690, [[0.34, 11, 0.85, 0.08], [0.66, 18, 0.50, 0], [1, 11, 0.85, -0.08]]],
    [0.860, [[0.24, 8, 0.95, 0], [0.76, 26, 0.55, 0], [1, 8, 0.95, 0]]],
    [1.001, [[1, 46, 0.60, -0.02]]],
  ];
  const data = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) {
    const fy = (y + 0.5) / H, ri = rows.findIndex(r => fy < r[0]), top = ri ? rows[ri - 1][0] : 0, row = rows[ri];
    const inRow = (fy - top) / (row[0] - top);
    const step = Math.min(inRow * (row[0] - top), (1 - inRow) * (row[0] - top)) * H;   // px to the row's edge
    for (let x = 0; x < W; x++) {
      const fx = (x + 0.5) / W, bi = row[1].findIndex(b => fx < b[0] + 1e-6), b = row[1][Math.max(0, bi)], left = bi > 0 ? row[1][bi - 1][0] : 0;
      const f = ((fx - left) / (b[0] - left) * b[1]) % 1;
      // cylinder flutes; the mould leaves a small radius where two meet
      const u = f * 2 - 1;
      let sx = b[2] * 0.55 * K * u * (1 - Math.pow(Math.abs(u), 9)) + b[3] * K;
      let sy = 0.05 * K * (inRow * 2 - 1);
      if (step < 2.2) sy += (inRow < 0.5 ? 1 : -1) * 0.55 * (1 - step / 2.2);
      // raised lettering, and the smooth plinth it stands on
      if (fy < 0.125 && ink(x, y) > 0.02) sx *= 0.4;
      sx += (ink(x + 2, y) - ink(x - 2, y)) * 0.55; sy += (ink(x, y - 2) - ink(x, y + 2)) * 0.55;
      const i = ((H - 1 - y) * W + x) * 4;                                // row 0 of a texture is the bottom
      sx = Math.max(-1, Math.min(1, sx)); sy = Math.max(-1, Math.min(1, sy));
      data[i] = (sx * 0.5 + 0.5) * 255; data[i + 1] = (sy * 0.5 + 0.5) * 255; data[i + 2] = Math.min(1, sx * sx + sy * sy) * 255; data[i + 3] = 255;
    }
  }
  const t = new THREE.DataTexture(data, W, H, THREE.RGBAFormat);
  t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}

// Both lens shaders need the surface point, the eye and the axes of the car's frame.
const LENS_VERT = sh => {
  sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vLensP; varying vec3 vLensE; flat varying mat3 vLensW; varying vec3 vLensN;')
    .replace('#include <begin_vertex>', `#include <begin_vertex>
      vLensP = position; vLensN = normal; vLensW = mat3( modelMatrix );
      vLensE = ( inverse( modelMatrix ) * vec4( cameraPosition, 1.0 ) ).xyz;`);
};
const LENS_PARS = 'varying vec3 vLensP; varying vec3 vLensE; flat varying mat3 vLensW; varying vec3 vLensN;\n';

// ---- sealed beam --------------------------------------------------------------------------------
// 165 x 100 mm: parabolic bowl (f = 23 mm) cut off flat above and below, a halogen capsule on the
// axis with a bright cap that hides the filament from the front, fluted glass 4 mm thick.
const BOWL = /* glsl */`
${LENS_PARS}
uniform sampler2D tLens; uniform vec3 uLampC; uniform vec2 uLampH; uniform vec2 uFil;
const float FOC = 0.0230, DEP = 0.0650;
const vec2 WALL = vec2( 0.0415, 0.0745 );
vec4 lensAt( vec2 zy ) {
  // seen from the front, +z is on the left
  vec4 t = texture2D( tLens, vec2( - zy.x, zy.y ) / ( 2.0 * uLampH ) + 0.5 );
  vec2 s = t.xy * 2.0 - 1.0;
  return vec4( - s.x, s.y, max( t.z - dot( s, s ), 0.0 ), 0.0 );
}
// light seen along o + d t (t < tm) from a transverse coil at height h above the focus
float coil( vec3 o, vec3 d, float tm, float h, float spread ) {
  vec3 w = o - vec3( FOC - DEP, h, 0.0 );
  float b = d.z, e = dot( d, w ), den = max( 1.0 - b * b, 1e-3 );
  float s = clamp( ( w.z - b * e ) / den, -0.0032, 0.0032 );
  float t = clamp( dot( vec3( 0.0, 0.0, s ) - w, d ), 0.0, tm );
  float r2 = dot( w + d * t - vec3( 0.0, 0.0, s ), w + d * t - vec3( 0.0, 0.0, s ) );
  float a = 0.0011, q = a * a + spread * spread * t * t;
  // the coil itself, the hot quartz round it, and the haze of the coating
  return 80.0 * a / sqrt( q ) * exp( - r2 / q ) + 5.0 * exp( - r2 / ( 0.00004 + q * 2.0 ) ) + 0.8 / ( 1.0 + r2 / 0.00030 );
}
vec3 sealedBeam( vec3 P, vec3 V, vec3 Pw ) {
  vec3 o = vec3( 0.0, P.y, P.z );
  vec4 l = lensAt( P.zy );
  vec3 d = normalize( - V + vec3( 0.0, l.y, l.x ) * 0.52 );
  d = normalize( vec3( min( d.x, -0.08 ), d.yz ) );
  float spread = 0.018 + 0.52 * sqrt( l.z );
  vec3 thr = vec3( 0.90, 0.925, 0.91 ), sum = vec3( 0.0 );
  // a filament that is warming up or cooling down glows orange
  vec3 hot = pow( vec3( 1.0, 0.86, 0.66 ), vec3( 1.0 / clamp( max( uFil.x, uFil.y ), 0.12, 1.0 ) ) );
  // the corners outside the bowl's circle are a flat silvered flange
  if ( dot( o.yz, o.yz ) > 4.0 * FOC * DEP ) { d.x = - d.x; thr *= 0.78; }
  for ( int i = 0; i < 4; i ++ ) {
    float te = d.x > 1e-4 ? - o.x / d.x : 1e3;
    // bowl
    float a = max( dot( d.yz, d.yz ), 1e-5 ), b = dot( o.yz, d.yz ) - 2.0 * FOC * d.x, c = min( dot( o.yz, o.yz ) - 4.0 * FOC * ( o.x + DEP ), 0.0 );
    float th = ( - b + sqrt( max( b * b - a * c, 0.0 ) ) ) / a;
    vec3 hitN = vec3( 0.0 );
    // flat roof, floor and cheeks
    float ty = ( WALL.x * sign( d.y ) - o.y ) / ( abs( d.y ) < 1e-4 ? 1e-4 : d.y ), tz = ( WALL.y * sign( d.z ) - o.z ) / ( abs( d.z ) < 1e-4 ? 1e-4 : d.z );
    if ( ty < th && ty > 0.0 ) { th = ty; hitN = vec3( 0.0, - sign( d.y ), 0.0 ); }
    if ( tz < th && tz > 0.0 ) { th = tz; hitN = vec3( 0.0, 0.0, - sign( d.z ) ); }
    float tm = min( te, th );
    // cap of the capsule: a small bright cup in front of the coil
    if ( i < 2 ) {
      vec3 q = o - vec3( FOC - DEP + 0.0125, 0.0, 0.0 );
      float qb = dot( q, d ), qc = dot( q, q ) - 0.0078 * 0.0078, disc = qb * qb - qc;
      float ts = - qb - sqrt( max( disc, 0.0 ) );
      if ( disc > 0.0 && ts > 0.0005 && ts < tm ) {
        vec3 n = normalize( q + d * ts ), r = reflect( d, n );
        float front = smoothstep( -0.25, 0.35, n.x );
        // its back looks into the silvered bowl, which is about as bright as the view ahead
        sum += thr * ( mix( 0.62 * dmcEnv( vLensW * vec3( abs( r.x ) + 0.15, r.yz ), 0.30 + spread, Pw ), 0.66 * dmcEnv( vLensW * r, 0.22 + spread, Pw ), front )
          + ( uFil.x + uFil.y ) * hot * ( ( 1.0 - front ) * 6.0 + front * 0.35 * ( 1.0 - n.x ) ) );
        return sum;
      }
      sum += thr * hot * ( uFil.x * coil( o, d, tm, 0.0016, spread ) + uFil.y * coil( o, d, tm, -0.0004, spread ) );
    }
    if ( te <= th || i == 3 ) {
      vec4 x = lensAt( ( o + d * min( te, 0.2 ) ).zy );
      d = normalize( vec3( max( d.x, 0.05 ), d.yz ) + vec3( 0.0, x.y, x.x ) * 0.52 );
      spread += 0.52 * sqrt( x.z );
      break;
    }
    o += d * th;
    if ( hitN == vec3( 0.0 ) ) hitN = normalize( vec3( 2.0 * FOC, - o.yz ) );
    // aluminium is not a perfect mirror: a little of the lamp's light is scattered where it lands
    vec3 f = vec3( FOC - DEP, 0.0, 0.0 ) - o; float f2 = dot( f, f );
    sum += thr * hot * ( uFil.x + uFil.y ) * 0.0036 * max( dot( hitN, f ) * inversesqrt( f2 ), 0.0 ) / ( f2 + 0.0002 );
    d = reflect( d, hitN );
    thr *= vec3( 0.885, 0.89, 0.885 );
  }
  return sum + thr * dmcEnv( vLensW * d, clamp( 0.10 + spread * 1.5, 0.0, 0.8 ), Pw );
}
`;

export function sealedBeamMaterial({ high = false, centre, half, lite = false }) {
  const m = new THREE.MeshStandardMaterial({ name: high ? 'SealedBeam_1A1' : 'SealedBeam_2A1', color: 0x000000, roughness: 0.045, metalness: 0,
    emissive: lin(1, 1, 1), emissiveIntensity: 0 });
  const fil = { value: new THREE.Vector2(0, 0) };       // brightness of the low / high coil, 0..1
  m.userData.fil = fil.value;
  const tLens = { value: lensMaps[+high] ||= lensMap(high, lite ? 768 : 1024, lite ? 432 : 576) };
  m.onBeforeCompile = sh => {
    bindShade(sh);
    Object.assign(sh.uniforms, { tLens, uLampC: { value: centre }, uLampH: { value: half }, uFil: fil });
    LENS_VERT(sh);
    sh.fragmentShader = sh.fragmentShader.replace('#include <lights_pars_begin>', BOWL + '\n#include <lights_pars_begin>')
      .replace('#include <emissivemap_fragment>', /* glsl */`{
        vec3 lampV = normalize( vLensE - vLensP );
        // the rounded edge of the glass is clear and carries light round the rim
        vec2 edge = uLampH - abs( ( vLensP - uLampC ).zy );
        float rim = 1.0 - smoothstep( 0.0015, 0.0045, min( edge.x, edge.y ) );
        vec3 inner = sealedBeam( ( vLensP - uLampC ), lampV, dmcWorldPos() );
        vec3 side = 0.42 * dmcEnv( vLensW * normalize( vLensN + vec3( 0.6, 0.0, 0.0 ) ), 0.5, dmcWorldPos() ) + ( uFil.x + uFil.y ) * vec3( 1.0, 0.86, 0.66 ) * 2.2;
        totalEmissiveRadiance = mix( inner, side, rim ) * ( 0.96 - 0.96 * pow( 1.0 - saturate( dot( normal, normalize( vViewPosition ) ) ), 5.0 ) );
      }`);
  };
  m.customProgramCacheKey = () => 'sealed-beam';
  return m;
}

// ---- coloured lenses ----------------------------------------------------------------------------
// Moulded acrylic in front of a reflector box with a bulb in it. `optic`: 0 pillows, 1 corner cubes
// (reflex reflector), 2 upright flutes, 3 fine diamond. Positions are car-frame metres.
const LENS = /* glsl */`
${LENS_PARS}
uniform vec3 uAxis; uniform vec4 uBox; uniform float uDeep; uniform vec4 uBulb; uniform vec3 uTint; uniform vec3 uHot; uniform float uOptic; uniform vec2 uMid; uniform float uPitch; uniform float uDish;
// slope of the inner face at p, and how much of the pattern is lost below a pixel (z)
vec3 facet( vec2 p, float kind ) {
  vec2 q = p / uPitch;
  float blur = smoothstep( 0.18, 0.75, max( length( dFdx( q ) ), length( dFdy( q ) ) ) );
  vec2 s;
  if ( kind < 0.5 ) { vec2 f = fract( q ) * 2.0 - 1.0; s = f * ( 1.0 - pow( abs( f ), vec2( 8.0 ) ) ) * 0.62; }
  else if ( kind < 1.5 ) {
    // corner cubes on a hexagonal grid: three mirror faces per cell
    vec2 h = vec2( q.x, q.y * 1.1547 ); float row = floor( h.y );
    vec2 f = vec2( fract( h.x + 0.5 * mod( row, 2.0 ) ), fract( h.y ) ) - 0.5;
    float a = atan( f.y, f.x ), k = floor( a / 2.0944 + 0.5 ) * 2.0944;
    s = - vec2( cos( k ), sin( k ) ) * 0.72;
  }
  else if ( kind < 2.5 ) { float f = fract( q.x ) * 2.0 - 1.0, v = fract( q.y * 0.32 ) * 2.0 - 1.0; s = vec2( f * ( 1.0 - pow( abs( f ), 8.0 ) ) * 0.75, v * 0.10 ); }
  else { vec2 r = vec2( q.x + q.y, q.x - q.y ) * 0.7071, f = fract( r ) - 0.5; s = ( abs( f.x ) > abs( f.y ) ? vec2( 1.0, 1.0 ) * sign( f.x ) : vec2( 1.0, -1.0 ) * sign( f.y ) ) * 0.36; }
  return vec3( s * ( 1.0 - blur ), blur );
}
vec3 lampLens( vec3 P, vec3 V, vec3 Pw, vec3 lit ) {
  vec3 U = vec3( 0.0, 0.0, 1.0 ); if ( abs( uAxis.z ) > 0.5 ) U = vec3( 1.0, 0.0, 0.0 );
  U = normalize( U - uAxis * dot( U, uAxis ) );
  vec3 W = cross( uAxis, U ); W *= sign( W.y + 1e-4 );
  vec2 p = vec2( dot( P, U ), dot( P, W ) );
  float kind = uOptic;
  // tail lamp: plain flutes in front of the bulb, reflex cubes either side
  if ( uMid.y > 0.0 ) kind = abs( abs( p.x ) - uMid.x ) < uMid.y ? 2.0 : 1.0;
  vec3 s = facet( p, kind );
  vec3 d = normalize( - V + ( U * s.x + W * s.y ) * 0.5 );
  float dn = min( dot( d, uAxis ), -0.12 );
  float t = uDeep / - dn;
  vec2 q = p + vec2( dot( d, U ), dot( d, W ) ) * t;
  // walls of the box: the reflector darkens towards them, which gives the lamp its depth
  vec2 sd = vec2( sign( p.x ), 1.0 );
  vec2 e = min( q * sd - uBox.xy, uBox.zw - q * sd );
  float wall = 0.16 + 0.84 * smoothstep( -0.012, 0.022, min( e.x, e.y ) );
  vec2 k = q - uBulb.xy * sd;
  // the reflector is dished round the bulb, so it gathers light from ahead in its middle
  vec3 dish = normalize( uAxis - ( U * k.x + W * k.y ) * uDish );
  // unlit: daylight in through the lens, off the reflector or the cubes, and out again
  bool cube = kind > 0.5 && kind < 1.5;
  vec3 r = cube ? V + ( U * s.y - W * s.x ) * 0.45 : reflect( d, dish ) + ( U * s.x + W * s.y ) * 0.5;
  vec3 back = dmcEnv( vLensW * normalize( r ), 0.38 + 0.3 * s.z, Pw ) * ( cube ? 0.80 : 0.85 * wall )
    + dmcEnv( vLensW * uAxis, 1.0, Pw ) * 0.12 * wall;
  vec3 c = back * uTint * uTint;
  if ( lit.r + lit.g > 0.0 ) {
    vec2 b = uBulb.xy * sd;
    float g = 1.0 / pow( 1.0 + dot( k, k ) / ( uBulb.z * uBulb.z ), 1.5 );
    // glimpses of the bulb itself through the flutes
    vec3 o = P - ( U * b.x + W * b.y - uAxis * uDeep * 0.55 + uAxis * dot( P, uAxis ) );
    float along = - dot( o, d ), near = dot( o + d * along, o + d * along );
    float core = exp( - near / 0.00006 ) * ( 1.0 - 0.75 * s.z ) + 0.30 * exp( - near / 0.0005 );
    // cubes face away from the bulb and pass little of its light
    float pass = cube ? 0.42 : 1.0;
    c += lit * ( ( uBulb.w * wall + g ) * pass * ( 1.0 + 0.55 * s.y + 0.25 * s.x ) );
    c += uHot * max( lit.r, lit.g ) * core * pass * 1.6;
  }
  return c;
}
`;

export function lensMaterial({ name, tint, emissive, hot, axis, box, bulb, deep = 0.045, optic = 0, mid = [0, 0], pitch = 0.0032, dish = 7, flat = false, roughness = 0.07 }) {
  const m = new THREE.MeshStandardMaterial({ name, color: 0x000000, roughness, metalness: 0, emissive: lin(...emissive), emissiveIntensity: 0 });
  const u = { uAxis: { value: v3(...axis).normalize() }, uBox: { value: v4(...box) }, uDeep: { value: deep }, uBulb: { value: v4(...bulb) },
    uTint: { value: v3(...tint) }, uHot: { value: v3(...hot) }, uOptic: { value: optic }, uMid: { value: new THREE.Vector2(...mid) }, uPitch: { value: pitch }, uDish: { value: dish } };
  m.userData.lens = u;
  // the tail lamp's cells are flat with crisp edges; their few vertices would shade them as pillows
  if (flat) m.flatShading = true;
  m.onBeforeCompile = sh => {
    bindShade(sh);
    Object.assign(sh.uniforms, u);
    LENS_VERT(sh);
    sh.fragmentShader = sh.fragmentShader.replace('#include <lights_pars_begin>', LENS + '\n#include <lights_pars_begin>')
      .replace('#include <emissivemap_fragment>', /* glsl */`{
        vec3 lampV = normalize( vLensE - vLensP );
        float F = pow( 1.0 - saturate( dot( normal, normalize( vViewPosition ) ) ), 5.0 );
        totalEmissiveRadiance = lampLens( vLensP, lampV, dmcWorldPos(), emissive ) * ( 0.96 - 0.96 * F );
        // what the key light sends in comes back tinted as well
        diffuseColor.rgb = uTint * uTint * 0.16;
      }`);
  };
  m.customProgramCacheKey = () => 'lamp-lens';
  return m;
}

// ---- haze ---------------------------------------------------------------------------------------
// The beams as seen from the side: light scattered by damp air (rain makes it plain). A box ahead of
// the car is marched in a few jittered steps; its back faces are drawn, so the car hides what is
// behind it and the camera may stand inside the beam.
export function beamHaze({ lite = false } = {}) {
  const lo = [2.06, 0.02, -4.2], hi = [15, 2.4, 4.2];
  const geo = new THREE.BoxGeometry(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
  geo.translate((lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, 0);
  const uniforms = { ...LAMP, uCarInv: SHADE.uCarInv, uNoiseFrame: SHADE.uNoiseFrame, uHaze: { value: 0 }, uRain: { value: 0 } };
  const mat = new THREE.ShaderMaterial({
    name: 'BeamHaze', uniforms, side: THREE.BackSide, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
    defines: { STEPS: lite ? 7 : 12 },
    vertexShader: 'varying vec3 vP; varying vec3 vE; void main() { vP = position; vE = ( inverse( modelMatrix ) * vec4( cameraPosition, 1.0 ) ).xyz; gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 ); }',
    fragmentShader: /* glsl */`
      varying vec3 vP; varying vec3 vE; uniform float uHaze; uniform float uRain; uniform float uNoiseFrame;
      ${BEAM}
      float vnoise( vec3 p ) { return 0.5 + 0.25 * ( sin( p.x * 1.7 + 2.0 * sin( p.y * 1.3 + p.z * 0.7 ) ) + sin( p.z * 2.1 + 1.7 * sin( p.x * 0.9 - p.y * 1.9 ) ) ); }
      void main() {
        vec3 d = normalize( vP - vE ), lo = vec3( ${lo.map(v => v.toFixed(2)).join(', ')} ), hi = vec3( ${hi.map(v => v.toFixed(2)).join(', ')} );
        vec3 s = sign( d ) * max( abs( d ), vec3( 1e-5 ) ), a = ( lo - vE ) / s, b = ( hi - vE ) / s, n = min( a, b ), f = max( a, b );
        float t0 = max( max( n.x, n.y ), max( n.z, 0.0 ) ), t1 = min( f.x, min( f.y, f.z ) );
        // spend the few steps where the shafts are: below and between planes that open with the beams
        vec3 g0 = vec3( vE.y - 0.75 - 0.16 * ( vE.x - 2.0 ), vE.z - 1.0 - 0.36 * ( vE.x - 2.0 ), - vE.z - 1.0 - 0.36 * ( vE.x - 2.0 ) );
        vec3 g1 = vec3( d.y - 0.16 * d.x, d.z - 0.36 * d.x, - d.z - 0.36 * d.x );
        for ( int i = 0; i < 3; i ++ ) {
          float t = - g0[ i ] / ( abs( g1[ i ] ) < 1e-5 ? 1e-5 : g1[ i ] );
          if ( g1[ i ] > 0.0 ) t1 = min( t1, t ); else t0 = max( t0, t );
        }
        if ( t1 <= t0 ) discard;
        float j = fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) + 0.61803399 * uNoiseFrame );
        float dt = ( t1 - t0 ) / float( STEPS ), sum = 0.0;
        for ( int i = 0; i < STEPS; i ++ ) {
          vec3 p = vE + d * ( t0 + dt * ( float( i ) + j ) );
          float air = mix( 0.75 + 0.5 * vnoise( p * 1.4 ), 1.0, uRain ) * exp( - p.y * 0.5 );
          // only the bright core of a beam shows as a shaft, its wide foreground light would look like smoke
          vec3 L = p - uBeamPos * vec3( 1.0, 1.0, -1.0 ), R = p - uBeamPos;
          float floorCd = 0.07 * ( uBeamI.x + uBeamI.y );
          float e = max( dmcBeamCd( L ) - floorCd, 0.0 ) / ( dot( L, L ) + 0.5 ) + max( dmcBeamCd( R ) - floorCd, 0.0 ) / ( dot( R, R ) + 0.5 );
          // droplets throw most light onwards: the beam is brightest looking into it
          float mu = max( - dot( normalize( R ), d ), 0.0 ), ph = 0.4 + 0.9 * mu * mu * mu * mu;
          // it builds up over the first metres, so bumper and tyre behind it stay clear
          sum += e * air * ph * smoothstep( 0.0, 0.30, p.y ) * smoothstep( 2.6, 5.5, p.x );
        }
        // looking along a beam adds up many metres of it: level off before that veils the car
        gl_FragColor = vec4( uBeamCol * 0.012 * ( 1.0 - exp( - sum * dt * uHaze / 0.012 ) ), 1.0 );
      }`,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'BeamHaze';
  mesh.renderOrder = 4; mesh.visible = false;
  Object.assign(mesh.userData, { noMirror: true, contact: false });
  return mesh;
}

// ---- glare ----------------------------------------------------------------------------------------
// What the camera's own lens adds round a bright lamp: a soft halo and a faint star. One draw call
// for all lamps; a lamp that is off or faces away collapses to nothing. Not depth tested, because the
// glow forms in the lens, but only shown when the lamp itself faces the camera.
export function glare(lamps) {
  const n = lamps.length, P = [], C = [], X = [], I = [], K = [];
  lamps.forEach((l, i) => {
    for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { P.push(x, y, 0); C.push(...l.pos); X.push(...l.axis); K.push(i, l.head ? 1 : 0); }
    I.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3);
  });
  const geo = new THREE.BufferGeometry();
  for (const [k, a, s] of [['position', P, 3], ['centre', C, 3], ['axis', X, 3], ['kind', K, 2]]) geo.setAttribute(k, new THREE.Float32BufferAttribute(a, s));
  geo.setIndex(I);
  const uniforms = { ...LAMP, uGlow: { value: lamps.map(() => v3()) }, uGain: { value: 1 } };
  const mat = new THREE.ShaderMaterial({
    name: 'LampGlare', uniforms, transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending, toneMapped: false, side: THREE.DoubleSide,
    vertexShader: /* glsl */`
      attribute vec3 centre; attribute vec3 axis; attribute vec2 kind;
      uniform vec3 uGlow[ ${n} ]; uniform float uGain;
      ${BEAM}
      varying vec2 vQ; varying vec3 vC; varying float vHead;
      void main() {
        vec3 eye = ( inverse( modelMatrix ) * vec4( cameraPosition, 1.0 ) ).xyz - centre;
        float dist = length( eye ), face = dot( eye / dist, axis );
        // the lamps sit in recesses: nothing shows from high above or from beside
        float seen = smoothstep( 0.06, 0.35, face ) * ( 1.0 - smoothstep( 0.62, 0.80, eye.y / dist ) );
        vec3 c = uGlow[ int( kind.x + 0.5 ) ] * uGain;
        if ( kind.y > 0.5 ) c *= 0.75 + 1.4 * sqrt( dmcBeamCd( eye ) / 3000.0 );
        else c *= face * face;
        c *= seen;
        float e = max( c.r, c.g );
        vQ = position.xy; vC = c; vHead = kind.y;
        vec4 q = projectionMatrix * modelViewMatrix * vec4( centre, 1.0 );
        // part of the size belongs to the lens (constant on screen), part to the lamp
        float size = clamp( ( kind.y > 0.5 ? 0.055 : 0.035 ) + 0.16 * projectionMatrix[ 1 ][ 1 ] / max( q.w, 0.2 ), 0.0, 0.42 ) * clamp( sqrt( e ), 0.0, 1.5 );
        q.xy += position.xy * vec2( size * projectionMatrix[ 0 ][ 0 ] / projectionMatrix[ 1 ][ 1 ], size ) * q.w;
        gl_Position = e < 0.003 || q.w < 0.1 ? vec4( 2.0, 2.0, 2.0, 1.0 ) : q;
      }`,
    fragmentShader: /* glsl */`
      varying vec2 vQ; varying vec3 vC; varying float vHead;
      void main() {
        float r = length( vQ ); if ( r >= 1.0 ) discard;
        float halo = pow( 1.0 - r, 3.0 ) * 0.30 + 0.05 / ( 0.02 + r * r * 6.0 ) * ( 1.0 - r ) * ( 1.0 - r );
        // iris blades and lens hairlines: unequal, slightly turned rays
        float a = atan( vQ.y, vQ.x ) + 0.13, ray = 0.0;
        ray += pow( abs( cos( a * 3.0 ) ), 260.0 ) * 0.9 + pow( abs( cos( a * 3.0 + 0.42 ) ), 700.0 ) * 0.5 + pow( abs( sin( a * 2.0 + 0.2 ) ), 900.0 ) * 0.35;
        float star = vHead * ray * pow( 1.0 - r, 2.6 ) * 0.42;
        gl_FragColor = vec4( vC * ( halo + star ), 1.0 );
      }`,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'LampGlare';
  mesh.frustumCulled = false; mesh.renderOrder = 60;
  Object.assign(mesh.userData, { noMirror: true, contact: false });
  return mesh;
}

// ---- photo backdrop -------------------------------------------------------------------------------
// The night scenes stand on a photograph (groundproj.js: a flat floor and upright walls at their
// real distances). Its own paving and walls are what the car's lamps light up, so the photo doubles
// as the albedo: detail relative to its blurred self, times a typical street grey. A little gloss
// draws the lamps' reflections across the ground towards the camera, more so when it is wet.
// `top`: elevation in degrees of what stands ahead of the car (a parapet, a wall); the sky above it
// is part of the same picture but far too distant to catch any light.
const STREET = /* glsl */`
uniform mat4 uCarInv; uniform vec4 uSpill[ ${SPILLS} ]; uniform vec3 uSpillCol[ ${SPILLS} ]; uniform float uSpillOn; uniform float uWet;
${BEAM}
// radiance of a surface at Pw (normal n, albedo alb) under the car's lamps
vec3 streetLight( vec3 Pw, vec3 Nw, vec3 alb, bool isFloor ) {
  mat3 toCar = mat3( uCarInv );
  vec3 at = ( uCarInv * vec4( Pw, 1.0 ) ).xyz, n = toCar * Nw, view = normalize( toCar * ( cameraPosition - Pw ) ), to, E = vec3( 0.0 ), S = vec3( 0.0 );
  if ( uBeamI.x + uBeamI.y > 0.0 ) for ( int i = 0; i < 2; i ++ ) { vec3 e = dmcBeam( at, i == 0 ? -1.0 : 1.0, to ); E += e * max( dot( n, to ), 0.0 ); }
  if ( isFloor && uSpillOn > 0.0 && dot( at.xz, at.xz ) < 100.0 ) {
    // GGX with the paving's own unevenness in the lobe
    float a2 = mix( 0.10, 0.012, uWet ), nv = max( dot( n, view ), 0.03 );
    for ( int i = 0; i < ${SPILLS}; i ++ ) {
      vec3 d = uSpill[ i ].xyz - at; float r2 = dot( d, d ); to = d * inversesqrt( r2 );
      // a lens only shines away from the car, and the bumper below it hides the ground close by
      float away = - d.x * uSpill[ i ].w, lip = 1.8 * smoothstep( 0.25, 1.8, away );         // the bumper's soft shadow
      vec3 e = uSpillCol[ i ] * ( lip * max( to.y, 0.0 ) / ( r2 + 0.03 ) * smoothstep( 6.0, 3.0, sqrt( r2 ) ) );
      vec3 h = normalize( to + view ); float nh = max( dot( n, h ), 0.0 ), q = nh * nh * ( a2 - 1.0 ) + 1.0;
      float F = 0.04 + 0.96 * pow( 1.0 - max( dot( h, view ), 0.0 ), 5.0 );
      E += e; S += e * ( F * a2 / ( 3.1416 * q * q ) * 0.14 / ( nv * 0.8 + 0.2 ) );
    }
  }
  return alb * E * 0.3183 + S;
}`;

export function litBackdrop(material, { curve, top = 14 } = {}) {
  installLampShading();
  const base = material.onBeforeCompile, key = material.customProgramCacheKey;
  material.onBeforeCompile = (sh, renderer) => {
    base.call(material, sh, renderer);
    Object.assign(sh.uniforms, LAMP, { uCarInv: SHADE.uCarInv, uTop: { value: Math.sin(top * Math.PI / 180) } });
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>\nuniform float uTop;\n${STREET}`)
      .replace('#include <color_fragment>', /* glsl */`
        if ( uBeamI.x + uBeamI.y + uSpillOn > 0.0 ) {
          bool isFloor = vBgPos.y < 0.004;
          vec3 wide = textureLod( map, buv, 5.0 ).rgb; ${curve === 'soft' ? 'wide /= 1.0 - min( wide, vec3( 0.985 ) );' : ''}
          vec3 alb = clamp( bg / ( dot( wide, vec3( 0.2126, 0.7152, 0.0722 ) ) + 0.004 ), 0.0, 2.4 ) * ( isFloor ? 0.15 : 0.22 );
          vec3 up = isFloor ? vec3( 0.0, 1.0, 0.0 ) : - normalize( vec3( vBgDir.x, 0.0, vBgDir.z ) );
          diffuseColor.rgb += streetLight( vBgPos, up, alb, isFloor ) * ( isFloor ? 1.0 : 1.0 - smoothstep( uTop - 0.004, uTop + 0.012, bd.y ) );
        }
        #include <color_fragment>`);
  };
  material.customProgramCacheKey = () => key.call(material) + '-lit';
  return material;
}

// The shadow the street lamps cast on that photo (env.js `catcher`) must not swallow light from the
// car itself: give back what it takes from it.
export function litShadow(material) {
  installLampShading();
  const base = material.onBeforeCompile;
  Object.assign(material, { blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor });
  material.onBeforeCompile = (sh, renderer) => {
    base.call(material, sh, renderer);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vStreet;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvStreet = ( modelMatrix * vec4( position, 1.0 ) ).xyz;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec3 vStreet;\n${STREET}`)
      .replace('#include <tonemapping_fragment>', /* glsl */`
        gl_FragColor.rgb = vec3( 0.0 );
        if ( gl_FragColor.a > 0.004 && uBeamI.x + uBeamI.y + uSpillOn > 0.0 ) gl_FragColor.rgb = gl_FragColor.a * streetLight( vStreet, vec3( 0.0, 1.0, 0.0 ), vec3( 0.15 ), true );`);
  };
  return material;
}

// Showroom walls (a plain ShaderMaterial): the beam pattern lands on them, cut-off and all.
export function litWalls(material) {
  installLampShading();
  Object.assign(material.uniforms, LAMP, { uCarInv: SHADE.uCarInv });
  material.fragmentShader = material.fragmentShader.replace('void main() {', `uniform mat4 uCarInv;\n${BEAM}\nvoid main() {`)
    .replace(/}\s*$/, /* glsl */`
      if ( uBeamI.x + uBeamI.y > 0.0 ) {
        vec3 to, at = ( uCarInv * vec4( vP, 1.0 ) ).xyz, n = mat3( uCarInv ) * normalize( cross( dFdx( vP ), dFdy( vP ) ) ), E = vec3( 0.0 );
        for ( int i = 0; i < 2; i ++ ) { vec3 e = dmcBeam( at, i == 0 ? -1.0 : 1.0, to ); E += e * abs( dot( n, to ) ); }
        gl_FragColor.rgb += E * 0.045 * vec3( 1.0, 0.98, 0.95 );
      } }`);
  return material;
}
