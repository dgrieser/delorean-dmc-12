// Things the car stands on and in: the showroom set and the reflective floor.
import * as THREE from 'three';
import { bindShade } from './shading.js';

// Showroom: a dark hall with a long overhead softbox, light lines along the ceiling and washed
// walls. Every light sits on a face of one box, so box projection (shading.js) puts its reflection
// in the right place on the body from any viewpoint, and the reflections glide as the camera moves.
export const ROOM = { x: 13.5, z: 10.5, h: 4.4, r: 5.5 };

// Radiance on the ceiling, as a function of position; shared by the visible set, the reflection
// map and the floor's light pool, so the three always agree.
const CEILING = /* glsl */`
float box( vec2 p, vec2 b, float s ) { vec2 q = abs( p ) - b; return 1.0 - smoothstep( - s, s, max( q.x, q.y ) ); }
vec3 ceiling( vec2 p ) {
  // main softbox: 6.4 x 2.3 m, hotter in the middle, with the faint seams of its diffuser
  float m = box( p, vec2( 3.2, 1.15 ), 0.03 );
  float fall = 0.62 + 0.38 * ( 1.0 - smoothstep( 0.2, 1.0, length( p / vec2( 3.4, 1.35 ) ) ) );
  vec3 c = vec3( 1.0, 0.965, 0.915 ) * 10.5 * m * fall;
  // light lines either side, a touch cooler
  float l = box( vec2( p.x, abs( p.y ) - 3.35 ), vec2( 5.6, 0.075 ), 0.012 ) + box( vec2( p.x, abs( p.y ) - 5.9 ), vec2( 7.5, 0.05 ), 0.012 );
  c += vec3( 0.86, 0.94, 1.0 ) * 26.0 * l;
  // cross lines at the ends draw the outline of nose and tail
  float e = box( vec2( abs( p.x ) - 7.4, p.y ), vec2( 0.075, 2.6 ), 0.012 );
  c += vec3( 1.0, 0.96, 0.9 ) * 20.0 * e;
  return c + vec3( 0.010, 0.0105, 0.0115 );
}
vec3 wall( vec3 p, float s ) {
  // light washing up from a cove at the foot of the wall, fading along it; s = metres round the room
  float h = p.y / ${ROOM.h.toFixed(1)};
  float side = smoothstep( 0.72, 0.98, abs( p.z ) / ${ROOM.z.toFixed(1)} );
  float glow = exp( - h * 3.9 ) * 0.50 + exp( - h * 1.1 ) * 0.05;
  glow *= mix( 0.30, 0.16 + 0.84 * exp( - p.x * p.x * 0.020 ), side );
  vec3 c = mix( vec3( 0.72, 0.84, 1.0 ), vec3( 1.0, 0.86, 0.70 ), 0.5 + 0.5 * tanh( - p.x * 0.18 ) );
  // slim vertical battens give the wall scale
  float b = smoothstep( 0.450, 0.462, abs( fract( s / 1.25 ) - 0.5 ) );
  return c * ( glow * ( 1.0 - 0.55 * b ) + 0.006 );
}`;

const VERT = 'varying vec3 vP; varying float vS; attribute float run; void main() { vS = run; vP = ( modelMatrix * vec4( position, 1.0 ) ).xyz; gl_Position = projectionMatrix * viewMatrix * vec4( vP, 1.0 ); }';

