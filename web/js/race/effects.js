// What the cars leave behind: tyre smoke, dust, bits of grass and gravel, whirled-up leaves, sparks, skid marks,
// and the soft shadow under every car. All of it is four meshes with fixed buffers; nothing is
// allocated while driving. Particles are moved here and lit in their shaders by the course's sun and sky.
import * as THREE from 'three';
import { LIGHT, COURSE_GLSL } from './light.js';
import { calm } from './options.js';

const V3 = THREE.Vector3, clamp = (v, a, b) => v < a ? a : v > b ? b : v, FOREST = 2;
const SHUTTER = 1 / 500;                                                // seconds the picture is exposed: some blur, but the road stays readable
let seed = 20250;
const rnd = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296, about = a => (rnd() * 2 - 1) * a;

const DARKEN = { transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.ZeroFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 };
const OVER = { ...DARKEN, blendSrc: THREE.OneFactor, polygonOffset: false };

// --- skid marks ---------------------------------------------------------------------------------------
// A ring of quads on the road. Each wheel lays one whenever it has moved 25 cm; the oldest fade out.
class Marks {
  constructor(max) {
    this.max = max; this.next = 0; this.used = 0; this.wheels = [];
    const g = new THREE.BufferGeometry(), idx = new Uint16Array(max * 6);
    for (let i = 0; i < max; i++) idx.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4 + 1, i * 4 + 3, i * 4 + 2], i * 6);
    this.pos = new THREE.BufferAttribute(new Float32Array(max * 12), 3).setUsage(THREE.DynamicDrawUsage);
    this.data = new THREE.BufferAttribute(new Float32Array(max * 12), 3).setUsage(THREE.DynamicDrawUsage);      // side, strength, number
    g.setAttribute('position', this.pos); g.setAttribute('data', this.data); g.setIndex(new THREE.BufferAttribute(idx, 1)); g.setDrawRange(0, 0);
    this.uniforms = { uHead: { value: 0 }, uMax: { value: max } };
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({ ...DARKEN, side: THREE.DoubleSide, uniforms: this.uniforms,
      vertexShader: /* glsl */`attribute vec3 data; varying vec3 vData; varying vec3 vP; uniform float uHead, uMax;
        void main() { vData = data; vData.y *= 1.0 - smoothstep( uMax * 0.75, uMax, uHead - data.z ); vP = position;
          gl_Position = projectionMatrix * viewMatrix * vec4( position, 1.0 ); }`,
      fragmentShader: /* glsl */`varying vec3 vData; varying vec3 vP;
        float hash( vec2 p ) { return fract( sin( dot( p, vec2( 12.9898, 78.233 ) ) ) * 43758.5453 ); }
        void main() {
          // the tread's ribs, denser at the shoulders, broken up by the grain of the asphalt
          float x = abs( vData.x ), rib = 0.49 + 0.51 * smoothstep( 0.2, 0.5, abs( fract( vData.x * 2.5 ) - 0.5 ) * 2.0 );
          float a = ( 1.0 - smoothstep( 0.83, 1.0, x ) ) * ( 0.62 + 0.38 * smoothstep( 0.35, 0.85, x ) ) * mix( rib, 1.0, smoothstep( 0.002, 0.02, fwidth( vData.x ) * 0.02 ) );
          a *= 0.78 + 0.22 * hash( floor( vP.xz * 160.0 ) );
          a *= vData.y;
          if ( a < 0.004 ) discard;
          gl_FragColor = vec4( 0.0, 0.0, 0.0, a );
        }` }));
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 1; this.mesh.visible = false; this.mesh.name = 'SkidMarks';
  }

  // wheel number k stands at w and leaves a mark this strong (0: lifts off)
  lay(k, w, vx, vz, half, strength) {
    const q = this.wheels[k] ||= { on: false, x: 0, z: 0, l: new V3(), r: new V3(), a: 0, v: 0 };
    if (strength < 0.02) { q.on = false; return; }
    const dx = w.x - q.x, dz = w.z - q.z, d = Math.hypot(dx, dz);
    if (q.on && d < 0.25) return;
    const jump = !q.on || d > 3, l = jump ? Math.hypot(vx, vz) : d;
    if (l < 1e-3) return;
    const nx = -(jump ? vz : dz) / l * half, nz = (jump ? vx : dx) / l * half, y = w.y + 0.017;
    if (!jump) {
      const i = this.next % this.max, P = this.pos.array, D = this.data.array, n = this.next++;
      P[i * 12] = q.l.x; P[i * 12 + 1] = q.l.y; P[i * 12 + 2] = q.l.z; P[i * 12 + 3] = q.r.x; P[i * 12 + 4] = q.r.y; P[i * 12 + 5] = q.r.z;
      P[i * 12 + 6] = w.x - nx; P[i * 12 + 7] = y; P[i * 12 + 8] = w.z - nz; P[i * 12 + 9] = w.x + nx; P[i * 12 + 10] = y; P[i * 12 + 11] = w.z + nz;
      for (let c = 0; c < 4; c++) { D[i * 12 + c * 3] = c & 1 ? 1 : -1; D[i * 12 + c * 3 + 1] = c < 2 ? q.a : strength; D[i * 12 + c * 3 + 2] = n; }
      this.pos.addUpdateRange(i * 12, 12); this.data.addUpdateRange(i * 12, 12); this.pos.needsUpdate = this.data.needsUpdate = true;
      this.used = Math.min(this.max, this.used + 1); this.mesh.geometry.setDrawRange(0, this.used * 6); this.mesh.visible = true; this.uniforms.uHead.value = n;
    }
    q.on = true; q.x = w.x; q.z = w.z; q.l.set(w.x - nx, y, w.z - nz); q.r.set(w.x + nx, y, w.z + nz); q.a = jump ? 0 : strength;
  }
  clear() { this.next = this.used = 0; this.mesh.visible = false; for (const q of this.wheels) if (q) q.on = false; }
}

