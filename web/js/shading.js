// Global shading upgrades, patched into three.js' standard/physical shader chunks before any
// material compiles. Import this module first.
//
//  - contact-hardening soft shadows (blocker search + Vogel disc) instead of a fixed PCF kernel
//  - lamps that are off cost nothing: their BRDF is skipped per light
//  - reflections: box projection for the showroom (light panels slide over the body as the camera
//    moves), and the car's own dark footprint on the ground seen in the sills and bumpers
//  - cabin light: trim inside the car is lit through its windows, not by the whole environment
//  - brushed steel: reflections stretched across the grain, sampled from the real environment
import * as THREE from 'three';

const v4 = (...a) => new THREE.Vector4(...a), v3 = (...a) => new THREE.Vector3(...a);

// One set of uniform objects shared by every material.
export const SHADE = {
  uNoiseFrame: { value: 0 },                          // rotates the sampling noise while a still image refines
  uJitter: { value: 0.25 },                           // its strength on steel: low in motion, where it would show as a weave
  uBoxMin: { value: v4(-8, 0, -6, 0) },               // w = 1 turns box projection on
  uBoxMax: { value: v3(8, 4, 6) },
  uProbe: { value: v3(0, 0.6, 0) },
  uCarInv: { value: new THREE.Matrix4() },            // world -> car body
  uCarShade: { value: v4(2.02, 0.86, 0.85, 0) },      // footprint half length, half width, darkness, centre x
  uDoors: { value: new THREE.Vector2(0, 0) },         // how far each gull-wing stands open (L, R)
  uCabinBounce: { value: 0.09 },                      // light bounced round inside the cabin
  uCabinGain: { value: 1 },
  uSteelStreak: { value: null },
  uKeySoft: { value: 0.02 },                          // tangent of the key light's angular radius
};

const NOISE = /* glsl */`
#ifndef DMC_NOISE
#define DMC_NOISE
uniform float uNoiseFrame;
// interleaved gradient noise: even error spread, and it averages out over successive frames
float dmcNoise( vec2 p ) { return fract( 52.9829189 * fract( dot( p, vec2( 0.06711056, 0.00583715 ) ) ) + 0.61803399 * uNoiseFrame ); }
#endif
`;

