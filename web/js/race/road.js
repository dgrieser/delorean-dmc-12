// The road: one ribbon of asphalt along the lap with its markings, and the kerbs, gutters and pavements of the
// village beside it. Both are drawn in one call each: near pieces with every metre, far ones with few triangles.
import * as THREE from 'three';
import { fetchBinary } from '../fetchbin.js';
import { WET } from '../wet.js';
import { courseLit } from './light.js';
import { VERGE } from './course.js';
import { GROUND_GLSL, picture, strip } from './terrain.js';

const BASE = 'assets/course/terrain/', PIECE = 48;

// A strip of `cols` vertices across, one row a metre. `rows(i)` fills one row; pieces share the vertices and
// differ only in which of them they use, so that a change of detail never moves an edge.
class Ribbon {
  constructor({ n, cols, attributes, material, near, mid, steps, from = 0, to = n }) {
    this.n = n; this.cols = cols; this.near = near; this.mid = mid;
    const g = this.geo = new THREE.BufferGeometry();
    for (const [name, a, size] of attributes) g.setAttribute(name, new THREE.BufferAttribute(a, size));
    this.pieces = [];
    let most = 0;
    for (let a = from; a < to; a += PIECE) {
      const b = Math.min(to, a + PIECE), lods = steps.map(([along, across]) => {
        const idx = [];
        for (let i = a; i < b; i += along) {
          const j = Math.min(b, i + along);
          for (let c = 0; c + 1 < across.length; c++) { const p = i * cols + across[c], q = i * cols + across[c + 1], r = j * cols + across[c], s = j * cols + across[c + 1]; idx.push(p, q, r, q, s, r); }
        }
        return new Uint32Array(idx);
      });
      const P = attributes[0][1], o = (Math.min(n - 1, (a + b) >> 1) * cols + (cols >> 1)) * 3;
      const box = new THREE.Box3().setFromArray(P.subarray(a * cols * 3, (b + 1) * cols * 3));
      this.pieces.push({ lods, box, x: P[o], y: P[o + 1], z: P[o + 2], lod: -2, visible: false }); most += lods[0].length;
    }
    g.setIndex(new THREE.BufferAttribute(new Uint32Array(most), 1)); g.index.setUsage(THREE.DynamicDrawUsage); g.setDrawRange(0, 0);
    this.mesh = new THREE.Mesh(g, material); this.mesh.receiveShadow = true; this.mesh.renderOrder = 2; this.mesh.frustumCulled = false;
  }

  update(eye, frustum) {
    let changed = false;
    for (const p of this.pieces) {
      const d = Math.hypot(p.x - eye.x, p.z - eye.z) - PIECE / 2, slack = 6;        // a little play, so that nothing flickers
      const lod = d < this.near + (p.lod === 0 ? slack : 0) ? 0 : d < this.mid + (p.lod === 1 ? slack : 0) ? 1 : p.lods.length > 2 ? 2 : -1;
      const visible = lod >= 0 && (!frustum || frustum.intersectsBox(p.box));
      if (visible !== p.visible || (visible && lod !== p.lod)) changed = true;
      p.lod = lod; p.visible = visible;
    }
    if (!changed) return;
    const index = this.geo.index; let k = 0;
    for (const p of this.pieces) if (p.visible) { index.array.set(p.lods[p.lod], k); k += p.lods[p.lod].length; }
    this.geo.setDrawRange(0, k);
    if (k) { index.clearUpdateRanges(); index.addUpdateRange(0, k); index.needsUpdate = true; }
  }
}

const VERT = /* glsl */`
attribute vec3 aRoad; attribute vec4 aInfo; attribute vec3 aRight;
varying vec3 vRoad; varying vec4 vInfo; varying vec3 vRight, vUp;
`;
const NORMALS = 'normal = normalize( ( viewMatrix * vec4( roadN, 0.0 ) ).xyz );';