// --- particles -------------------------------------------------------------------------------------------
class Cloud {
  constructor(max, layout, geometry, material) {
    this.max = max; this.n = 0; this.live = new Float32Array(max * 13);     // x y z, vx vy vz, age, life, ground, drag, fall, density, growth
    const g = new THREE.InstancedBufferGeometry(); g.index = geometry.index; Object.assign(g.attributes, geometry.attributes);
    this.attr = {};
    for (const [k, size] of Object.entries(layout)) g.setAttribute(k, this.attr[k] = new THREE.InstancedBufferAttribute(new Float32Array(max * size), size).setUsage(THREE.DynamicDrawUsage));
    g.instanceCount = 0;
    this.mesh = new THREE.Mesh(g, material); this.mesh.frustumCulled = false; this.mesh.visible = false;
  }
  // index of a new particle; when all are in use, one in the middle of its life makes room
  add(x, y, z, vx, vy, vz, life, ground, drag, fall) {
    const i = this.n < this.max ? this.n++ : Math.floor(rnd() * this.max), L = this.live, o = i * 13;
    L[o] = x; L[o + 1] = y; L[o + 2] = z; L[o + 3] = vx; L[o + 4] = vy; L[o + 5] = vz; L[o + 6] = 0; L[o + 7] = life; L[o + 8] = ground; L[o + 9] = drag; L[o + 10] = fall;
    return i;
  }
  drop(i) {
    const j = --this.n; if (i === j) return;
    this.live.copyWithin(i * 13, j * 13, j * 13 + 13);
    for (const k in this.attr) { const a = this.attr[k], s = a.itemSize; a.array.copyWithin(i * s, j * s, j * s + s); }
  }
  end() {
    this.mesh.geometry.instanceCount = this.n; this.mesh.visible = this.n > 0;
    if (this.n) for (const k in this.attr) { const a = this.attr[k]; a.addUpdateRange(0, this.n * a.itemSize); a.needsUpdate = true; }
  }
}

const quad = () => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0]), 3)); g.setIndex([0, 1, 2, 1, 3, 2]); return g; };
const LIT = /* glsl */`${COURSE_GLSL}
uniform vec3 uSunCol, uSkyCol;
vec2 lightAt( vec3 p ) { return courseBake( p ); }
`;

