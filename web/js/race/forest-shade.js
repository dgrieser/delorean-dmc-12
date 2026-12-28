// How plants look in the light of the course: thin leaves that the sun shines through, crowns that darken
// towards their inside, trunks in the shade of the neighbours. One lighting function serves branches close
// by, pictures of whole trees far away and the grass. Plants bring their own short shader instead of
// three.js' standard one: many layers of leaves lie behind each other, so every fragment has to be cheap.
import * as THREE from 'three';
import { SHADE } from '../shading.js';
import { LIGHT, COURSE_GLSL } from './light.js';

export const WIND = { uTime: { value: 0 }, uGust: { value: 1 } };

/**
 * What the pictures are too coarse for, painted when the race loads: a tile of 3.2 m that repeats without a seam.
 * Red: leaves, green: needles, both 0.5 on average; blue: sprays and the gaps between them; alpha: slow noise.
 */
export function foliage(size = 256) {
  let s = 90210; const rnd = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296, N = size * size, wrap = v => ((v % size) + size) % size;
  // smooth noise that repeats, from nx by ny random numbers
  const noise = (nx, ny) => { const g = Float32Array.from({ length: nx * ny }, rnd), o = new Float32Array(N), e = t => t * t * (3 - 2 * t);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) { const u = x / size * nx, v = y / size * ny, i = u | 0, j = v | 0, a = e(u - i), b = e(v - j), at = (p, q) => g[(q % ny) * nx + p % nx];
      o[y * size + x] = (at(i, j) * (1 - a) + at(i + 1, j) * a) * (1 - b) + (at(i, j + 1) * (1 - a) + at(i + 1, j + 1) * a) * b; } return o; };
  const blend = (...l) => { const o = new Float32Array(N); let k = 0; for (const [n, w] of l) { k += w; for (let i = 0; i < N; i++) o[i] += n[i] * w; } for (let i = 0; i < N; i++) o[i] = Math.min(1, Math.max(0, (o[i] / k - 0.5) * 1.7 + 0.5)); return o; };
  const slow = blend([noise(3, 3), 1], [noise(7, 7), 0.7], [noise(15, 15), 0.45]), spray = blend([noise(6, 7), 1], [noise(13, 14), 0.8], [noise(29, 30), 0.4]), tier = blend([noise(4, 7), 1], [noise(9, 13), 0.7]);
  const leaves = new Float32Array(N).fill(0.10), needles = new Float32Array(N).fill(0.10);
  // from the dark inside to the sunny outside, in clusters
  for (let pass = 0; pass < 3; pass++) {
    const tone = [0.30, 0.62, 1.0][pass], keep = [0.0, 0.36, 0.52][pass];
    for (let n = 0; n < 2400; n++) {
      const x = rnd() * size, y = rnd() * size; if (spray[(y | 0) * size + (x | 0)] < keep) continue;
      const a = rnd() * Math.PI, c = Math.cos(a), d = Math.sin(a), r = 2.6 + 2.8 * rnd(), q = r * 0.62, t = tone * (0.72 + 0.5 * rnd());
      for (let v = -r | 0; v <= r; v++) for (let u = -r | 0; u <= r; u++) { const e = (u * c + v * d) / r, f = (v * c - u * d) / q; if (e * e + f * f < 1) leaves[wrap((y | 0) + v) * size + wrap((x | 0) + u)] = t * (0.85 + 0.25 * f); }
    }
    for (let n = 0; n < 2600; n++) {
      const x = rnd() * size, y = rnd() * size; if (tier[(y | 0) * size + (x | 0)] < keep) continue;
      const a = (rnd() - 0.5) * 1.5, l = 9 + 12 * rnd(), t = tone * (0.7 + 0.5 * rnd());
      for (let k = 0; k < l; k++) { const i = wrap(y + Math.cos(a) * k | 0) * size, j = wrap(x + Math.sin(a) * k | 0), w = t * (1.1 - 0.5 * k / l); needles[i + j] = w; needles[i + wrap(j + 1)] = w * 0.85; }
    }
  }
  const mean = l => { let m = 0; for (const v of l) m += v; return m / N; }, ml = mean(leaves), mn = mean(needles), out = new Uint8Array(N * 4), byte = v => Math.min(255, v * 255);
  for (let i = 0; i < N; i++) { out[i * 4] = byte(leaves[i] / ml * 0.5); out[i * 4 + 1] = byte(needles[i] / mn * 0.5); out[i * 4 + 2] = byte(spray[i]); out[i * 4 + 3] = byte(slow[i]); }
  const t = new THREE.DataTexture(out, size, size); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 2; t.needsUpdate = true;
  return t;
}