const ENV = /* glsl */`
#ifdef USE_ENVMAP
${NOISE}
uniform vec4 uBoxMin; uniform vec3 uBoxMax; uniform vec3 uProbe;
uniform mat4 uCarInv; uniform vec4 uCarShade; uniform vec2 uDoors;
uniform float uCabinBounce; uniform float uCabinGain; uniform float uJitter;

vec3 dmcWorldPos() { return ( vec4( - vViewPosition, 0.0 ) * viewMatrix ).xyz + cameraPosition; }
vec3 dmcToWorld( vec3 d ) { return ( vec4( d, 0.0 ) * viewMatrix ).xyz; }

vec3 dmcParallax( vec3 R, vec3 P ) {
  if ( uBoxMin.w < 0.5 ) return R;
  vec3 S = mix( vec3( 1e-4 ), R, step( vec3( 1e-4 ), abs( R ) ) );
  vec3 f = max( ( uBoxMax - P ) / S, ( uBoxMin.xyz - P ) / S );
  return P + R * min( min( f.x, f.y ), f.z ) - uProbe;
}

// the ground next to the car is in its shadow; its reflection in the lower panels must be too
float dmcFootprint( vec3 P, vec3 R, float rough ) {
  if ( R.y > -0.01 ) return 1.0;
  vec3 g = P - R * ( P.y / R.y );
  vec2 q = abs( ( uCarInv * vec4( g, 1.0 ) ).xz - vec2( uCarShade.w, 0.0 ) ) - uCarShade.xy;
  float d = length( max( q, 0.0 ) ) + min( max( q.x, q.y ), 0.0 );
  float soft = 0.10 + 0.5 * rough + 0.12 * length( g - P );
  float dark = uCarShade.z * smoothstep( -0.01, -0.12, R.y );
  return 1.0 - dark * ( 1.0 - smoothstep( - soft, soft * 1.4, d ) );
}

vec3 dmcEnv( vec3 R, float rough, vec3 P ) {
  vec3 c = textureCubeUV( envMap, envMapRotation * dmcParallax( R, P ), rough ).rgb;
  return c * dmcFootprint( P, R, rough );
}

#ifdef CABIN
  // Light reaches the cabin through its glass: windscreen, two side windows (or the whole door
  // opening once a gull-wing is up) and the louvred rear window. xyz = centre in the car frame.
  vec3 dmcPortal( vec3 P, vec3 N, vec3 c, vec3 pn, float area ) {
    vec3 d = c - P; float r2 = dot( d, d ); d *= inversesqrt( r2 );
    float f = area * max( dot( N, d ) * 0.85 + 0.15, 0.0 ) * max( dot( pn, d ), 0.0 ) / ( r2 + area * 0.318 );
    if ( f < 0.002 ) return vec3( 0.0 );
    vec3 w = transpose( mat3( uCarInv ) ) * d;
    return textureCubeUV( envMap, envMapRotation * dmcParallax( w, uProbe ), 0.75 ).rgb * f;
  }
  vec3 dmcCabinIrradiance( vec3 Pw, vec3 Nw ) {
    vec3 P = ( uCarInv * vec4( Pw, 1.0 ) ).xyz, N = mat3( uCarInv ) * Nw;
    vec3 e = dmcPortal( P, N, vec3( 0.44, 1.00, 0.0 ), vec3( 0.383, 0.924, 0.0 ), 0.80 );
    e += dmcPortal( P, N, mix( vec3( -0.12, 0.95, -0.66 ), vec3( -0.08, 0.86, -0.62 ), uDoors.x ), normalize( vec3( 0.0, 0.5, -0.86 ) ), mix( 0.24, 1.15, uDoors.x ) );
    e += dmcPortal( P, N, mix( vec3( -0.12, 0.95, 0.66 ), vec3( -0.08, 0.86, 0.62 ), uDoors.y ), normalize( vec3( 0.0, 0.5, 0.86 ) ), mix( 0.24, 1.15, uDoors.y ) );
    e += dmcPortal( P, N, vec3( -1.05, 0.98, 0.0 ), normalize( vec3( -0.45, 0.89, 0.0 ) ), 0.22 );
    vec3 around = textureCubeUV( envMap, envMapRotation * vec3( 0.0, 1.0, 0.0 ), 1.0 ).rgb;
    e += PI * around * uCabinBounce * ( 1.0 + uDoors.x + uDoors.y );
    // the roof lining sees the lit ground, sills and seats through the side glass
    e += PI * textureCubeUV( envMap, envMapRotation * vec3( 0.0, -1.0, 0.0 ), 1.0 ).rgb * 0.25 * max( - N.y, 0.0 );
    // what bounced off road, seats and trim before it got here has lost most of the sky's blue
    return mix( vec3( dot( e, vec3( 0.2126, 0.7152, 0.0722 ) ) ), e, 0.36 ) * uCabinGain;
  }
  // 1 inside the passenger cell, 0 outside: raised doors and trim on the sills see the open sky
  float dmcInside( vec3 Pw ) {
    vec3 P = ( uCarInv * vec4( Pw, 1.0 ) ).xyz;
    float w = mix( 0.745, 0.52, smoothstep( 0.78, 1.10, P.y ) );
    return smoothstep( -1.12, -1.02, P.x ) * ( 1.0 - smoothstep( 0.80, 0.86, P.x ) )
      * smoothstep( 0.20, 0.27, P.y ) * ( 1.0 - smoothstep( 1.085, 1.125, P.y ) ) * ( 1.0 - smoothstep( w - 0.02, w + 0.03, abs( P.z ) ) );
  }
  // which part of a reflection ray leaves through glass (soft edges follow the roughness)
  float dmcCabinView( vec3 Pw, vec3 Rw, float rough ) {
    vec3 P = ( uCarInv * vec4( Pw, 1.0 ) ).xyz, R = mat3( uCarInv ) * Rw;
    float s = 0.03 + 0.45 * rough;
    float side = R.z < 0.0 ? uDoors.x : uDoors.y;
    // side: distance along the ray to the plane of that side's glass
    float tz = ( 0.70 - P.z * sign( R.z ) ) / max( abs( R.z ), 1e-3 );
    vec3 h = P + R * max( tz, 0.0 );
    float low = mix( 0.80, 0.36, side );
    float a = smoothstep( low - s, low + s, h.y ) * ( 1.0 - smoothstep( 1.06 - s, 1.06 + s, h.y ) * ( 1.0 - side ) )
      * smoothstep( -0.66 - s, -0.66 + s, h.x ) * ( 1.0 - smoothstep( 0.42 - s, 0.42 + s, h.x ) );
    // windscreen plane: x = 0.82 - (y - 0.79) * 2.41
    float dn = R.x * 0.383 + R.y * 0.924;
    float tw = ( 0.383 * ( 0.82 - P.x ) + 0.924 * ( 0.79 - P.y ) ) / max( dn, 1e-3 );
    vec3 w = P + R * max( tw, 0.0 );
    float b = step( 0.0, dn ) * smoothstep( 0.80 - s, 0.80 + s, w.y ) * ( 1.0 - smoothstep( 1.09 - s, 1.09 + s, w.y ) ) * ( 1.0 - smoothstep( 0.66 - s, 0.66 + s, abs( w.z ) ) );
    // rear window behind the louvres
    float tr = ( -0.95 - P.x ) / min( R.x, -1e-3 );
    vec3 r = P + R * max( tr, 0.0 );
    float c = step( R.x, 0.0 ) * smoothstep( 0.86 - s, 0.86 + s, r.y ) * ( 1.0 - smoothstep( 1.08 - s, 1.08 + s, r.y ) ) * ( 1.0 - smoothstep( 0.52 - s, 0.52 + s, abs( r.z ) ) );
    // tinted glass passes about three quarters, seats and dash hide part of a wide lobe
    return clamp( a + b + 0.35 * c, 0.0, 1.0 ) * mix( 0.75, 0.42, smoothstep( 0.1, 0.6, rough ) ) * uCabinGain + 0.35 * uCabinBounce;
  }
#endif

vec3 getIBLIrradiance( const in vec3 normal ) {
  #ifdef ENVMAP_TYPE_CUBE_UV
    vec3 worldNormal = inverseTransformDirection( normal, viewMatrix );
    vec3 e = vec3( 0.0 );
    #ifdef CABIN
      vec3 P = dmcWorldPos(); float inside = dmcInside( P );
      if ( inside > 0.0 ) e += dmcCabinIrradiance( P, worldNormal ) * inside;
      if ( inside < 1.0 )
        e += PI * textureCubeUV( envMap, envMapRotation * worldNormal, 1.0 ).rgb * ( 1.0 - inside );
    #else
      e += PI * textureCubeUV( envMap, envMapRotation * worldNormal, 1.0 ).rgb;
    #endif
    return e * envMapIntensity;
  #else
    return vec3( 0.0 );
  #endif
}

vec3 getIBLRadiance( const in vec3 viewDir, const in vec3 normal, const in float roughness ) {
  #ifdef ENVMAP_TYPE_CUBE_UV
    vec3 reflectVec = reflect( - viewDir, normal );
    // rough lobes lean towards the normal; keeps them from gathering light behind the surface
    reflectVec = normalize( mix( reflectVec, normal, roughness * roughness ) );
    reflectVec = inverseTransformDirection( reflectVec, viewMatrix );
    vec3 P = dmcWorldPos();
    vec3 c = dmcEnv( reflectVec, roughness, P ) * envMapIntensity;
    #ifdef CABIN
      float inside = dmcInside( P );
      if ( inside > 0.0 ) {
        c *= mix( 1.0, dmcCabinView( P, reflectVec, roughness ), inside );
        // tinted glass and the eye's white balance: a wide lobe carries little of the sky's colour
        c = mix( c, vec3( dot( c, vec3( 0.2126, 0.7152, 0.0722 ) ) ), inside * 0.7 * smoothstep( 0.2, 0.55, roughness ) );
      }
    #endif
    return c;
  #else
    return vec3( 0.0 );
  #endif
}

#ifdef USE_ANISOTROPY
  #ifndef STEEL_TAPS
    #define STEEL_TAPS 8
  #endif
  // Brushed metal: the scratches run along the panel, so their facets fan the reflection out across
  // them. Each tap is an equal-probability slope of the GGX lobe's marginal in that direction.
  vec3 getIBLAnisotropyRadiance( const in vec3 viewDir, const in vec3 normal, const in float roughness, const in vec3 bitangent, const in float anisotropy ) {
    #ifdef ENVMAP_TYPE_CUBE_UV
      vec3 across = normalize( cross( bitangent, normal ) );
      vec3 P = dmcWorldPos();
      float jitter = dmcNoise( gl_FragCoord.xy );
      vec3 sum = vec3( 0.0 ); float total = 0.0;
      for ( int i = 0; i < STEEL_TAPS; i ++ ) {
        float x = 2.0 * ( float( i ) + 0.5 + ( jitter - 0.5 ) * uJitter ) / float( STEEL_TAPS ) - 1.0;
        float slope = anisotropy * x / sqrt( max( 1.0 - x * x, 0.03 ) );
        vec3 h = normalize( normal + across * slope );
        vec3 r = reflect( - viewDir, h );
        float w = max( dot( r, normal ), 0.0 );
        if ( w > 0.0 ) {
          sum += dmcEnv( inverseTransformDirection( r, viewMatrix ), max( roughness, 0.30 ), P ) * w;
          total += w;
        }
      }
      return sum / max( total, 1e-3 ) * envMapIntensity;
    #else
      return vec3( 0.0 );
    #endif
  }
#endif
#endif
`;

