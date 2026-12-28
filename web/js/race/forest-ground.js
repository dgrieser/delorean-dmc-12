// What grows on the ground around the car: mown meadow with clover and buttercups, tall grass and umbels
// on the verge, ferns, nettles and brambles under the trees.
//
// The land is divided into cells of a few metres. A cell is sown when the camera comes near: every plant gets
// its place from the course's heights, its kind from the map of covers, its colour from the aerial photo
// that also colours the ground, so that grass and ground are one meadow. A few cells are sown per frame, the
// nearest first. Close to the eye individual blades rise out of the lower, denser cover.
// Within a cell plants come in random order, so any first part of it is the same cover, only thinner.
import * as THREE from 'three';
import { SHADE } from '../shading.js';
import { LIGHT } from './light.js';
import { Flock, picture, TREE_LAYOUT } from './forest.js';
import { PLANT_LIGHT, WIND, airy, treeMaterial } from './forest-shade.js';
import { fetchBinary, fetchPicture } from '../fetchbin.js';

const STRIDE = 14, LAYOUT = [['aSpot', 4, 0], ['aLook', 4, 4], ['aTone', 3, 8], ['aLie', 3, 11]];
// pictures (forest_cards.py) with the metres they cover; ferns also have one from above
const CARDS = { short: [0.8, 0.2], grass0: [0.8, 0.4], grass1: [0.8, 0.4], mixed: [0.8, 0.4], yellow: [0.8, 0.4], tall0: [0.8, 0.6], tall1: [0.8, 0.6], umbel: [0.8, 0.6], nettle: [0.8, 0.6], herb: [0.8, 0.4], fern: [1.1, 0.55], shrub: [0.8, 0.6] };
// their mean colours, so that each can take on the green of its surroundings
const MEAN = { short: [0.045, 0.060, 0.010], grass0: [0.051, 0.063, 0.011], grass1: [0.047, 0.060, 0.010], mixed: [0.055, 0.068, 0.014], yellow: [0.060, 0.072, 0.010], tall0: [0.053, 0.066, 0.012], tall1: [0.051, 0.064, 0.011], umbel: [0.060, 0.080, 0.018],
  nettle: [0.057, 0.070, 0.015], herb: [0.095, 0.130, 0.016], fern: [0.054, 0.084, 0.012], shrub: [0.172, 0.162, 0.073] };
const NAMES = Object.keys(CARDS), ID = Object.fromEntries(NAMES.map((n, i) => [n, i]));

const { floor: floor_, min, max, abs, hypot, sqrt } = Math, clamp = v => min(1, max(0, v)), smooth = (a, b, v) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };
const hash = (x, z) => { let h = Math.imul(x, 374761393) + Math.imul(z, 668265263) | 0; h = Math.imul(h ^ h >>> 13, 1274126177); return (h ^ h >>> 16) >>> 0; };
// smooth noise 0 .. 1 with patches of about one unit
function patches(x, z) {
  const i = floor_(x), j = floor_(z), u = x - i, v = z - j, s = u * u * (3 - 2 * u), t = v * v * (3 - 2 * v), h = (a, b) => (hash(i + a, j + b) & 1023) / 1023;
  return (h(0, 0) * (1 - s) + h(1, 0) * s) * (1 - t) + (h(0, 1) * (1 - s) + h(1, 1) * s) * t;
}

// a picture as numbers that can be looked up by place
async function chart(url, grid) {
  const b = await createImageBitmap(await fetchPicture(url), { colorSpaceConversion: 'none' });
  const w = b.width, h = b.height, c = new OffscreenCanvas(w, h), g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(b, 0, 0); b.close();
  const d = g.getImageData(0, 0, w, h).data, kx = w / (grid.nx * grid.step), kz = h / (grid.nz * grid.step), x0 = grid.x0 - 0.5 * grid.step, z0 = grid.z0 - 0.5 * grid.step;
  return { d, at: (x, z) => (min(h - 1, max(0, floor_((z - z0) * kz))) * w + min(w - 1, max(0, floor_((x - x0) * kx)))) * 4 };
}

function tuft(cards, bends, flat) {
  const p = [], uv = [], idx = [];
  for (let k = 0; k < cards; k++) {
    const base = p.length / 3;
    for (let r = 0; r <= bends; r++) for (let c = 0; c < 2; c++) { p.push(c - 0.5, r / bends, k); uv.push(c, 1 - r / bends); }
    for (let r = 0; r < bends; r++) { const a = base + r * 2; idx.push(a, a + 1, a + 2, a + 2, a + 1, a + 3); }
  }
  if (flat) { const b = p.length / 3; for (const [x, y] of [[-0.5, 0], [0.5, 0], [-0.5, 1], [0.5, 1]]) { p.push(x, y, 3); uv.push(x + 0.5, 1 - y); } idx.push(b, b + 1, b + 2, b + 2, b + 1, b + 3); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); return g;
}