// billows: soft balls of fine dust, thick where they start, thin and wide later
function puffMaterial(light) {
  return new THREE.ShaderMaterial({ ...OVER, uniforms: { ...LIGHT, ...light, tPuff: { value: puffTexture() } },
    vertexShader: /* glsl */`attribute vec4 at, hue, form; varying vec2 vUv, vSprite; varying vec4 vHue; varying vec3 vPos; varying float vGround; varying vec2 vVis; ${LIT}
      void main() {
        vec3 right = vec3( viewMatrix[ 0 ][ 0 ], viewMatrix[ 1 ][ 0 ], viewMatrix[ 2 ][ 0 ] ), up = vec3( viewMatrix[ 0 ][ 1 ], viewMatrix[ 1 ][ 1 ], viewMatrix[ 2 ][ 1 ] );
        float c = cos( form.x ), s = sin( form.x );
        vec3 p = at.xyz + ( right * position.x + up * position.y ) * at.w;
        vUv = position.xy; vSprite = ( mat2( c, s, - s, c ) * position.xy * 0.5 + 0.5 ) * 0.5 + vec2( mod( form.y, 2.0 ), floor( form.y / 2.0 ) ) * 0.5;
        vHue = hue; vGround = form.z; vPos = p; vVis = lightAt( at.xyz );
        gl_Position = projectionMatrix * viewMatrix * vec4( p, 1.0 );
        // drawn where it is, but as if it hung a little closer: what stands inside it does not cut it with a hard edge
        vec4 front = projectionMatrix * viewMatrix * vec4( p + normalize( cameraPosition - p ) * min( at.w, distance( cameraPosition, p ) * 0.4 ), 1.0 );
        gl_Position.z = front.z / front.w * gl_Position.w;
      }`,
    fragmentShader: /* glsl */`varying vec2 vUv, vSprite; varying vec4 vHue; varying vec3 vPos; varying float vGround; varying vec2 vVis; uniform sampler2D tPuff; ${LIT}
      void main() {
        // turned, a sprite's corners reach into its neighbours in the picture
        if ( dot( vUv, vUv ) > 0.98 ) discard;
        vec4 t = texture2D( tPuff, vSprite );
        // no hard edge where the picture meets the road, nor in front of the lens
        float a = t.a * vHue.a * smoothstep( 0.0, 0.32, vPos.y - vGround + 0.05 ) * smoothstep( 0.4, 2.2, distance( vPos, cameraPosition ) );
        if ( a < 0.003 ) discard;
        vec3 v = normalize( vPos - cameraPosition ), right = vec3( viewMatrix[ 0 ][ 0 ], viewMatrix[ 1 ][ 0 ], viewMatrix[ 2 ][ 0 ] ), up = vec3( viewMatrix[ 0 ][ 1 ], viewMatrix[ 1 ][ 1 ], viewMatrix[ 2 ][ 1 ] );
        float r = min( 1.0, dot( vUv, vUv ) );
        vec3 n = normalize( right * vUv.x + up * vUv.y - v * sqrt( 1.0 - r ) );
        // light goes in and is scattered about: soft on the shaded side, bright when seen against the sun
        float s = dot( v, uSunDir ), glow = 0.55 + 1.9 * pow( max( s, 0.0 ), 5.0 ) * ( 1.0 - 0.6 * t.a ), body = 0.42 + 0.58 * clamp( dot( n, uSunDir ) * 0.7 + 0.45, 0.0, 1.0 );
        vec3 light = uSunCol * vVis.x * body * glow + uSkyCol * vVis.y * ( 0.75 + 0.35 * n.y );
        vec3 c = courseHaze( vHue.rgb * light * mix( 0.80, 1.12, t.r ), cameraPosition, vPos );
        gl_FragColor = vec4( c * a, a );
      }` });
}
// four different billows: r = lumps, a = density
function puffTexture() {
  const N = 128, S = N * 2, c = document.createElement('canvas'); c.width = c.height = S;
  const g = c.getContext('2d'), img = g.createImageData(S, S), W = 16;
  const lat = Float32Array.from({ length: W * W * 4 }, rnd), noise = (x, y, k) => { const i = Math.floor(x), j = Math.floor(y); let u = x - i, v = y - j; u = u * u * (3 - 2 * u); v = v * v * (3 - 2 * v);
    const at = (a, b) => lat[k * W * W + ((b % W + W) % W) * W + ((a % W + W) % W)]; return (at(i, j) * (1 - u) + at(i + 1, j) * u) * (1 - v) + (at(i, j + 1) * (1 - u) + at(i + 1, j + 1) * u) * v; };
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const k = (x >= N ? 1 : 0) + (y >= N ? 2 : 0), u = (x % N + 0.5) / N * 2 - 1, v = (y % N + 0.5) / N * 2 - 1;
    let f = 0, amp = 0.5, q = 2.2; for (let o = 0; o < 5; o++) { f += amp * noise(u * q + 5 + k, v * q + 9, (k + o) % 4); amp *= 0.52; q *= 2.05; }
    const r = Math.hypot(u, v), d = clamp((1 - r * (1.02 + 0.30 * (f - 0.5) * 2)) * 1.7, 0, 1), a = d * d * (3 - 2 * d) * clamp((f - 0.22) * 2.3, 0, 1), o = (y * S + x) * 4;
    img.data[o] = img.data[o + 1] = img.data[o + 2] = 255 * clamp((f - 0.25) * 1.9, 0, 1); img.data[o + 3] = 255 * (r > 0.98 ? 0 : a);
  }
  const t = new THREE.DataTexture(img.data, S, S); t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.needsUpdate = true;
  return t;
}

