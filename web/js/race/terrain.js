// The land of the course: 3 x 3 km of real terrain (tools/course/terrain.py) and the road on it (road.js).
//
// Shape: one small grid of quads, drawn many times. Tiles close to the camera have cells of 1 m, each ring
// further out twice as much; the shader takes the heights from a texture and slides every vertex onto the
// next coarser grid before the ring ends, so that rings meet without cracks and nothing pops.
// Looks: photographic grounds, mixed by a map of what grows where, in the colours of the aerial photo.
import * as THREE from 'three';
import { fetchPicture } from '../fetchbin.js';
import { courseLit } from './light.js';
import { Course, VERGE } from './course.js';
import { buildRoad } from './road.js';

const BASE = 'assets/course/terrain/', LEVELS = 6, WIDE = -1500, FAR_N = 751, FAR_UNIT = 1 / 80, FAR_BASE = -40;
const UNIT = 0.01, SDF = 20;                      // metres per height step near the road; steps per metre of road distance

const image = async (name, scaled) => createImageBitmap(await fetchPicture(BASE + name),
  { premultiplyAlpha: 'none', colorSpaceConversion: 'none', ...scaled });
function pixels(bitmap) {
  const c = document.createElement('canvas'); c.width = bitmap.width; c.height = bitmap.height;
  const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(bitmap, 0, 0); bitmap.close();
  const d = g.getImageData(0, 0, c.width, c.height).data; c.width = c.height = 0;
  return new Uint8Array(d.buffer);
}
// Once a grid of numbers is on the graphics card, the copy in memory only costs a phone its breath.
const release = t => { t.onUpdate = () => { const { width, height, depth } = t.image; t.image = { data: null, width, height, depth }; t.onUpdate = null; }; t.needsUpdate = true; return t; };
export async function picture(name, { srgb = false, repeat = false, aniso = 1, scaled } = {}) {
  const t = new THREE.Texture(await image(name, scaled)); t.flipY = false; t.generateMipmaps = true; t.anisotropy = aniso;
  t.minFilter = THREE.LinearMipmapLinearFilter; t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.onUpdate = () => { t.image.close?.(); t.onUpdate = null; };
  t.needsUpdate = true; return t;
}
// a strip of square tiles, one below the other, is already laid out like an array texture
export async function strip(name, { srgb = false, aniso = 4 } = {}) {
  const b = await image(name), n = b.width, d = b.height / n, t = new THREE.DataArrayTexture(pixels(b), n, n, d);
  t.format = THREE.RGBAFormat; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true; t.anisotropy = aniso; t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace; return release(t);
}
const breathe = () => new Promise(r => setTimeout(r));

// four tiling fields of smooth noise in one small texture
function noiseTexture(n = 256) {
  let s = 91; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647, out = new Uint8Array(n * n * 4);
  for (let c = 0; c < 4; c++) {
    const f = new Float32Array(n * n);
    for (let cells = [8, 12, 16, 6][c], amp = 1; cells <= n / 2; cells *= 2, amp *= 0.55) {
      const g = Float32Array.from({ length: cells * cells }, rnd), k = cells / n;
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
        const x = i * k, y = j * k, a = Math.floor(x), b = Math.floor(y), u = x - a, v = y - b, p = u * u * (3 - 2 * u), q = v * v * (3 - 2 * v);
        const a1 = (a + 1) % cells, b1 = (b + 1) % cells;
        f[j * n + i] += amp * ((g[b * cells + a] * (1 - p) + g[b * cells + a1] * p) * (1 - q) + (g[b1 * cells + a] * (1 - p) + g[b1 * cells + a1] * p) * q);
      }
    }
    let lo = 1e9, hi = -1e9; for (const v of f) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
    for (let i = 0; i < f.length; i++) out[i * 4 + c] = 255 * (f[i] - lo) / (hi - lo);
  }
  const t = new THREE.DataTexture(out, n, n); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.needsUpdate = true; return t;
}