const ROAD_FRAG = /* glsl */`
varying vec3 vRoad; varying vec4 vInfo; varying vec3 vRight, vUp;                 // vRoad: metres to the right, along, half width
uniform sampler2DArray tStreet, tStreetRelief; uniform sampler2D tWear, tCover; uniform float uLap; uniform vec4 uNearRect;
vec3 roadN; float roadRough = 0.9, roadGloss = 1.0;
float band( float x, float half_, float aa ) { return clamp( ( half_ - abs( x ) ) / max( aa, 1e-4 ) + 0.5, 0.0, 1.0 ); }
void roadSurface( vec3 P, vec3 eye, inout vec4 colour ) {
  float lat = vRoad.x, s = vRoad.y, half_ = vRoad.z, village = vInfo.z, dist = distance( P, eye );
  float ax = fwidth( lat ), as = fwidth( s );
  vec2 dx = dFdx( P.xz ), dy = dFdy( P.xz );
  vec4 n1 = texture2D( tNoise, P.xz * 0.011 ), n2 = texture2D( tNoise, P.xz * 0.09 ), n3 = texture2D( tNoise, P.xz * 0.61 );
  float edge = half_ - abs( lat ), bridge = smoothstep( 0.5, 1.0, vInfo.y - 1.0 );
  // crumbling edge: the asphalt ends a little here, a little there
  float fray = ( n2.x - 0.5 ) * 0.34 + ( n3.x - 0.5 ) * 0.22, rim = edge + 0.10 + fray * ( 1.0 - village ) * ( 1.0 - bridge ) + bridge * 0.4 + village * 0.2;
  colour.a = clamp( rim / max( fwidth( rim ) * 1.3, 0.012 ) + 0.5, 0.0, 1.0 );
  if ( colour.a < 0.02 ) discard;

  // two pictures of the same wear, one of them mirrored, take turns
  float turn = smoothstep( 0.42, 0.58, texture2D( tNoise, vec2( s * 0.0031, 0.13 ) ).x );
  vec2 wuv = vec2( lat / 8.0 + 0.5, s * uLap );
  vec3 wear = texture2D( tWear, wuv ).rgb;
  #ifndef GROUND_LITE
    wear = mix( wear, texture2D( tWear, vec2( 1.0 - wuv.x, wuv.y + 0.41 ) ).rgb, turn );
  #endif
  float age = mix( 0.35, 1.0, smoothstep( 0.3, 0.65, texture2D( tNoise, vec2( s * 0.0017, 0.61 ) ).y ) ) * ( 1.0 - 0.7 * bridge );
  // bitumen only here and there: a stretch that was mended, then hundreds of metres without
  float mended = smoothstep( 0.60, 0.70, texture2D( tNoise, vec2( s * 0.0043, 0.87 ) ).z );
  float seal = smoothstep( 0.25, 0.7, wear.r ) * smoothstep( 0.2, 0.5, age ) * mended, open_ = max( wear.b, 0.35 * wear.r * ( 1.0 - mended ) ) * age * 0.8;

  vec3 a1 = textureGrad( tStreet, vec3( P.xz / 1.25, 0.0 ), dx / 1.25, dy / 1.25 ).rgb * 4.0;
  vec3 a2 = textureGrad( tLayers, vec3( P.xz / 5.3 + 0.3, 6.0 ), dx / 5.3, dy / 5.3 ).rgb * 4.0;
  vec3 r1 = textureGrad( tStreetRelief, vec3( P.xz / 1.25, 0.0 ), dx / 1.25, dy / 1.25 ).rgb;
  vec2 slope = ( r1.xy * 2.0 - 1.0 ) * vec2( 1.0, -1.0 );
  // wheel tracks: polished, a shade darker; the strip between them has the oil
  float lane = abs( lat ) - half_ * 0.5, track = exp( - pow( ( abs( lane ) - 0.74 ) / 0.27, 2.0 ) ), oil = exp( - pow( lane / 0.33, 2.0 ) );
  track *= 0.65 + 0.5 * n1.y; float rubber = vInfo.w * track * smoothstep( 0.3, 0.7, n2.z * 0.6 + 0.35 );
  float tone = 0.190 * mix( 1.0, dot( a2, vec3( 0.333 ) ), 0.6 );
  tone *= max( 0.45, 1.0 + 1.9 * ( wear.g - 0.5 ) * ( 0.35 + 0.65 * age ) );
  tone *= 0.86 + 0.28 * n1.x; tone *= 1.0 - 0.22 * track - 0.14 * oil * n2.y - 0.36 * rubber;
  vec3 c = vec3( 0.985, 0.985, 0.970 ) * tone * mix( vec3( 1.0 ), a1, 0.92 );
  roadRough = 0.92 - 0.17 * track - 0.12 * rubber - 0.05 * oil;
  float rough_ = 1.0 - 0.45 * track;                                              // tyres have rounded the stones
  // the shoulder: dust, grit and needles that no tyre sweeps away
  float dirt = smoothstep( 0.30, -0.05, edge + ( n2.w - 0.5 ) * 0.34 + ( n3.y - 0.5 ) * 0.22 ) * ( 1.0 - 0.5 * village ) * ( 1.0 - 0.7 * bridge );
  dirt = max( dirt, 0.22 * smoothstep( 0.62, 0.8, n2.w ) * smoothstep( 0.9, 0.0, abs( lat ) ) );
  // paint, worn where wheels cross it
  float paint = 0.0, chip = smoothstep( 0.16, 0.42, r1.z + ( n3.z - 0.5 ) * 0.5 + 0.28 - 0.25 * age );
  float side = band( edge - 0.32, 0.06, ax ) * min( vInfo.y, 1.0 );
  float dash = band( mod( s, 9.0 ) - 4.5, 1.5, as ), centre = band( lat, 0.06, ax ) * mix( dash, 1.0, step( 0.75, vInfo.x ) ) * step( 0.2, vInfo.x );
  paint = max( side, centre );
  float m = s > 3400.0 ? s - ROAD_LENGTH : s;                          // metres from the start line
  if ( abs( m ) < 70.0 ) {
    paint *= 1.0 - step( abs( m ), 1.0 );
    // chequered band, two rows
    vec2 q = vec2( lat, m ) / 0.5; float ck = mod( floor( q.x ) + floor( q.y ), 2.0 ), on = band( m, 0.5, as ) * step( 0.35, edge );
    paint = max( paint, on * ck ); c = mix( c, vec3( 0.022 ), on * ( 1.0 - ck ) * 0.85 );
    // grid boxes: a bar in front, short arms back, staggered left and right
    float k = clamp( floor( ( - m - 6.0 ) / 8.0 ), 0.0, 5.0 ), front = - ( 10.0 + 8.0 * k ) + 2.35, x = lat - ( mod( k, 2.0 ) < 0.5 ? -1.6 : 1.6 );
    float bar = band( m - front, 0.07, as ) * band( x, 1.1, ax ), arm = band( abs( x ) - 1.04, 0.06, ax ) * band( m - front + 0.55, 0.55, as );
    paint = max( paint, max( bar, arm ) );
  }
  paint *= chip * ( 0.80 + 0.2 * n3.w ) * ( 1.0 - 0.45 * rubber ) * ( 1.0 - 0.35 * dirt );
  // bitumen: smooth, black, slightly raised; open cracks are only dark
  c = mix( c, vec3( 0.034 ), seal * 0.80 ); roadRough = mix( roadRough, 0.50, seal ); rough_ *= 1.0 - 0.8 * seal; c *= 1.0 - 0.72 * open_;
  c = mix( c, vec3( 0.50, 0.50, 0.475 ) * mix( 1.0, dot( a1, vec3( 0.333 ) ), 0.25 ), paint ); roadRough = mix( roadRough, 0.62, paint ); rough_ *= 1.0 - 0.55 * paint;
  // village: manhole covers in the lanes
  if ( village > 0.5 && dist < 120.0 ) {
    float k = floor( s / 41.0 ), h1 = fract( sin( k * 12.9898 ) * 43758.5 ), h2 = fract( sin( k * 78.233 ) * 43758.5 );
    vec2 q = vec2( lat - mix( -1.9, 1.9, h1 ), s - ( k + 0.2 + 0.6 * h2 ) * 41.0 ); float r = length( q ), aa = max( fwidth( r ), 1e-3 );
    float collar = clamp( ( 0.46 - r ) / aa + 0.5, 0.0, 1.0 ), lid = clamp( ( 0.31 - r ) / aa + 0.5, 0.0, 1.0 );
    c = mix( c, vec3( 0.135, 0.130, 0.122 ) * mix( vec3( 1.0 ), a1, 0.7 ), collar * 0.85 );
    vec2 g = abs( fract( q / 0.095 ) - 0.5 ); float knob = smoothstep( 0.16, 0.30, max( g.x, g.y ) + aa * 0.5 );
    float iron = 0.050 + 0.045 * mix( 1.0 - knob, 0.5, clamp( aa * 14.0, 0.0, 1.0 ) );
    iron *= 1.0 - 0.75 * clamp( 1.0 - abs( r - 0.295 ) / max( 0.012, aa ), 0.0, 1.0 );
    c = mix( c, vec3( 1.04, 1.0, 0.95 ) * iron, lid ); roadRough = mix( roadRough, 0.74, lid ); rough_ *= 1.0 - 0.4 * lid;
  }
  // viaduct: a poured joint over every pier, a steel one with a rubber seal where the deck meets land (piers: village_bridge.py)
  float pier = floor( ( s - 3755.0 ) / 20.0 + 0.5 );
  if ( bridge > 0.5 && pier > -0.5 && pier < 11.5 ) {
    float d = s - 3755.0 - 20.0 * pier, steel = step( 5.4, abs( pier - 5.5 ) );
    float plug = band( d + ( n3.x - 0.5 ) * 0.03, mix( 0.13, 0.20, steel ), as ) * 0.9, rail = steel * band( abs( d ) - 0.075, 0.035, as ), gap = steel * band( d, 0.04, as );
    c = mix( c, vec3( 0.030 ) * mix( 1.0, dot( a1, vec3( 0.333 ) ), 0.5 ), plug ); roadRough = mix( roadRough, 0.62, plug ); rough_ *= 1.0 - 0.6 * plug;
    c = mix( c, vec3( 0.21, 0.20, 0.19 ) * ( 0.75 + 0.5 * n3.y ), rail ); roadRough = mix( roadRough, 0.42, rail ); c = mix( c, vec3( 0.006 ), gap ); rough_ *= 1.0 - max( rail, gap );
  }
  if ( dirt > 0.03 && dist < 90.0 ) {
    float k = GROUND_SCALE[ 3 ]; vec3 g = textureGrad( tLayers, vec3( P.xz * k, 3.0 ), dx * k, dy * k ).rgb * 4.0, gr = textureGrad( tRelief, vec3( P.xz * k, 3.0 ), dx * k, dy * k ).rgb;
    float on = smoothstep( 0.55, 0.85, dirt * 0.95 + gr.z * 0.45 );
    c = mix( c, vec3( 0.20, 0.18, 0.145 ) * g, on ); slope = mix( slope, ( gr.xy * 2.0 - 1.0 ) * vec2( 1.0, -1.0 ), on ); roadRough = mix( roadRough, 0.95, on );
  }
  c = mix( c, vec3( 0.165, 0.150, 0.122 ), dirt * 0.45 );
  // under trees: needles and bits of leaf, blown together at the edges and between the wheel tracks
  float wood = texture2D( tCover, ( P.xz - uNearRect.xy ) * uNearRect.zw ).r;
  wood = max( wood, smoothstep( 0.92, 0.62, texture2D( tBake, ( P.xz - uBakeRect.xy ) * uBakeRect.zw ).g ) ) * ( 1.0 - bridge );
  if ( wood > 0.02 ) {
    float swept = smoothstep( 1.5, 0.05, edge + ( n2.y - 0.5 ) * 1.0 ) + 0.42 * smoothstep( 0.75, 0.1, abs( lat ) ) * n2.z + 0.18 * oil;
    float k = GROUND_SCALE[ 2 ]; vec3 g = textureGrad( tLayers, vec3( P.xz * k, 2.0 ), dx * k, dy * k ).rgb * 4.0; float h = textureGrad( tRelief, vec3( P.xz * k, 2.0 ), dx * k, dy * k ).b;
    float on = smoothstep( 0.70, 0.96, swept * wood * ( 0.55 + 0.45 * n1.z ) + h * 0.40 + ( n3.w - 0.5 ) * 0.25 );
    c = mix( c, vec3( 0.088, 0.066, 0.042 ) * g, on * 0.85 ); roadRough = mix( roadRough, 1.0, on ); c = mix( c, c * vec3( 0.86, 0.82, 0.72 ), wood * min( swept, 1.0 ) * 0.5 );
  }
  colour.rgb = c;
  roadN = normalize( vUp + vec3( slope.x, 0.0, slope.y ) * 0.85 * rough_ );
}
`;