// bits: blades of grass, gravel, leaves (tumbling cards) and sparks (streaks along their flight)
function bitMaterial(light) {
  return new THREE.ShaderMaterial({ ...OVER, side: THREE.DoubleSide, uniforms: { ...LIGHT, ...light },
    vertexShader: /* glsl */`attribute vec4 at, hue, form, way; varying vec2 vUv; varying vec4 vHue; varying float vKind; varying vec3 vLight; varying vec3 vPos; ${LIT}
      vec3 turn( vec3 v, vec3 k, float a ) { return v * cos( a ) + cross( k, v ) * sin( a ) + k * dot( k, v ) * ( 1.0 - cos( a ) ); }
      void main() {
        vUv = position.xy; vHue = hue; vKind = form.x; vec3 p;
        if ( form.x > 2.5 ) {                                    // spark
          vec3 d = normalize( way.xyz + 1e-4 ), s = normalize( cross( d, cameraPosition - at.xyz ) );
          p = at.xyz + d * position.y * at.w * ( 1.0 + length( way.xyz ) * 0.8 ) + s * position.x * at.w * 0.72;
          vLight = vec3( 1.0 );
        } else {
          vec3 k = normalize( vec3( sin( form.z * 7.0 ), 0.35 + sin( form.z * 11.0 ) * 0.4, cos( form.z * 7.0 ) ) );
          vec2 size = form.x < 0.5 ? vec2( 0.16, 1.0 ) : form.x < 1.5 ? vec2( 0.62, 0.5 ) : vec2( 0.62, 1.0 );
          vec3 x = turn( vec3( 1.0, 0.0, 0.0 ), k, form.y ), y = turn( vec3( 0.0, 0.0, 1.0 ), k, form.y ), n = cross( x, y );
          p = at.xyz + ( x * position.x * size.x + y * position.y * size.y + n * ( position.y * position.y - 0.4 ) * 0.22 ) * at.w;
          vec2 vis = lightAt( at.xyz ); vec3 e = normalize( cameraPosition - at.xyz );
          float l = dot( n, uSunDir ) * sign( dot( n, e ) );
          // thin leaves let light through
          vLight = uSunCol * vis.x * ( max( l, 0.0 ) + ( form.x < 1.5 && form.x > 0.5 ? 0.0 : 0.45 * max( - l, 0.0 ) ) ) + uSkyCol * vis.y * 0.9;
        }
        vPos = p; gl_Position = projectionMatrix * viewMatrix * vec4( p, 1.0 );
      }`,
    fragmentShader: /* glsl */`varying vec2 vUv; varying vec4 vHue; varying float vKind; varying vec3 vLight; varying vec3 vPos; ${LIT}
      void main() {
        float a = vHue.a; vec3 c = vHue.rgb * vLight;
        if ( vKind > 2.5 ) {
          float head = smoothstep( -1.0, 0.66, vUv.y ) * ( 1.0 - smoothstep( 0.76, 1.0, vUv.y ) );
          float x = abs( vUv.x );
          float core = 1.0 - smoothstep( 0.0, 0.18 + 0.22 * head, x );
          float glow = 0.15 * ( 1.0 - smoothstep( 0.0, 1.0, x ) );
          c.gb *= vec2( 0.17, 0.02 ) + vHue.a;
          gl_FragColor = vec4( c * head * ( core + glow ) * vHue.a, 0.0 ); return;
        }
        float w = fwidth( vUv.y ) + 0.02, d;
        if ( vKind < 0.5 ) d = ( 1.0 - vUv.y ) * 0.5 - abs( vUv.x ) + 0.15;                        // blade, pointed
        else if ( vKind < 1.5 ) d = 0.92 - length( vUv ) - 0.12 * sin( atan( vUv.y, vUv.x ) * 3.0 + 1.0 );
        else {                                                                                     // beech leaf with its midrib
          float e = sqrt( max( 0.0, 1.0 - vUv.y * vUv.y ) ) * ( 0.88 - 0.22 * vUv.y );
          d = e - abs( vUv.x ); c *= 0.82 + 0.18 * smoothstep( 0.02, 0.10, abs( vUv.x ) ) - 0.10 * step( 0.8, fract( abs( vUv.x ) * 1.2 - vUv.y * 4.0 ) );
        }
        a *= smoothstep( 0.0, w * 2.0, d );
        if ( a < 0.01 ) discard;
        gl_FragColor = vec4( courseHaze( c, cameraPosition, vPos ) * a, a );
      }` });
}

// --- shadow under the car ------------------------------------------------------------------------------
// The sky's light under a car: hardly any in the middle, none where a tyre stands.
function under(max) {
  const X = 2.65, Z = 1.35, W = 160, H = 96, d = new Uint8Array(W * H * 4), bump = (v, a, b) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const x = ((i + 0.5) / W * 2 - 1) * X, z = ((j + 0.5) / H * 2 - 1) * Z;
    const qx = Math.abs(x) - 1.86, qz = Math.abs(z) - 0.78, out = Math.hypot(Math.max(qx, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qz), 0);
    let light = 0.10 + 0.90 * bump(out, -0.34, 0.46);
    for (const [wx, w] of [[1.243, 0.10], [-1.191, 0.12]]) {      // tyres: a dark line under the tread, wider towards the inside
      const t = Math.hypot(Math.max(Math.abs(x - wx) - 0.07, 0) * 1.1, Math.max(Math.abs(Math.abs(z) - 0.785) - w * 0.9, 0) * 1.3);
      light *= 0.30 + 0.70 * bump(t, 0.0, 0.26);
    }
    d.set([0, 0, 0, 255 * (1 - light)], (j * W + i) * 4);
  }
  const t = new THREE.DataTexture(d, W, H); t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true;
  const g = new THREE.PlaneGeometry(X * 2, Z * 2).rotateX(-Math.PI / 2);
  const m = new THREE.InstancedMesh(g, new THREE.ShaderMaterial({ ...DARKEN, polygonOffsetFactor: -3, polygonOffsetUnits: -8, uniforms: { tUnder: { value: t } },
    vertexShader: 'varying vec2 vUv; varying float vA; void main() { vUv = uv; vA = instanceColor.x; gl_Position = projectionMatrix * viewMatrix * instanceMatrix * vec4( position, 1.0 ); }',
    fragmentShader: 'varying vec2 vUv; varying float vA; uniform sampler2D tUnder; void main() { gl_FragColor = vec4( 0.0, 0.0, 0.0, texture2D( tUnder, vUv ).a * vA ); }' }), max);
  m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(max * 3), 3).setUsage(THREE.DynamicDrawUsage); m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  m.count = 0; m.frustumCulled = false; m.renderOrder = 1; m.name = 'UnderCar';
  return m;
}