// Heights for all rings in one integer texture, and the slope and road distance the fragment shader needs.
async function heights(course, far, lite) {
  const G = course.grid, nx = G.nx, nz = G.nz, H = new Uint16Array(course.heights), n = course.n, L = course.line, K = course.stride;
  const off = new Uint8Array(nx * nz).fill(255), near = new Float32Array(nx * nz).fill(1e9), at = new Int32Array(nx * nz).fill(-1), R = 13;
  for (let s = 0; s < n; s++) {
    const x = L[s * K] - G.x0, z = L[s * K + 2] - G.z0, a = Math.max(0, Math.ceil(x - R)), b = Math.min(nx - 1, Math.floor(x + R));
    for (let j = Math.max(0, Math.ceil(z - R)), e = Math.min(nz - 1, Math.floor(z + R)); j <= e; j++) for (let i = a, k = j * nx + a; i <= b; i++, k++) {
      const d = (i - x) * (i - x) + (j - z) * (j - z); if (d < near[k]) { near[k] = d; at[k] = s; }
    }
  }
  await breathe();
  const q = {}, u16 = y => Math.max(0, Math.min(65535, Math.round((y - G.base) / UNIT)));
  for (let k = 0; k < at.length; k++) {
    if (at[k] < 0) continue;
    const x = G.x0 + k % nx, z = G.z0 + Math.floor(k / nx), half = L[at[k] * K + 5], zone = L[at[k] * K + 6], d = Math.sqrt(near[k]) - half;
    off[k] = zone === 1 ? 255 : Math.max(0, Math.min(255, (d + 1) * SDF));      // a metre inside the edge = 0
    if (d > VERGE + 0.5 || zone !== 3) continue;
    // in the village the ground stays out of sight below kerb and pavement
    course.surface(x, z, at[k], q);
    const edge = Math.abs(q.lateral) - half;
    if (edge < VERGE + 0.08) H[k] = u16(q.y - (edge < 0 ? 0.07 : edge < 0.35 ? 0.075 : 0.03));
  }
  await breathe();
  // Lowers a grid with cells of c metres until it lies `gap` under the road; `deck`: only where the viaduct
  // meets the hillside, whose grass would otherwise come up through the edge beam.
  // `kerb`: only the village, whose pavement the lawn beside it would else cut into teeth.
  const P = {}, press = ({ d, nx, x, z, base, unit }, c, gap, deck, kerb = false) => {
    for (let turn = 0; turn < 3; turn++) for (let s = 0; s < n; s += deck || kerb ? 0.5 : Math.min(4, c)) {
      const zone = L[Math.floor(s) * K + 6]; if ((zone === 1) !== deck || kerb && zone !== 3) continue;
      course.at(s, P);
      const m = deck || kerb ? 8 : 2, e = P.half + (deck ? VERGE + 0.75 : P.zone === 3 ? VERGE + (kerb ? 0.06 : 0) : 0.4);
      for (let k = -m; k <= m; k++) {
        const lat = k / m * e, u = (P.x - P.tz * lat - x) / c, v = (P.z + P.tx * lat - z) / c, i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j;
        // the triangle's corners and weights: quads are split from the lower to the upper corner
        const o = j * nx + i, w0 = 1 - Math.max(a, b), w3 = Math.min(a, b), q = a > b ? o + 1 : o + nx, w = Math.abs(a - b);
        const over = (d[o] * w0 + d[q] * w + d[o + nx + 1] * w3) * unit + base - (P.y - P.bank * lat - (kerb && Math.abs(lat) < P.half + 0.05 ? 0.05 : gap));
        if (over > 0) { const t = over / unit / (w0 * w0 + w * w + w3 * w3); d[o] -= Math.min(d[o], t * w0); d[q] -= Math.min(d[q], t * w); d[o + nx + 1] -= Math.min(d[o + nx + 1], t * w3); }
      }
    }
  };
  // Coarser rings take every second height. Where the road runs they are pressed below it.
  const level = [{ d: H, nx, nz, x: G.x0, z: G.z0, base: G.base, unit: UNIT }];
  press(level[0], 1, 0.2, true); press(level[0], 1, -0.026, false, true);
  { const mx = (nx - 1) / 2 + 1, mz = (nz - 1) / 2 + 1, d = new Uint16Array(mx * mz);
    for (let j = 0; j < mz; j++) for (let i = 0; i < mx; i++) d[j * mx + i] = H[j * 2 * nx + i * 2];
    level.push({ d, nx: mx, nz: mz, x: G.x0, z: G.z0, base: G.base, unit: UNIT }); }
  { const d = new Uint16Array(far), i0 = (G.x0 - WIDE) / 4, j0 = (G.z0 - WIDE) / 4;
    for (let j = 0; j * 4 < nz; j++) for (let i = 0; i * 4 < nx; i++) d[(j + j0) * FAR_N + i + i0] = Math.round((H[j * 4 * nx + i * 4] * UNIT + G.base - FAR_BASE) / FAR_UNIT);
    level.push({ d, nx: FAR_N, nz: FAR_N, x: WIDE, z: WIDE, base: FAR_BASE, unit: FAR_UNIT }); }
  while (level.length < LEVELS) {
    const p = level.at(-1), m = Math.ceil((p.nx - 1) / 2) + 1, d = new Uint16Array(m * m);
    for (let j = 0; j < m; j++) for (let i = 0; i < m; i++) d[j * m + i] = p.d[Math.min(p.nz - 1, j * 2) * p.nx + Math.min(p.nx - 1, i * 2)];
    level.push({ d, nx: m, nz: m, x: WIDE, z: WIDE, base: FAR_BASE, unit: FAR_UNIT });
  }
  for (let l = 1; l < LEVELS; l++) press(level[l], 1 << l, [0, 0.12, 0.3, 0.6, 1.2, 2.5][l], false);
  await breathe();
  // atlas: rings 0 to 2 below each other, the small ones side by side in the last rows
  const W = nx, place = []; let y = 0, x = 0;
  for (let l = 0; l < LEVELS; l++) { if (l < 4) { place.push([0, y]); if (l < 3) y += level[l].nz; else x = level[l].nx; } else { place.push([x, y]); x += level[l].nx; } }
  const atlas = new Uint16Array(W * (y + level[3].nz));
  level.forEach((v, l) => { for (let j = 0; j < v.nz; j++) atlas.set(v.d.subarray(j * v.nx, (j + 1) * v.nx), (place[l][1] + j) * W + place[l][0]); });
  const tHeight = new THREE.DataTexture(atlas, W, atlas.length / W, THREE.RedIntegerFormat, THREE.UnsignedShortType);
  tHeight.internalFormat = 'R16UI'; tHeight.unpackAlignment = 2; release(tHeight);
  await breathe();
  // slope: x and z of the normal
  const slopes = (d, nx, nz, step, extra) => {
    const out = new Uint8Array(nx * nz * 4);
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
      const k = j * nx + i, l = i ? k - 1 : k, r = i < nx - 1 ? k + 1 : k, a = j ? k - nx : k, b = j < nz - 1 ? k + nx : k;
      const gx = (d[r] - d[l]) * step / Math.max(1, r - l), gz = (d[b] - d[a]) * step / Math.max(1, (b - a) / nx), q = 1 / Math.sqrt(1 + gx * gx + gz * gz);
      out[k * 4] = 128 - 127 * gx * q; out[k * 4 + 1] = 128 - 127 * gz * q; out[k * 4 + 2] = extra ? extra[k] : 255; out[k * 4 + 3] = 255;
    }
    const t = new THREE.DataTexture(out, nx, nz); t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; return release(t);
  };
  // on a phone every second metre will do
  const half = level[1], thin = lite && new Uint8Array(half.nx * half.nz);
  if (lite) for (let j = 0, k = 0; j < half.nz; j++) for (let i = 0; i < half.nx; i++) thin[k++] = off[j * 2 * nx + i * 2];
  const tSlope = lite ? slopes(half.d, half.nx, half.nz, UNIT / 2, thin) : slopes(H, nx, nz, UNIT, off); await breathe();
  const far2 = level[lite ? 3 : 2], tSlopeFar = slopes(far2.d, far2.nx, far2.nz, FAR_UNIT / (lite ? 8 : 4));
  return { level, place, tHeight, tSlope, tSlopeFar, rects: [half, far2].map((l, i) => { const c = i ? (lite ? 8 : 4) : lite ? 2 : 1, n = i ? l : lite ? half : level[0]; return new THREE.Vector4(n.x - c / 2, n.z - c / 2, 1 / (n.nx * c), 1 / (n.nz * c)); }) };
}