// Percentage-closer soft shadows. The blocker distance sets the penumbra: crisp where a tyre meets
// the ground, soft under the bumper overhang.
const SHADOW = /* glsl */`
float getShadow( sampler2D shadowMap, vec2 shadowMapSize, float shadowIntensity, float shadowBias, float shadowRadius, vec4 shadowCoord ) {
  #ifdef COURSE_LIGHT
    // courseLit multiplies by the baked term after lighting. Normalize
    // the live weight so matching shadows stay dark through the crossfade.
    float fade = smoothstep( uLive * 0.72, uLive * 0.95, distance( vCourse, cameraPosition ) );
    if ( fade >= 1.0 ) return 1.0;
    shadowIntensity *= ( 1.0 - fade ) / max( 0.0001, mix( 1.0, courseBake( vCourse ).x, fade ) );
  #endif
  shadowCoord.xyz /= shadowCoord.w;
  shadowCoord.z += shadowBias;
  vec2 uv = shadowCoord.xy; float z = shadowCoord.z;
  if ( uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0 || z > 1.0 ) return 1.0;
  float phi = dmcNoise( gl_FragCoord.xy ) * 6.2831853;
  // Rotate the sampling disc once. Each tap's angle and radius are then constants.
  mat2 disc = mat2( cos( phi ), sin( phi ), -sin( phi ), cos( phi ) );
  vec2 texel = 1.0 / shadowMapSize;
  // shadowRadius: the widest penumbra in texels; negative = fixed kernel (perspective lamps)
  float wide = abs( shadowRadius );
  float blockers = 0.0, depth = 0.0;
  if ( shadowRadius > 0.0 ) {
    for ( int i = 0; i < SHADOW_BLOCKERS; i ++ ) {
      float r = sqrt( ( float( i ) + 0.5 ) / float( SHADOW_BLOCKERS ) ), a = float( i ) * 2.3999632;
      vec2 offset = disc * ( r * vec2( cos( a ), sin( a ) ) );
      float d = unpackRGBAToDepth( texture2D( shadowMap, uv + wide * texel * offset ) );
      if ( d < z ) { depth += d; blockers += 1.0; }
    }
    if ( blockers < 0.5 ) return 1.0;
    wide = clamp( ( z - depth / blockers ) * SHADOW_SPREAD * wide, 1.1, wide );
  }
  float lit = 0.0;
  for ( int i = 0; i < SHADOW_TAPS; i ++ ) {
    float r = sqrt( ( float( i ) + 0.5 ) / float( SHADOW_TAPS ) ), a = float( i ) * 2.3999632;
    vec2 offset = disc * ( r * vec2( cos( a ), sin( a ) ) );
    lit += step( z, unpackRGBAToDepth( texture2D( shadowMap, uv + wide * texel * offset ) ) );
  }
  return mix( 1.0, lit / float( SHADOW_TAPS ), shadowIntensity );
}
`;