// walls with rounded corners plus floor and ceiling lids; `run` counts metres round the perimeter.
// Every face looks into the room: a camera that has risen above the ceiling or backed through a wall
// sees past them, as into a set with that side taken off.
function hall({ x, z, h, r }) {
  const ring = [], N = 14;
  for (const [cx, cz, a0] of [[x - r, z - r, 0], [r - x, z - r, 1], [r - x, r - z, 2], [x - r, r - z, 3]])
    for (let i = 0; i <= N; i++) { const a = (a0 + i / N) * Math.PI / 2; ring.push([cx + r * Math.cos(a), cz + r * Math.sin(a)]); }
  ring.push(ring[0]);
  const P = [], S = [], I = [];
  let run = 0;
  ring.forEach(([px, pz], i) => {
    if (i) run += Math.hypot(px - ring[i - 1][0], pz - ring[i - 1][1]);
    P.push(px, -h / 2, pz, px, h / 2, pz); S.push(run, run);
    if (i) { const k = i * 2; I.push(k - 2, k, k - 1, k - 1, k, k + 1); }
  });
  const pitch = 1.25 * Math.round(run / 1.25) / run;        // whole number of battens, no odd one at the seam
  for (let i = 0; i < S.length; i++) S[i] *= pitch;
  for (const y of [-h / 2, h / 2]) {
    const o = P.length / 3; P.push(0, y, 0); S.push(0);
    for (const [px, pz] of ring) { P.push(px, y, pz); S.push(0); }
    for (let i = 1; i < ring.length; i++) I.push(o, y < 0 ? o + i + 1 : o + i, y < 0 ? o + i : o + i + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('run', new THREE.Float32BufferAttribute(S, 1));
  g.setIndex(I);
  return g;
}

export class Showroom {
  constructor() {
    const R = ROOM;
    this.group = new THREE.Group();
    const mat = body => new THREE.ShaderMaterial({ vertexShader: VERT, side: THREE.FrontSide, toneMapped: false,
      fragmentShader: 'varying vec3 vP; varying float vS; uniform vec3 uOff;' + CEILING + body, uniforms: { uOff: { value: new THREE.Vector3() } } });
    const shell = new THREE.Mesh(hall(R), mat(`void main() {
      vec3 p = vP + uOff;
      if ( p.y < 0.001 ) { FLOOR }
      gl_FragColor = vec4( p.y > ${(R.h - 0.01).toFixed(2)} ? ceiling( p.xz ) : wall( p, vS ), 1.0 ); }`));
    shell.position.y = R.h / 2;
    this.shader = shell.material.fragmentShader;
    shell.material.fragmentShader = this.shader.replace('FLOOR', 'discard;');     // the real floor is there
    shell.frustumCulled = false;
    this.group.add(shell);
    this.shell = shell;
  }

  // prefiltered reflections, captured from the middle of the room at sill height
  environment(pmrem, probe) {
    const s = new THREE.Scene(), m = this.shell.clone();
    m.material = this.shell.material.clone();
    m.material.uniforms.uOff.value.copy(probe);
    m.position.y = ROOM.h / 2 - probe.y;
    // the lit floor seen by the body: pool of light under the softbox, dark further out
    m.material.fragmentShader = this.shader.replace('FLOOR', 'gl_FragColor = vec4( vec3( 0.050, 0.049, 0.047 ) * exp( - dot( p.xz, p.xz ) * 0.030 ) + 0.004, 1.0 ); return;');
    s.add(m);
    const t = pmrem.fromScene(s, 0, 0.1, 60).texture;
    m.material.dispose();
    return t;
  }
}

// Fine mottling for polished concrete and painted studio floors: R = colour, G = gloss. Tiles.
function floorNoise(N = 512) {
  const c = document.createElement('canvas'); c.width = c.height = N;
  const g = c.getContext('2d'), img = g.createImageData(N, N);
  let s = 4711;
  const rnd = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
  const oct = [4, 9, 23, 61, 127].map(P => ({ P, g: Float32Array.from({ length: P * P * 2 }, rnd) }));
  const vn = (o, u, v, k) => {
    const x = u * o.P, y = v * o.P, xi = Math.floor(x), yi = Math.floor(y); let a = x - xi, b = y - yi;
    a = a * a * (3 - 2 * a); b = b * b * (3 - 2 * b);
    const at = (i, j) => o.g[((j % o.P) * o.P + i % o.P) * 2 + k];
    return (at(xi, yi) * (1 - a) + at(xi + 1, yi) * a) * (1 - b) + (at(xi, yi + 1) * (1 - a) + at(xi + 1, yi + 1) * a) * b;
  };
  const w = [0.34, 0.26, 0.18, 0.13, 0.09];
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    let a = 0, b = 0;
    oct.forEach((o, i) => { a += w[i] * vn(o, x / N, y / N, 0); b += w[i] * vn(o, x / N, y / N, 1); });
    const i = (y * N + x) * 4;
    img.data[i] = 255 * Math.min(1, Math.max(0, (a - 0.5) * 2.2 + 0.5));
    img.data[i + 1] = 255 * Math.min(1, Math.max(0, (b - 0.5) * 2.2 + 0.5)); img.data[i + 2] = rnd() * 255; img.data[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8;
  return t;
}

// Floor with a planar reflection of the scene. The blur grows with the distance between the floor
// and the thing it reflects: a tyre mirrors crisply at its contact patch, the roof only softly.
// packed photograph of worn concrete (CC0): r = tone, g = roughness, b = slope, each around 0.5
function concrete() {
  const t = new THREE.TextureLoader().load('assets/tex/ground/concrete.jpg');
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 16;
  return t;
}

export function makeFloor(renderer, { lite = false } = {}) {
  const rt = new THREE.WebGLRenderTarget(8, 8, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter,
    samples: lite ? 0 : 4, depthTexture: new THREE.DepthTexture(8, 8, THREE.UnsignedIntType) });
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.3, metalness: 0 });
  const uniforms = {
    tReflect: { value: rt.texture }, tReflectZ: { value: rt.depthTexture }, uReflMatrix: { value: new THREE.Matrix4() }, uReflInv: { value: new THREE.Matrix4() },
    uReflStrength: { value: 0 }, uReflRough: { value: 0.2 }, uWorldUV: { value: 0 }, uReflSize: { value: new THREE.Vector2(8, 8) },
    tFloor: { value: floorNoise() }, tConcrete: { value: concrete() }, uMottle: { value: 0 }, uPool: { value: new THREE.Vector4(0, 0, 0, 0) }, uEnvSpec: { value: 1 },
  };
  mat.onBeforeCompile = sh => {
    bindShade(sh);
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vFloorP; uniform float uWorldUV;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvFloorP = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;')
      .replace('#include <uv_vertex>', '#include <uv_vertex>\n#if defined( USE_MAP ) || defined( USE_ROUGHNESSMAP ) || defined( USE_NORMALMAP )\n{ vec3 wp = (modelMatrix * vec4(position, 1.0)).xyz; vec2 wuv = wp.xz * uWorldUV;\n#ifdef USE_MAP\nvMapUv = wuv;\n#endif\n#ifdef USE_ROUGHNESSMAP\nvRoughnessMapUv = wuv;\n#endif\n#ifdef USE_NORMALMAP\nvNormalMapUv = wuv;\n#endif\n}\n#endif');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
      varying vec3 vFloorP; uniform sampler2D tReflect; uniform highp sampler2D tReflectZ; uniform sampler2D tFloor; uniform sampler2D tConcrete;
      uniform mat4 uReflMatrix; uniform mat4 uReflInv; uniform vec2 uReflSize;
      uniform float uReflStrength; uniform float uReflRough; uniform float uMottle; uniform vec4 uPool; uniform float uEnvSpec;
      vec4 gMottle; float gJoint = 0.0;`)
      .replace('#include <map_fragment>', `#include <map_fragment>
        // indoors the floor ends at the walls (uPool belongs to the showroom)
        if ( uPool.w > 0.0 && length( max( abs( vFloorP.xz ) - vec2( ${(ROOM.x - ROOM.r).toFixed(1)}, ${(ROOM.z - ROOM.r).toFixed(1)} ), 0.0 ) ) > ${ROOM.r.toFixed(1)} ) discard;
        gMottle = 0.55 * texture2D( tFloor, vFloorP.xz * 0.13 ) + 0.45 * texture2D( tFloor, vFloorP.zx * 0.57 + 0.3 ) - 0.5;
        diffuseColor.rgb *= 1.0 + uMottle * gMottle.r;
        if ( uMottle > 0.0 ) {
          // power-floated concrete: two turned copies of one photograph hide its 3 m tile
          vec2 cp = vFloorP.xz / 3.0;
          vec3 ca = texture2D( tConcrete, cp ).rgb, cb = texture2D( tConcrete, mat2( 0.788, 0.616, -0.616, 0.788 ) * cp * 0.71 + 0.37 ).rgb;
          vec3 cc = mix( ca, cb, smoothstep( -0.08, 0.08, gMottle.r ) ) - 0.5;
          diffuseColor.rgb *= 1.0 + 1.1 * cc.r;
          gMottle.g += 1.5 * cc.g; gMottle.a = cc.b;
          // saw-cut expansion joints, 6 mm wide on a 5 m grid
          vec2 jp = ( fract( ( vFloorP.xz + vec2( 2.9, 2.1 ) ) / 5.0 + 0.5 ) - 0.5 ) * 5.0, jw = fwidth( vFloorP.xz );
          vec2 jl = ( 1.0 - smoothstep( vec2( 0.003 ), 0.003 + jw, abs( jp ) ) ) * min( vec2( 1.0 ), 0.006 / jw );
          gJoint = max( jl.x, jl.y );
          diffuseColor.rgb *= 1.0 - 0.8 * gJoint;
        }`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        // pool of light under the softbox (irradiance of the overhead panel, falling off outwards)
        if ( uPool.w > 0.0 ) {
          vec2 q = max( abs( vFloorP.xz ) - uPool.xy, 0.0 ) / uPool.z;
          float f = 1.0 / ( 1.0 + dot( q, q ) );
          reflectedLight.indirectDiffuse *= mix( 1.0, f * f, uPool.w );
          reflectedLight.directDiffuse *= mix( 1.0, f * f, uPool.w );
        }
        reflectedLight.indirectSpecular *= uEnvSpec; reflectedLight.directSpecular *= uEnvSpec;`)
      .replace('#include <opaque_fragment>', `
        if ( uReflStrength > 0.0 ) {
          vec4 rc = uReflMatrix * vec4( vFloorP, 1.0 );
          vec2 ruv = rc.xy / rc.w * 0.5 + 0.5;
          float dist = length( vViewPosition ), cosV = clamp( abs( dot( normalize( vViewPosition ), normal ) ), 0.0, 1.0 );
          float rough = uReflRough * max( 1.0 + 0.9 * gMottle.g, 0.3 );
          float phi = dmcNoise( gl_FragCoord.xy ) * 6.2831853;
          vec2 dir = vec2( cos( phi ), sin( phi ) );
          mat2 disc = mat2( dir, -dir.y, dir.x );
          // how far away is what we see in the floor? (average of a few probes, in metres)
          float gap = 0.0, wsum = 0.0;
          for ( int i = 0; i < 4; i ++ ) {
            vec2 u = ruv + dir * ( 0.004 + 0.02 * rough * float( i ) );
            dir = vec2( -dir.y, dir.x );
            vec4 w = uReflInv * vec4( u * 2.0 - 1.0, textureLod( tReflectZ, u, 0.0 ).x * 2.0 - 1.0, 1.0 );
            float g = min( length( w.xyz / w.w - vFloorP ), 6.0 );
            float k = 1.0 / ( 0.15 + g ); gap += g * k; wsum += k;
          }
          gap /= wsum;
          // cone footprint on the mirror image, taller than wide at grazing angles
          float r = 0.5 * rough * gap / ( dist + gap ) * reflScale();
          vec2 stretch = vec2( mix( 0.35, 1.0, cosV ), 1.0 );
          float lod = clamp( log2( max( r * uReflSize.y * 0.55, 1.0 ) ), 0.0, 6.0 );
          vec3 refl = vec3( 0.0 );
          for ( int i = 0; i < REFL_TAPS; i ++ ) {
            float t = sqrt( ( float( i ) + 0.5 ) / float( REFL_TAPS ) ), a = float( i ) * 2.3999632;
            vec2 offset = disc * ( t * vec2( cos( a ), sin( a ) ) );
            vec3 s = textureLod( tReflect, ruv + r * stretch * offset, lod ).rgb;
            refl += min( s, vec3( 24.0 ) );
          }
          float F = 0.04 + 0.96 * pow( 1.0 - cosV, 5.0 );
          outgoingLight += refl / float( REFL_TAPS ) * F * uReflStrength * ( 1.0 - gJoint ) * ( 1.0 + 0.5 * gMottle.a * uMottle );
        }
        #include <opaque_fragment>`)
      .replace('void main() {', `float reflScale() { return length( vec3( uReflMatrix[ 0 ][ 1 ], uReflMatrix[ 1 ][ 1 ], uReflMatrix[ 2 ][ 1 ] ) ); }
      void main() {`);
  };
  mat.defines.REFL_TAPS = lite ? 6 : 10;
  const mesh = new THREE.Mesh(new THREE.CircleGeometry(450, 128), mat);
  mesh.rotation.x = -Math.PI / 2;
  mesh.receiveShadow = true;
  mesh.renderOrder = 2;  // shade the reflective floor only where the car and the walls leave it visible
  const mirrorCam = new THREE.PerspectiveCamera();
  const look = new THREE.Vector3(), size = new THREE.Vector2();
  mirrorCam.matrixAutoUpdate = true;
  // `within`: the car the camera sits in; its own reflection is then hidden by its bonnet and sills
  function update(scene, camera, within) {
    if (!mesh.visible || uniforms.uReflStrength.value <= 0) return;
    renderer.getDrawingBufferSize(size);
    const w = Math.round(size.x * (lite ? 0.36 : 0.6)), h = Math.round(size.y * (lite ? 0.36 : 0.6));
    if (rt.width !== w || rt.height !== h) { rt.setSize(w, h); uniforms.uReflSize.value.set(w, h); }
    // mirror the camera about y = 0 and clip everything below the floor (oblique near plane)
    mirrorCam.position.set(camera.position.x, -camera.position.y, camera.position.z);
    camera.getWorldDirection(look);
    mirrorCam.up.set(0, 1, 0);
    mirrorCam.lookAt(mirrorCam.position.x + look.x, mirrorCam.position.y - look.y, mirrorCam.position.z + look.z);
    mirrorCam.updateMatrixWorld();
    mirrorCam.projectionMatrix.copy(camera.projectionMatrix);
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0.002).applyMatrix4(mirrorCam.matrixWorldInverse);
    const clip = new THREE.Vector4(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant);
    const P = mirrorCam.projectionMatrix, q = new THREE.Vector4();
    q.x = (Math.sign(clip.x) + P.elements[8]) / P.elements[0];
    q.y = (Math.sign(clip.y) + P.elements[9]) / P.elements[5];
    q.z = -1.0; q.w = (1.0 + P.elements[10]) / P.elements[14];
    clip.multiplyScalar(2.0 / clip.dot(q));
    P.elements[2] = clip.x; P.elements[6] = clip.y; P.elements[10] = clip.z + 1.0; P.elements[14] = clip.w;
    mirrorCam.projectionMatrixInverse.copy(P).invert();
    uniforms.uReflMatrix.value.copy(P).multiply(mirrorCam.matrixWorldInverse);
    uniforms.uReflInv.value.copy(uniforms.uReflMatrix.value).invert();
    mesh.visible = false;
    const hidden = [];
    if (within) { within.visible = false; hidden.push(within); }
    else scene.traverse(o => { if ((o.userData.interior || o.userData.noMirror) && o.visible) { o.visible = false; hidden.push(o); } });
    const prev = renderer.getRenderTarget(), sm = renderer.shadowMap.needsUpdate;
    renderer.shadowMap.needsUpdate = false;
    renderer.setRenderTarget(rt);
    renderer.clear();
    renderer.render(scene, mirrorCam);
    renderer.setRenderTarget(prev);
    renderer.shadowMap.needsUpdate = sm;
    for (const o of hidden) o.visible = true;
    mesh.visible = true;
  }
  return { mesh, update, uniforms };
}
