// Image pipeline: MSAA HDR scene -> ground-truth style ambient occlusion -> (still-image refinement)
// -> energy-conserving bloom -> edge sharpening, photographic tone curve, grade and dithering.
//
// While the camera or the scene moves, every frame samples slightly different points and is merged with
// the reprojected frames before it (temporal anti-aliasing and upsampling). Thin bright seams and rough
// reflections stay smooth, and the scene can be drawn at a lower resolution than the picture has.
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
uniform highp sampler2D tDepth; uniform mat4 uInvProj; uniform vec2 uNearFar;
float viewZ( float d ) { float n = uNearFar.x, f = uNearFar.y; return n * f / ( ( f - n ) * d - f ); }
vec3 viewPos( ivec2 t ) {
  // Reconstruct at the centre of the texel that supplied the depth.
  vec2 uv = ( vec2( t ) + 0.5 ) / vec2( textureSize( tDepth, 0 ) );
  float d = texelFetch( tDepth, t, 0 ).x;
  vec4 c = uInvProj * vec4( uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0 );
  return c.xyz / c.w;
}`;

// Horizon-based AO (GTAO integral). Half resolution; packs AO and linear depth for the blur.
const AO_FRAG = /* glsl */`
varying vec2 vUv;
${DEPTH}
uniform float uRadius; uniform float uFrame; uniform mat4 uProj;
#define HPI 1.5707963
// directions and distances repeat every 4 x 4 texels, which the blur below then averages out exactly
vec2 noise4( vec2 p ) { vec2 q = mod( floor( p ), 4.0 );
  return fract( vec2( ( mod( q.x + q.y, 4.0 ) * 4.0 + q.x + 0.5 ) / 16.0, ( mod( q.y - q.x + 4.0, 4.0 ) + 0.5 ) / 4.0 ) + uFrame * vec2( 0.61803399, 0.75487767 ) ); }