// Where the shadow lies: on the road between the four wheels. The car itself leans, and one side of a sheet
// fixed to it would sink into the road.
const M = new THREE.Matrix4(), X = new V3(), Y = new V3(), Z = new V3();
function footing([fl, fr, rl, rr]) {
  X.set(fl.x + fr.x - rl.x - rr.x, fl.y + fr.y - rl.y - rr.y, fl.z + fr.z - rl.z - rr.z).normalize();
  Z.set(fr.x + rr.x - fl.x - rl.x, fr.y + rr.y - fl.y - rl.y, fr.z + rr.z - fl.z - rl.z).normalize();
  Y.crossVectors(Z, X).normalize();
  M.makeBasis(X, Y, Z);
  return M.setPosition((rl.x + rr.x) / 2 + X.x * 1.191 + Y.x * 0.02, (rl.y + rr.y) / 2 + X.y * 1.191 + Y.y * 0.02, (rl.z + rr.z) / 2 + X.z * 1.191 + Y.z * 0.02);
}
const COLORS = { smoke: [0.62, 0.62, 0.64], gravel: [0.44, 0.38, 0.30], meadow: [0.30, 0.25, 0.17], scrape: [0.40, 0.39, 0.37] };
const LEAVES = [[0.23, 0.10, 0.035], [0.30, 0.15, 0.05], [0.16, 0.075, 0.03], [0.26, 0.17, 0.05], [0.10, 0.14, 0.03]];
const ROLL = [0.19, 0.19, 0.235, 0.235].map(w => w * 0.46);            // half width of the treads

export class Effects {
  constructor({ lite, env, course, pipeline, state }) {
    this.state = state; this.course = course; this.lite = lite; this.pipeline = pipeline;
    this.group = new THREE.Group(); this.group.name = 'Effects';
    // sun and sky as they fall on the course
    const light = this.light = { uSunCol: { value: new V3(1.4, 1.26, 1.05) }, uSkyCol: { value: new V3(0.34, 0.40, 0.55) } };
    this.env = env;
    this.marks = new Marks(lite ? 1800 : 4800);
    this.puffs = new Cloud(lite ? 70 : 170, { at: 4, hue: 4, form: 4 }, quad(), puffMaterial(light)); this.puffs.mesh.renderOrder = 8; this.puffs.mesh.name = 'Puffs';
    this.bits = new Cloud(lite ? 420 : 960, { at: 4, hue: 4, form: 4, way: 4 }, quad(), bitMaterial(light)); this.bits.mesh.renderOrder = 7; this.bits.mesh.name = 'Bits';
    this.under = under(8);
    this.group.add(this.marks.mesh, this.under, this.puffs.mesh, this.bits.mesh);
    this.told = []; this.due = new Float32Array(8 * 10); this.at = {}; this.wind = new V3(0.9, 0, -0.5);
  }

  // Tell post.js where the cars are: what is on them moves with them, not with the road. From the seat the
  // player's car is the show car, which has springs of its own.
  tell(game, view, states) {
    const list = this.pipeline?.riders; if (!list) return;
    this.pipeline.motion = calm.matches || view.paused ? 0 : SHUTTER;
    list.length = 0;
    for (let c = 0; c < game.cars.length && c < 6; c++) {
      const s = states.get(game.cars[c]); if (!s) break;
      const t = this.told[c] ||= { matrix: null, floor: new THREE.Vector4() };
      footing(game.cars[c].wheels); const p = M.elements;
      // beside the road the ground is uneven, and grass stands in under the car
      const rough = 0.25 * Math.min(1, game.cars[c].offroad * 2);
      t.matrix = !c && view.inside ? null : s.matrix; t.floor.set(Y.x, Y.y, Y.z, 0.02 - rough - Y.x * p[12] - Y.y * p[13] - Y.z * p[14]);
      list.push(t);
    }
  }

  clear() { if (this.pipeline) { this.pipeline.riders.length = 0; this.pipeline.motion = 0; } this.due.fill(0); this.marks.clear(); this.puffs.n = this.bits.n = 0; this.puffs.end(); this.bits.end(); this.under.count = 0; }