// Two levels of detail share a tree for a few metres: each takes the pixels the other leaves out. Following
// frames shift the pattern and the temporal filter blends it into a smooth change-over.
const NOISE = /* glsl */`
uniform float uNoiseFrame;
float grain( vec2 p ) { return fract( 52.9829189 * fract( dot( p, vec2( 0.06711056, 0.00583715 ) ) ) + 0.61803399 * uNoiseFrame ); }
`;

// Light of the sky and the air in between change slowly enough to be worked out at the corners of the cards.
const AIR = /* glsl */`
#include <common>
#ifdef USE_ENVMAP
#include <cube_uv_reflection_fragment>
#include <envmap_common_pars_fragment>
#endif
${COURSE_GLSL}
varying vec3 vAround, vClear, vAirGlow;
void plantAir( vec3 p, vec3 soft ) {
  #ifdef USE_ENVMAP
    vAround = textureCubeUV( envMap, envMapRotation * normalize( soft + vec3( 0.0, 0.25, 0.0 ) ), 1.0 ).rgb * envMapIntensity;
  #else
    vAround = vec3( 0.5 );
  #endif
  vAirGlow = courseHaze( vec3( 0.0 ), cameraPosition, p ); vClear = courseHaze( vec3( 1.0 ), cameraPosition, p ) - vAirGlow;
}
`;
/** The vertex shader needs what three.js only tells the fragment shader about the environment map. */
export function airy(sh, vertex) {
  const h = sh.envMapCubeUVHeight, mip = Math.log2(h || 256) - 2, f = v => v.toFixed(8);
  return `#define ENVMAP_TYPE_CUBE_UV\n#define CUBEUV_TEXEL_WIDTH ${f(1 / (3 * Math.max(2 ** mip, 7 * 16)))}\n#define CUBEUV_TEXEL_HEIGHT ${f(1 / (h || 256))}\n#define CUBEUV_MAX_MIP ${mip.toFixed(1)}\n${AIR}\n${vertex}`;
}

export const PLANT_LIGHT = /* glsl */`
#include <common>
#include <packing>
varying vec3 vAround, vClear, vAirGlow;
${COURSE_GLSL}
${NOISE}
// Coverage over successive jittered frames in the single-sample phone pass.
// Keep the threshold independent of the complementary tree LOD fades.
bool masked( float a, float g ) {
  #ifdef SINGLE_SAMPLE
    return a < 0.06 + 0.88 * fract( 5.0 * g + 0.31 );
  #else
    return a < 0.04;
  #endif
}
#define TAPS( far ) ( far < 18.0 ? 4 : 2 )
struct DirectionalLight { vec3 direction; vec3 color; };
#if NUM_DIR_LIGHTS > 0
uniform DirectionalLight directionalLights[ NUM_DIR_LIGHTS ];
#endif
#if NUM_DIR_LIGHT_SHADOWS > 0
uniform sampler2D directionalShadowMap[ NUM_DIR_LIGHT_SHADOWS ];
uniform mat4 directionalShadowMatrix[ NUM_DIR_LIGHT_SHADOWS ];
#endif
// live shadow of the sun: four taps, turned from pixel to pixel
float liveSun( vec3 p, vec3 n, float turn, int taps ) {
  #if NUM_DIR_LIGHT_SHADOWS > 0
    vec4 c = directionalShadowMatrix[ 0 ] * vec4( p + n * 0.05, 1.0 ); vec3 q = c.xyz / c.w;
    if ( any( lessThan( q, vec3( 0.0 ) ) ) || any( greaterThan( q, vec3( 1.0 ) ) ) ) return 1.0;
    vec2 texel = SHADOW_SPAN / vec2( textureSize( directionalShadowMap[ 0 ], 0 ) );
    float a = turn * 6.2831853, lit = 0.0;
    vec2 dir = vec2( cos( a ), sin( a ) );
    for ( int i = 0; i < taps; i ++ ) {
      dir = taps == 4 ? vec2( -dir.y, dir.x ) : -dir;
      float r = 0.35 + 0.22 * float( i );
      lit += step( q.z - 0.0009, unpackRGBAToDepth( texture2D( directionalShadowMap[ 0 ], q.xy + texel * r * dir ) ) );
    }
    return lit / float( taps );
  #else
    return 1.0;
  #endif
}
// sun and sky on a leaf. n: the leaf, soft: the crown at this place, leaf: how much passes through,
// open: how much of the surroundings the leaf sees, sun: how much of the sun reaches it
vec3 plantLight( vec3 albedo, vec3 n, vec3 soft, vec3 toEye, float leaf, float open, float sky, float sun ) {
  #if NUM_DIR_LIGHTS > 0
    vec3 key = directionalLights[ 0 ].color * RECIPROCAL_PI;
  #else
    vec3 key = vec3( 1.0 );
  #endif
  float nl = dot( n, uSunDir ), wrap = 0.22 * leaf;
  float front = max( 0.0, ( nl + wrap ) / ( 1.0 + wrap ) );
  // deep in the crown only flecks of sun arrive; on the far side of it hardly any
  float deep = mix( 1.0, smoothstep( 0.12, 0.62, open ) * smoothstep( -0.75, 0.25, dot( soft, uSunDir ) ), leaf * 0.9 );
  // light through the blade: yellower, strongest when looking towards the sun
  float glow = pow( max( - dot( toEye, uSunDir ), 0.0 ), 3.0 );
  vec3 through = albedo * mix( vec3( 1.10, 1.15, 0.75 ), vec3( 1.25, 1.30, 0.42 ), THIN ) * leaf * ( mix( 0.10, 0.34, THIN ) * max( - nl, 0.0 ) + 0.04 + mix( 0.42, 0.95, THIN ) * glow );
  vec3 lit = key * sun * deep * ( albedo * front + through );
  // waxy sheen
  vec3 h = normalize( uSunDir + toEye ); float nh = max( dot( n, h ), 0.0 );
  lit += key * sun * deep * leaf * 0.039 * pow( nh, 17.0 ) * ( 1.0 + 6.0 * pow( 1.0 - max( dot( toEye, h ), 0.0 ), 5.0 ) );
  vec3 around = vAround * ( 0.84 + 0.28 * n.y );
  // what light there is inside a crown has come through leaves
  vec3 filtered = mix( vec3( 0.87, 1.0, 0.74 ), vec3( 1.0 ), open );
  return lit + albedo * around * filtered * sky * mix( 1.03, 1.86, open );
}
`;