const VERT_HEAD = /* glsl */`
attribute vec3 aTile;                             // first cell in x and z, ring
uniform highp usampler2D tHeight; uniform vec4 uLevel[ LEVELS ]; uniform vec4 uPlace[ LEVELS ]; uniform vec3 uEye; uniform float uRange; uniform vec4 uBorder;
float landHeight( ivec2 c, int l ) {
  c = clamp( c, ivec2( 0 ), ivec2( uPlace[ l ].zw ) - 1 );
  return float( texelFetch( tHeight, c + ivec2( uPlace[ l ].xy ), 0 ).r ) * uLevel[ l ].w + uLevel[ l ].z;
}
`;
const VERT_MAIN = /* glsl */`
int ring = int( aTile.z ); float cell = exp2( aTile.z );
ivec2 c = clamp( ivec2( aTile.xy + position.xz ), ivec2( 0 ), ivec2( uPlace[ ring ].zw ) - 1 ), odd = c & 1;
vec3 land = vec3( uLevel[ ring ].x + float( c.x ) * cell, landHeight( c, ring ), uLevel[ ring ].y + float( c.y ) * cell );
float slide = ring == LEVELS - 1 ? 0.0 : smoothstep( 0.76, 0.98, distance( land.xz, uEye.xz ) / ( uRange * cell ) );
// the fine rings end where their map ends, however near the eye is: there too they slide onto their neighbour
if ( ring < 2 ) {
  vec2 rim = min( land.xz - uBorder.xy, uBorder.zw - land.xz ); float inside = min( rim.x, rim.y );
  slide = max( slide, ring == 0 ? 1.0 - smoothstep( 66.0, 90.0, inside ) : 1.0 - smoothstep( 4.0, 40.0, inside ) );
}
if ( slide > 0.0 ) {
  // onto the next coarser grid: every second vertex moves to its neighbour, so that where two rings meet
  // both have the very same corners
  ivec2 o = ivec2( uLevel[ ring + 1 ].xy - uLevel[ ring ].xy ) / int( cell );
  land = mix( land, vec3( land.x - float( odd.x ) * cell, landHeight( ( c - odd - o ) / 2, ring + 1 ), land.z - float( odd.y ) * cell ), slide );
}
vec3 objectNormal = normalize( vec3( landHeight( c - ivec2( 1, 0 ), ring ) - landHeight( c + ivec2( 1, 0 ), ring ), 2.0 * cell, landHeight( c - ivec2( 0, 1 ), ring ) - landHeight( c + ivec2( 0, 1 ), ring ) ) );
`;

// Layers: 0 meadow, 1 thin turf, 2 forest floor, 3 gravel with tufts, 4 rock, 5 scree, 6 old asphalt
export const GROUND_GLSL = /* glsl */`
precision highp sampler2DArray;
uniform sampler2DArray tLayers, tRelief; uniform sampler2D tNoise;
const float GROUND_SCALE[ 7 ] = float[ 7 ]( 1.0 / 1.7, 1.0 / 2.3, 1.0 / 2.4, 1.0 / 1.25, 1.0 / 4.6, 1.0 / 2.4, 1.0 / 4.0 );
struct Ground { vec3 tone; vec2 slope; float height; };
// colour relative to the mean, slope of the relief (world x and z), height
Ground groundTap( int layer, vec2 p, vec2 dx, vec2 dy ) {
  float k = GROUND_SCALE[ layer ]; vec3 uv = vec3( p * k, float( layer ) );
  Ground g; g.tone = textureGrad( tLayers, uv, dx * k, dy * k ).rgb * 4.0;
  vec3 r = textureGrad( tRelief, uv, dx * k, dy * k ).rgb; g.slope = ( r.xy * 2.0 - 1.0 ) * vec2( 1.0, -1.0 ); g.height = r.z;
  return g;
}
// the same, turned and moved from place to place so that the tile does not show
Ground groundAt( int layer, vec2 p, vec2 dx, vec2 dy ) {
#ifdef GROUND_LITE
  return groundTap( layer, p, dx, dy );
#else
  float n = texture2D( tNoise, p * 0.021 + float( layer ) * 0.37 ).x * 6.0, i = floor( n ), f = n - i;
  vec2 o1 = fract( sin( vec2( 3.0, 7.0 ) * i + 1.3 ) * 43.7 ) * 9.0, o2 = fract( sin( vec2( 3.0, 7.0 ) * ( i + 1.0 ) + 1.3 ) * 43.7 ) * 9.0;
  // turned by the golden angle; the slope has to be turned back
  float a1 = i * 2.4, a2 = a1 + 2.4; mat2 m1 = mat2( cos( a1 ), sin( a1 ), - sin( a1 ), cos( a1 ) ), m2 = mat2( cos( a2 ), sin( a2 ), - sin( a2 ), cos( a2 ) );
  Ground a = groundTap( layer, m1 * p + o1, m1 * dx, m1 * dy ), b = groundTap( layer, m2 * p + o2, m2 * dx, m2 * dy );
  float t = smoothstep( 0.35, 0.65, f + 0.25 * ( b.height - a.height ) );
  a.tone = mix( a.tone, b.tone, t ); a.slope = mix( a.slope * m1, b.slope * m2, t ); a.height = mix( a.height, b.height, t );
  return a;
#endif
}
`;

