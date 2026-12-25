// Image pipeline: MSAA HDR scene -> ground-truth style ambient occlusion -> (still-image refinement)
// -> energy-conserving bloom -> photographic tone curve, grade, sharpening and film grain.
//
// While the picture stands still, successive frames are averaged with sub-pixel camera and
// lens offsets. Edges, penumbrae and depth of field converge to a clean photograph within about
// half a second; then rendering stops altogether, which also saves a phone's battery.
import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { SHADE } from './shading.js';

const VERT = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4( position.xy, 0.0, 1.0 ); }';
const pass = (fragmentShader, uniforms, defines = {}) => new FullScreenQuad(new THREE.ShaderMaterial({
  vertexShader: VERT, fragmentShader, uniforms, defines, depthTest: false, depthWrite: false, toneMapped: false, blending: THREE.NoBlending }));

const DEPTH = /* glsl */`
uniform sampler2D tDepth; uniform mat4 uInvProj; uniform vec2 uNearFar;
float viewZ( float d ) { float n = uNearFar.x, f = uNearFar.y; return n * f / ( ( f - n ) * d - f ); }
vec3 viewPos( vec2 uv ) {
  float d = texture2D( tDepth, uv ).x;
  vec4 c = uInvProj * vec4( uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0 );
  return c.xyz / c.w;
}`;

// Horizon-based AO (GTAO integral). Half resolution; packs AO and linear depth for the blur.
const AO_FRAG = /* glsl */`
varying vec2 vUv;
${DEPTH}
uniform vec2 uTexel; uniform float uRadius; uniform float uFrame; uniform mat4 uProj;
#define HPI 1.5707963
// directions and distances repeat every 4 x 4 texels, which the blur below then averages out exactly
vec2 noise4( vec2 p ) { vec2 q = mod( floor( p ), 4.0 );
  return fract( vec2( ( mod( q.x + q.y, 4.0 ) * 4.0 + q.x + 0.5 ) / 16.0, ( mod( q.y - q.x + 4.0, 4.0 ) + 0.5 ) / 4.0 ) + uFrame * vec2( 0.61803399, 0.75487767 ) ); }
void main() {
  vec3 P = viewPos( vUv );
  if ( - P.z > 60.0 ) { gl_FragColor = vec4( 1.0, 0.0, 0.0, 1.0 ); return; }
  vec3 px = viewPos( vUv + vec2( uTexel.x, 0.0 ) ), nx = viewPos( vUv - vec2( uTexel.x, 0.0 ) );
  vec3 py = viewPos( vUv + vec2( 0.0, uTexel.y ) ), ny = viewPos( vUv - vec2( 0.0, uTexel.y ) );
  vec3 dx = abs( px.z - P.z ) < abs( nx.z - P.z ) ? px - P : P - nx;
  vec3 dy = abs( py.z - P.z ) < abs( ny.z - P.z ) ? py - P : P - ny;
  vec3 N = normalize( cross( dx, dy ) ), V = normalize( - P );
  float radius = uRadius * clamp( - P.z * 0.35, 0.35, 1.6 );
  float px2 = clamp( radius * uProj[ 1 ][ 1 ] * 0.5 / ( - P.z * uTexel.y ), 3.0, 72.0 );
  vec2 nz = noise4( gl_FragCoord.xy ); float n0 = nz.x, n1 = nz.y;
  float sum = 0.0;
  for ( int s = 0; s < SLICES; s ++ ) {
    float phi = ( float( s ) + n0 ) / float( SLICES ) * PI_;
    vec2 dir = vec2( cos( phi ), sin( phi ) );
    vec3 axis = normalize( cross( vec3( dir, 0.0 ), V ) );
    vec3 pn = N - axis * dot( N, axis );
    vec3 T = cross( V, axis );
    float pl = length( pn ), cosN = clamp( dot( pn, V ) / max( pl, 1e-4 ), -1.0, 1.0 );
    float n = sign( dot( pn, T ) ) * acos( cosN );
    float h[ 2 ];
    for ( int side = 0; side < 2; side ++ ) {
      float sg = side == 0 ? -1.0 : 1.0, hc = -1.0;
      for ( int i = 0; i < STEPS; i ++ ) {
        float t = ( float( i ) + 0.3 + 0.7 * n1 ) / float( STEPS );
        vec2 uv = vUv + sg * dir * t * t * px2 * uTexel;
        vec3 d = viewPos( uv ) - P;
        float l = length( d );
        float c = dot( d, V ) / max( l, 1e-5 );
        hc = max( hc, mix( -1.0, c, clamp( ( 1.0 - l / radius ) * 2.5, 0.0, 1.0 ) ) );
      }
      h[ side ] = acos( clamp( hc, -1.0, 1.0 ) );
    }
    float h1 = n + max( - h[ 0 ] - n, - HPI ), h2 = n + min( h[ 1 ] - n, HPI ), sn = sin( n );
    sum += pl * 0.25 * ( ( - cos( 2.0 * h1 - n ) + cosN + 2.0 * h1 * sn ) + ( - cos( 2.0 * h2 - n ) + cosN + 2.0 * h2 * sn ) );
  }
  float ao = clamp( sum / float( SLICES ), 0.0, 1.0 );
  if ( ao != ao ) ao = 1.0;
  gl_FragColor = vec4( ao, clamp( - P.z / 60.0, 0.0, 1.0 ), 0.0, 1.0 );
}`;