// Placing one tree: aSpot = foot and size, aForm = turn, width, tint, shaded part of the height, aRoom = how
// high its neighbours stand
export const TREE_PLACE = /* glsl */`
attribute vec4 aSpot; attribute vec4 aForm; attribute float aRoom;
uniform float uTime; uniform float uGust; uniform float uTall;
vec3 turned( vec3 v ) { float c = cos( aForm.x ), s = sin( aForm.x ); return vec3( c * v.x + s * v.z, v.y, c * v.z - s * v.x ); }
vec3 treePoint( vec3 p, float flex, vec2 along ) {
  vec3 q = turned( vec3( p.x * aForm.y, p.y, p.z * aForm.y ) ) * aSpot.w;
  // the trunk leans in slow gusts, branches bob, twigs flutter
  float h = p.y / uTall, a = aForm.x * 9.0 + aSpot.x * 0.05, gust = uGust * ( 0.6 + 0.4 * sin( uTime * 0.31 + aSpot.x * 0.013 + aSpot.z * 0.017 ) );
  vec2 sway = vec2( sin( uTime * 0.83 + a ), cos( uTime * 0.67 + a * 1.3 ) ) * 0.006 + vec2( 0.008, -0.005 );
  q.xz += sway * gust * h * h * uTall * aSpot.w;
  float b = dot( p, vec3( 1.7, 2.3, 1.1 ) );
  q.y += flex * gust * 0.055 * sin( uTime * 1.9 + a + b ); q.xz += along * flex * gust * 0.022 * sin( uTime * 5.3 + b * 5.0 );
  return aSpot.xyz + q;
}
`;

// aFace.w: 1 a leaf, 0 dead wood on a card, -0.5 and -1 the two kinds of bark
const BARK = 'step( 0.25, - aFace.w ) + step( 0.75, - aFace.w )';