  puff(x, y, z, vx, vy, vz, size, grow, alpha, life, color, ground) {
    const C = this.puffs, i = C.add(x, y, z, vx, vy, vz, life * (0.75 + rnd() * 0.5), ground, 1.9, -0.25), k = 0.9 + rnd() * 0.2, H = C.attr.hue.array, F = C.attr.form.array;
    H[i * 4] = color[0] * k; H[i * 4 + 1] = color[1] * k; H[i * 4 + 2] = color[2] * k; F[i * 4] = rnd() * 6.283; F[i * 4 + 1] = Math.floor(rnd() * 4); F[i * 4 + 2] = ground; F[i * 4 + 3] = size;
    C.live[i * 13 + 11] = alpha; C.live[i * 13 + 12] = grow;
  }
  // kind 0 grass, 1 gravel, 2 leaf, 3 spark
  bit(kind, x, y, z, vx, vy, vz, size, life, r, g, b, ground) {
    const C = this.bits, i = C.add(x, y, z, vx, vy, vz, life * (0.7 + rnd() * 0.6), ground, [2.2, 0.25, 2.6, 0.5][kind], [9.8, 9.8, 5.0, 9.8][kind]), H = C.attr.hue.array, F = C.attr.form.array;
    H[i * 4] = r; H[i * 4 + 1] = g; H[i * 4 + 2] = b; F[i * 4] = kind; F[i * 4 + 1] = rnd() * 6.283; F[i * 4 + 2] = rnd() * 10; F[i * 4 + 3] = [9, 14, 6, 0][kind] * (0.6 + rnd());
    C.attr.at.array[i * 4 + 3] = size;
  }
  // how many to emit now at `rate` per second; k numbers the sources
  many(k, rate, dt, max = 6) { this.due[k] += rate * dt; const n = Math.floor(this.due[k]); this.due[k] -= n; return Math.min(n, max); }

  // Rebuild just the recent trails on a seek, including the sparks when
  // stopped on a collision. Do not send the old events to the audio graph.
  restore(tape, view) {
    const saved = seed;
    let i = tape.index;
    while (i > 0 && tape.time - tape.at(i - 1).time < 1.5 && !tape.at(i).events.some(e => e.type === 'reset')) i--;
    for (; i <= tape.index; i++) {
      const frame = tape.at(i);
      seed = Math.round(frame.time * 10000);
      this.update(frame, view, i ? frame.time - tape.at(i - 1).time : 1 / 30);
    }
    seed = saved;
  }