const AO_BLUR = /* glsl */`
varying vec2 vUv; uniform sampler2D tAO; uniform vec2 uDir;
void main() {
  vec2 c = texture2D( tAO, vUv ).xy; float s = c.x, w = 1.0;
  // follow the slope of the surface: a floor seen at a flat angle must not cut the kernel short
  float gp = texture2D( tAO, vUv + uDir ).y - c.y, gm = c.y - texture2D( tAO, vUv - uDir ).y, g = abs( gp ) < abs( gm ) ? gp : gm;
  for ( int i = 1; i <= 2; i ++ ) for ( int k = 0; k < 2; k ++ ) {
    float o = float( i ) * ( k == 0 ? 1.0 : -1.0 );
    vec2 a = texture2D( tAO, vUv + uDir * o ).xy;
    float q = ( i == 2 ? 0.5 : 1.0 ) * max( 0.0, 1.0 - abs( a.y - c.y - g * o ) * 60.0 / ( 0.02 + c.y * 2.5 ) );
    s += a.x * q; w += q;
  }
  gl_FragColor = vec4( s / w, c.y, 0.0, 1.0 );
}`;

// AO goes on the resolved colour: light sources and burnt-out highlights are left alone.
const COMBINE = /* glsl */`
varying vec2 vUv; uniform sampler2D tColor; uniform sampler2D tAO; uniform sampler2D tPrev;
uniform float uAO; uniform float uBlend;
${DEPTH}
uniform vec2 uAOTexel;
float upsampled() {
  float z = - viewZ( texture2D( tDepth, vUv ).x ) / 60.0;
  vec2 st = vUv / uAOTexel - 0.5, f = fract( st ), b = ( floor( st ) + 0.5 ) * uAOTexel;
  float s = 0.0, w = 0.0;
  for ( int i = 0; i < 4; i ++ ) {
    vec2 o = vec2( i & 1, i >> 1 ), a = texture2D( tAO, b + o * uAOTexel ).xy;
    float q = mix( 1.0 - f.x, f.x, o.x ) * mix( 1.0 - f.y, f.y, o.y ) * ( 1.0 / ( 1e-3 + abs( a.y - z ) * 60.0 ) );
    s += a.x * q; w += q;
  }
  return s / max( w, 1e-5 );
}
void main() {
  vec3 c = max( texture2D( tColor, vUv ).rgb, vec3( 0.0 ) );
  if ( any( isnan( c ) ) || any( isinf( c ) ) ) c = vec3( 0.0 );
  c = min( c, vec3( 400.0 ) );
  if ( uAO > 0.0 ) {
    float l = dot( c, vec3( 0.2126, 0.7152, 0.0722 ) ), ao = upsampled();
    // coloured multi-bounce: bright surfaces brighten their own creases
    vec3 alb = clamp( c * 0.8, vec3( 0.0 ), vec3( 0.75 ) );
    vec3 m = max( vec3( ao ), ( ( ao * ( 2.0404 * alb - 0.3324 ) + ( - 4.7951 * alb + 0.6417 ) ) * ao + ( 2.7552 * alb + 0.6903 ) ) * ao );
    c *= mix( vec3( 1.0 ), m, uAO * ( 1.0 - smoothstep( 1.4, 4.0, l ) ) );
  }
  gl_FragColor = vec4( uBlend < 1.0 ? mix( texture2D( tPrev, vUv ).rgb, c, uBlend ) : c, 1.0 );
}`;