const TREE_VERT = /* glsl */`
attribute vec4 aFace; attribute vec4 aAlong; attribute vec4 aSoft;
uniform vec4 uSpan;                                       // metres at which this level fades in (xy) and out (zw)
varying vec2 vUv; varying vec3 vWorld, vNormal, vAlong, vSoft; varying vec4 vLeaf; varying vec3 vAir; varying vec2 vFade; varying float vBark;
${TREE_PLACE}
void main() {
  float d = distance( aSpot.xz, cameraPosition.xz );
  vFade = vec2( clamp( ( d - uSpan.x ) / max( uSpan.y - uSpan.x, 1e-3 ), 0.0, 1.0 ), clamp( ( d - uSpan.z ) / max( uSpan.w - uSpan.z, 1e-3 ), 0.0, 1.0 ) );
  if ( vFade.x <= 0.0 || vFade.y >= 1.0 ) { gl_Position = vec4( 0.0, 0.0, 2.0, 1.0 ); return; }
  vUv = uv; vBark = ${BARK}; vNormal = turned( aFace.xyz ); vAlong = turned( aAlong.xyz ); vSoft = turned( aSoft.xyz );
  vWorld = treePoint( position, aAlong.w, vAlong.xz );
  float h = position.y / uTall;
  // neighbours keep the sun from the lower part of the tree and the sky from its foot
  float free = smoothstep( aRoom - 0.60, aRoom + 0.12, h );
  vLeaf = vec4( max( aFace.w, 0.0 ), max( aSoft.w, 0.0 ), aForm.z, mix( 0.55, 1.0, free ) );
  vAir = vec3( smoothstep( aForm.w - 0.10, aForm.w + 0.09, h ), h, fract( aForm.x * 3.7 ) );
  plantAir( vWorld, vSoft );
  gl_Position = projectionMatrix * viewMatrix * vec4( vWorld, 1.0 );
}
`;

// tint 0 .. 1: from dark and bluish over the picture's own colour to light yellow green
const TINT = /* glsl */`
vec3 tinted( vec3 c, float t, float leaf ) {
  vec3 k = mix( vec3( 0.73, 0.81, 0.88 ), vec3( 1.02, 1.02, 0.98 ), smoothstep( 0.0, 0.45, t ) ); k = mix( k, vec3( 1.34, 1.32, 0.94 ), smoothstep( 0.45, 1.0, t ) );
  return c * mix( vec3( 1.0 ), k, leaf );
}
// how far below its own size a picture is drawn; distant needles would thin out without help
float shrink( vec2 dx, vec2 dy, vec2 size ) { dx *= size; dy *= size; return max( 0.0, 0.5 * log2( max( dot( dx, dx ), dot( dy, dy ) ) ) ); }
// Close up a leaf has an edge; from afar a pixel holds leaves and gaps, and is covered by their share. The
// four samples of a pixel can only show quarters, so the grain decides the rest from frame to frame.
float covered( float a, float lod, float g ) { return clamp( ( a * ( 1.0 + max( lod, 0.0 ) * 0.10 ) - 0.42 ) / max( fwidth( a ), mix( 0.10, 0.85, smoothstep( 0.2, 2.6, lod ) ) ) + 0.5 + ( g - 0.5 ) * 0.22, 0.0, 1.0 ); }
`;

// no two trees are of one green: z is a number of the tree's own
const TONE = '#define TREE_TONE( z ) ( mix( vec3( 0.74, 0.78, 0.86 ), vec3( 1.18, 1.12, 0.94 ), z ) )\n';