const FRAG_HEAD = /* glsl */`
uniform sampler2D tNear, tFar, tCover, tSlope, tSlopeFar; uniform vec4 uNearRect, uSlopeRect, uSlopeFarRect;
vec3 landN = vec3( 0.0, 1.0, 0.0 ); float landRough = 1.0, landShade = 1.0, landGrass = 0.0, landGloss = 0.35;
void landSurface( vec3 P, vec3 eye, inout vec3 colour ) {
  vec2 uv = ( P.xz - uNearRect.xy ) * uNearRect.zw, wide = ( P.xz + 1500.0 ) / 3000.0;
  float dist = distance( P, eye );
  vec2 inside = smoothstep( vec2( 0.0 ), vec2( 0.02 ), uv ) * smoothstep( vec2( 1.0 ), vec2( 0.98 ), uv );
  float near = inside.x * inside.y;
  vec4 n1 = texture2D( tNoise, P.xz * 0.0037 ), n2 = texture2D( tNoise, P.xz * 0.031 + 0.4 ), n3 = texture2D( tNoise, P.xz * 0.17 + 0.7 );
  vec4 lay = texture2D( tSlope, ( P.xz - uSlopeRect.xy ) * uSlopeRect.zw ); if ( near < 0.999 ) lay = mix( vec4( texture2D( tSlopeFar, ( P.xz - uSlopeFarRect.xy ) * uSlopeFarRect.zw ).xy, 1.0, 1.0 ), lay, near );
  vec2 h = ( lay.xy * 255.0 - 128.0 ) / 127.0; vec3 N = normalize( vec3( h.x, sqrt( max( 0.04, 1.0 - dot( h, h ) ) ), h.y ) );
  // the photo, seen a little out of place, so that its pixels do not show as squares
  vec2 warp = ( n3.xy - 0.5 ) * 1.6 + ( n2.zw - 0.5 ) * 1.4;
  vec3 photo = texture2D( tNear, uv + warp * uNearRect.zw ).rgb * 0.5; if ( near < 0.999 ) photo = mix( texture2D( tFar, wide ).rgb * 0.5, photo, near );
  vec3 cover = texture2D( tCover, uv + warp * uNearRect.zw ).rgb * near;
  float off = lay.z * ( 255.0 / 20.0 ) - 1.0, road = 1.0 - smoothstep( 8.0, 11.5, off );      // metres from the asphalt
  float steep = 1.0 - N.y, lum = dot( photo, vec3( 0.2126, 0.7152, 0.0722 ) );
  // where grass grows the photo may still be bleached by hay, dust or a rock beside it: keep to the range of grass
  float hue = smoothstep( 0.55, 0.30, 1.0 - photo.b / max( photo.g, 1e-3 ) ) + smoothstep( 0.0, 0.02, photo.r - photo.g );
  vec3 sward = mix( photo, vec3( 0.78, 1.10, 0.40 ) * lum, 0.7 * min( hue, 1.0 ) ) * min( 1.0, 0.125 / max( lum, 1e-3 ) + 0.12 );
  // and it has patches of its own
  vec3 green = sward * mix( vec3( 1.12, 1.0, 0.9 ), vec3( 0.86, 1.02, 0.95 ), n2.x ) * ( 0.78 + 0.44 * n2.y ) * ( 0.86 + 0.28 * n1.x );
  green = mix( green, sward, smoothstep( 300.0, 900.0, dist ) * 0.6 );

  float w[ 7 ];
  float ragged = ( n3.z - 0.5 ) * 0.9 + ( n2.w - 0.5 ) * 1.1;
  float verge = ( 1.0 - smoothstep( 0.35, 1.05, off + ragged ) ) * step( lay.z, 0.995 );
  float edge = ( 1.0 - smoothstep( 0.9, 3.2, off + ragged * 2.0 ) ) * step( lay.z, 0.995 );
  float bare = smoothstep( 0.24, 0.42, steep + ( n3.x - 0.5 ) * 0.16 + ( n2.z - 0.5 ) * 0.10 );    // too steep to hold soil
  float town = max( smoothstep( 80.0, 110.0, P.z ) * smoothstep( 240.0, 200.0, P.x ), smoothstep( -70.0, -45.0, P.z ) * smoothstep( -372.0, -384.0, P.x ) );
  // yards and side streets of the village: old asphalt with a firm border, gravel trodden into the lawn along it
  float yard = town * smoothstep( 0.42, 0.56, cover.b + ( n3.x - 0.5 ) * 0.10 ), hem = town * smoothstep( 0.10, 0.36, cover.b + ( n3.z - 0.5 ) * 0.30 ) * ( 1.0 - yard );
  // outside the map of covers the photo tells: grey and bright is stone
  float grey = max( photo.r, max( photo.g, photo.b ) ); grey = smoothstep( 0.42, 0.18, 1.0 - min( photo.r, min( photo.g, photo.b ) ) / max( grey, 1e-3 ) ) * smoothstep( 0.09, 0.16, lum ) * ( 1.0 - near );
  float wood = cover.r * ( 1.0 - 0.75 * edge ), stone = max( max( cover.g * ( 1.0 - road * 0.6 ), grey ), bare );
  stone *= 1.0 - 0.9 * town * smoothstep( 120.0, 60.0, P.x ) * smoothstep( 0.62, 0.45, steep );                                      // banks between the gardens are mown, only the cuttings show rock
  float dry = clamp( smoothstep( 0.02, -0.02, photo.g - photo.r ) * 0.6 + smoothstep( 0.55, 0.8, n2.z ) * 0.5 + smoothstep( 0.10, 0.22, steep ) * 0.5, 0.0, 1.0 );
  w[ 3 ] = max( verge * ( 1.0 - yard ), max( cover.b * ( 1.0 - town ), hem * 0.85 ) );
  w[ 6 ] = yard;
  float rest = max( 0.0, 1.0 - w[ 3 ] - w[ 6 ] );
  w[ 4 ] = rest * stone * smoothstep( 0.18, 0.34, steep + ( n3.y - 0.5 ) * 0.1 );
  w[ 5 ] = rest * stone - w[ 4 ];
  rest *= 1.0 - stone;
  w[ 2 ] = rest * smoothstep( 0.25, 0.75, wood + ( n3.w - 0.5 ) * 0.5 ); rest -= w[ 2 ];
  w[ 1 ] = rest * max( edge * 0.7, dry * 0.8 ); w[ 0 ] = rest - w[ 1 ];

  vec3 pale = vec3( 1.02, 1.0, 0.95 ) * clamp( lum * 1.25, 0.16, 0.36 );
  vec3 tint[ 7 ]; tint[ 0 ] = green * vec3( 0.80, 1.0, 0.84 ); tint[ 1 ] = mix( green * vec3( 0.90, 1.0, 0.88 ), vec3( 0.105, 0.090, 0.05 ), 0.30 );
  tint[ 2 ] = mix( vec3( 0.050, 0.041, 0.028 ), vec3( 0.036, 0.050, 0.019 ), smoothstep( 0.35, 0.7, n2.y ) ) * ( 0.8 + 0.5 * n1.y );
  tint[ 3 ] = mix( vec3( 0.235, 0.215, 0.18 ), pale, cover.b * 0.6 ) * ( 0.82 + 0.3 * n2.x ); tint[ 4 ] = mix( vec3( 0.25, 0.24, 0.215 ), pale, 0.4 ) * ( 0.7 + 0.5 * n2.y );
  tint[ 5 ] = mix( vec3( 0.26, 0.25, 0.225 ), pale, 0.5 ); tint[ 6 ] = vec3( 0.150, 0.148, 0.145 ) * ( 0.8 + 0.4 * n2.x );

  colour = vec3( 0.0 );
  if ( dist < DETAIL_FAR ) {
    vec2 dx = dFdx( P.xz ), dy = dFdy( P.xz );
    Ground g[ 7 ]; float top = 0.0;
    #ifdef GROUND_LITE
      // a phone mixes the two strongest grounds
      int one = 0, two = 1; if ( w[ 1 ] > w[ 0 ] ) { one = 1; two = 0; }
      for ( int i = 2; i < 7; i ++ ) if ( w[ i ] > w[ one ] ) { two = one; one = i; } else if ( w[ i ] > w[ two ] ) two = i;
      for ( int i = 0; i < 7; i ++ ) if ( i != one && i != two ) w[ i ] = 0.0;
    #endif
    for ( int i = 0; i < 7; i ++ ) if ( w[ i ] > 0.02 ) {
      if ( i == 4 ) {
        // rock faces: pictures from the front, on the two upright planes
        vec3 Py = P * vec3( 1.0, -1.0, 1.0 ) + ( n2.x - 0.5 ) * 0.8, b = pow( abs( N ), vec3( 4.0 ) ) + 1e-3; float s = b.z / ( b.x + b.z );
        vec3 px = dFdx( Py ), py = dFdy( Py );
        #ifdef GROUND_LITE
          bool front = s > 0.5; Ground u = groundTap( 4, front ? Py.xy : Py.zy + 2.1, front ? px.xy : px.zy, front ? py.xy : py.zy );
        #else
          Ground u = groundTap( 4, Py.xy, px.xy, py.xy );
          Ground v = groundTap( 4, Py.zy + 2.1, px.zy, py.zy ); u.tone = mix( v.tone, u.tone, s ); u.slope = mix( v.slope, u.slope, s ); u.height = mix( v.height, u.height, s );
          Ground c = groundTap( 4, Py.xy * 0.23 + 0.4, px.xy * 0.23, py.xy * 0.23 ); u.tone *= mix( vec3( 1.0 ), c.tone, 0.55 ); u.slope += c.slope * 0.6;
        #endif
        // slope of the picture back into the world: along the face, and up
        vec3 side = normalize( vec3( N.z, 0.0, - N.x ) + 1e-4 );
        u.slope = side.xz * u.slope.x * sign( side.x + 1e-4 ) + N.xz * u.slope.y * -0.8;
        u.tone = mix( vec3( dot( u.tone, vec3( 0.3, 0.6, 0.1 ) ) ), u.tone, 0.35 );
        g[ i ] = u;
      } else g[ i ] = groundAt( i, P.xz, dx, dy );
      if ( i < 2 ) {
        // the hue is the photo's; from a few steps away the eye sees tufts, not blades
        g[ i ].tone = mix( vec3( dot( g[ i ].tone, vec3( 0.3, 0.6, 0.1 ) ) ), g[ i ].tone, 0.45 );
        #ifndef GROUND_LITE
          float t = smoothstep( 6.0, 30.0, dist ) * 0.75;
          if ( t > 0.0 ) { Ground b = groundTap( i, P.zx * 0.17 + 3.3, dx.yx * 0.17, dy.yx * 0.17 ); float l = dot( b.tone, vec3( 0.3, 0.6, 0.1 ) ); g[ i ].tone *= mix( 1.0, l, t ); g[ i ].slope += b.slope.yx * t * 1.2; }
        #endif
      }
      if ( i == 2 ) g[ i ].tone = mix( vec3( dot( g[ i ].tone, vec3( 0.3, 0.6, 0.1 ) ) ), g[ i ].tone, 0.55 );
      if ( i == 5 || i == 3 ) g[ i ].tone = mix( vec3( dot( g[ i ].tone, vec3( 0.3, 0.6, 0.1 ) ) ), g[ i ].tone, 0.7 );
      w[ i ] = w[ i ] * ( 0.35 + g[ i ].height ); top = max( top, w[ i ] );
    }
    float sum = 0.0; vec3 tone = vec3( 0.0 ), flat_ = vec3( 0.0 ); vec2 slope = vec2( 0.0 );
    for ( int i = 0; i < 7; i ++ ) if ( w[ i ] > 0.02 ) {
      float k = max( 0.0, w[ i ] - top * 0.62 ); sum += k;
      colour += tint[ i ] * g[ i ].tone * k; slope += g[ i ].slope * k * ( i == 4 ? 1.5 : i == 0 ? 0.8 : 1.1 );
      if ( i < 3 ) landGrass += k * ( i == 2 ? 0.25 : 1.0 );
    }
    colour /= sum; slope /= sum; landGrass /= sum;
    // seen flat, a meadow shows its blades and no soil: brighter and more even
    N = normalize( N + vec3( slope.x, 0.0, slope.y ) * ( 1.0 - smoothstep( 40.0, 160.0, dist ) * 0.6 ) );
  } else {
    for ( int i = 0; i < 7; i ++ ) colour += tint[ i ] * w[ i ];
    landGrass = w[ 0 ] + w[ 1 ];
  }
  // rock far away: the same faces, many metres to the tile
  float crag = min( 1.0, w[ 4 ] + w[ 5 ] ) * smoothstep( 90.0, 260.0, dist );
  if ( crag > 0.02 ) {
    vec3 Q = P * vec3( 1.0, -1.0, 1.0 ) / 7.0, qx = dFdx( Q ), qy = dFdy( Q ); float s = smoothstep( 0.35, 0.65, N.z * N.z / ( N.x * N.x + N.z * N.z + 1e-3 ) );
    Ground u = groundTap( 4, Q.xy, qx.xy, qy.xy ), v = groundTap( 4, Q.zy + 2.1, qx.zy, qy.zy );
    float l = mix( dot( v.tone, vec3( 0.3, 0.6, 0.1 ) ), dot( u.tone, vec3( 0.3, 0.6, 0.1 ) ), s ); colour *= mix( 1.0, l, crag * 0.85 );
    vec2 sl = mix( v.slope, u.slope, s ); N = normalize( N + ( normalize( vec3( N.z, 0.0, - N.x ) + 1e-4 ) * sl.x + vec3( 0.0, - sl.y, 0.0 ) ) * crag * 0.8 );
  }
  // broad tone of the ground seen from afar: tufts and tussocks
  float far = smoothstep( 8.0, 60.0, dist ); vec4 n4 = texture2D( tNoise, P.xz * 0.43 );
  colour *= mix( 1.0, 0.72 + 0.56 * mix( n4.x, n3.x, 0.4 ), far * ( 0.35 + 0.65 * landGrass ) * ( 1.0 - smoothstep( 250.0, 700.0, dist ) * 0.7 ) );
  landN = N; landRough = 1.0 - 0.12 * ( w[ 3 ] + w[ 4 ] + w[ 5 ] );
}
`;

