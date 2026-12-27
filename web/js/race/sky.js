// Sky, distant mountains and the light they give. The sky is a photograph (tools/course/sky.py) with its sun
// taken out; the mountains are the real ones round Bad Hindelang (tools/course/mountains.py), lit offline by
// the course's one sun, so that they cost little more than a picture. Both together, with a plain model of
// what lies nearer, are prefiltered into the environment map that lights cars and course.
import * as THREE from 'three';
import { fetchBinary, fetchPicture } from '../fetchbin.js';
import { SUN, COURSE_GLSL } from './light.js';

const BASE = 'assets/course/sky/';
const SCALE = 0.8;                                               // tools/course/sky.py: x = radiance * SCALE
export const SKY = {
  gain: 0.81,                                                    // the photo's sky against our sun: shade on a clear day gets about a quarter of the light
  sun: { color: [1, 0.795, 0.55], intensity: 11.6 },
  // what goes well with it: air (light.js) and tone (post.js, Pipeline.grade)
  look: { haze: [1 / 10700, 1 / 2600, 0, 1], hazeCol: [0.40, 0.50, 0.68], hazeSun: [1.22, 0.91, 0.62],
    grade: { exposure: 1.82, contrast: 1.39, sat: 1.08, tint: [1.015, 1.0, 1.025], bloom: 0.052, vignette: 0.21 } },
};