// Bark repeats up the trunk, which a picture in an atlas cannot do by itself: trunks carry turns round the
// stem / 16 and metres / 64 instead of a place in the atlas, and every other repeat is mirrored.
const PLACE = /* glsl */`
uniform vec4 uBark[ 2 ];
vec2 plantPlace( vec2 uv, float bark ) {
  if ( bark < 0.5 ) return uv;
  vec4 R = bark < 1.5 ? uBark[ 0 ] : uBark[ 1 ]; vec2 w = uv * vec2( 16.0, 40.0 );
  return R.xy + ( 0.015 + 0.97 * ( 1.0 - abs( fract( w * 0.5 ) * 2.0 - 1.0 ) ) ) * R.zw;
}
`;
const TREE_FRAG = /* glsl */`
varying vec2 vUv; varying vec3 vWorld, vNormal, vAlong, vSoft; varying vec4 vLeaf; varying vec3 vAir; varying vec2 vFade; varying float vBark;
uniform sampler2D tPlant, tPlantN, tGrain;
${PLANT_LIGHT}
${TINT}
${PLACE}
// Stems are not clean pipes: rain and lichen draw blotches and bands, moss climbs from the foot on the side
// away from the sun. h: height as a share of the tree
vec3 weathered( vec3 c, vec3 p, vec3 n, float h ) {
  vec2 q = vec2( dot( p.xz, vec2( 0.8, 0.6 ) ) + 0.5 * dot( p.xz, vec2( -0.6, 0.8 ) ), p.y );
  vec4 a = texture2D( tGrain, q * 0.16 ), b = texture2D( tGrain, q * vec2( 0.45, 0.85 ) + 0.4 ), d = texture2D( tGrain, q * 0.9 + 0.7 );
  float blotch = a.a * 0.5 + d.b * 0.3 + a.b * 0.2, band = smoothstep( 0.45, 0.85, b.a );
  float moss = smoothstep( 0.55, 0.95, ( 1.0 - smoothstep( 0.0, 0.16, h ) ) * 0.75 + a.a * 0.45 + d.b * 0.25 - 0.22 * dot( n, uSunDir ) );
  if ( THIN > 0.5 ) {
    c *= vec3( 0.62, 0.60, 0.56 ) * mix( 0.60, 1.25, smoothstep( 0.22, 0.80, blotch ) ) * ( 1.0 - 0.16 * band );
    c = mix( c, vec3( 0.185, 0.195, 0.150 ), 0.45 * smoothstep( 0.60, 0.72, d.a * 0.6 + a.b * 0.4 ) );
  } else c *= mix( 0.62, 1.12, blotch );
  return mix( c, vec3( 0.040, 0.054, 0.014 ) * ( 0.6 + 0.9 * d.b ), 0.80 * moss );
}
void main() {
  float g = grain( gl_FragCoord.xy );
  vec2 at = plantPlace( vUv, vBark );
  // The card's footprint is needed for coverage anyway. Use the same mip for its colour
  // and normal so sub-pixel twigs cannot flash in the light as the card turns edge-on.
  float lod = shrink( dFdx( at ), dFdy( at ), vec2( textureSize( tPlant, 0 ) ) ) - 0.7;
  vec4 t = vBark > 0.5 ? texture2D( tPlant, at, -0.7 ) : textureLod( tPlant, at, lod );
  float leaf = vLeaf.x;
  vec3 n = normalize( vNormal ), toEye = cameraPosition - vWorld; float far = length( toEye ), full = t.a; toEye /= far; float side = dot( n, toEye );
  // a card seen on edge is a line, not a branch
  full *= mix( 1.0, smoothstep( 0.10, 0.30, abs( side ) ), step( 0.5, leaf ) );
  #ifdef GRAINY
    // whole boughs on one card: single leaves and the gaps between them come from the tile
    if ( leaf > 0.5 ) { vec2 q = at * 2.1 + vAir.z * 3.0; float rough = 2.0 * mix( texture2D( tGrain, q ).g, texture2D( tGrain, q ).r, THIN ); full += ( rough - 1.0 ) * mix( 0.14, 0.30, THIN ); t.rgb *= mix( 1.0, rough, mix( 0.25, 0.50, THIN ) ); }
  #endif
  float a = covered( full, lod, g );
  if ( masked( a, g ) || g >= vFade.x || g < vFade.y ) discard;
  if ( side < 0.0 ) n = - n;
  vec3 soft = normalize( vSoft );
  #ifdef BUMP
    vec3 m = textureLod( tPlantN, at, lod ).xyz, u = normalize( vAlong ), v = cross( n, u ); vec2 b = m.xy * 2.0 - 1.0;
    vec3 bent = normalize( n * 0.9 + u * b.x + v * b.y );
  #else
    vec3 m = vec3( 0.5, 0.5, min( 1.0, dot( t.rgb, vec3( 4.0 ) ) ) ), bent = n;
  #endif
  vec3 N = normalize( mix( bent, soft, 0.52 * leaf ) );
  float open = vLeaf.y * mix( 1.0, 0.30 + 0.90 * m.z, leaf );
  // live shadows near by; further out the height at which the neighbours let the sun in
  float edge = smoothstep( uLive * 0.72, uLive * 0.95, far ), sun = vAir.x;
  if ( edge < 1.0 ) sun = mix( liveSun( vWorld, N, g, TAPS( far ) ), sun, edge );
  vec3 own = tinted( t.rgb, vLeaf.z, leaf ) * mix( vec3( 1.0 ), GAIN, leaf );
  if ( vBark > 0.5 ) own = weathered( own, vWorld, N, vAir.y );
  else if ( leaf > 0.5 ) own *= TREE_TONE( vAir.z );
  vec3 c = plantLight( own, N, soft, toEye, leaf, open, vLeaf.w, sun );
  gl_FragColor = vec4( c * vClear + vAirGlow, a );
}
`;

const NOBARK = [new THREE.Vector4(), new THREE.Vector4()];

/** Material of trees and bushes at one level of detail. span: Vector4, see uSpan. */
export function treeMaterial({ map, grain, normals, bark = NOBARK, tall, span, lite, grainy = false, gain = [1, 1, 1], thin = 1.0 }) {
  const m = new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, alphaToCoverage: !lite });
  if (lite) m.defines.SINGLE_SAMPLE = 1;
  m.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, LIGHT, WIND, { uNoiseFrame: SHADE.uNoiseFrame, tPlant: { value: map }, tPlantN: { value: normals }, tGrain: { value: grain }, uTall: { value: tall }, uSpan: { value: span }, uBark: { value: bark } });
    sh.vertexShader = airy(sh, TREE_VERT); sh.fragmentShader = `${normals ? '#define BUMP\n' : ''}${grainy ? '#define GRAINY\n' : ''}#define SHADOW_SPAN ${lite ? '2.2' : '3.2'}\n#define GAIN vec3( ${gain.map(v => v.toFixed(3))} )\n#define THIN ${thin.toFixed(2)}\n${TONE}` + TREE_FRAG;
  };
  m.customProgramCacheKey = () => `tree${gain}${thin}${lite}${!!normals}${grainy}`;
  return m;
}