// Each seed makes a little group of blades with a shared root and splayed
// tips. The three triangles per blade bend independently of the view.
function blades(count) {
  const p = [], uv = [], idx = [];
  let seed = 0;
  const rand = () => hash(++seed, 33) / 4294967296;
  for (let i = 0; i < count; i++) {
    const r = Math.sqrt(rand()) * 0.41, angle = i * 2.4, x = r * Math.cos(angle), z = r * Math.sin(angle);
    for (let j = 0; j < 3; j++) {
      const base = p.length / 3, a = angle + rand() * 3.8 - 1.9, c = Math.cos(a), s = Math.sin(a);
      const width = 0.007 + 0.008 * rand(), bend = 0.05 + rand() * 0.16, tone = 0.72 + 0.55 * rand();
      const height = (0.52 + rand() * 0.65) * (1.1 - r * 0.65);
      for (const t of [0, 0.57, 1]) for (const side of t === 1 ? [0] : [-1, 1]) {
        const w = width * side * (1 - 0.55 * t), lean = bend * t * t;
        p.push(x + lean * c - w * s, height * t, z + lean * s + w * c);
        uv.push(t, tone);
      }
      idx.push(base, base + 1, base + 2, base + 2, base + 1, base + 3, base + 2, base + 3, base + 4);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); return g;
}

const PLANT = /* glsl */`
attribute vec4 aSpot;                                       // foot, size
attribute vec4 aLook;                                       // turn, picture, order within the cell, height
attribute vec3 aTone; attribute vec3 aLie;                  // colour of the ground; its slope, how much of the colour the plant takes over
uniform vec2 uSizes[ ${NAMES.length + 1} ]; uniform vec4 uReach; uniform vec3 uFrom; uniform float uTime, uGust;
varying vec3 vWorld, vUp, vTone;
vec2 breeze() {
  vec2 w = vec2( 0.86, -0.5 ); float along = dot( aSpot.xz, w );
  float wave = sin( along * 0.35 - uTime * 2.1 + aLook.x ) * 0.6 + sin( along * 0.11 - uTime * 0.9 ) * 0.7 + 0.35 * sin( uTime * 6.0 + aLook.x * 7.0 );
  return w * ( 0.10 + 0.09 * wave ) * uGust;
}
float detail( float d ) { return 1.0 - smoothstep( uReach.x * 0.5, uReach.x, d ); }
`;

const BLADE_VERT = PLANT + /* glsl */`
varying float vHeight;
void main() {
  float close = detail( distance( aSpot.xz, uFrom.xz ) );
  float a = aLook.x + aLook.z * 6.28, c = cos( a ), s = sin( a );
  vec2 size = uSizes[ int( aLook.y + 0.5 ) ] * aSpot.w;
  vec2 root = mat2( c, s, -s, c ) * position.xz * size.x;
  float h = size.y * aLook.w * close;
  vec2 q = root + breeze() * ( uv.x * uv.x * h );
  vWorld = aSpot.xyz + vec3( q.x, dot( root, aLie.xy ) + position.y * h - 0.025, q.y );
  vUp = normalize( vec3( -aLie.x, 1.0, -aLie.y ) );
  vHeight = uv.x;
  vTone = mix( vec3( 0.052, 0.067, 0.012 ), aTone, aLie.z ) * uv.y
        * mix( vec3( 0.46, 0.57, 0.4 ), vec3( 1.32, 1.18, 0.91 ), uv.x );
  plantAir( vWorld, vUp );
  gl_Position = projectionMatrix * viewMatrix * vec4( vWorld, 1.0 );
}
`;
const BLADE_FRAG = /* glsl */`
varying vec3 vWorld, vUp, vTone;
varying float vHeight;
${PLANT_LIGHT}
void main() {
  vec3 eye = normalize( cameraPosition - vWorld );
  float sun = liveSun( vWorld, vUp, grain( gl_FragCoord.xy ), 2 );
  vec3 col = plantLight( vTone, vUp, vUp, eye, 0.85, 0.45 + vHeight * 0.55, courseBake( vWorld ).g, sun );
  gl_FragColor = vec4( col * vClear + vAirGlow, 1.0 );
}
`;

const VERT = PLANT + /* glsl */`
uniform vec4 uRects[ ${NAMES.length + 1} ]; uniform vec3 uMeans[ ${NAMES.length + 1} ];
varying vec2 vUv; varying vec3 vN, vA; varying vec3 vLeaf; varying vec4 vRect; varying vec3 vMean; varying vec2 vFlat;
void main() {
  float d = distance( aSpot.xz, uFrom.xz ), card = position.z;
  // fewer and wider plants further out, none at the end
  float thin = mix( 1.0, uReach.z, smoothstep( uReach.x, uReach.y, d ) ), grow = smoothstep( aLook.z - 0.10, aLook.z, thin ) * ( 1.0 - smoothstep( uReach.w * 0.72, uReach.w, d ) );
  int k = int( aLook.y + 0.5 ); bool fern = k == ${ID.fern};
  if ( grow < 0.02 || card > 2.5 && ! fern ) { gl_Position = vec4( 0.0, 0.0, 2.0, 1.0 ); return; }
  if ( card > 1.5 && card < 2.5 ) grow *= 1.0 - smoothstep( uReach.x * 0.75, uReach.x, d );
  vec2 size = uSizes[ k ] * aSpot.w * grow * vec2( 1.0 + 0.45 * smoothstep( uReach.x, uReach.y, d ), aLook.w );
  // Keep the flowers above the blades. Plain grass supplies just the undergrowth up close.
  if ( k <= ${ID.umbel} ) {
    bool flowers = k == ${ID.mixed} || k == ${ID.yellow} || k == ${ID.umbel};
    size *= mix( vec2( 1.0 ), flowers ? vec2( 0.80, 0.96 ) : vec2( 0.76, 0.48 ), detail( d ) );
  }
  float a = aLook.x + card * 1.0472 * ( 1.0 - 0.72 * smoothstep( 0.30, 0.75, length( aLie.xy ) ) ), c = cos( a ), s = sin( a ); vec3 along = vec3( c, 0.0, s ), out3 = vec3( - s, 0.0, c );
  float h = position.y, lean = ( card - 1.0 ) * 0.22 + 0.10; vec4 rect = uRects[ k ]; vec3 q;
  if ( card > 2.5 ) {
    // a fern from above: a shallow funnel
    rect = uRects[ ${NAMES.length} ]; q = ( along * position.x + out3 * ( h - 0.5 ) ) * size.x + vec3( 0.0, size.y * 0.42, 0.0 );
    vN = vec3( 0.0, 1.0, 0.0 ); vA = along; h = 0.8;
  } else {
    q = along * position.x * size.x + vec3( 0.0, h * size.y, 0.0 ) + out3 * ( h * h * lean * size.y + ( card - 1.0 ) * 0.10 * size.x );
    vN = normalize( out3 - vec3( 0.0, lean, 0.0 ) ); vA = along;
  }
  // wind runs over the meadow in waves, and the grass gives way
  q.xz += breeze() * h * h * size.y;
  q.y += dot( q.xz, aLie.xy ) - 0.03 * size.y;
  vWorld = aSpot.xyz + q; vUp = normalize( vec3( - aLie.x, 1.0, - aLie.y ) ); vTone = aTone; plantAir( vWorld, vUp );
  vUv = rect.xy + uv * rect.zw; vRect = rect; vMean = uMeans[ k ]; vFlat = vec2( step( 2.5, card ), k == ${ID.herb} ? 0.50 : fern ? 0.66 : k == ${ID.nettle} ? 0.80 : 1.1 ); vLeaf = vec3( h, aLie.z, d );
  gl_Position = projectionMatrix * viewMatrix * vec4( vWorld, 1.0 );
}
`;
const FRAG = /* glsl */`
varying vec2 vUv; varying vec3 vWorld, vN, vA, vUp, vTone; varying vec3 vLeaf; varying vec4 vRect; varying vec3 vMean; varying vec2 vFlat; uniform sampler2D tPlant, tPlantN;
${PLANT_LIGHT}
void main() {
  // towards its sides a card sinks into the ground, so that no tuft ends in a straight edge
  vec2 at = ( vUv - vRect.xy ) / vRect.zw; float sink = smoothstep( 0.18, 0.5, abs( at.x - 0.5 ) ) * ( 1.0 - vFlat.x ); at.y -= sink * sink * 0.85;
  vec2 px = fwidth( vUv ) * vec2( textureSize( tPlant, 0 ) );
  float lod = max( 0.0, log2( max( px.x, px.y ) ) - 0.5 );
  if ( at.y < 0.0 ) discard;
  vec2 uv = vRect.xy + at * vRect.zw; vec4 t = textureLod( tPlant, uv, lod );
  // Mip compensation used to turn thin grass into solid wedges, especially
  // on phones. Feather the sides and roots before the coverage test.
  float edgeFade = 1.0 - smoothstep( 0.30, 0.49, abs( at.x - 0.5 ) );
  float coverage = t.a * ( 1.0 + min( 0.68, 0.17 * lod ) ) * edgeFade;
  coverage *= mix( smoothstep( 0.0, 0.18, vLeaf.x ), 1.0, vFlat.x );
  float a = smoothstep( 0.25, 0.74, coverage );
  float g = grain( gl_FragCoord.xy ); vec3 toEye = cameraPosition - vWorld; float far = length( toEye ); toEye /= far;
  // from the side a fern's top would be a line
  a *= mix( 1.0, smoothstep( 0.10, 0.30, abs( toEye.y ) ), vFlat.x );
  // looking down on a tuft its cards would show as a star
  a *= mix( smoothstep( 0.20, 0.55, abs( dot( normalize( vN ), toEye ) ) ), 1.0, vFlat.x ); if ( masked( a, g ) ) discard;
  vec3 n = normalize( vN ); if ( dot( n, toEye ) < 0.0 ) n = - n;
  
  #ifdef BUMP
    vec3 m = textureLod( tPlantN, uv, lod ).xyz;
  #else
    vec3 m = vec3( 0.5, 0.5, 0.8 );
  #endif
  vec3 u = normalize( vA ), v = cross( n, u ); vec2 b = m.xy * 2.0 - 1.0;
  // a meadow is lit like the ground it stands on, single blades turn a little to either side. Further off, and on
  // slopes that are seen from the front, tufts of another tone than the ground would be dark stripes
  float slope = smoothstep( 0.10, 0.36, 1.0 - normalize( vUp ).y * normalize( vUp ).y ), one = max( smoothstep( 7.0, 24.0, far ), slope * 0.8 );
  vec3 up = normalize( vUp ), N = normalize( mix( normalize( n + u * b.x + v * b.y ), up, mix( 0.55, 1.0, one ) ) );
  // green takes the colour of the ground around it, blossoms and dry stalks keep their own
  vec3 rel = t.rgb / vMean; float lum = dot( rel, vec3( 0.3333 ) );
  float own = 0.9 * clamp( smoothstep( 2.4, 4.0, lum ) + smoothstep( 0.02, 0.08, max( t.r - t.g * 1.35, t.b - t.g ) ), 0.0, 1.0 );
  vec3 c = mix( t.rgb * mix( vFlat.y, 1.1, own ), vTone * mix( min( mix( rel, vec3( lum ), 0.35 ), vec3( 2.2 ) ), vec3( 1.0 ), one * 0.6 ), vLeaf.y * ( 1.0 - own ) );
  float h = vLeaf.x, open = mix( mix( 0.36, 0.95, one ), 1.0, smoothstep( 0.0, 0.7, h ) ) * mix( 0.45 + 0.55 * m.z, 0.95, one * vLeaf.y );
  vec2 bake = courseBake( vWorld ); float edge = smoothstep( uLive * 0.72, uLive * 0.95, far ), sun = bake.r; if ( edge < 1.0 ) sun = mix( liveSun( vWorld, up, g, TAPS( far ) ), sun, edge );
  // Cool stems near the ground, warmer seed heads catching direct light.
  c *= mix( vec3(0.68, 0.78, 0.71), vec3(1.13, 1.05, 0.95), smoothstep(0.08, 0.94, h) );
  vec3 col = plantLight( c, N, up, toEye, 0.8, open, bake.g, sun );
  gl_FragColor = vec4( col * vClear + vAirGlow, a );
}
`;

// Mossy rocks, a fallen trunk, a stump: scanned models, thinned out (tools/course/forest_floor.py)
function litterShapes(bin, models) {
  return models.map(([at, n, m]) => {
    const p = new Int16Array(bin, at, n * 9), b = new Int8Array(bin, at, n * 18), g = new THREE.BufferGeometry(), P = new Float32Array(n * 3), U = new Uint16Array(n * 2), F = new Int8Array(n * 4), T = new Int8Array(n * 4), S = new Int8Array(n * 4);
    let top = 0; for (let i = 0; i < n; i++) top = max(top, p[i * 9 + 1] / 32767 * 4);
    for (let i = 0; i < n; i++) {
      for (let k = 0; k < 3; k++) { P[i * 3 + k] = p[i * 9 + k] / 32767 * 4; F[i * 4 + k] = S[i * 4 + k] = b[i * 18 + 10 + k]; T[i * 4 + k] = b[i * 18 + 14 + k]; }
      U[i * 2] = p[i * 9 + 3]; U[i * 2 + 1] = p[i * 9 + 4]; S[i * 4 + 3] = 127 * (0.35 + 0.65 * smooth(0, 0.6, P[i * 3 + 1] / top));      // little light where it meets the ground
    }
    for (const [name, a, size, norm] of [['position', P, 3, false], ['uv', U, 2, true], ['aFace', F, 4, true], ['aAlong', T, 4, true], ['aSoft', S, 4, true]]) g.setAttribute(name, new THREE.BufferAttribute(a, size, norm));
    g.setIndex(new THREE.BufferAttribute(new Uint16Array(bin.slice(at + n * 18, at + n * 18 + m * 2)), 1)); return g;
  });
}

export async function buildGround({ course, lite, grain, rects, map, normals, base, floor }) {
  const grid = course.grid, group = new THREE.Group();
  const tag = lite ? '_s' : '', [bin, fm, fn, forest, land, photo] = await Promise.all([fetchBinary(base + 'floor.bin'), picture(`floor${tag}.webp`, { srgb: true }), picture(`floor_n${tag}.webp`), chart(base + 'cover.webp', grid), chart('assets/course/terrain/cover.webp', grid), chart('assets/course/terrain/near.webp', grid)]);
  const linear = Float32Array.from({ length: 256 }, (_, i) => Math.pow(i / 255, 2.2));

  const CELL = lite ? 6 : 8, REACH = lite ? 46 : 68, PER = lite ? 7 : 15, MANY = Math.round(CELL * CELL * PER), NEAR = lite ? 13 : 19, FAR = lite ? 29 : 42, LEFT = 0.17;
  const R = Math.ceil(REACH / CELL) + 1, SLOTS = (2 * R + 1) ** 2, store = new Float32Array(SLOTS * MANY * STRIDE), box = new THREE.Box3();
  const cells = Array.from({ length: SLOTS }, (_, i) => ({ slot: i, key: null, i: 0, j: 0, n: 0, lo: 0, hi: 0 }));

  const q = {}, p = {};
  // sow one plant; returns 1 if something grows here
  function sow(x, z, o, order, rnd, lone) {
    const f = forest.at(x, z), grass = forest.d[f] / 255, wood = forest.d[f + 1] / 255, lush = forest.d[f + 2] / 255, l = land.at(x, z), stone = land.d[l + 1] / 255, paved = land.d[l + 2] / 255;
    if (!lone) course.locate(x, z, undefined, q, p);
    const off = lone ? 20 : abs(q.lateral) - p.half;
    if (off < 0.5 || p.zone === 1 && off < 3.5 || p.zone === 3 && off < 2.4) return 0;
    const y = course.ground(x, z), sx = course.ground(x + 0.6, z) - course.ground(x - 0.6, z), sz = course.ground(x, z + 0.6) - course.ground(x, z - 0.6), steep = hypot(sx, sz) / 1.2;
    const verge = p.zone === 3 ? 0 : 1 - smooth(2.2, 4.2, off), a = rnd();
    if (steep > 1.25 || a > (verge > 0.3 ? 1 : max(grass, wood * 0.9)) * (1 - max(stone * (1 - verge), paved)) * (1 - smooth(0.7, 1.25, steep) * 0.7)) return 0;
    const brave = off < 1.15; if (brave && rnd() > 0.16) return 0;
    const b = rnd(), c = rnd(), wild = patches(x * 0.11, z * 0.11), herd = patches(x * 0.35 + 40, z * 0.35); let k, size, own = 1, tall = 1;                        // own: how much of the ground's colour the plant takes on
    if (wood > 0.45 && rnd() < wood) {
      // the floor of the forest: groups of ferns and brambles with needles between them
      if (rnd() > 0.16 + 0.55 * smooth(0.35, 0.75, herd) + verge * 0.4) return 0;
      if (b < 0.30 + 0.25 * wild && off > 1.7) { k = 'fern'; size = 0.7 + 0.6 * c; own = 0; } else if (b < 0.62) { k = 'herb'; size = 0.6 + 0.4 * c; own = 0.35; }
      else if (b < 0.72) { k = 'shrub'; size = 0.7 + 0.5 * c; own = 0.95; } else if (b < 0.80) { k = 'nettle'; size = 0.7 + 0.5 * c; own = 0.2; } else { k = c < 0.5 ? 'grass0' : 'grass1'; size = 0.6 + 0.4 * c; own = 0.4; }
    } else if (verge > rnd()) {
      // the verge is cut twice a year
      const up = smooth(0.5, 1.8, off);
      if (b < 0.36) { k = c < 0.5 ? 'grass0' : 'grass1'; size = 0.75 + 0.4 * c; } else if (b < 0.56) { k = c < 0.5 ? 'tall0' : 'tall1'; size = 0.65 + 0.35 * c; }
      else if (b < 0.56 + 0.16 * herd) { k = 'umbel'; size = 0.7 + 0.4 * c; own = 0.6; } else if (b < 0.80) { k = 'mixed'; size = 0.8 + 0.4 * c; own = 0.7; } else if (b < 0.80 + 0.08 * wild) { k = 'yellow'; size = 0.8 + 0.3 * c; own = 0.7; } else { k = 'short'; size = 1 + 0.5 * c; }
      tall = (0.32 + 0.68 * up) * (0.73 + 0.63 * herd);
    } else {
      const lawn = p.zone === 3 && off < 40, meadow = lawn ? 0 : smooth(0.45, 0.8, wild);
      if (b < 0.83 - 0.48 * meadow || lawn && b < 0.96) { k = 'short'; size = lawn ? 0.55 + 0.25 * c : 0.75 + 0.55 * c; tall = lawn ? 0.55 : 0.75 + 0.5 * meadow; } else if (b < 0.90) { k = 'mixed'; size = 0.55 + 0.3 * c; own = 0.7; tall = 0.7; }
      else if (b < 0.95) { k = 'yellow'; size = 0.55 + 0.3 * c; own = 0.7; tall = 0.75; } else { k = c < 0.5 ? 'grass0' : 'grass1'; size = 0.6 + 0.35 * c; }
    }
    // Let a species dominate whole swathes of open hillside. Reuse the grass
    // slots so these flower fields cost the same as the surrounding pasture.
    if (!brave && p.zone !== 3 && wood < 0.2 && grass > 0.5 && steep < 0.5 && herd > 0.4) {
      const field = patches(x * 0.016, z * 0.016);
      if (field > 0.71 || field < 0.27) {
        k = field > 0.71 ? 'yellow' : wild > 0.48 ? 'mixed' : 'umbel';
        size = 0.8 + 0.4 * c; own = 0.32; tall = 0.75 + 0.47 * herd;
      }
    }
    if (brave) size *= 0.6;
    // the ground's own green, as terrain.js mixes it
    const g = photo.at(x, z), r0 = linear[photo.d[g]] * 0.5, g0 = linear[photo.d[g + 1]] * 0.5, b0 = linear[photo.d[g + 2]] * 0.5, lum = 0.2126 * r0 + 0.7152 * g0 + 0.0722 * b0;
    const hue = 0.7 * min(1, smooth(0.55, 0.30, 1 - b0 / max(g0, 1e-3)) + smooth(0, 0.02, r0 - g0)), m = min(1, 0.125 / max(lum, 1e-3) + 0.12) * (0.88 + 0.24 * rnd()), warm = 0.041 * (rnd() - 0.5) + 0.058 * (wild - 0.5);
    const S = store; S[o] = x; S[o + 1] = y; S[o + 2] = z; S[o + 3] = size; S[o + 4] = steep > 0.3 ? Math.atan2(-sx, sz) + (rnd() - 0.9) * 1.1 : rnd() * 6.283;      // on a slope along the slope, or a tuft would climb it like a stripe
     S[o + 5] = ID[k]; S[o + 6] = order; S[o + 7] = tall * (0.85 + 0.3 * rnd());
    S[o + 8] = (r0 + (0.78 * lum - r0) * hue) * m * (0.86 + warm); S[o + 9] = (g0 + (1.10 * lum - g0) * hue) * m; S[o + 10] = (b0 + (0.40 * lum - b0) * hue) * m * 0.86;
    S[o + 11] = sx / 1.2; S[o + 12] = sz / 1.2; S[o + 13] = own * (0.92 - 0.15 * lush);
    return 1;
  }
  function fill(C) {
    let s = hash(C.i, C.j) || 1; const rnd = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296, o0 = C.slot * MANY * STRIDE;
    let n = 0; C.lo = 1e9; C.hi = -1e9;
    // far enough from the road its place need not be looked up for every plant
    course.locate((C.i + 0.5) * CELL, (C.j + 0.5) * CELL, undefined, q, p); const lone = q.d > CELL * 0.71 + p.half + 6;
    for (let k = 0; k < MANY; k++) {
      const o = o0 + n * STRIDE; if (!sow((C.i + rnd()) * CELL, (C.j + rnd()) * CELL, o, k / MANY, rnd, lone)) continue;
      C.lo = min(C.lo, store[o + 1]); C.hi = max(C.hi, store[o + 1]); n++;
    }
    C.n = n;
  }

  const uRects = [...NAMES, 'ferntop'].map(n => new THREE.Vector4(...rects[n])), uSizes = NAMES.map(n => new THREE.Vector2(...CARDS[n])), uMeans = NAMES.map(n => new THREE.Vector3(...MEAN[n])); uSizes.push(new THREE.Vector2(1, 1)); uMeans.push(uMeans[ID.fern]);
  const material = new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, alphaToCoverage: !lite }), uReach = { value: new THREE.Vector4(NEAR, FAR, LEFT, REACH) }, from = new THREE.Vector3();
  if (lite) material.defines.SINGLE_SAMPLE = 1;
  const meadow = { ...LIGHT, ...WIND, uFrom: { value: from }, uNoiseFrame: SHADE.uNoiseFrame, uSizes: { value: uSizes }, uReach };
  const shade = `#define SHADOW_SPAN ${lite ? '2.0' : '2.6'}\n#define THIN 0.7\n`;
  material.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, meadow, { tPlant: { value: map }, tPlantN: { value: normals }, uRects: { value: uRects }, uMeans: { value: uMeans } });
    sh.vertexShader = airy(sh, VERT); sh.fragmentShader = (normals ? '#define BUMP\n' : '') + shade + FRAG;
  };
  material.customProgramCacheKey = () => `meadow${lite}`;
  const bladeMaterial = new THREE.MeshStandardMaterial({ side: THREE.DoubleSide });
  bladeMaterial.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, meadow);
    sh.vertexShader = airy(sh, BLADE_VERT); sh.fragmentShader = shade + BLADE_FRAG;
  };
  bladeMaterial.customProgramCacheKey = () => `blades${lite}`;
  const grass = new Flock(blades(lite ? 8 : 10), bladeMaterial, lite ? 1200 : 5500, STRIDE, LAYOUT);
  const tuftBounds = new THREE.Sphere(new THREE.Vector3(), 0.85);
  grass.mesh.name = 'grass blades'; group.add(grass.mesh);
  const near = new Flock(tuft(3, 2, true), material, lite ? 5200 : 18500, STRIDE, LAYOUT), far = new Flock(tuft(2, 1, false), material, lite ? 7400 : 24000, STRIDE, LAYOUT);
  near.mesh.renderOrder = 1; far.mesh.renderOrder = 2; near.mesh.name = 'plants near'; far.mesh.name = 'plants far'; group.add(near.mesh, far.mesh);

  // rocks and dead wood lie in the forest on both sides of the road, rocks also below stony slopes
  const STEP = 10, litter = [], floor4 = v => floor_(v) % 4; let seed = 99;
  const rnd = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296, v = new THREE.Vector3();
  for (let s = 0; s < course.length; s += 2.2) {
    course.at(s, p); if (p.zone === 1 || p.zone === 3) continue;
    const lat = (p.half + 2.6 + 26 * rnd() ** 1.4) * (rnd() < 0.5 ? -1 : 1), where = rnd(), what = rnd(), size = rnd(), turn = rnd() * 6.283;
    course.point(s, lat, 0, v); course.locate(v.x, v.z, undefined, q, p); if (abs(q.lateral) < p.half + 2.2) continue;      // a bend further on may be close
    const f = forest.at(v.x, v.z), l = land.at(v.x, v.z), wood = forest.d[f + 1] / 255, stone = land.d[l + 1] / 255; if (where > max(wood * 0.75, stone * 0.5)) continue;
    const y = course.ground(v.x, v.z), steep = hypot(course.ground(v.x + 1, v.z) - course.ground(v.x - 1, v.z), course.ground(v.x, v.z + 1) - course.ground(v.x, v.z - 1)) / 2; if (steep > 1) continue;
    const k = wood < 0.4 || what < 0.62 ? floor4(what * 7.1) : what < 0.80 && steep < 0.45 ? 4 : 5, w = k < 4 ? 0.14 + 0.42 * size * size : k === 4 ? 0.8 + 0.6 * size : 0.5 + 0.35 * size;
    litter.push(v.x, y - (k === 4 ? 0.02 : 0.05), v.z, w, turn, 1, 0, wood > 0.4 ? 1.3 : -0.2, wood > 0.4 ? 0.8 : 0, k);
  }
  const stones = Float32Array.from(litter), far0 = REACH * 0.96, gone = new THREE.Vector4(-1, -0.999, far0 * 0.8, far0);
  const litterMaterial = treeMaterial({ map: fm, grain, normals: fn, tall: 100, span: gone, lite }), kinds = litterShapes(bin, floor.models).map((g, k) => {
    const f = new Flock(g, litterMaterial, k < 4 ? 60 : 30, STEP, TREE_LAYOUT); f.mesh.renderOrder = 1; f.mesh.name = `litter ${k}`; group.add(f.mesh); return f; });

  const list = [], last = new THREE.Vector3(1e9, 0, 0), mod = (a, n) => ((a % n) + n) % n, W = 2 * R + 1; let sown = 0;
  return {
    group, near, far, material, kinds, litter: stones.length / STEP, get sown() { return sown; },
    update(view, dt, frustum) {
      // around the camera; from the trackside, which looks at the car through a long lens, around the car
      const e = view.view === 'tv' && !view.free ? course.point(view.s, 0, 0, from) : from.copy(view.camera.position), ci = floor_(e.x / CELL), cj = floor_(e.z / CELL), jump = hypot(e.x - last.x, e.z - last.z) > 25; last.copy(e);
      list.length = 0; near.clear(); far.clear(); grass.clear();
      for (let j = cj - R; j <= cj + R; j++) for (let i = ci - R; i <= ci + R; i++) {
        const dx = max(0, abs((i + 0.5) * CELL - e.x) - CELL / 2), dz = max(0, abs((j + 0.5) * CELL - e.z) - CELL / 2), d = sqrt(dx * dx + dz * dz); if (d > REACH) continue;
        // a cell's slot follows from its place, as in a torus: walking on overwrites what fell behind
        const C = cells[mod(j, W) * W + mod(i, W)]; if (C.key === null || C.i !== i || C.j !== j) { C.i = i; C.j = j; C.key = 0; C.n = 0; C.d = d; } if (C.key === 0) { C.d = d; list.push(C); }
      }
      // sow what is missing, nearest first; everything at once after a jump
      let budget = jump ? 1e9 : Math.max(3, Math.ceil(list.length / 5));
      while (budget-- > 0 && list.length) { let b = 0; for (let k = 1; k < list.length; k++) if (list[k].d < list[b].d) b = k; const C = list[b]; list[b] = list[list.length - 1]; list.length--; fill(C); C.key = 1; sown++; }
      for (let r = 0; r <= R; r++) for (let j = cj - r; j <= cj + r; j++) for (let i = ci - r; i <= ci + r; i += (abs(j - cj) === r || r === 0) ? 1 : 2 * r) {
        const C = cells[mod(j, W) * W + mod(i, W)]; if (C.i !== i || C.j !== j || !C.n) continue;
        const dx = max(0, abs((i + 0.5) * CELL - e.x) - CELL / 2), dz = max(0, abs((j + 0.5) * CELL - e.z) - CELL / 2), d = sqrt(dx * dx + dz * dz); if (d > REACH) continue;
        box.min.set(i * CELL - 1, C.lo - 0.5, j * CELL - 1); box.max.set((i + 1) * CELL + 1, C.hi + 1.2, (j + 1) * CELL + 1); if (!frustum.intersectsBox(box)) continue;
        const thin = 1 + (LEFT - 1) * smooth(NEAR, FAR, d), n = min(C.n, Math.ceil(C.n * min(1, thin + 0.12)));
        // Distant cells only need the low-poly mesh. The live plants
        // form one contiguous run, in order of their fade thresholds.
        if (d >= NEAR) {
          let count = n;
          while (count && store[(C.slot * MANY + count - 1) * STRIDE + 6] > thin + 0.1) count--;
          far.takeRun(store, C.slot * MANY, count);
          continue;
        }
        for (let k = C.slot * MANY, end = k + n; k < end; k++) {
          const o = k * STRIDE, x = store[o], z = store[o + 2];
          if (store[o + 6] > thin + 0.1) break;
          const dist = sqrt((x - e.x) ** 2 + (z - e.z) ** 2);
          if (dist >= REACH || store[o + 6] > 1.1 + (LEFT - 1) * smooth(NEAR, FAR, dist)) continue;
          tuftBounds.center.set(x, store[o + 1] + 0.32, z);
          if (!frustum.intersectsSphere(tuftBounds)) continue;
          if (dist < NEAR) {
            near.take(store, k);
            if (store[o + 5] <= ID.umbel) grass.take(store, k);
          } else far.take(store, k);
        }
      }
      near.done(); far.done(); grass.done();
      for (const f of kinds) f.clear();
      for (let i = 0; i < stones.length; i += STEP) { const x = stones[i] - e.x, z = stones[i + 2] - e.z; if (x * x + z * z < far0 * far0) kinds[stones[i + 9]].take(stones, i / STEP); }
      for (const f of kinds) f.done();
    },
    dispose() { near.geometry.dispose(); far.geometry.dispose(); grass.geometry.dispose(); bladeMaterial.dispose(); material.dispose(); litterMaterial.dispose(); for (const f of kinds) f.geometry.dispose(); fm.dispose(); fn.dispose(); map.dispose(); normals?.dispose(); },
  };
}