const DOWN = /* glsl */`
varying vec2 vUv; uniform sampler2D tSrc; uniform vec2 uTexel; uniform float uFirst;
vec3 s( float x, float y ) { return texture2D( tSrc, vUv + vec2( x, y ) * uTexel ).rgb; }
float k( vec3 c ) { return uFirst > 0.5 ? 1.0 / ( 1.0 + dot( c, vec3( 0.2126, 0.7152, 0.0722 ) ) ) : 1.0; }
void main() {
  vec3 a = s( -2., 2. ), b = s( 0., 2. ), c = s( 2., 2. ), d = s( -2., 0. ), e = s( 0., 0. ), f = s( 2., 0. );
  vec3 g = s( -2., -2. ), h = s( 0., -2. ), i = s( 2., -2. ), j = s( -1., 1. ), l = s( 1., 1. ), m = s( -1., -1. ), n = s( 1., -1. );
  vec3 g0 = ( j + l + m + n ) * 0.25, g1 = ( a + b + d + e ) * 0.25, g2 = ( b + c + e + f ) * 0.25, g3 = ( d + e + g + h ) * 0.25, g4 = ( e + f + h + i ) * 0.25;
  float w0 = 0.5 * k( g0 ), w1 = 0.125 * k( g1 ), w2 = 0.125 * k( g2 ), w3 = 0.125 * k( g3 ), w4 = 0.125 * k( g4 );
  gl_FragColor = vec4( ( g0 * w0 + g1 * w1 + g2 * w2 + g3 * w3 + g4 * w4 ) / ( w0 + w1 + w2 + w3 + w4 ), 1.0 );
}`;
const UP = /* glsl */`
varying vec2 vUv; uniform sampler2D tSrc; uniform sampler2D tBase; uniform vec2 uTexel; uniform float uMix;
void main() {
  vec3 c = texture2D( tSrc, vUv ).rgb * 4.0; vec2 t = uTexel;
  c += ( texture2D( tSrc, vUv + vec2( t.x, 0. ) ).rgb + texture2D( tSrc, vUv - vec2( t.x, 0. ) ).rgb + texture2D( tSrc, vUv + vec2( 0., t.y ) ).rgb + texture2D( tSrc, vUv - vec2( 0., t.y ) ).rgb ) * 2.0;
  c += texture2D( tSrc, vUv + t ).rgb + texture2D( tSrc, vUv - t ).rgb + texture2D( tSrc, vUv + vec2( t.x, -t.y ) ).rgb + texture2D( tSrc, vUv + vec2( -t.x, t.y ) ).rgb;
  gl_FragColor = vec4( mix( texture2D( tBase, vUv ).rgb, c / 16.0, uMix ), 1.0 );
}`;