/** What the sun sees of a tree. */
export function treeShadow({ map, tall }) {
  const m = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, side: THREE.DoubleSide });
  m.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, WIND, { tPlant: { value: map }, uTall: { value: tall } });
    sh.vertexShader = `attribute vec4 aFace; attribute vec4 aAlong; varying vec2 vUv; varying float vBark;\n${TREE_PLACE}
      void main() { vUv = uv; vBark = ${BARK}; gl_Position = projectionMatrix * viewMatrix * vec4( treePoint( position, aAlong.w, vec2( 0.0 ) ), 1.0 ); }`;
    sh.fragmentShader = `#include <packing>\nvarying vec2 vUv; varying float vBark; uniform sampler2D tPlant;
      ${TINT}
      void main() {
        float lod = shrink( dFdx( vUv ), dFdy( vUv ), vec2( textureSize( tPlant, 0 ) ) );
        if ( vBark < 0.5 && textureLod( tPlant, vUv, lod - 0.5 ).a < 0.42 ) discard;
        gl_FragColor = packDepthToRGBA( gl_FragCoord.z );
      }`;
  };
  m.customProgramCacheKey = () => 'treeshadow';
  return m;
}

// --- pictures of whole trees -----------------------------------------------------------------------------------
// directions round the tree; heights of the camera: how many, the lowest and the steps between them in degrees
export const VIEWS = 8, HIGH = { rings: 3, low: -14, step: 26 }, LOW = { rings: 2, low: -2, step: 28 };

/** For taking the pictures: 0 colour and coverage, 1 slope towards that camera and openness. */
export function captureMaterial({ map, normals, bark }) {
  return new THREE.ShaderMaterial({ side: THREE.DoubleSide, uniforms: { tPlant: { value: map }, tPlantN: { value: normals }, uWhat: { value: 0 }, uFlat: { value: normals ? 0 : 1 }, uBark: { value: bark } },
    vertexShader: /* glsl */`
      attribute vec4 aFace; attribute vec4 aAlong; attribute vec4 aSoft; varying vec2 vUv; varying vec3 vN, vA, vS; varying vec2 vL; varying float vBark;
      void main() {
        // the mesh is turned towards the camera and then stretched to its cell; directions only take the turn
        mat3 M = transpose( mat3( modelMatrix ) ); mat3 T = transpose( mat3( normalize( M[ 0 ] ), normalize( M[ 1 ] ), normalize( M[ 2 ] ) ) );
        vUv = uv; vN = T * aFace.xyz; vA = T * aAlong.xyz; vS = T * aSoft.xyz; vL = vec2( max( aFace.w, 0.0 ), max( aSoft.w, 0.0 ) ); vBark = ${BARK};
        gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 ); }`,
    fragmentShader: /* glsl */`
      varying vec2 vUv; varying vec3 vN, vA, vS; varying vec2 vL; varying float vBark; uniform sampler2D tPlant, tPlantN; uniform float uWhat, uFlat;
      ${TINT}
      ${PLACE}
      void main() {
        vec2 at = plantPlace( vUv, vBark ); vec4 t = texture2D( tPlant, at ); float a = t.a * ( 1.0 + 0.3 * shrink( dFdx( at ), dFdy( at ), vec2( textureSize( tPlant, 0 ) ) ) ); if ( a < 0.42 ) discard;
        vec3 n = normalize( vN ); if ( n.z < 0.0 ) n = - n;
        vec3 m = uFlat > 0.5 ? vec3( 0.5, 0.5, min( 1.0, dot( t.rgb, vec3( 4.0 ) ) ) ) : texture2D( tPlantN, at ).xyz, u = normalize( vA ), v = cross( n, u ); vec2 b = m.xy * 2.0 - 1.0;
        vec3 N = normalize( mix( normalize( n * 0.9 + u * b.x + v * b.y ), normalize( vS ), 0.55 * vL.x ) );
        float open = vL.y * mix( 1.0, 0.45 + 0.55 * m.z, vL.x );
        gl_FragColor = uWhat < 0.5 ? vec4( sqrt( t.rgb ), 1.0 ) : vec4( N.xy * 0.5 + 0.5, open, 1.0 );
      }` });
}