  update(game, view, dt, states) {
    const cam = view.camera.position, few = this.lite ? 0.5 : 1, S = this.env.sun;
    if (S) this.light.uSunCol.value.set(S.color.r, S.color.g, S.color.b).multiplyScalar(S.intensity / Math.PI);
    if (states) this.tell(game, view, states);
    let shades = 0;
    if (dt > 0) dt = Math.min(dt, 0.05);
    for (let c = 0; c < game.cars.length && c < 8; c++) {
      const car = game.cars[c], q = car.pose, d = Math.hypot(q.x - cam.x, q.z - cam.z);
      if (d > 140) { for (let k = 0; k < 4; k++) this.marks.lay(c * 4 + k, car.wheels[0], 0, 0, 0, 0); continue; }
      // shadow under the car: fades when it takes off
      if (d < 90) {
        let up = 0; for (const w of car.wheels) up += w.air ? 0.25 : 0;
        footing(car.wheels).toArray(this.under.instanceMatrix.array, shades * 16); this.under.instanceColor.array[shades++ * 3] = 0.92 * (1 - up * 0.8);
      }
      if (dt <= 0) continue;
      const v = Math.hypot(car.vx, car.vz), near = clamp(1.4 - d / 90, 0, 1) * few, dirX = v > 1 ? car.vx / v : Math.cos(q.yaw), dirZ = v > 1 ? car.vz / v : -Math.sin(q.yaw);
      const zone = this.course.at(car.s, this.at).zone;
      for (let k = 0; k < 4; k++) {
        const w = car.wheels[k], id = c * 10 + k;
        if (w.air) { this.marks.lay(c * 4 + k, w, 0, 0, 0, 0); continue; }
        const road = w.kind === 'road' || w.paved, wet = this.state?.rain || 0;
        // ABS caps longitudinal slip at 0.45. Scuff the road well before
        // smoke starts, varying the deposit with load on each contact patch.
        const rubber = road && !wet ? clamp((w.slip - 0.14) / 0.58, 0, 1) * clamp(w.load / 2600, 0, 1) * clamp(v / 5, 0, 1) : 0;
        const heat = clamp((rubber - 0.42) / 0.58, 0, 1);
        this.marks.lay(c * 4 + k, w, car.vx, car.vz, ROLL[k], road ? rubber * 0.88 : v > 2 ? (w.kind === 'verge' ? 0.16 : 0.26) : 0);
        if (rubber > 0.4) for (let n = this.many(id + 4, 17 * rubber * near, dt); n > 0; n--)
          this.bit(1, w.x, w.y + 0.045, w.z, about(1) - dirX, 0.5 + rnd() * 1.2, about(1) - dirZ, 0.012 + rnd() * 0.019, 0.85, 0.024, 0.021, 0.019, w.y);
        if (heat > 0.12) for (let n = this.many(id, 34 * heat * near, dt); n > 0; n--)
          this.puff(w.x + about(0.12) - dirX * rnd() * v * dt, w.y + 0.10, w.z + about(0.12) - dirZ * rnd() * v * dt, car.vx * 0.22 + about(0.7), 0.35 + rnd() * 0.5, car.vz * 0.22 + about(0.7), 0.16, 1.0 + rnd() * 0.9, 0.42 * heat, 1.3 + heat, COLORS.smoke, w.y);
        else if (road && wet && v > 5) {
          const spray = Math.min(1, v / 24) * Math.min(1, wet);
          for (let n = this.many(id, 32 * near * spray, dt); n > 0; n--)
            this.puff(w.x, w.y + 0.08, w.z, car.vx * 0.24 + about(1), 0.6 + rnd() * 1.4, car.vz * 0.24 + about(1), 0.14, 1.4, 0.3 * spray, 0.8, COLORS.smoke, w.y);
        } else if (!road && v > 3) {
          const fast = clamp(v / 22, 0, 1), grass = w.kind === 'ground', rough = 0.62 + 0.53 * w.slip;
          for (let n = this.many(id, (grass ? 19 : 32) * fast * rough * near + (grass ? 0 : 5 * fast * near), dt); n > 0; n--)
            this.puff(w.x + about(0.15), w.y + 0.08, w.z + about(0.15), car.vx * 0.30 + about(0.8), 0.5 + rnd() * 1.1 * fast, car.vz * 0.30 + about(0.8), 0.18, 1.1 + rnd() * 1.6 * fast, (grass ? 0.22 : 0.34) * (0.4 + 0.6 * fast), 1.6 + rnd(), grass ? COLORS.meadow : COLORS.gravel, w.y);
          for (let n = this.many(id + 4, 64 * fast * rough * near, dt); n > 0; n--) {
            const up = 1.2 + rnd() * 3.4 * fast, back = 0.35 + rnd() * 0.4, stone = grass ? rnd() < 0.2 : rnd() < 0.8, t = 0.6 + rnd() * 0.6;
            if (stone) this.bit(1, w.x, w.y + 0.05, w.z, car.vx * back + about(1.6), up, car.vz * back + about(1.6), 0.016 + rnd() * 0.022, 1.1, 0.30 * t, 0.28 * t, 0.25 * t, w.y);
            else this.bit(0, w.x, w.y + 0.05, w.z, car.vx * back + about(1.4), up * 1.1, car.vz * back + about(1.4), 0.042 + rnd() * 0.069, 1.4, 0.10 * t, 0.20 * t, 0.035 * t, w.y);
          }
        }
      }
      // leaf litter lies along the edges of the forest road; the car's wake lifts it
      if (zone === FOREST && v > 9) {
        const pull = clamp((v - 9) / 22, 0, 1), y = car.wheels[2].y;
        for (let n = this.many(c * 10 + 8, 40 * pull * near * (1 + Math.abs(car.lateral) * 0.35), dt); n > 0; n--) {
          const side = rnd() < 0.5 ? -1 : 1, off = 0.75 + rnd() * 0.75, a = 1.2 + rnd() * 1.6, L = LEAVES[Math.floor(rnd() * LEAVES.length)];
          this.bit(2, q.x - dirX * a - dirZ * off * side, y + 0.04 + rnd() * 0.1, q.z - dirZ * a + dirX * off * side, car.vx * (0.22 + rnd() * 0.25) - dirZ * side * (0.4 + rnd() * 1.6), 1.0 + rnd() * 2.6 * pull, car.vz * (0.22 + rnd() * 0.25) + dirX * side * (0.4 + rnd() * 1.6),
            0.026 + rnd() * 0.028, 2.6, L[0], L[1], L[2], y);
        }
      }
      // Hot metal streams back along the barrier. A hard blow throws a
      // wider fan than a scrape. Soft props shed fragments instead.
      const hard = car.impact > 0.075 ? car.impact : 0, hit = hard ? car.hit : car.scrapePoint;
      const rub = (car.scrape || 0) * clamp(v / 9, 0, 1);
      if (hit && (hard || rub > 0.075)) {
        const material = hard ? hit.material : car.scrapeMaterial;
        const metal = material === 'metal' || material === 'car', straw = material === 'straw';
        const scale = (metal ? 1 : material === 'stone' ? 0.23 : 0) * (this.lite ? 0.74 : 1);
        const n = Math.round((hard * 146 + this.many(c * 10 + 9, rub * 520, dt, 28)) * scale);
        const floor = Math.min(q.y, hit.y - 0.08);
        for (let i = 0; i < n; i++) {
          const trail = rnd() * v * 0.44 - rnd() * 7, spread = 1.4 + hard * 5, h = rnd() * 3;
          this.bit(3, hit.x + about(0.09), hit.y + about(0.12), hit.z + about(0.09),
            dirX * trail + hit.nx * h + about(spread), rnd() * (3.3 + hard * 3) - 0.85,
            dirZ * trail + hit.nz * h + about(spread), 0.021 + rnd() * 0.032, 0.45 + rnd() * 0.43, 46, 11 + rnd() * 18, 2.6, floor);
        }
        if (hard && !metal) {
          const fiber = straw || material === 'wood' || material === 'hedge';
          const color = straw ? [0.85, 0.56, 0.13] : material === 'hedge' ? [0.12, 0.28, 0.04] : [0.32, 0.21, 0.11];
          for (let i = 0; i < (straw ? 96 : 34) * hard * few; i++) {
            const f = rnd() * 0.54, tone = 0.6 + rnd();
            this.bit(fiber ? 0 : 1, hit.x, hit.y, hit.z, car.vx * f + about(4), rnd() * 5, car.vz * f + about(4),
              (fiber ? 0.055 : 0.019) * (0.6 + rnd()), 1.6, color[0] * tone, color[1] * tone, color[2] * tone, floor);
          }
        }
        if (hard) for (let i = 0; i < 2 * few + hard * 6; i++)
          this.puff(hit.x, hit.y - 0.1, hit.z, car.vx * 0.2 + about(2), 0.4 + rnd(), car.vz * 0.2 + about(2),
            0.17, 0.7 + hard, metal ? 0.23 : 0.37, 1.2, metal ? COLORS.scrape : COLORS.gravel, floor);
      }
    }
    this.under.count = shades;
    if (shades) this.under.instanceMatrix.needsUpdate = this.under.instanceColor.needsUpdate = true;
    if (dt > 0) { this.movePuffs(dt); this.moveBits(dt); }
  }