const KERB_FRAG = /* glsl */`
varying vec3 vRoad; varying vec4 vInfo; varying vec3 vRight, vUp;                 // vRoad: metres outside the asphalt's edge (unrolled), along, side
uniform sampler2DArray tStreet, tStreetRelief;
vec3 roadN; float roadRough = 0.85;
void kerbSurface( vec3 P, vec3 eye, inout vec4 colour ) {
  float x = vRoad.x, s = vRoad.y, paved = vInfo.x; vec2 q = vec2( x, s ), dx = dFdx( q ), dy = dFdy( q );
  vec4 n1 = texture2D( tNoise, P.xz * 0.013 ), n2 = texture2D( tNoise, P.xz * 0.11 ), n3 = texture2D( tNoise, P.xz * 0.7 );
  vec3 c, r; vec2 u; vec3 N = normalize( vUp ), along = normalize( cross( N, vRight ) );
  float strip = step( 0.19, x );
  if ( x < 0.0 ) {                                                                // gutter: two rows of granite setts
    u = vec2( x, s ) / 1.92; c = textureGrad( tStreet, vec3( u, 1.0 ), dx / 1.92, dy / 1.92 ).rgb * 4.0; r = textureGrad( tStreetRelief, vec3( u, 1.0 ), dx / 1.92, dy / 1.92 ).rgb;
    c = mix( vec3( dot( c, vec3( 0.333 ) ) ), c, 0.6 ) * vec3( 0.215, 0.212, 0.205 ) * ( 0.85 + 0.3 * n1.x ); c *= 1.0 - 0.25 * smoothstep( -0.18, -0.02, x );
    // a gully every 27 m
    vec2 b = vec2( x + 0.165, s - ( floor( s / 27.0 ) + 0.5 ) * 27.0 ), w = clamp( ( vec2( 0.155, 0.25 ) - abs( b ) ) / max( fwidth( b ), vec2( 1e-3 ) ) + 0.5, 0.0, 1.0 );
    float slot = smoothstep( 0.35, 0.65, abs( fract( b.y / 0.062 ) - 0.5 ) * 2.0 ) * step( abs( b.x ), 0.125 ), grate = w.x * w.y;
    c = mix( c, vec3( 0.012 + 0.075 * mix( 1.0 - slot, 0.5, clamp( fwidth( s ) * 12.0, 0.0, 1.0 ) ) ), grate ); r = mix( r, vec3( 0.5 ), grate ); roadRough = mix( roadRough, 0.5, grate );
  } else if ( strip < 0.5 ) {                                                     // kerb stones, a metre each
    u = P.xz / 0.9; vec2 ux = dFdx( u ), uy = dFdy( u ); c = textureGrad( tStreet, vec3( u, 0.0 ), ux, uy ).rgb * 4.0; r = textureGrad( tStreetRelief, vec3( u, 0.0 ), ux, uy ).rgb;
    float joint = 1.0 - smoothstep( 0.004, 0.014 + fwidth( s ), abs( fract( s ) - 0.5 ) ), stone = fract( sin( floor( s + 0.5 ) * 12.9 ) * 437.5 );
    c = c * vec3( 0.34, 0.335, 0.32 ) * ( 0.8 + 0.3 * stone ) * ( 1.0 - 0.6 * joint ); c *= mix( 0.6, 1.0, smoothstep( 0.0, 0.05, x ) );
  } else {
    // pavement, or where no house is near a strip of trodden gravel with grass coming in from the side
    vec3 a = textureGrad( tStreet, vec3( q / 1.8, 2.0 ), dx / 1.8, dy / 1.8 ).rgb * 4.0, ar = textureGrad( tStreetRelief, vec3( q / 1.8, 2.0 ), dx / 1.8, dy / 1.8 ).rgb;
    a = mix( vec3( dot( a, vec3( 0.333 ) ) ), a, 0.25 ) * vec3( 0.245, 0.24, 0.225 ) * ( 0.82 + 0.36 * n2.x );
    vec2 px = dFdx( P.xz ), py = dFdy( P.xz );
    Ground g = groundAt( 3, P.xz, px, py ), t = groundAt( 1, P.xz, px, py );
    float grass = smoothstep( 0.35, 0.65, x / 1.25 + ( n2.y - 0.5 ) * 1.1 + ( t.height - 0.5 ) * 0.5 );
    vec3 b = mix( vec3( 0.235, 0.215, 0.18 ) * g.tone, vec3( 0.070, 0.095, 0.030 ) * t.tone * ( 0.7 + 0.6 * n1.y ), grass );
    float on = step( 0.5, paved + ( n3.x - 0.5 ) * 0.1 );
    c = mix( b, a, on ); r = mix( vec3( mix( g.slope, t.slope, grass ) * vec2( 0.5, -0.5 ) + 0.5, 0.5 ), ar, on );
    colour.a = clamp( ( 1.27 + ( n3.y - 0.5 ) * 0.16 * ( 1.0 - on ) - x ) / max( fwidth( x ), 0.01 ), 0.0, 1.0 );
  }
  // dirt where wall, stone and road meet
  c = mix( c, vec3( 0.12, 0.105, 0.08 ), 0.35 * smoothstep( 0.45, 0.75, n2.z ) );
  vec2 sl = r.xy * 2.0 - 1.0; colour.rgb = c;
  roadN = normalize( N + vRight * sl.x * 0.9 + along * sl.y * 0.9 );
}
`;