const FAR_VERT = /* glsl */`
attribute float aTree; uniform highp sampler2D tRecords;
uniform vec4 uSpan, uLeafy; uniform vec4 uKind[ 8 ];                                   // height, half width and half height of its pictures, 1 if it has leaves
varying vec2 vAt; varying vec3 vWorld, vRight, vUp, vTo; varying vec4 vLeaf; varying vec3 vAir; varying float vFade; varying vec3 vPick; varying float vGone; varying vec2 vWall;
void main() {
  int id = int( aTree ), row = textureSize( tRecords, 0 ).x / 3;
  ivec2 at = ivec2( 3 * ( id % row ), id / row );
  vec4 aSpot = texelFetch( tRecords, at, 0 );
  vec2 aRoom = texelFetch( tRecords, at + ivec2( 2, 0 ), 0 ).xy;
  vec4 K = uKind[ int( aRoom.y + 0.5 ) ];
  float s = aSpot.w, d = distance( aSpot.xz, cameraPosition.xz );
  vec4 S = aRoom.y < 3.5 ? uSpan : uLeafy; vFade = clamp( ( d - S.x ) / ( S.y - S.x ), 0.0, 1.0 ); vGone = smoothstep( uSpan.z, uSpan.w, d );
  if ( vFade <= 0.0 || vGone >= 1.0 ) { gl_Position = vec4( 0.0, 0.0, 2.0, 1.0 ); return; }
  vec4 aForm = texelFetch( tRecords, at + ivec2( 1, 0 ), 0 );
  vec3 c = aSpot.xyz + vec3( 0.0, K.x * 0.5 * s, 0.0 ), to = normalize( cameraPosition - c );
  vec3 right = normalize( vec3( to.z, 0.0, - to.x ) ), up = cross( to, right );
  float el = degrees( asin( to.y ) );
  // direction of the camera round the tree, in views, as the tree itself is turned
  float az = ( atan( to.x, to.z ) - aForm.x ) / 6.2831853 * float( VIEWS );
  vPick = vec3( az, clamp( ( el - RING0 ) / RING_STEP, 0.0, float( RINGS - 1 ) ), aRoom.y );
  vAt = position.xy; vWall = position.xy * vec2( K.y * aForm.y, K.z ) * s / 2.6 + aForm.x * vec2( 3.0, 1.7 ); vRight = right; vUp = up; vTo = to;
  vWorld = c + right * position.x * K.y * aForm.y * s + up * position.y * K.z * s + to * K.y * 0.35 * s;
  float h = ( vWorld.y - aSpot.y ) / ( K.x * s );
  vLeaf = vec4( K.w, 1.0, aForm.z, aRoom.x ); vAir = vec3( aForm.w, h, fract( aForm.x * 3.7 ) ); plantAir( vWorld, right * position.x + up * position.y * 0.6 + to * 0.6 );
  gl_Position = projectionMatrix * viewMatrix * vec4( vWorld, 1.0 );
}
`;
const FAR_FRAG = /* glsl */`
varying vec2 vAt; varying vec3 vWorld, vRight, vUp, vTo; varying vec4 vLeaf; varying vec3 vAir; varying float vFade; varying vec3 vPick; varying float vGone; varying vec2 vWall;
uniform sampler2D tTrees, tTreesN, tGrain; uniform vec2 uCells;
${PLANT_LIGHT}
${TINT}
void main() {
  float g = grain( gl_FragCoord.xy ), g2 = fract( g * 7.13 + 0.37 );
  if ( g >= vFade || g2 < vGone ) discard;
  // one of the two nearest views, picked pixel by pixel: the change from one to the next goes unnoticed
  float az = floor( vPick.x + smoothstep( 0.30, 0.70, fract( vPick.x ) ) - fract( vPick.x ) + g2 ); az = mod( az, float( VIEWS ) );
  float ring = floor( vPick.y + smoothstep( 0.30, 0.70, fract( vPick.y ) ) - fract( vPick.y ) + g ); ring = min( ring, float( RINGS - 1 ) );
  float kind = vPick.z; vec2 block = vec2( mod( kind, 2.0 ) * float( VIEWS ), floor( kind * 0.5 + 0.01 ) * float( RINGS ) );
  bool leafy = kind > 3.5;
  // only a handful of trees stood for the pictures: every one that is drawn bulges and gapes in its own way
  vec2 bulge = ( texture2D( tGrain, vAt * vec2( 0.17, 0.26 ) + vAir.z * vec2( 7.3, 3.1 ) ).ba - 0.5 ) * smoothstep( 0.16, 0.42, vAt.y * 0.5 + 0.5 );
  // the whorls of a spruce stick out like the teeth of a saw
  float saw = texture2D( tGrain, vWall * vec2( 0.12, 0.95 ) + 0.5 * step( 0.0, vAt.x ) ).b - 0.5;
  vec2 cell = 1.0 / uCells, p = clamp( vAt * 0.5 + 0.5 + ( leafy ? bulge * vec2( 0.26, 0.13 ) : vec2( ( bulge.x * 0.20 + saw * 0.44 * smoothstep( 0.08, 0.24, abs( vAt.x ) ) ) * vAt.x, 0.0 ) ), 0.004, 0.996 ), dx = dFdx( vAt ) * 0.5 * cell, dy = dFdy( vAt ) * 0.5 * cell;
  vec2 uv = ( block + vec2( az, ring ) + p ) * cell;
  vec4 t = textureGrad( tTrees, uv, dx, dy );
  vec2 s = vec2( textureSize( tTrees, 0 ) ), ex = dx * s, ey = dy * s; float lod = 0.5 * log2( max( dot( ex, ex ), dot( ey, ey ) ) + 1e-6 );
  // the pictures end at a hand's breadth; leaves and needles below that come from the tile
  vec4 fine = texture2D( tGrain, vWall ), wide = texture2D( tGrain, vWall * 0.31 + 0.37 );
  float rough = 2.0 * ( leafy ? fine.r : fine.g );
  float a = clamp( ( t.a * ( 1.0 + 0.16 * max( lod, 0.0 ) ) + ( rough - 1.0 ) * ( leafy ? 0.30 : 0.44 ) - 0.42 ) / 0.36 + 0.5, 0.0, 1.0 );
  if ( masked( a, g ) ) discard;
  vec3 c = t.rgb / max( t.a, 0.02 ); c *= c * mix( 1.0, rough, leafy ? 0.62 : 0.80 );
  vec3 m = textureGrad( tTreesN, uv, dx, dy ).rgb / max( t.a, 0.02 ); vec2 b = m.xy * 2.0 - 1.0;
  vec3 n = normalize( vRight * b.x + vUp * b.y + vTo * sqrt( max( 0.0, 1.0 - dot( b, b ) ) ) );
  float h = vAir.y, sun = smoothstep( vAir.x - 0.09, vAir.x + 0.08, h ), sky = mix( 0.55, 1.0, smoothstep( vLeaf.w - 0.60, vLeaf.w + 0.12, h ) );
  // boughs in front of dark hollows; the lower crown stands in the shade of the upper and of the neighbours
  float open = clamp( m.z * ( 0.42 + 0.95 * mix( wide.b, fine.b, leafy ? 0.35 : 0.75 ) ) * mix( 0.45, 1.0, smoothstep( 0.18, 0.72, h ) ), 0.0, 1.0 );
  vec3 col = plantLight( tinted( c, vLeaf.z, 1.0 ) * GAIN * TREE_TONE( vAir.z ), n, n, vTo, 0.9, open, sky, sun );
  gl_FragColor = vec4( col * vClear + vAirGlow, a );
}
`;