const FAST = { blockers: 6, taps: 10, steel: 6 }, FULL = { blockers: 10, taps: 18, steel: 9 };

let installed = false;
export function installShading({ lite = false } = {}) {
  if (installed) return;
  installed = true;
  const q = lite ? FAST : FULL, C = THREE.ShaderChunk;
  C.envmap_physical_pars_fragment = `#define STEEL_TAPS ${q.steel}\n` + ENV;
  // replace getShadow only; VSM and point-light helpers stay as they are
  const src = C.shadowmap_pars_fragment;
  const a = src.indexOf('float getShadow('), b = src.indexOf('vec2 cubeToUV(');
  C.shadowmap_pars_fragment = src.slice(0, a) +
    `#define SHADOW_BLOCKERS ${q.blockers}\n#define SHADOW_TAPS ${q.taps}\n#define SHADOW_SPREAD 22.0\n` + NOISE + SHADOW + src.slice(b);
  // skip the BRDF of lamps that are off or behind the surface
  C.lights_fragment_begin = C.lights_fragment_begin.replaceAll(
    'RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );',
    'if ( directLight.visible && dot( geometryNormal, directLight.direction ) > 0.0 ) { RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight ); }');
  C.lights_fragment_begin = C.lights_fragment_begin.replaceAll('( directLight.visible && receiveShadow )',
    '( directLight.visible && receiveShadow && dot( geometryNormal, directLight.direction ) > 0.0 )');
  // any standard material without its own onBeforeCompile still needs the shared uniforms
  THREE.MeshStandardMaterial.prototype.onBeforeCompile = bindShade;
}