  movePuffs(dt) {
    const C = this.puffs, L = C.live, A = C.attr.at.array, H = C.attr.hue.array, F = C.attr.form.array;
    for (let i = C.n - 1; i >= 0; i--) {
      const o = i * 13, t = L[o + 6] += dt / L[o + 7];
      if (t >= 1) { C.drop(i); continue; }
      const k = Math.exp(-L[o + 9] * dt);
      L[o + 3] = this.wind.x + (L[o + 3] - this.wind.x) * k; L[o + 5] = this.wind.z + (L[o + 5] - this.wind.z) * k; L[o + 4] = L[o + 4] * k - L[o + 10] * dt;
      L[o] += L[o + 3] * dt; L[o + 1] += L[o + 4] * dt; L[o + 2] += L[o + 5] * dt;
      A[i * 4] = L[o]; A[i * 4 + 1] = L[o + 1]; A[i * 4 + 2] = L[o + 2]; A[i * 4 + 3] = F[i * 4 + 3] + L[o + 12] * (1 - (1 - t) * (1 - t));
      H[i * 4 + 3] = L[o + 11] * Math.min(1, t * 14) * (1 - t) * (1 - t);
      F[i * 4] += dt * (F[i * 4 + 1] - 1.5) * 0.35 * (1 - t);
    }
    C.end();
  }

  moveBits(dt) {
    const C = this.bits, L = C.live, A = C.attr.at.array, H = C.attr.hue.array, F = C.attr.form.array, W = C.attr.way.array;
    for (let i = C.n - 1; i >= 0; i--) {
      const o = i * 13, t = L[o + 6] += dt / L[o + 7], kind = F[i * 4];
      if (t >= 1) { C.drop(i); continue; }
      const k = Math.exp(-L[o + 9] * dt);
      L[o + 3] *= k; L[o + 5] *= k; L[o + 4] = L[o + 4] * k - L[o + 10] * dt;
      if (kind === 2) { L[o + 3] += Math.sin(F[i * 4 + 1] * 1.3 + F[i * 4 + 2]) * 5 * dt; L[o + 5] += Math.cos(F[i * 4 + 1] * 1.1 + F[i * 4 + 2] * 2) * 5 * dt; }     // flutter
      L[o] += L[o + 3] * dt; L[o + 1] += L[o + 4] * dt; L[o + 2] += L[o + 5] * dt;
      if (L[o + 1] < L[o + 8] + 0.012) {                       // gravel and sparks bounce, grass and leaves stay
        L[o + 1] = L[o + 8] + 0.012;
        if (kind === 1 || kind === 3) { L[o + 4] = Math.abs(L[o + 4]) * 0.38; L[o + 3] *= 0.7; L[o + 5] *= 0.7; F[i * 4 + 3] *= 0.6; }
        else { L[o + 4] = 0; L[o + 3] *= 0.8; L[o + 5] *= 0.8; F[i * 4 + 3] = 0; }
      }
      A[i * 4] = L[o]; A[i * 4 + 1] = L[o + 1]; A[i * 4 + 2] = L[o + 2]; W[i * 4] = L[o + 3] * 0.35; W[i * 4 + 1] = L[o + 4] * 0.35; W[i * 4 + 2] = L[o + 5] * 0.35;
      F[i * 4 + 1] += F[i * 4 + 3] * dt; H[i * 4 + 3] = kind === 3 ? (1 - t) * (1 - t) : Math.min(1, (1 - t) * 5);
    }
    C.end();
  }
}