function landMaterial(U, lite) {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1 });
  m.defines = { ...m.defines, LEVELS, DETAIL_FAR: lite ? '140.0' : '420.0', ...(lite ? { GROUND_LITE: '' } : {}) };
  m.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, U);
    sh.vertexShader = VERT_HEAD + sh.vertexShader.replace('#include <beginnormal_vertex>', VERT_MAIN).replace('#include <begin_vertex>', 'vec3 transformed = land;');
    sh.fragmentShader = GROUND_GLSL + FRAG_HEAD + sh.fragmentShader
      .replace('#include <map_fragment>', 'landSurface( vCourse, cameraPosition, diffuseColor.rgb );')
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = landRough;')
      .replace('#include <normal_fragment_maps>', 'normal = normalize( ( viewMatrix * vec4( landN, 0.0 ) ).xyz );')
      .replace('#include <lights_physical_fragment>', '#include <lights_physical_fragment>\nmaterial.specularColor *= landGloss; material.specularF90 = landGloss * 0.5;')
      .replace('#include <aomap_fragment>', `
        { // hills stand in the light for as long as the day lasts: their shadows are always the baked ones
          float far = smoothstep( uLive * 0.72, uLive * 0.95, distance( vCourse, cameraPosition ) );
          reflectedLight.directDiffuse *= mix( texture2D( tBake, ( vCourse.xz - uBakeRect.xy ) * uBakeRect.zw ).b, 1.0, far );
          // blades against the light glow
          vec3 V = normalize( vCourse - cameraPosition ); float glow = pow( max( dot( V, uSunDir ), 0.0 ), 3.0 );
          reflectedLight.directDiffuse *= 1.0 + landGrass * ( 0.25 * pow( 1.0 - abs( V.y ), 4.0 ) + glow * vec3( 1.1, 1.0, 0.35 ) );
        }`);
  };
  return courseLit(m, { key: `land${lite ? 1 : 0}` });
}