const RAY = /* glsl */`
varying vec3 vRay;
void main() {
  // one triangle over the whole picture, at the far end of the depth range
  gl_Position = vec4( position.xy, 1.0, 1.0 );
  vec4 p = inverse( projectionMatrix ) * vec4( position.xy, 1.0, 1.0 );
  vRay = ( vec4( p.xyz / p.w, 0.0 ) * viewMatrix ).xyz;
}`;
const SKY_FRAG = /* glsl */`
varying vec3 vRay; uniform sampler2D tSky; uniform float uGain; uniform float uDisc; uniform vec3 uSunCol;
${COURSE_GLSL}
void main() {
  vec3 d = normalize( vRay );
  float el = asin( clamp( d.y, 0.0, 1.0 ) ) / 1.5707963, az = atan( d.z, d.x ) / 6.2831853 + 0.5;
  // Remap the high cirrus in the photograph to the lower afternoon sun.
  el = el * sqrt( 5.0 / ( 1.0 + 4.0 * el * el ) );
  vec3 c = textureLod( tSky, vec2( az, el ), 0.0 ).rgb;
  c = c / max( 1.0 - c, 0.02 ) * uGain;
  // a camera's blue tends to violet; the eye sees it a little greener and paler
  float blue = clamp( ( c.b - c.r ) / max( c.b, 1e-3 ), 0.0, 1.0 ); c *= vec3( 1.0 - 0.10 * blue, 1.0 + 0.16 * blue, 1.0 - 0.02 * blue );
  c = mix( c, vec3( dot( c, vec3( 0.2126, 0.7152, 0.0722 ) ) ), 0.12 * blue * uDisc ) * ( 1.0 + 0.55 * blue * blue * uDisc );   // only what is seen, not what gives light
  float s = max( dot( d, uSunDir ), 0.0 );
  // the lowest degrees are as thick as the haze in front of the mountains
  c = mix( c, mix( uHazeCol, uHazeSun, pow( s, 6.0 ) * 0.75 ), 0.85 * ( 1.0 - smoothstep( 0.0, 0.13, d.y ) ) );
  float a = acos( min( s, 1.0 ) );
  c += uDisc * uSunCol * ( 260.0 * ( 1.0 - smoothstep( 0.0042, 0.0052, a ) ) + 1.6 * exp( - a * 26.0 ) + 0.35 * exp( - a * 7.0 ) );
  gl_FragColor = vec4( c, 1.0 );
}`;
// The nearer surroundings as the car's paint sees them: asphalt underfoot, verge, meadow, and a line of trees
// lit from the sun's side.
const LAND_FRAG = /* glsl */`
varying vec3 vRay; uniform vec3 uSunCol; uniform vec3 uSkyE;
${COURSE_GLSL}
float h1( vec2 p ) { vec3 q = fract( vec3( p.xyx ) * 0.1031 ); q += dot( q, q.yzx + 33.33 ); return fract( ( q.x + q.y ) * q.z ); }
float vn( vec2 p ) { vec2 i = floor( p ), f = fract( p ); f = f * f * ( 3.0 - 2.0 * f );
  return mix( mix( h1( i ), h1( i + vec2( 1, 0 ) ), f.x ), mix( h1( i + vec2( 0, 1 ) ), h1( i + 1.0 ), f.x ), f.y ); }
float ring( float az, float n ) { return vn( vec2( mod( az, 6.2831853 ) / 6.2831853 * n, 3.7 ) ) * smoothstep( 0.0, 0.06, min( mod( az, 6.2831853 ), 6.2831853 - mod( az, 6.2831853 ) ) ); }
void main() {
  vec3 d = normalize( vRay ); float az = atan( d.z, d.x ) + 3.14159265;
  float trees = 0.02 + 0.17 * smoothstep( 0.35, 0.75, ring( az, 9.0 ) ) + 0.05 * ring( az, 60.0 );
  if ( d.y > trees ) discard;
  vec3 flat_ = uSunCol * uSunDir.y + uSkyE, col;
  float r = 1.25 / max( - d.y, 1e-3 );
  vec2 g = d.xz / max( length( d.xz ), 1e-3 ) * r;
  if ( d.y > -0.035 ) {
    float lit = 0.35 + 0.65 * max( dot( normalize( vec3( - d.x, 0.25, - d.z ) ), uSunDir ), 0.0 );
    col = vec3( 0.030, 0.048, 0.017 ) * ( 0.6 + 0.8 * ring( az, 160.0 ) ) * ( uSunCol * lit + uSkyE * 0.6 );
    col = mix( vec3( 0.075, 0.115, 0.032 ) * flat_, col, smoothstep( -0.035, -0.01, d.y ) );
  } else {
    col = mix( vec3( 0.065, 0.10, 0.028 ), vec3( 0.12, 0.14, 0.045 ), vn( g * 0.35 ) ) * flat_;
    col = mix( vec3( 0.105, 0.105, 0.108 ) * flat_, col, smoothstep( 3.0, 4.6, r + vn( g * 3.0 ) ) );
  }
  gl_FragColor = vec4( courseHaze( col / 3.14159265, vec3( 0.0 ), d * min( r * 1.0, 900.0 ) ), 1.0 );
}`;
const MOUNTAIN_VERT = /* glsl */`
attribute vec3 relight;
varying vec2 vUvM; varying vec3 vAt, vRelight;
void main() {
  vUvM = uv; vAt = position; vRelight = relight / 128.0;
  gl_Position = projectionMatrix * viewMatrix * vec4( position, 1.0 );
  gl_Position.z = min( gl_Position.z, gl_Position.w * 0.999998 );         // peaks behind the far plane stay in the picture
}`;
const MOUNTAIN_FRAG = /* glsl */`
varying vec2 vUvM; varying vec3 vAt, vRelight; uniform sampler2D tLit;
${COURSE_GLSL}
void main() {
  vec3 c = texture2D( tLit, vUvM ).rgb; c = c / max( 1.0 - c, 0.02 ) * 0.5;
  c *= vRelight;
  gl_FragColor = vec4( courseHaze( c, cameraPosition, vAt ), 1.0 );
}`;