function material(U, { frag, call, key, lite, defines = {} }) {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, alphaToCoverage: !lite });
  m.defines = { ...m.defines, ...defines, ...(lite ? { GROUND_LITE: '' } : {}) };
  m.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, U, { uRoadWet: WET.uWet });
    sh.vertexShader = VERT + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvRoad = aRoad; vInfo = aInfo; vRight = aRight; vUp = normal;');
    sh.fragmentShader = 'uniform vec4 uRoadWet;\n' + GROUND_GLSL + frag + sh.fragmentShader
      .replace('#include <map_fragment>', `${call}( vCourse, cameraPosition, diffuseColor ); ${lite ? 'if ( diffuseColor.a < 0.5 ) discard;' : ''} diffuseColor.rgb *= 1.0 - 0.32 * uRoadWet.x;`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix( roadRough, 0.33, uRoadWet.x );')
      .replace('#include <normal_fragment_maps>', NORMALS)
      .replace('#include <aomap_fragment>', `
        reflectedLight.directDiffuse *= mix( texture2D( tBake, ( vCourse.xz - uBakeRect.xy ) * uBakeRect.zw ).b, 1.0, smoothstep( uLive * 0.72, uLive * 0.95, distance( vCourse, cameraPosition ) ) );`);
  };
  return courseLit(m, { key: `${key}${lite ? 1 : 0}` });
}