const FINAL = /* glsl */`
varying vec2 vUv; uniform sampler2D tColor; uniform sampler2D tBloom;
uniform vec2 uTexel; uniform float uExposure; uniform float uBloom; uniform float uSharp; uniform float uGrain; uniform float uVignette;
uniform vec3 uTint; uniform float uSat; uniform float uContrast; uniform float uAspect; uniform float uTime; uniform float uToe;
float luma( vec3 c ) { return dot( c, vec3( 0.2126, 0.7152, 0.0722 ) ); }
vec3 img( vec2 uv ) { return texture2D( tColor, uv ).rgb; }
// AgX (Troy Sobotka; polynomial fit by Benjamin Wrensch): highlights roll off to white like film
// instead of clipping to saturated primaries, which matters for lamps, chrome and bright steel.
vec3 agx( vec3 c ) {
  const mat3 IN = mat3( 0.842479062253094, 0.0423282422610123, 0.0423756549057051, 0.0784335999999992, 0.878468636469772, 0.0784336, 0.0792237451477643, 0.0791661274605434, 0.879142973793104 );
  const mat3 OUT = mat3( 1.19687900512017, -0.0528968517574562, -0.0529716355144438, -0.0980208811401368, 1.15190312990417, -0.0980434501171241, -0.0990297440797205, -0.0989611768448433, 1.15107367264116 );
  c = clamp( ( log2( max( IN * c, vec3( 1e-10 ) ) ) + 12.47393 ) / 16.5, 0.0, 1.0 );
  vec3 x2 = c * c, x4 = x2 * x2;
  c = 15.5 * x4 * x2 - 40.14 * x4 * c + 31.96 * x4 - 6.868 * x2 * c + 0.4298 * x2 + 0.1191 * c - 0.00232;
  // "look": deeper blacks, more punch and colour than the flat base transform
  c = pow( max( c, vec3( 0.0 ) ), vec3( uContrast ) );
  float l = luma( c );
  c = max( l + uSat * ( c - l ), vec3( 0.0 ) );
  return clamp( OUT * c, 0.0, 1.0 );      // display-referred (already gamma encoded)
}
float hash( vec2 p ) { vec3 q = fract( vec3( p.xyx ) * 0.1031 ); q += dot( q, q.yzx + 33.33 ); return fract( ( q.x + q.y ) * q.z ); }
void main() {
  vec3 c = img( vUv );
  if ( uSharp > 0.0 ) {
    // contrast-adaptive sharpening on compressed luminance: no halos on highlights
    float m = luma( c ), a = luma( img( vUv + vec2( uTexel.x, 0. ) ) ), b = luma( img( vUv - vec2( uTexel.x, 0. ) ) ), d = luma( img( vUv + vec2( 0., uTexel.y ) ) ), e = luma( img( vUv - vec2( 0., uTexel.y ) ) );
    vec4 q = vec4( a, b, d, e ); q = q / ( 1.0 + q ); float mm = m / ( 1.0 + m );
    float lo = min( mm, min( min( q.x, q.y ), min( q.z, q.w ) ) ), hi = max( mm, max( max( q.x, q.y ), max( q.z, q.w ) ) );
    float amt = uSharp * sqrt( clamp( min( lo, 1.0 - hi ) / max( hi, 1e-3 ), 0.0, 1.0 ) );
    float t = clamp( mm + amt * ( mm - 0.25 * ( q.x + q.y + q.z + q.w ) ), lo * 0.9, min( hi * 1.1, 0.995 ) );
    c *= clamp( ( t / ( 1.0 - t ) ) / max( m, 1e-4 ), 0.6, 1.6 );
  }
  c = mix( c, texture2D( tBloom, vUv ).rgb, uBloom );
  vec2 v = ( vUv - 0.5 ) * vec2( uAspect, 1.0 ) / max( uAspect, 1.0 );
  float r2 = dot( v, v );
  c *= uExposure * uTint / pow( 1.0 + uVignette * r2 * 2.2, 2.0 );
  c = max( c - uToe, vec3( 0.0 ) );
  c = agx( c );
  float g = hash( gl_FragCoord.xy + fract( uTime ) * 971.0 ) + hash( gl_FragCoord.yx * 1.31 + fract( uTime * 1.7 ) * 613.0 ) - 1.0;
  c += g * ( uGrain * ( 0.35 + 0.65 * ( 1.0 - abs( 2.0 * luma( c ) - 1.0 ) ) ) + 0.5 / 255.0 );
  gl_FragColor = vec4( c, 1.0 );
}`;

const halton = (i, b) => { let f = 1, r = 0; while (i > 0) { f /= b; r += f * (i % b); i = Math.floor(i / b); } return r; };