export function bindShade(sh) { Object.assign(sh.uniforms, SHADE); }

// Long directional scratches, tiling. R = slope across the grain, G = local gloss, B = slow blotches
// (handling marks and uneven polish). Rows are strokes of random length, so the grain never reads as
// regular lines or as noise.
export function steelStreaks(size = 1024) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  const g = c.getContext('2d'), img = g.createImageData(size, size), d = img.data;
  let s = 90210;
  const rnd = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
  const slope = new Float32Array(size * size), gloss = new Float32Array(size * size);
  for (let layer = 0; layer < 3; layer++) {
    const n = [size * 14, size * 7, size * 1.5][layer], len = [0.12, 0.35, 0.8][layer] * size, amp = [0.5, 0.42, 0.55][layer];
    for (let i = 0; i < n; i++) {
      const y = Math.floor(rnd() * size), x0 = Math.floor(rnd() * size), L = Math.max(8, len * (0.25 + rnd())) | 0;
      const a = (rnd() - 0.5) * 2 * amp, b = (rnd() - 0.5) * 2 * amp;
      for (let k = 0; k < L; k++) {
        const t = k / L, w = Math.min(1, Math.min(t, 1 - t) * 6), j = y * size + (x0 + k) % size;
        slope[j] += a * w; gloss[j] += b * w;
      }
    }
  }
  // periodic value noise for the blotches
  const P = 8, grid = Float32Array.from({ length: P * P * 3 }, rnd);
  const vn = (x, y, o) => {
    const xi = Math.floor(x), yi = Math.floor(y); let u = x - xi, v = y - yi; u = u * u * (3 - 2 * u); v = v * v * (3 - 2 * v);
    const at = (i, j) => grid[((j % P) * P + i % P) + o * P * P];
    return (at(xi, yi) * (1 - u) + at(xi + 1, yi) * u) * (1 - v) + (at(xi, yi + 1) * (1 - u) + at(xi + 1, yi + 1) * u) * v;
  };
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const j = y * size + x, i = j * 4;
    d[i] = 128 + 74 * Math.tanh(slope[j] * 0.55);
    d[i + 1] = 128 + 74 * Math.tanh(gloss[j] * 0.55);
    d[i + 2] = 255 * (0.6 * vn(x / size * P, y / size * P, 0) + 0.4 * vn(x / size * P * 2 % P, y / size * P * 2 % P, 1));
    d[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 16; t.colorSpace = THREE.NoColorSpace;
  return t;
}