export async function build({ course, lite, light, renderer, progress }) {
  const group = new THREE.Group(), tag = lite ? '-s' : '', aniso = Math.min(lite ? 4 : 8, renderer.capabilities.getMaxAnisotropy());
  let done = 0; const tick = v => { done++; progress(Math.min(1, done / 9)); return v; };
  const get = p => p.then(tick);
  const [far, tNear, tFar, tCover, tLayers, tRelief] = await Promise.all([get(Course.unpack(BASE + 'far.gz', FAR_N)),
    get(picture('near.webp', { srgb: true, scaled: lite ? { resizeWidth: 1024, resizeHeight: 1024 } : undefined })), get(picture('far.webp', { srgb: true, scaled: lite ? { resizeWidth: 512, resizeHeight: 512 } : undefined })),
    get(picture('cover.webp', { scaled: lite ? { resizeWidth: 512, resizeHeight: 512 } : undefined })), get(strip(`layers${tag}.webp`, { srgb: true, aniso })), get(strip(`relief${tag}.jpg`, { aniso }))]);
  const land = await heights(course, far, lite); tick();
  // Continue driving on the rendered four-metre grid outside the survey strip.
  course.outer = { ...land.level[2], x0: WIDE, z0: WIDE, step: 4 };
  const G = course.grid, rect = new THREE.Vector4(G.x0 - 0.5, G.z0 - 0.5, 1 / G.nx, 1 / G.nz);
  await fetch(BASE + 'light.json').then(r => r.ok ? r.json() : null).then(async j => {
    if (!j) return;
    light.tBake.value = await picture('light.webp', { scaled: lite ? { resizeWidth: 1024, resizeHeight: 1216 } : undefined }); light.uBakeRect.value.set(j.x0, j.z0, 1 / j.width, 1 / j.depth);
  }).catch(() => {});
  tick();

  // tiles: a ring's node is `NODE` cells wide and drawn in quarters, so that half a node can stay coarse
  const NODE = lite ? 16 : 32, Q = NODE / 2, RANGE = lite ? 80 : 140, CAP = 3000;
  const geo = new THREE.InstancedBufferGeometry(), pos = [], idx = [];
  for (let j = 0; j <= Q; j++) for (let i = 0; i <= Q; i++) pos.push(i, 0, j);
  for (let j = 0; j < Q; j++) for (let i = 0; i < Q; i++) { const a = j * (Q + 1) + i, b = a + 1, c = a + Q + 1, d = c + 1; idx.push(a, c, d, a, d, b); }
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setIndex(idx);
  const tiles = new THREE.InstancedBufferAttribute(new Float32Array(CAP * 3), 3); tiles.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('aTile', tiles); geo.instanceCount = 0;
  // The mirrors look back: they get the ground behind the car from a list of their own, and the picture ahead
  // does without it. Both lists in one would be half a million triangles more for each of the two pictures.
  const rearGeo = new THREE.InstancedBufferGeometry(), rearTiles = new THREE.InstancedBufferAttribute(new Float32Array(CAP * 3), 3); rearTiles.setUsage(THREE.DynamicDrawUsage);
  rearGeo.setAttribute('position', geo.attributes.position); rearGeo.setIndex(geo.index); rearGeo.setAttribute('aTile', rearTiles); rearGeo.instanceCount = 0;
  const U = {
    tHeight: { value: land.tHeight }, tSlope: { value: land.tSlope }, tSlopeFar: { value: land.tSlopeFar }, tNear: { value: tNear }, tFar: { value: tFar }, tCover: { value: tCover },
    tLayers: { value: tLayers }, tRelief: { value: tRelief }, tNoise: { value: noiseTexture() }, uNearRect: { value: rect }, uSlopeRect: { value: land.rects[0] }, uSlopeFarRect: { value: land.rects[1] }, uEye: { value: new THREE.Vector3() }, uRange: { value: RANGE }, uBorder: { value: new THREE.Vector4() },
    uLevel: { value: land.level.map(l => new THREE.Vector4(l.x, l.z, l.base, l.unit)) },
    uPlace: { value: land.level.map((l, i) => new THREE.Vector4(land.place[i][0], land.place[i][1], l.nx, l.nz)) },
  };
  const mesh = new THREE.Mesh(geo, landMaterial(U, lite));
  mesh.receiveShadow = true; mesh.frustumCulled = false; mesh.name = 'land'; group.add(mesh);
  mesh.renderOrder = 3;                           // last: most of it is hidden by road, trees and houses, and it is the dearest to shade
  const rear = new THREE.Mesh(rearGeo, mesh.material); rear.receiveShadow = true; rear.frustumCulled = rear.visible = false; rear.name = 'land in mirrors'; rear.renderOrder = 3;
  rear.layers.set(7); group.add(rear);            // the layer only the mirrors draw (garage.js)
  let main = null, ahead = 0; mesh.onBeforeRender = (r, s, camera) => { geo.instanceCount = main && camera !== main ? 0 : ahead; };

  // lowest and highest ground of every quarter tile, for the frustum test. The tiles start at the corner of
  // the big square: `from` is where a ring's own first tile begins, in its cells
  // where rings 0 and 1 have to end: whole nodes inside the fine grid
  const rim = U.uBorder.value; rim.set(...[G.x0, G.z0].map(v => WIDE + 64 * Math.ceil((v - WIDE) / 64)), ...[G.x0 + G.nx - 1, G.z0 + G.nz - 1].map(v => WIDE + 64 * Math.floor((v - WIDE) / 64)));
  const span = land.level.map((l, k) => {
    const cell = 1 << k, cx = (l.x - WIDE) / cell, cz = (l.z - WIDE) / cell, ka = Math.floor(cx / Q), kb = Math.floor(cz / Q), fx = ka * Q - cx, fz = kb * Q - cz;
    const mx = Math.ceil((l.nx - 1 - fx) / Q), mz = Math.ceil((l.nz - 1 - fz) / Q), s = new Float32Array(mx * mz * 2);
    for (let b = 0; b < mz; b++) for (let a = 0; a < mx; a++) {
      let lo = 65535, hi = 0;
      for (let j = Math.max(0, fz + b * Q), je = Math.min(l.nz - 1, fz + b * Q + Q); j <= je; j++) for (let i = Math.max(0, fx + a * Q), ie = Math.min(l.nx - 1, fx + a * Q + Q); i <= ie; i++) { const v = l.d[j * l.nx + i]; if (v < lo) lo = v; if (v > hi) hi = v; }
      s[(b * mx + a) * 2] = lo * l.unit + l.base - 2; s[(b * mx + a) * 2 + 1] = hi * l.unit + l.base + 2;
    }
    return { s, mx, mz, ka, kb, fx, fz };
  });
  land.level.forEach(l => { l.d = null; });

  const frustum = new THREE.Frustum(), M = new THREE.Matrix4(), box = new THREE.Box3(), eye = U.uEye.value;
  let count = 0, list = tiles.array;
  // quarter tile of ring l with its corner at world (x, z)
  const add = (x, z, l) => {
    const p = span[l], w = Q << l, a = (x - WIDE) / w - p.ka, b = (z - WIDE) / w - p.kb; if (a < 0 || b < 0 || a >= p.mx || b >= p.mz || count >= CAP) return;
    const o = (b * p.mx + a) * 2;
    box.min.set(x, p.s[o], z); box.max.set(x + w, p.s[o + 1], z + w);
    if (!frustum.intersectsBox(box)) return;
    list[count * 3] = p.fx + a * Q; list[count * 3 + 1] = p.fz + b * Q; list[count * 3 + 2] = l; count++;
  };
  const reaches = (x, z, w, r) => { const dx = Math.max(x - eye.x, 0, eye.x - x - w), dz = Math.max(z - eye.z, 0, eye.z - z - w); return dx * dx + dz * dz < r * r; };
  // node with its corner at world (x, z) of ring l; false if a coarser ring should draw it
  const visit = (x, z, l) => {
    const w = NODE << l;
    if (l < LEVELS - 1 && !reaches(x, z, w, RANGE * (1 << l))) return false;
    if (l < 2) { const e = l ? 0 : 64; if (x < rim.x + e || z < rim.y + e || x + w > rim.z - e || z + w > rim.w - e) return false; }
    for (let k = 0; k < 4; k++) {
      const x1 = x + (k & 1) * w / 2, z1 = z + (k >> 1) * w / 2;
      if (l === 0 || !visit(x1, z1, l - 1)) add(x1, z1, l);
    }
    return true;
  };
  const road = await buildRoad({ course, lite, renderer, U, aniso }); tick();
  group.add(road.group);
  const roots = Math.ceil(3000 / (NODE << (LEVELS - 1)));
  // The actual oblique lens of the mirror that will be redrawn this frame.
  // Keep the main eye for the LOD rings so the edge vertices still match.
  function visible(cam, instances) {
    frustum.setFromProjectionMatrix(M.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
    count = 0; list = instances.array;
    for (let j = 0; j < roots; j++) for (let i = 0; i < roots; i++) visit(WIDE + i * (NODE << (LEVELS - 1)), WIDE + j * (NODE << (LEVELS - 1)), LEVELS - 1);
    // Both eyes and mirrors reuse large buffers. Only the visible prefix is read.
    if (count) {
      instances.clearUpdateRanges(); instances.addUpdateRange(0, count * 3);
      instances.needsUpdate = true;
    }
    return count;
  }
  return {
    group, height: land, uniforms: U,
    mirror(cam) { rearGeo.instanceCount = visible(cam, rearTiles); },
    update(view, dt) {
      const cam = view.camera; eye.copy(cam.position);
      geo.instanceCount = ahead = visible(cam, tiles);
      main = view.inside ? cam : null; rear.visible = !!view.inside;
      road.update(view);
    },
    dispose() { for (const u of Object.values(U)) u.value?.dispose?.(); geo.dispose(); rearGeo.dispose(); mesh.material.dispose(); road.dispose(); },
  };
}