/** Pictures of trees; grain: foliage(), the detail that they lack. */
export function farMaterial({ records, lite, colour, slope, grain, span, leafy = span, kinds, rounds, gain }) {
  const m = new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, alphaToCoverage: !lite });
  if (lite) m.defines.SINGLE_SAMPLE = 1;
  m.defines = { ...m.defines, VIEWS, RINGS: rounds.rings, RING0: rounds.low.toFixed(1), RING_STEP: rounds.step.toFixed(1) };
  m.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, LIGHT, { uNoiseFrame: SHADE.uNoiseFrame, tRecords: { value: records }, tTrees: { value: colour }, tTreesN: { value: slope }, uSpan: { value: span }, uLeafy: { value: leafy }, uKind: { value: kinds }, uCells: { value: new THREE.Vector2(VIEWS * 2, rounds.rings * 4) }, tGrain: { value: grain } });
    sh.vertexShader = airy(sh, FAR_VERT); sh.fragmentShader = `#define SHADOW_SPAN 2.0\n#define THIN ( vPick.z < 3.5 ? 0.15 : 1.0 )\n#define GAIN ( vPick.z < 3.5 ? vec3( ${gain.conifer.map(v => v.toFixed(3))} ) : vec3( ${gain.broad.map(v => v.toFixed(3))} ) )\n${TONE}` + FAR_FRAG;
  };
  m.customProgramCacheKey = () => `fartrees${rounds.rings}${lite}`;
  return m;
}
export { TINT, NOISE };