export async function buildRoad({ course, lite, U, aniso }) {
  const tag = lite ? '-s' : '', group = new THREE.Group(), n = course.n;
  const [tStreet, tStreetRelief, tWear, marks] = await Promise.all([strip(`street${tag}.webp`, { srgb: true, aniso }), strip(`street-relief${tag}.jpg`, { aniso }),
    picture('wear.webp', { aniso, repeat: true, scaled: lite ? { resizeWidth: 256, resizeHeight: 2048 } : undefined }), fetchBinary(BASE + 'marks.bin').then(b => new Uint8Array(b))]);
  const R = { ...U, tStreet: { value: tStreet }, tStreetRelief: { value: tStreetRelief }, tWear: { value: tWear }, uLap: { value: Math.round(n / 64) / n } };

  // asphalt: seven vertices across, crossfall and the shallow ruts of the wheels
  const cols = 9, N = (n + 1) * cols, pos = new Float32Array(N * 3), nor = new Float32Array(N * 3), right = new Float32Array(N * 3), road = new Float32Array(N * 3), info = new Float32Array(N * 4);
  const P = {}, A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3();
  for (let i = 0; i <= n; i++) {
    course.at(i, P);
    B.set(-P.tz, -P.bank, P.tx).normalize(); C.set(P.tx, P.grade, P.tz).normalize(); A.crossVectors(B, C).normalize(); if (A.y < 0) A.negate();
    const m = (i % n) * 4, bridge = P.zone === 1, village = P.zone === 3, wide = bridge ? 0.42 : village ? 0.12 : 0.36;
    for (let c = 0; c < cols; c++) {
      const f = [-1, -1, -0.71, -0.29, 0, 0.29, 0.71, 1, 1][c], out = c === 0 ? -wide : c === cols - 1 ? wide : 0, lat = f * P.half + out, k = i * cols + c;
      const y = P.y - P.bank * lat + (out && !bridge ? (village ? -0.004 : -0.035) : 0) + 0.002;
      pos.set([P.x - P.tz * lat, y, P.z + P.tx * lat], k * 3); nor.set([A.x, A.y, A.z], k * 3); right.set([B.x, B.y, B.z], k * 3);
      road.set([lat, i, P.half], k * 3); info.set([marks[m + 2] / 255, village ? 0 : bridge ? 2 : 1, village ? 1 : 0, marks[m + 3] / 255], k * 4);
    }
  }
  const all = [0, 1, 2, 3, 4, 5, 6, 7, 8];
  const asphalt = new Ribbon({ n, cols, near: lite ? 45 : 90, mid: lite ? 160 : 320, steps: [[1, all], [2, [0, 1, 4, 7, 8]], [4, [0, 4, 8]]],
    attributes: [['position', pos, 3], ['normal', nor, 3], ['aRight', right, 3], ['aRoad', road, 3], ['aInfo', info, 4]],
    material: material(R, { frag: ROAD_FRAG, call: 'roadSurface', key: 'road', lite, defines: { ROAD_LENGTH: n.toFixed(1) } }) });
  asphalt.mesh.name = 'road'; group.add(asphalt.mesh);

  // village: gutter, kerb and pavement on both sides. Offsets from the asphalt's edge and heights above the road.
  const from = course.sections.find(s => s.zone === 3).from, to = course.sections.findLast(s => s.zone === 3).to;
  const X = [-0.33, -0.16, 0, 0.012, 0.15, 0.20, 1.24, 1.30], Y = [0.006, -0.006, 0.002, 0.036, 0.040, 0.041, 0.045, -0.09], kc = X.length, ribbons = [asphalt];
  for (const side of [-1, 1]) {
    const m = (n + 1) * kc, p = new Float32Array(m * 3), no = new Float32Array(m * 3), ri = new Float32Array(m * 3), ro = new Float32Array(m * 3), inf = new Float32Array(m * 4);
    for (let i = from; i <= to; i++) {
      course.at(i, P);
      const end = Math.min(1, Math.min(i - from, to - i) / 3);                       // kerbs sink into the ground at both ends
      for (let k = 0; k < kc; k++) {
        const c = side > 0 ? k : kc - 1 - k, lat = side * (P.half + X[c]), o = i * kc + k;
        p.set([P.x - P.tz * lat, P.y - P.bank * lat + Y[c] * (c > 2 && c < 7 ? end : 1) - (1 - end) * 0.03, P.z + P.tx * lat], o * 3);
        B.set(-P.tz, -P.bank, P.tx).normalize(); C.set(P.tx, P.grade, P.tz).normalize(); A.crossVectors(B, C).normalize(); if (A.y < 0) A.negate();
        ri.set([B.x * side, B.y * side, B.z * side], o * 3); ro.set([X[c], i, side], o * 3); inf.set([marks[(i % n) * 4 + (side < 0 ? 0 : 1)] / 255, 0, 0, 0], o * 4);
        const face = c === 2 ? 0.85 : c === 3 ? 0.5 : c === 7 ? -0.6 : 0; A.addScaledVector(B, -face * side).normalize(); no.set([A.x, A.y, A.z], o * 3);
      }
    }
    const list = [...Array(kc).keys()], few = side > 0 ? [0, 2, 4, 6, 7] : [0, 1, 3, 5, 7];
    const r = new Ribbon({ n, cols: kc, near: lite ? 35 : 70, mid: lite ? 140 : 260, from, to, steps: [[1, list], [2, few]],
      attributes: [['position', p, 3], ['normal', no, 3], ['aRight', ri, 3], ['aRoad', ro, 3], ['aInfo', inf, 4]],
      material: ribbons[1]?.mesh.material || material(R, { frag: KERB_FRAG, call: 'kerbSurface', key: 'kerb', lite }) });
    r.mesh.name = 'kerb'; group.add(r.mesh); ribbons.push(r);
  }
  const frustum = new THREE.Frustum(), vp = new THREE.Matrix4();
  return {
    group,
    update({ camera, inside }) {
      // The mirrors also need the road behind us. For a single view, keep a
      // small margin around the unjittered lens for temporal sampling.
      if (!inside) {
        vp.copy(camera.projectionMatrix); vp.elements[0] *= 0.98; vp.elements[5] *= 0.98;
        frustum.setFromProjectionMatrix(vp.multiply(camera.matrixWorldInverse));
      }
      for (const r of ribbons) r.update(camera.position, inside ? null : frustum);
    },
    dispose() { for (const r of ribbons) { r.geo.dispose(); r.mesh.material.dispose(); } for (const t of [tStreet, tStreetRelief, tWear]) t.dispose(); },
  };
}