export class Pipeline {
  constructor(renderer, scene, camera, { lite = false, still = false } = {}) {
    Object.assign(this, { renderer, scene, camera, lite });
    renderer.toneMapping = THREE.NoToneMapping;       // the tone curve lives in the final pass
    this.grade = { exposure: 1.45, bloom: 0.045, sharp: 0.35, grain: 0.012, vignette: 0.30, tint: [1, 1, 1], sat: 1.25, contrast: 1.38, toe: 0, ao: 0.85, aoRadius: 0.22 };
    this.bloom = { strength: 1, threshold: 0 };       // strength scales grade.bloom (kept for the test tools)
    this.overlay = null;                              // (pipeline, camera) => texture: water drawn over the resolved scene (rain.js)
    this.lens = { aperture: 0, focus: 6 };            // aperture radius in metres; only used on still images
    this.maxFrames = still ? 1 : 48;
    this.count = 0;                                   // frames averaged so far
    this.tick = 0;
    this.time = 0;
    this.shadowLift = 0;                              // softer contrast inside the cabin, 0..1
    this.adapt = 1;                                   // exposure adaptation (cabin / outside)
    this.quality = 1;                                 // resolution scale, set by the governor in main.js
    this.lastView = new THREE.Matrix4(); this.lastProj = new THREE.Matrix4();
    const depth = () => ({ tDepth: { value: null }, uInvProj: { value: new THREE.Matrix4() }, uNearFar: { value: new THREE.Vector2() } });
    this.aoPass = pass(AO_FRAG, { ...depth(), uTexel: { value: new THREE.Vector2() }, uRadius: { value: 0.2 }, uFrame: SHADE.uNoiseFrame, uProj: { value: new THREE.Matrix4() } },
      { SLICES: lite ? 1 : 2, STEPS: lite ? 4 : 5, PI_: 3.14159265 });
    this.blurPass = pass(AO_BLUR, { tAO: { value: null }, uDir: { value: new THREE.Vector2() } });
    this.combine = pass(COMBINE, { ...depth(), tColor: { value: null }, tAO: { value: null }, tPrev: { value: null }, uAO: { value: 0 }, uBlend: { value: 1 }, uAOTexel: { value: new THREE.Vector2() } });
    this.down = pass(DOWN, { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() }, uFirst: { value: 0 } });
    this.up = pass(UP, { tSrc: { value: null }, tBase: { value: null }, uTexel: { value: new THREE.Vector2() }, uMix: { value: 0.6 } });
    this.final = pass(FINAL, { tColor: { value: null }, tBloom: { value: null }, uTexel: { value: new THREE.Vector2() }, uExposure: { value: 1 }, uBloom: { value: 0 },
      uSharp: { value: 0 }, uGrain: { value: 0 }, uVignette: { value: 0 }, uTint: { value: new THREE.Vector3(1, 1, 1) }, uSat: { value: 1 }, uContrast: { value: 1 },
      uAspect: { value: 1 }, uTime: { value: 0 }, uToe: { value: 0 } });
  }

  setSize(w, h, dpr) {
    const W = Math.max(2, Math.round(w * dpr * this.quality)), H = Math.max(2, Math.round(h * dpr * this.quality));
    if (W === this.W && H === this.H) return;
    this.W = W; this.H = H;
    this.dispose();
    const hdr = { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false };
    const depthTexture = new THREE.DepthTexture(W, H, THREE.UnsignedIntType);
    this.scenePass = new THREE.WebGLRenderTarget(W, H, { ...hdr, depthBuffer: true, samples: 4, depthTexture });
    this.accum = [0, 1].map(() => new THREE.WebGLRenderTarget(W, H, hdr));
    const aw = Math.ceil(W / 2), ah = Math.ceil(H / 2);
    const aoOpt = { ...hdr, type: THREE.HalfFloatType, format: THREE.RGBAFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter };
    this.ao = [0, 1].map(() => new THREE.WebGLRenderTarget(aw, ah, aoOpt));
    this.mips = [];
    for (let i = 0, mw = W >> 1, mh = H >> 1; i < (this.lite ? 5 : 6) && mw > 8 && mh > 8; i++, mw >>= 1, mh >>= 1)
      this.mips.push([new THREE.WebGLRenderTarget(mw, mh, hdr), new THREE.WebGLRenderTarget(mw, mh, hdr)]);
    this.invalidate();
  }

  dispose() {
    this.scenePass?.depthTexture?.dispose(); this.scenePass?.dispose();
    for (const t of [...(this.accum || []), ...(this.ao || []), ...(this.mips || []).flat()]) t.dispose();
  }

  // something visible changed: start over / blend the change in over a few frames
  invalidate() { this.count = 0; }
  nudge() { this.count = Math.min(this.count, 5); }
  get settled() { return this.count >= this.maxFrames; }

  draw(quad, target) { this.renderer.setRenderTarget(target); quad.render(this.renderer); }

  // Is there anything to draw? moving: the scene itself is animating. False when the finished still
  // image can stay on screen.
  wake(moving) {
    const cam = this.camera;
    cam.updateMatrixWorld();
    // damped controls never quite stop: ignore movements far below a pixel
    const same = (a, b) => a.elements.every((v, i) => Math.abs(v - b.elements[i]) < 1.5e-5);
    if (moving || !same(this.lastView, cam.matrixWorld) || !same(this.lastProj, cam.projectionMatrix)) {
      this.count = 0;
      this.lastView.copy(cam.matrixWorld); this.lastProj.copy(cam.projectionMatrix);
    }
    return this.maxFrames === 1 || !this.settled;
  }

  render(dt) {
    const { renderer: r, camera: cam, grade: G } = this;
    if (this.maxFrames === 1) this.count = 0;
    this.time += dt;
    const n = this.count, refine = n > 0;
    SHADE.uNoiseFrame.value = refine ? this.tick++ % 64 : 0;
    SHADE.uJitter.value = refine ? 1 : 0;               // a moving picture shows fixed noise as a weave
    // sub-pixel + lens offsets
    const saved = { p: cam.position.clone(), proj: cam.projectionMatrix.clone(), inv: cam.projectionMatrixInverse.clone() };
    if (refine) {
      const E = cam.projectionMatrix.elements;
      E[8] += (halton(n, 2) - 0.5) * 2 / this.W; E[9] += (halton(n, 3) - 0.5) * 2 / this.H;
      if (this.lens.aperture > 0) {
        const a = halton(n, 5) * Math.PI * 2, q = Math.sqrt(halton(n, 7)) * this.lens.aperture;
        const x = Math.cos(a) * q, y = Math.sin(a) * q;
        cam.translateX(x); cam.translateY(y);
        E[8] -= E[0] * x / this.lens.focus; E[9] -= E[5] * y / this.lens.focus;
        cam.updateMatrixWorld();
      }
      cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
    }
    r.setRenderTarget(this.scenePass);
    r.clear();
    r.render(this.scene, cam);
    const lit = this.overlay?.(this, cam) || this.scenePass.texture;

    const near = cam.near, far = cam.far;
    const setDepth = u => { u.tDepth.value = this.scenePass.depthTexture; u.uInvProj.value.copy(cam.projectionMatrixInverse); u.uNearFar.value.set(near, far); };
    if (G.ao > 0) {
      const u = this.aoPass.material.uniforms, [A, B] = this.ao;
      setDepth(u); u.uProj.value.copy(cam.projectionMatrix); u.uRadius.value = G.aoRadius; u.uTexel.value.set(1 / A.width, 1 / A.height);
      this.draw(this.aoPass, A);
      const b = this.blurPass.material.uniforms;
      b.tAO.value = A.texture; b.uDir.value.set(1 / A.width, 0); this.draw(this.blurPass, B);
      b.tAO.value = B.texture; b.uDir.value.set(0, 1 / A.height); this.draw(this.blurPass, A);
    }
    const c = this.combine.material.uniforms;
    setDepth(c);
    c.tColor.value = lit; c.tAO.value = this.ao[0].texture; c.uAO.value = G.ao; c.uAOTexel.value.set(1 / this.ao[0].width, 1 / this.ao[0].height);
    c.tPrev.value = this.accum[0].texture; c.uBlend.value = refine ? 1 / (n + 1) : 1;
    this.draw(this.combine, this.accum[1]);
    this.accum.reverse();
    const image = this.accum[0].texture;
    cam.position.copy(saved.p); cam.projectionMatrix.copy(saved.proj); cam.projectionMatrixInverse.copy(saved.inv); cam.updateMatrixWorld();

    const strength = G.bloom * this.bloom.strength;
    if (strength > 0) {
      let src = image, sw = this.W, sh = this.H;
      const d = this.down.material.uniforms;
      this.mips.forEach(([m], i) => { d.tSrc.value = src; d.uTexel.value.set(1 / sw, 1 / sh); d.uFirst.value = i === 0 ? 1 : 0; this.draw(this.down, m); src = m.texture; sw = m.width; sh = m.height; });
      const u = this.up.material.uniforms;
      for (let i = this.mips.length - 2; i >= 0; i--) {
        const [base, out] = this.mips[i];
        u.tSrc.value = src; u.tBase.value = base.texture; u.uTexel.value.set(1 / this.mips[i + 1][0].width, 1 / this.mips[i + 1][0].height);
        this.draw(this.up, out); src = out.texture;
      }
      this.final.material.uniforms.tBloom.value = src;
    }
    const f = this.final.material.uniforms;
    f.tColor.value = image; f.uTexel.value.set(1 / this.W, 1 / this.H); f.uExposure.value = r.toneMappingExposure * G.exposure * this.adapt; f.uBloom.value = strength;
    f.uSharp.value = G.sharp; f.uGrain.value = G.grain; f.uVignette.value = G.vignette; f.uTint.value.fromArray(G.tint); f.uSat.value = G.sat; f.uContrast.value = G.contrast * (1 - 0.17 * this.shadowLift);
    f.uAspect.value = this.W / this.H; f.uTime.value = this.time; f.uToe.value = G.toe;
    this.draw(this.final, null);
    this.count = n + 1;
  }
}