void main() {
  // Work in full-resolution depth pixels. A half-size pass can land between
  // pixels, so start both sides of each search at the same texel centre.
  ivec2 size = textureSize( tDepth, 0 ), top = size - 1;
  ivec2 center = ivec2( vUv * vec2( size ) );
  vec3 P = viewPos( center );
  if ( - P.z > 60.0 ) { gl_FragColor = vec4( 1.0, 0.0, 0.0, 1.0 ); return; }
  ivec2 x = ivec2( 2, 0 ), y = ivec2( 0, 2 );
  vec3 px = viewPos( min( center + x, top ) ), nx = viewPos( max( center - x, ivec2( 0 ) ) );
  vec3 py = viewPos( min( center + y, top ) ), ny = viewPos( max( center - y, ivec2( 0 ) ) );
  // slope from the side that changes less; at the border of the picture there is only one
  bvec2 lo = equal( center, ivec2( 0 ) ), hi = equal( center, top );
  vec3 dx = ! hi.x && ( lo.x || abs( px.z - P.z ) < abs( nx.z - P.z ) ) ? px - P : P - nx;
  vec3 dy = ! hi.y && ( lo.y || abs( py.z - P.z ) < abs( ny.z - P.z ) ) ? py - P : P - ny;
  vec3 N = normalize( cross( dx, dy ) ), V = normalize( - P );
  float radius = uRadius * clamp( - P.z * 0.35, 0.35, 1.6 );
  float span = clamp( radius * uProj[ 1 ][ 1 ] * 0.5 * float( size.y ) / -P.z, 6.0, 144.0 );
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
        ivec2 pixel = center + ivec2( round( sg * dir * t * t * span ) );
        // Reject the same depth texel before unprojection. Rounding the two
        // positions differently can turn it into an occluder facing the eye.
        if ( pixel == center || pixel != clamp( pixel, ivec2( 0 ), top ) ) continue;
        vec3 d = viewPos( pixel ) - P;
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

// AO goes on the resolved colour: light sources and burnt-out highlights are left alone. Then the frame
// joins the ones before it: a plain average for a still image, reprojection while something moves.
const COMBINE = /* glsl */`
varying vec2 vUv; uniform highp sampler2D tColor; uniform sampler2D tAO; uniform highp sampler2D tPrev;
uniform float uAO; uniform float uBlend; uniform float uTemporal;
uniform vec4 uSize;                 // drawn width and height, picture width and height
uniform vec2 uShift;                // where this frame's samples lie, relative to the picture (uv)
#ifdef NATIVE_SIZE
  uniform vec2 uWeights[ 9 ];       // colour and variance weights for each neighbour
#endif
uniform mat4 uToPrev; uniform mat4 uToPrevCar[ CARS ]; uniform mat4 uToCar[ CARS ]; uniform vec4 uCarAt[ CARS ], uFloor[ CARS ]; uniform int uCars;      // from this frame's clip space
uniform vec4 uFleetAt;                // union of the car rectangles
uniform highp sampler2D tFar; uniform float uFar;                         // distance of the photo backdrop, which leaves no depth
${DEPTH}
uniform vec2 uAOTexel;
float upsampled( vec2 uv, float depth ) {
  float z = - viewZ( depth ) / 60.0;
  vec2 st = uv / uAOTexel - 0.5, f = fract( st ), b = ( floor( st ) + 0.5 ) * uAOTexel;
  float s = 0.0, w = 0.0;
  for ( int i = 0; i < 4; i ++ ) {
    vec2 o = vec2( i & 1, i >> 1 ), a = texture2D( tAO, b + o * uAOTexel ).xy;
    float q = mix( 1.0 - f.x, f.x, o.x ) * mix( 1.0 - f.y, f.y, o.y ) * ( 1.0 / ( 1e-3 + abs( a.y - z ) * 60.0 ) );
    s += a.x * q; w += q;
  }
  return s / max( w, 1e-5 );
}
float luma( vec3 c ) { return dot( c, vec3( 0.2126, 0.7152, 0.0722 ) ); }
vec3 clean( vec3 c ) { c = max( c, vec3( 0.0 ) ); if ( any( isnan( c ) ) || any( isinf( c ) ) ) c = vec3( 0.0 ); return min( c, vec3( 400.0 ) ); }
vec3 occlusion( vec3 c, vec2 uv, float depth ) {
  if ( uAO <= 0.0 ) return vec3( 1.0 );
  float l = luma( c ), ao = upsampled( uv, depth );
  // coloured multi-bounce: bright surfaces brighten their own creases
  vec3 alb = clamp( c * 0.8, vec3( 0.0 ), vec3( 0.75 ) );
  vec3 m = max( vec3( ao ), ( ( ao * ( 2.0404 * alb - 0.3324 ) + ( - 4.7951 * alb + 0.6417 ) ) * ao + ( 2.7552 * alb + 0.6903 ) ) * ao );
  return mix( vec3( 1.0 ), m, uAO * ( 1.0 - smoothstep( 1.4, 4.0, l ) ) );
}
// Highlights are many times brighter than their surroundings. Averaged as they are, one sample of a glint
// outweighs all others and the edge of a seam breaks up into dots; so averages are taken compressed.
vec3 pack( vec3 c ) { return c / ( 1.0 + luma( c ) ); }
vec3 unpack( vec3 c ) { return c / max( 1.0 - luma( c ), 2e-3 ); }
// the picture so far, resampled with a Catmull-Rom filter so that it does not soften from frame to frame
vec3 history( vec2 uv ) {
  vec2 p = uv * uSize.zw, c = floor( p - 0.5 ) + 0.5, f = p - c;
  vec2 w0 = f * ( -0.5 + f * ( 1.0 - 0.5 * f ) ), w1 = 1.0 + f * f * ( -2.5 + 1.5 * f ), w2 = f * ( 0.5 + f * ( 2.0 - 1.5 * f ) ), w3 = f * f * ( -0.5 + 0.5 * f );
  vec2 w = w1 + w2, a = ( c - 1.0 ) / uSize.zw, b = ( c + w2 / w ) / uSize.zw, d = ( c + 2.0 ) / uSize.zw;
  vec4 s = vec4( texture2D( tPrev, b ).rgb, 1.0 ) * w.x * w.y;
  s += vec4( texture2D( tPrev, vec2( b.x, a.y ) ).rgb, 1.0 ) * w.x * w0.y + vec4( texture2D( tPrev, vec2( b.x, d.y ) ).rgb, 1.0 ) * w.x * w3.y;
  s += vec4( texture2D( tPrev, vec2( a.x, b.y ) ).rgb, 1.0 ) * w0.x * w.y + vec4( texture2D( tPrev, vec2( d.x, b.y ) ).rgb, 1.0 ) * w3.x * w.y;
  return max( s.rgb / s.a, vec3( 0.0 ) );
}
// last frame's clip position of what this frame shows at uv; what rides on a car moves with that car
int onCar = 0;                          // 1 the player's (or the only) car, 2 and more the others
vec4 riding( vec2 uv, float depth ) {
  onCar = 0;
  if ( depth >= 1.0 && uFar > 0.5 ) {
    float z = texture2D( tFar, uv ).x, n = uNearFar.x, f = uNearFar.y;
    if ( z > n ) depth = ( f - n * f / z ) / ( f - n );
  }
  vec4 clip = vec4( uv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0 );
  if ( any( lessThan( uv, uFleetAt.xy ) ) || any( greaterThan( uv, uFleetAt.zw ) ) ) return uToPrev * clip;
  for ( int i = 0; i < uCars; i ++ ) {
    if ( any( lessThan( uv, uCarAt[ i ].xy ) ) || any( greaterThan( uv, uCarAt[ i ].zw ) ) ) continue;         // not in the part of the picture this car takes up
    vec4 inCar = uToCar[ i ] * clip; vec3 local = inCar.xyz / inCar.w;
    // its box, wide only where the mirrors are, and down to just above the road, which does not lean with the car
    if ( abs( local.x ) < 2.2 && abs( local.z ) < ( local.y > 0.6 ? 1.1 : 0.98 ) && local.y < 2.0 && dot( uFloor[ i ], clip ) > 0.03 * inCar.w ) { onCar = i + 1; return uToPrevCar[ i ] * clip; }
  }
  return uToPrev * clip;
}
void main() {
  if ( uTemporal < 0.5 ) {
    vec3 c = clean( texture2D( tColor, vUv ).rgb );
    c *= occlusion( c, vUv, texture2D( tDepth, vUv ).x );
    gl_FragColor = vec4( uBlend < 1.0 ? mix( texture2D( tPrev, vUv ).rgb, c, uBlend ) : c, 1.0 );
    return;
  }
  vec2 at = vUv + uShift;
  ivec2 top = ivec2( uSize.xy ) - 1;
  #ifdef NATIVE_SIZE
    ivec2 mid = ivec2( gl_FragCoord.xy );
  #else
    vec2 q = at * uSize.xy, ratio = uSize.zw / uSize.xy;
    ivec2 mid = ivec2( floor( q ) );
  #endif
  ivec2 center = clamp( mid, ivec2( 0 ), top );
  vec3 color = clean( texelFetch( tColor, center, 0 ).rgb );
  float depth = texelFetch( tDepth, center, 0 ).x;
  vec3 ao = occlusion( color, at, depth );
  // how far does this pixel travel? Judged by the surface right here; good enough to choose the filter
  float near = depth; ivec2 nearest = mid;
  vec4 c1 = riding( at, near );
  float own = uBlend < 1.0 && c1.w > 0.0 ? length( ( c1.xy / c1.w * 0.5 + 0.5 - vUv ) * uSize.zw ) : 0.0;
  float fast = smoothstep( 0.5, 8.0, own );
  #ifndef NATIVE_SIZE
  // Drawn small, a pixel has a sample close by only now and then. Standing still that adds up to full
  // sharpness; on the move all pixels must renew evenly, or the grid of samples shows.
  float tight = mix( 2.48, 1.0, fast * smoothstep( 1.0, 1.5, ratio.x ) );
  // Both Gaussians separate into the same three offsets along each axis for the whole neighbourhood.
  vec3 ex = vec3( -1.0, 0.0, 1.0 ) + ( 0.5 - fract( q.x ) ), ey = vec3( -1.0, 0.0, 1.0 ) + ( 0.5 - fract( q.y ) );
  vec3 wx = exp( -tight * ratio.x * ratio.x * ex * ex ), wy = exp( -tight * ratio.y * ratio.y * ey * ey );
  vec3 vx = exp( -0.8 * ex * ex ), vy = exp( -0.8 * ey * ey );
  #endif
  // the nine samples around this pixel: their spread, and the pixel's own value weighted by distance
  vec3 m1 = vec3( 0.0 ), m2 = vec3( 0.0 ), sum = vec3( 0.0 ); float sw = 0.0, mw = 0.0;
  for ( int y = -1; y <= 1; y ++ ) for ( int x = -1; x <= 1; x ++ ) {
    ivec2 t = clamp( mid + ivec2( x, y ), ivec2( 0 ), top );
    bool middle = x == 0 && y == 0;
    vec3 c = pack( ( middle ? color : clean( texelFetch( tColor, t, 0 ).rgb ) ) * ao );
    // the spread is weighted softly too, so that it does not change in steps from sample to sample
    #ifdef NATIVE_SIZE
      vec2 weights = uWeights[ ( y + 1 ) * 3 + x + 1 ];
      float w = weights.x, v = weights.y;
    #else
      float w = wx[x + 1] * wy[y + 1], v = vx[x + 1] * vy[y + 1];
    #endif
    float z = middle ? depth : texelFetch( tDepth, t, 0 ).x;
    m1 += c * v; m2 += c * c * v; mw += v; sum += c * w; sw += w;
    if ( z < near ) { near = z; nearest = t; }
  }
  // where was the nearest surface around here one frame ago?
  vec2 here = ( vec2( nearest ) + 0.5 ) / uSize.xy;
  vec4 was = riding( here, near );
  vec2 move = was.xy / was.w * 0.5 + 0.5 - ( here - uShift ), from = vUv + move;
  bool known = was.w > 0.0 && uBlend < 1.0 && all( greaterThan( from, vec2( 0.0 ) ) ) && all( lessThan( from, vec2( 1.0 ) ) );
  float conf = clamp( sw, 0.0, 1.0 );
  vec3 now = sum / max( sw, 1e-4 );
  if ( ! known && conf < 1.0 ) now = mix( pack( clean( texture2D( tColor, at ).rgb ) * ao ), now, conf );
  // alpha: how far the pixel moved, in pixels, for the blur in the final pass; below zero on a car. The eye
  // follows the cars, so the player's stays sharp and the others half so
  float speed = was.w > 0.0 && uBlend < 1.0 ? min( length( move * uSize.zw ), 900.0 ) : 0.0, tell = onCar > 1 ? - 0.5 * speed - 0.01 : onCar > 0 ? -0.01
    : min( own, 900.0 );      // its own way, not that of a thin thing beside it
  if ( ! known ) { gl_FragColor = vec4( unpack( now ), tell ); return; }
  // an old value that lies outside what is there now belongs to something that has moved away
  vec3 mean = m1 / mw, dev = sqrt( max( m2 / mw - mean * mean, vec3( 0.0 ) ) );
  dev *= mix( 1.9, 1.15, clamp( speed * 0.25, 0.0, 1.0 ) );
  vec3 old = pack( history( from ) ), off = old - mean, over = abs( off ) / max( dev, vec3( 1e-4 ) );
  float far = max( 1.0, max( over.x, max( over.y, over.z ) ) );
  old = mean + off / far;
  gl_FragColor = vec4( unpack( mix( old, now, max( uBlend, fast * ( 0.2 + 0.3 * ( 1.0 - 1.0 / far ) ) ) * mix( conf, 1.0, fast ) ) ), tell );
}`;
// how far away the backdrop is, drawn from its own geometry in its own order
const distance = () => new THREE.ShaderMaterial({ depthTest: false, depthWrite: false, toneMapped: false, blending: THREE.NoBlending,
  vertexShader: 'varying float vZ; void main() { vec4 p = modelViewMatrix * vec4( position, 1.0 ); vZ = - p.z; gl_Position = projectionMatrix * p; }',
  fragmentShader: 'varying float vZ; void main() { gl_FragColor = vec4( vZ, 0.0, 0.0, 1.0 ); }' });
const COPY = 'varying vec2 vUv; uniform sampler2D tSrc; void main() { gl_FragColor = texture2D( tSrc, vUv ); }';

const DOWN = /* glsl */`
varying vec2 vUv; uniform sampler2D tSrc; uniform vec2 uTexel; uniform float uFirst;
float fast = 0.0;                     // alpha: the fastest movement around here (see COMBINE)
vec3 s( float x, float y ) { vec4 c = texture2D( tSrc, vUv + vec2( x, y ) * uTexel ); fast = max( fast, c.a ); return c.rgb; }
float k( vec3 c ) { return uFirst > 0.5 ? 1.0 / ( 1.0 + dot( c, vec3( 0.2126, 0.7152, 0.0722 ) ) ) : 1.0; }
void main() {
  vec3 a = s( -2., 2. ), b = s( 0., 2. ), c = s( 2., 2. ), d = s( -2., 0. ), e = s( 0., 0. ), f = s( 2., 0. );
  vec3 g = s( -2., -2. ), h = s( 0., -2. ), i = s( 2., -2. ), j = s( -1., 1. ), l = s( 1., 1. ), m = s( -1., -1. ), n = s( 1., -1. );
  vec3 g0 = ( j + l + m + n ) * 0.25, g1 = ( a + b + d + e ) * 0.25, g2 = ( b + c + e + f ) * 0.25, g3 = ( d + e + g + h ) * 0.25, g4 = ( e + f + h + i ) * 0.25;
  float w0 = 0.5 * k( g0 ), w1 = 0.125 * k( g1 ), w2 = 0.125 * k( g2 ), w3 = 0.125 * k( g3 ), w4 = 0.125 * k( g4 );
  gl_FragColor = vec4( ( g0 * w0 + g1 * w1 + g2 * w2 + g3 * w3 + g4 * w4 ) / ( w0 + w1 + w2 + w3 + w4 ), fast );
}`;
const UP = /* glsl */`
varying vec2 vUv; uniform sampler2D tSrc; uniform sampler2D tBase; uniform vec2 uTexel; uniform float uMix;
void main() {
  // The interpolated 1:2:1 tent covers four texels on each axis, with weights
  // (1-f, 2-f, 1+f, f). Pair adjacent weights so the hardware does half the work.
  vec2 f = fract( vUv / uTexel - 0.5 ), left = 3.0 - 2.0 * f, right = 1.0 + 2.0 * f;
  vec2 a = vUv - ( f + ( 1.0 - f ) / left ) * uTexel, b = vUv + ( 1.0 - f + f / right ) * uTexel;
  vec3 lo = mix( texture2D( tSrc, a ).rgb, texture2D( tSrc, vec2( b.x, a.y ) ).rgb, right.x * 0.25 );
  vec3 hi = mix( texture2D( tSrc, vec2( a.x, b.y ) ).rgb, texture2D( tSrc, b ).rgb, right.x * 0.25 );
  gl_FragColor = vec4( mix( texture2D( tBase, vUv ).rgb, mix( lo, hi, right.y * 0.25 ), uMix ), 1.0 );
}`;

// All three vertices see the same solar disc. Check depth here so partial
// occlusion by branches costs a few samples per frame, not per pixel.
const SUN_VERT = /* glsl */`
varying vec2 vUv; varying float vGlare;
uniform vec3 uSunScreen; uniform float uAspect; uniform highp sampler2D tDepth;
void main() {
  vUv = uv; gl_Position = vec4( position.xy, 0.0, 1.0 ); vGlare = 0.0;
  if ( uSunScreen.z <= 0.0 ) return;
  vec2 radius = uSunScreen.z / vec2( uAspect, 1.0 );
  for ( int i = 0; i < 17; i ++ ) {
    float a = float( i ) * 2.4;
    vec2 p = uSunScreen.xy + vec2( cos( a ), sin( a ) ) * sqrt( float( i ) / 17.0 ) * radius;
    if ( textureLod( tDepth, p, 0.0 ).r == 1.0 ) vGlare += 1.0 / 17.0;
  }
  vec2 edge = min( uSunScreen.xy, 1.0 - uSunScreen.xy ) / radius;
  vGlare *= smoothstep( -0.5, 1.5, min( edge.x, edge.y ) );
}`;

const FINAL = /* glsl */`
varying float vGlare; uniform vec3 uSunScreen;
varying vec2 vUv; uniform sampler2D tColor; uniform sampler2D tBloom;
uniform vec2 uTexel; uniform float uExposure; uniform float uBloom; uniform float uSharp; uniform float uGrain; uniform float uVignette;
uniform vec3 uTint; uniform float uSat; uniform float uContrast; uniform float uAspect; uniform float uToe;
uniform highp sampler2D tDepth; uniform sampler2D tFast; uniform vec2 uNearFar; uniform mat4 uToPrev; uniform float uShutter; uniform float uSmear;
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
  vec4 pixel = texture2D( tColor, vUv );
  vec3 c = pixel.rgb;
  if ( uSharp > 0.0 ) {
    // contrast-adaptive sharpening on compressed luminance: no halos on highlights
    float m = luma( c ), a = luma( img( vUv + vec2( uTexel.x, 0. ) ) ), b = luma( img( vUv - vec2( uTexel.x, 0. ) ) ), d = luma( img( vUv + vec2( 0., uTexel.y ) ) ), e = luma( img( vUv - vec2( 0., uTexel.y ) ) );
    vec4 q = vec4( a, b, d, e ); q = q / ( 1.0 + q ); float mm = m / ( 1.0 + m );
    float lo = min( mm, min( min( q.x, q.y ), min( q.z, q.w ) ) ), hi = max( mm, max( max( q.x, q.y ), max( q.z, q.w ) ) );
    // Leave smooth gradients and isolated bright points alone. Limit overshoot to a small
    // fraction of this edge's contrast, including where a dark panel meets a reflection.
    float span = hi - lo, contrast = span / ( hi + lo + 0.006 ), detail = mm - dot( q, vec4( 0.25 ) );
    float amt = uSharp * smoothstep( 0.02, 0.12, contrast ) * ( 1.0 - 0.7 * smoothstep( 0.45, 0.90, contrast ) );
    amt *= 1.0 - smoothstep( 0.45, 0.88, abs( detail ) / max( span, 1e-5 ) );
    float t = clamp( mm + amt * detail, lo - span * 0.04, min( hi + span * 0.04, 0.999 ) );
    c *= clamp( t / max( ( 1.0 - t ) * m, 1e-6 ), 0.75, 1.3 );
  }
  // What passes close by while the shutter is open leaves streaks: the road at the camera's feet, verges, posts.
  // Further ahead the same speed moves nothing by more than a pixel, and the road stays sharp.
  if ( uShutter > 0.0 ) {
    float self = pixel.a, car = self < 0.0 ? 1.0 : 0.0, own = min( abs( self ) * uShutter, uSmear );
    float reach = car > 0.0 ? own : max( own, min( texture2D( tFast, vUv ).a * uShutter, uSmear ) );
    if ( reach > 1.25 ) {
      // Something faster beside this pixel is closer to the eye, and its streak lies over it: then the
      // direction is that of a thing at eight metres.
      float d = texture2D( tDepth, vUv ).x, near = ( uNearFar.y - uNearFar.x * uNearFar.y / 8.0 ) / ( uNearFar.y - uNearFar.x );
      vec4 was = uToPrev * vec4( vUv * 2.0 - 1.0, ( own < reach * 0.5 && car < 0.5 ? min( d, near ) : d ) * 2.0 - 1.0, 1.0 );
      vec2 way = ( was.xy / was.w * 0.5 + 0.5 - vUv ) / uTexel;
      way /= max( length( way ), 1e-3 );
      // Centre the taps in equal intervals. With at most one pixel between taps there is
      // no need to jitter them, which used to put moving grain on roadside markings.
      vec4 sum = vec4( 0.0 );
      for ( int i = 0; i < TAPS; i ++ ) {
        float o = ( ( float( i ) + 0.5 ) / float( TAPS ) - 0.5 ) * reach;
        vec4 t = texture2D( tColor, vUv + way * o * uTexel );
        // does the streak of what is seen there come as far as this pixel? No car smears over the road, nor the road over a car.
        float w = ( t.a < 0.0 ) == ( car > 0.5 ) ? clamp( min( abs( t.a ) * uShutter, uSmear ) * 0.5 - abs( o ) + 1.0, 0.0, 1.0 ) : 0.0;
        sum += vec4( t.rgb, 1.0 ) * w;
      }
      // the share of the time in which nothing passed belongs to the pixel itself
      sum += vec4( c, 1.0 ) * ( ( float( TAPS ) - sum.a ) * ( 1.0 - smoothstep( 0.3, 0.9, own / reach ) ) + 0.05 );
      c = mix( c, sum.rgb / sum.a, smoothstep( 1.25, 3.0, reach ) );
    }
  }
  c = mix( c, texture2D( tBloom, vUv ).rgb, uBloom );
  if ( vGlare > 0.0 ) {
    vec2 axis = vec2( uAspect, 1.0 ), p = ( vUv - uSunScreen.xy ) * axis;
    float r = length( p ), a = atan( p.y, p.x + 1e-6 );
    float star = pow( abs( cos( a * 5.0 + 0.38 ) ), 50.0 ) * exp( -r * 18.0 );
    vec2 ghost = p + ( uSunScreen.xy - 0.5 ) * axis * 1.54;
    float ring = 1.0 - smoothstep( 0.0, 0.034, abs( length( ghost ) - 0.064 ) );
    c += vGlare * ( vec3( 1.0, 0.68, 0.33 ) * ( 0.29 / ( 1.0 + 30.0 * r * r ) + star * 1.7 )
                   + vec3( 0.005, 0.017, 0.014 ) * ring );
  }
  vec2 v = ( vUv - 0.5 ) * vec2( uAspect, 1.0 ) / max( uAspect, 1.0 );
  float r2 = dot( v, v );
  c *= uExposure * uTint / pow( 1.0 + uVignette * r2 * 2.2, 2.0 );
  c = max( c - uToe, vec3( 0.0 ) );
  c = agx( c );
  // One quantisation step of stationary dither keeps skies smooth even with film grain off.
  float g = hash( gl_FragCoord.xy ) - 0.5;
  c += g * ( 1.0 / 255.0 + 2.0 * uGrain * ( 1.0 - abs( 2.0 * luma( c ) - 1.0 ) ) );
  gl_FragColor = vec4( c, 1.0 );
}`;

const CARS = 6;                                       // cars whose movement is known, at most
const _eye = new THREE.Vector3(), _at = new THREE.Vector3(), _dir = new THREE.Vector3(), _m = new THREE.Matrix4(), _n = new THREE.Matrix4(), _id = new THREE.Matrix4();
const halton = (i, b) => { let f = 1, r = 0; while (i > 0) { f /= b; r += f * (i % b); i = Math.floor(i / b); } return r; };

export class Pipeline {
  constructor(renderer, scene, camera, { lite = false, still = false } = {}) {
    Object.assign(this, { renderer, scene, camera, lite, temporal: !still });
    renderer.toneMapping = THREE.NoToneMapping;       // the tone curve lives in the final pass
    this.grade = { exposure: 1.45, bloom: 0.045, sharp: 0.70, grain: 0, vignette: 0.30, tint: [1, 1, 1], sat: 1.25, contrast: 1.38, toe: 0, ao: 0.85, aoRadius: 0.22 };
    this.bloom = { strength: 1, threshold: 0 };       // strength scales grade.bloom (kept for the test tools)
    this.overlay = null;                              // (pipeline, camera) => texture: water drawn over the resolved scene (rain.js)
    this.lens = { aperture: 0, focus: 6 };            // aperture radius in metres; only used on still images
    this.maxFrames = still ? 1 : 48;
    this.backdrop = null;                             // the photo round the scene, a mesh that writes no depth
    this.far = { scene: new THREE.Scene(), mesh: null, target: null };
    this.rider = null;                                // the car: what is on it moves with it when it drives
    this.riders = [];                                 // in the race: { matrix, floor (plane of the road under it) } of all cars, the player's first (effects.js)
    this.motion = 0;                                  // seconds the shutter is open; 0 = no motion blur
    this.fresh = 0.10;                                // share of the newest frame while moving; more when parts or rain move
    this.past = false;                                // is there a picture to build on?
    this.count = 0;                                   // frames averaged so far
    this.tick = 0;
    this.shadowLift = 0;                              // softer contrast inside the cabin, 0..1
    this.adapt = 1;                                   // exposure adaptation (cabin / outside)
    this.racing = false;
    this.quality = 1;                                 // resolution scale, set by the governor in main.js
    this.lastView = new THREE.Matrix4(); this.lastProj = new THREE.Matrix4();
    this.before = { vp: new THREE.Matrix4(), cars: Array.from({ length: CARS }, () => new THREE.Matrix4()), n: 0, eye: new THREE.Vector3(), seat: new THREE.Vector3(), dir: new THREE.Vector3() };
    const depth = () => ({ tDepth: { value: null }, uInvProj: { value: new THREE.Matrix4() }, uNearFar: { value: new THREE.Vector2() } });
    this.aoPass = pass(AO_FRAG, { ...depth(), uRadius: { value: 0.2 }, uFrame: SHADE.uNoiseFrame, uProj: { value: new THREE.Matrix4() } },
      { SLICES: lite ? 1 : 2, STEPS: lite ? 4 : 5, PI_: 3.14159265 });
    this.blurPass = pass(AO_BLUR, { tAO: { value: null }, uDir: { value: new THREE.Vector2() } });
    this.combine = pass(COMBINE, { ...depth(), tColor: { value: null }, tAO: { value: null }, tPrev: { value: null }, uAO: { value: 0 }, uBlend: { value: 1 }, uAOTexel: { value: new THREE.Vector2() }, uFleetAt: { value: new THREE.Vector4() },
      uTemporal: { value: 0 }, uSize: { value: new THREE.Vector4() }, uShift: { value: new THREE.Vector2() }, uToPrev: { value: new THREE.Matrix4() }, uToPrevCar: { value: Array.from({ length: CARS }, () => new THREE.Matrix4()) }, uToCar: { value: Array.from({ length: CARS }, () => new THREE.Matrix4()) }, uCarAt: { value: Array.from({ length: CARS }, () => new THREE.Vector4(0, 0, 1, 1)) }, uFloor: { value: Array.from({ length: CARS }, () => new THREE.Vector4()) }, uCars: { value: 0 }, tFar: { value: null }, uFar: { value: 0 } }, { CARS });
    this.copy = pass(COPY, { tSrc: { value: null } });
    if (lite) {
      this.combine.material.defines.NATIVE_SIZE = 1;
      this.combine.material.uniforms.uWeights = { value: new Float32Array(18) };
    }
    this.down = pass(DOWN, { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() }, uFirst: { value: 0 } });
    this.up = pass(UP, { tSrc: { value: null }, tBase: { value: null }, uTexel: { value: new THREE.Vector2() }, uMix: { value: 0.6 } });
    this.final = pass(FINAL, { uSunScreen: { value: new THREE.Vector3() }, tColor: { value: null }, tBloom: { value: null }, uTexel: { value: new THREE.Vector2() }, uExposure: { value: 1 }, uBloom: { value: 0 },
      uSharp: { value: 0 }, uGrain: { value: 0 }, uVignette: { value: 0 }, uTint: { value: new THREE.Vector3(1, 1, 1) }, uSat: { value: 1 }, uContrast: { value: 1 },
      uAspect: { value: 1 }, uToe: { value: 0 }, tDepth: { value: null }, tFast: { value: null }, uNearFar: { value: new THREE.Vector2() }, uToPrev: { value: new THREE.Matrix4() }, uShutter: { value: 0 }, uSmear: { value: 0 } }, { TAPS: lite ? 6 : 8 });
    this.final.material.vertexShader = SUN_VERT;
  }

  // Where is car i now? In the race the cars are instances and say so themselves; no matrix stands for the rider.
  carMatrix(i) { if (this.riders[i]?.matrix) return this.riders[i].matrix; this.rider?.updateWorldMatrix(true, false); return this.rider?.matrixWorld || _id; }

  // The scene is drawn at W x H = quality x window. The picture is put together at OW x OH: the full window,
  // or on phones the same size as the scene.
  setSize(w, h, dpr) {
    this.viewportHeight = h;
    const at = k => [Math.max(2, Math.round(w * dpr * k)), Math.max(2, Math.round(h * dpr * k))];
    const [W, H] = at(this.quality), [OW, OH] = at(this.lite || !this.temporal ? this.quality : 1);
    const hdr = { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false };
    // On a phone the race already integrates jittered samples across frames.
    // Avoid a second multisample HDR + depth pair and its full-screen resolve.
    const samples = this.lite && this.racing ? 0 : 4;
    if (W !== this.W || H !== this.H || samples !== this.scenePass?.samples) {
      this.W = W; this.H = H;
      this.scenePass?.depthTexture?.dispose(); this.scenePass?.dispose(); this.ao?.forEach(t => t.dispose());
      const depthTexture = new THREE.DepthTexture(W, H, THREE.UnsignedIntType);
      this.scenePass = new THREE.WebGLRenderTarget(W, H, { ...hdr, depthBuffer: true, samples, depthTexture });
      // Only visibility and linear depth pass between the two bilateral filters.
      const aoOpt = { ...hdr, format: THREE.RGFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter };
      this.ao = [0, 1].map(() => new THREE.WebGLRenderTarget(Math.ceil(W / 2), Math.ceil(H / 2), aoOpt));
      this.invalidate();
    }
    if (OW !== this.OW || OH !== this.OH) {
      const old = this.accum, same = old && Math.abs(OW / OH - this.OW / this.OH) < 0.01;
      this.OW = OW; this.OH = OH;
      this.mips?.flat().forEach(t => t.dispose());
      this.accum = [0, 1].map(() => new THREE.WebGLRenderTarget(OW, OH, hdr));
      this.mips = [];
      for (let i = 0, mw = OW >> 1, mh = OH >> 1; i < (this.lite ? 5 : 6) && mw > 8 && mh > 8; i++, mw >>= 1, mh >>= 1)
        this.mips.push([new THREE.WebGLRenderTarget(mw, mh, hdr), new THREE.WebGLRenderTarget(mw, mh, hdr)]);
      // carry the picture over, so a change of resolution does not show as a jump
      if (same && this.past) { this.copy.material.uniforms.tSrc.value = old[0].texture; this.draw(this.copy, this.accum[0]); } else this.past = false;
      old?.forEach(t => t.dispose());
      this.invalidate();
    }
  }

  // something visible changed: start over / blend the change in over a few frames
  invalidate() { this.count = 0; }
  nudge() { this.count = Math.min(this.count, 5); }
  // a different scene: nothing of the old picture may show through
  cut() { this.count = 0; this.past = false; }
  get settled() { return this.count >= this.maxFrames; }

  // While the camera moves, the picture of the ground and the houses in the photo moves with their distance.
  measureBackdrop(cam) {
    const F = this.far, B = this.backdrop, on = !!B?.visible && !!B.parent;
    this.combine.material.uniforms.uFar.value = on ? 1 : 0;
    if (!on) return;
    if (!F.mesh) { F.mesh = new THREE.Mesh(B.geometry, distance()); F.mesh.frustumCulled = false; F.mesh.matrixAutoUpdate = false; F.scene.add(F.mesh); }
    const { width, height } = this.ao[0];
    F.target ||= new THREE.WebGLRenderTarget(width, height, { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    F.target.setSize(width, height);
    B.updateWorldMatrix(true, false);
    F.mesh.geometry = B.geometry; F.mesh.matrix.copy(B.matrixWorld); F.mesh.material.side = B.material.side;
    this.renderer.setRenderTarget(F.target); this.renderer.clear(); this.renderer.render(F.scene, cam);
    this.combine.material.uniforms.tFar.value = F.target.texture;
  }

  // the rectangle of the picture (uv) in which a car can be seen
  frameCar(car, out) {
    const m = _n.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse).multiply(car).elements;
    // A car wholly behind the eye can't own a pixel. Only one straddling
    // the eye plane needs the full-screen fallback below.
    const farthest = m[15] + 2.25 * Math.abs(m[3]) + 2.05 * Math.max(0, m[7]) + 1.15 * Math.abs(m[11]);
    if (farthest < 0) return out.set(1, 1, 0, 0);
    let x0 = 1, y0 = 1, x1 = 0, y1 = 0;
    for (let k = 0; k < 8; k++) {
      const x = k & 1 ? 2.25 : -2.25, y = k & 2 ? 2.05 : 0, z = k & 4 ? 1.15 : -1.15, w = m[3] * x + m[7] * y + m[11] * z + m[15];
      if (w < 0.05) return out.set(0, 0, 1, 1);            // reaches behind the lens
      const u = (m[0] * x + m[4] * y + m[8] * z + m[12]) / w * 0.5 + 0.5, v = (m[1] * x + m[5] * y + m[9] * z + m[13]) / w * 0.5 + 0.5;
      x0 = Math.min(x0, u); x1 = Math.max(x1, u); y0 = Math.min(y0, v); y1 = Math.max(y1, v);
    }
    return out.set(x0 - 0.004, y0 - 0.004, x1 + 0.004, y1 + 0.004);
  }

  draw(quad, target) { this.renderer.setRenderTarget(target); quad.render(this.renderer); }

  // Is there anything to draw? moving: the scene itself is animating. False when the finished still
  // image can stay on screen.
  wake(moving) {
    const cam = this.camera;
    cam.updateMatrixWorld();
    // damped controls never quite stop: ignore movements far below a pixel
    const same = (a, b) => a.elements.every((v, i) => Math.abs(v - b.elements[i]) < 4e-5);
    if (moving || !same(this.lastView, cam.matrixWorld) || !same(this.lastProj, cam.projectionMatrix)) {
      this.count = 0;
      this.lastView.copy(cam.matrixWorld); this.lastProj.copy(cam.projectionMatrix);
    }
    return this.maxFrames === 1 || !this.settled;
  }

  render(dt) {
    const { renderer: r, camera: cam, grade: G } = this;
    if (this.maxFrames === 1) this.count = 0;
    const n = this.count, full = this.W === this.OW, refine = n > 0 && full, merge = this.temporal && !refine;
    const vary = refine || merge;                       // noise needs several frames to average out
    // The step from one pattern to the next must change too: with a constant one the pattern keeps up with things
    // that move at the right speed, and shows on them as a grid of dots instead of averaging out.
    const t = this.tick % 128; if (vary) this.tick++;
    SHADE.uNoiseFrame.value = vary ? t * (t + 1) / 2 % 64 : 0;
    SHADE.uJitter.value = refine ? Math.min(1, 0.25 + n / 40) : merge ? 0.25 : 0;            // on steel strong noise needs many frames, or it shows as a weave
    // sub-pixel + lens offsets
    const saved = { p: cam.position.clone(), proj: cam.projectionMatrix.clone(), inv: cam.projectionMatrixInverse.clone() };
    const c = this.combine.material.uniforms, B4 = this.before;
    if (vary) {
      const E = cam.projectionMatrix.elements, i = merge ? this.tick % 32 + 1 : n, span = refine ? 0.8 : 1;
      const x = (halton(i, 2) - 0.5) * span, y = (halton(i, 3) - 0.5) * span;
      E[8] += x * 2 / this.W; E[9] += y * 2 / this.H;
      c.uShift.value.set(-x / this.W, -y / this.H);
      // On phones both buffers always match, even under the resolution governor.
      // Subpixel jitter stays inside the pixel and both Gaussian kernels are
      // constant across the whole image. Compute them once per frame.
      if (merge && this.lite) {
        const weights = c.uWeights.value;
        let k = 0;
        for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
          const d2 = (i + x) ** 2 + (j + y) ** 2;
          weights[k++] = Math.exp(-2.48 * d2); weights[k++] = Math.exp(-0.8 * d2);
        }
      }
      if (refine && this.lens.aperture > 0) {
        const a = halton(n, 5) * Math.PI * 2, q = Math.sqrt(halton(n, 7)) * this.lens.aperture;
        const x = Math.cos(a) * q, y = Math.sin(a) * q;
        cam.translateX(x); cam.translateY(y);
        E[8] -= E[0] * x / this.lens.focus; E[9] -= E[5] * y / this.lens.focus;
        cam.updateMatrixWorld();
      }
      cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
    }
    if (merge) {
      // a cut to another viewpoint has nothing in common with the last picture
      const e = cam.matrixWorld.elements, eye = _eye.set(e[12], e[13], e[14]), dir = _dir.set(-e[8], -e[9], -e[10]);
      const car = this.carMatrix(0);
      // at speed a camera that follows the car covers metres per frame: the way seen from the car counts then
      const way = Math.min(eye.distanceTo(B4.eye), _at.copy(eye).applyMatrix4(_m.copy(car).invert()).distanceTo(B4.seat));
      if (way > 1.2 || dir.dot(B4.dir) < 0.9) this.past = false;
      _m.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse).invert();            // clip space to world
      c.uToPrev.value.multiplyMatrices(B4.vp, _m);
      const cars = c.uCars.value = Math.min(CARS, this.riders.length || 1);
      const bounds = c.uFleetAt.value.set(1, 1, 0, 0);
      for (let i = 0; i < cars; i++) {
        const now = this.carMatrix(i), rect = this.frameCar(now, c.uCarAt.value[i]);
        if (rect.x > rect.z || rect.y > rect.w) continue;
        bounds.x = Math.min(bounds.x, rect.x); bounds.y = Math.min(bounds.y, rect.y);
        bounds.z = Math.max(bounds.z, rect.z); bounds.w = Math.max(bounds.w, rect.w);
        const to = c.uToCar.value[i].copy(now).invert().multiply(_m);
        c.uToPrevCar.value[i].multiplyMatrices(B4.vp, i < B4.n ? B4.cars[i] : now).multiply(to);
        // the plane taken from the world to clip space; without a road, the car's own floor
        const F = this.riders[i]?.floor, E = to.elements, f = c.uFloor.value[i];
        if (F) f.copy(F).applyMatrix4(_n.copy(_m).transpose()); else f.set(E[1], E[5], E[9], E[13]);
      }
    }
    if (merge && this.past) { const again = r.shadowMap.needsUpdate; r.shadowMap.needsUpdate = false; this.measureBackdrop(cam); r.shadowMap.needsUpdate = again; }
    r.setRenderTarget(this.scenePass);
    r.clear();
    r.render(this.scene, cam);
    const lit = this.overlay?.(this, cam) || this.scenePass.texture;

    const near = cam.near, far = cam.far;
    const setDepth = u => { u.tDepth.value = this.scenePass.depthTexture; u.uInvProj.value.copy(cam.projectionMatrixInverse); u.uNearFar.value.set(near, far); };
    if (G.ao > 0) {
      const u = this.aoPass.material.uniforms, [A, B] = this.ao;
      setDepth(u); u.uProj.value.copy(cam.projectionMatrix); u.uRadius.value = G.aoRadius;
      this.draw(this.aoPass, A);
      const b = this.blurPass.material.uniforms;
      b.tAO.value = A.texture; b.uDir.value.set(1 / A.width, 0); this.draw(this.blurPass, B);
      b.tAO.value = B.texture; b.uDir.value.set(0, 1 / A.height); this.draw(this.blurPass, A);
    }
    setDepth(c);
    c.tColor.value = lit; c.tAO.value = this.ao[0].texture; c.uAO.value = G.ao; c.uAOTexel.value.set(1 / this.ao[0].width, 1 / this.ao[0].height);
    c.tPrev.value = this.accum[0].texture; c.uTemporal.value = merge ? 1 : 0; c.uSize.value.set(this.W, this.H, this.OW, this.OH);
    // the merged picture is a good start for the still image and counts as three frames
    c.uBlend.value = refine ? 1 / ((this.temporal ? Math.max(n, 3) : n) + 1) : merge && this.past ? this.fresh : 1;
    this.draw(this.combine, this.accum[1]);
    this.accum.reverse();
    const image = this.accum[0].texture;
    cam.position.copy(saved.p); cam.projectionMatrix.copy(saved.proj); cam.projectionMatrixInverse.copy(saved.inv); cam.updateMatrixWorld();
    { const e = cam.matrixWorld.elements; B4.eye.set(e[12], e[13], e[14]); B4.dir.set(-e[8], -e[9], -e[10]); B4.n = Math.min(CARS, this.riders.length || 1);
      for (let i = 0; i < B4.n; i++) B4.cars[i].copy(this.carMatrix(i));
      B4.seat.copy(B4.eye).applyMatrix4(_m.copy(B4.cars[0]).invert()); B4.vp.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse); }
    this.past = true;

    const strength = G.bloom * this.bloom.strength;
    if (strength > 0) {
      let src = image, sw = this.OW, sh = this.OH;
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
    f.tColor.value = image; f.uTexel.value.set(1 / this.OW, 1 / this.OH); f.uExposure.value = r.toneMappingExposure * G.exposure * this.adapt; f.uBloom.value = strength;
    f.uSharp.value = G.sharp * (merge ? 1.18 : 1); f.uGrain.value = G.grain; f.uVignette.value = G.vignette; f.uTint.value.fromArray(G.tint); f.uSat.value = G.sat; f.uContrast.value = G.contrast * (1 - 0.17 * this.shadowLift);
    // the shutter is open for a part of the frame, however long that is
    f.uShutter.value = merge && strength > 0 && this.mips.length && dt > 0 && this.motion > 0 ? Math.min(1.2, this.motion / dt) : 0;
    f.uSmear.value = Math.min(this.final.material.defines.TAPS, this.OH * 0.009);
    f.tFast.value = this.mips[Math.min(1, this.mips.length - 1)]?.[0].texture ?? null; f.uNearFar.value.set(near, far);
    f.tDepth.value = this.scenePass.depthTexture; f.uToPrev.value.copy(c.uToPrev.value);
    const sun = f.uSunScreen.value;
    sun.set(0, 0, 0);
    if (this.sun) {
      sun.copy(this.sun).transformDirection(cam.matrixWorldInverse);
      if (sun.z < 0) {
        sun.applyMatrix4(cam.projectionMatrix);
        sun.set(0.5 * (1 + sun.x), 0.5 * (1 + sun.y), 0.00234 * cam.projectionMatrix.elements[5]);
        if (sun.x < 0 || sun.x > 1 || sun.y < 0 || sun.y > 1) sun.z = 0;
      } else sun.z = 0;
    }
    f.uAspect.value = this.OW / this.OH; f.uToe.value = G.toe;
    this.draw(this.final, null);
    this.count = n + 1;
  }
}