// Vertices are (azimuth, distance on a log scale from the course's rim outwards, height), see tools/course/mountains.py.
const HOLE = 1450, REACH = 32000;
async function mountains(size) {
  const buf = await fetchBinary(`${BASE}far_${size}.bin`), [n, m] = new Uint32Array(buf, 0, 2), q = new Uint16Array(buf, 8, n * 3);
  const idx = new Uint16Array(buf, 8 + Math.ceil(n * 3 / 2) * 4, m), pos = new Float32Array(n * 3), uv = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    const u = q[i * 3] / 65535, t = q[i * 3 + 1] / 65535, a = (u - 0.5) * 2 * Math.PI, c = Math.cos(a), s = Math.sin(a);
    const rim = HOLE / Math.max(Math.abs(c), Math.abs(s)), r = rim * (REACH / rim) ** t;
    pos[i * 3] = c * r; pos[i * 3 + 1] = q[i * 3 + 2] / 20 - 500; pos[i * 3 + 2] = s * r;
    uv[i * 2] = u; uv[i * 2 + 1] = 1 - (1 - t) ** 1.5;
  }
  const g = new THREE.BufferGeometry();
  // Full survey builds have the final sun baked into the atlas. A
  // relit mesh has an extra irradiance correction after the indices.
  const tail = idx.byteOffset + idx.byteLength;
  const relight = buf.byteLength === tail + n * 3 ? new Uint8Array(buf, tail, n * 3) : new Uint8Array(n * 3).fill(128);
  g.setAttribute('relight', new THREE.BufferAttribute(relight, 3));
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setIndex(new THREE.BufferAttribute(idx, 1));
  return g;
}

const triangle = () => new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
const screen = (fragmentShader, uniforms) => {
  const m = new THREE.Mesh(triangle(), new THREE.ShaderMaterial({ vertexShader: RAY, fragmentShader, uniforms, depthWrite: false, toneMapped: false }));
  m.frustumCulled = false; m.castShadow = m.receiveShadow = false;
  return m;
};

async function picture(file, renderer, { mips = true, aniso = 1 } = {}) {
  const url = URL.createObjectURL(await fetchPicture(BASE + file)), t = await new THREE.TextureLoader().loadAsync(url); URL.revokeObjectURL(url);
  t.colorSpace = THREE.SRGBColorSpace; t.wrapS = THREE.RepeatWrapping; t.generateMipmaps = mips; t.anisotropy = aniso;
  t.minFilter = mips ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
  renderer.initTexture(t);
  return t;
}

// environment: prefiltered map that lights everything; sun: colour and strength of the key light (linear, lux / pi)
export async function build({ renderer, env, lite, light, progress = () => {} }) {
  const group = new THREE.Group(), small = lite || renderer.capabilities.maxTextureSize < 8192;
  const S = SKY.sun, sunCol = new THREE.Vector3(...S.color).multiplyScalar(S.intensity);
  const [tSky, tLit, far] = await Promise.all([picture(small ? 'sky_lite.jpg' : 'sky.jpg', renderer, { mips: false }),
    picture(small ? 'far_lite.jpg' : 'far.jpg', renderer, { aniso: lite ? 2 : 8 }), mountains(lite ? 'lite' : 'full')]);
  progress(0.8);
  const uniforms = { ...light, tSky: { value: tSky }, uGain: { value: SKY.gain / SCALE }, uDisc: { value: 1 }, uSunCol: { value: sunCol }, uSkyE: { value: new THREE.Vector3(0.95, 1.12, 1.6) } };
  const dome = screen(SKY_FRAG, uniforms); dome.renderOrder = 900;               // after everything solid: only what stays open is filled
  const peaks = new THREE.Mesh(far, new THREE.ShaderMaterial({ vertexShader: MOUNTAIN_VERT, fragmentShader: MOUNTAIN_FRAG, uniforms: { ...light, tLit: { value: tLit } }, toneMapped: false }));
  peaks.frustumCulled = false; peaks.renderOrder = 890; peaks.name = 'Mountains';
  group.add(dome, peaks);

  // the same sky without its sun, the mountains, and the land close by, as light
  const lit = new THREE.Scene(), sky = screen(SKY_FRAG, { ...uniforms, uDisc: { value: 0 } }), land = screen(LAND_FRAG, uniforms);
  sky.renderOrder = -1; land.renderOrder = 2; sky.material.depthTest = land.material.depthTest = false;
  const back = new THREE.Mesh(far, peaks.material); back.frustumCulled = false; back.position.y = 0;
  lit.add(sky, back, land);
  const environment = env.pmrem.fromScene(lit, 0, 1, 40000).texture;
  for (const m of [sky, land]) { m.geometry.dispose(); m.material.dispose(); }
  return { group, environment, background: null, sun: S, look: SKY.look };
}
