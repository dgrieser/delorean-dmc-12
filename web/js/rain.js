// Rain, washer spray and everything wet: falling drops, water on the glass that the wipers really
// clear, wet ground with ripples, splashes. Bodywork beads are in wet.js.
//
// Water on glass is simulated in glass coordinates, one flat "pane" per window, all panes packed in
// one atlas. Every drop that matters is an entry in a list on the CPU: it lands, grows by merging,
// runs once it is too heavy for the slope, leaves a trail, and is taken away by the blade that passes
// over it. The list is drawn into a small index map that stores, per texel, where the drop covering
// it is and how big; the glass shader rebuilds the exact shape from that, so drops stay crisp from
// 30 cm as well as from 10 m. A second map holds the fine spray (R), the thin film left by blades,
// washer and runnels (G) and the drying streaks behind a blade (B).
//
// All of it is drawn over the finished scene image (post.js calls `overlay`), because water bends
// what is behind it. Dry, nothing here runs.
import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { SHADE } from './shading.js';
import { WET } from './wet.js';
import { LAMP } from './lamp-optics.js';
import { groundEnd } from './groundproj.js';

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const rnd = Math.random;

// --- shaders ------------------------------------------------------------------------------------
const VERT = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4( position.xy, 0.0, 1.0 ); }';

const HASH = /* glsl */`
vec4 hash4( vec2 p ) {
  vec4 q = fract( p.xyxy * vec4( 0.1031, 0.1030, 0.0973, 0.1099 ) ); q += dot( q, q.wzxy + 33.33 );
  return fract( ( q.xxyz + q.yzzw ) * q.zywx );
}`;

// What the weather does to light: an overcast sky is dimmer and has lost its blue.
const WEATHER = /* glsl */`
uniform vec4 uWeather;         // grey, dim, haze per metre, 0
uniform vec3 uHaze;
vec3 overcast( vec3 c ) {
  float l = dot( c, vec3( 0.2126, 0.7152, 0.0722 ) );
  l = l / ( 1.0 + uWeather.x * 0.35 * l );              // the bright clouds even out
  float lamp = smoothstep( 0.45, 0.80, ( c.r - c.b ) / max( c.r, 1e-4 ) ) * smoothstep( 0.35, 0.9, c.r );      // lit red and amber lenses keep their colour
  return mix( c, l * vec3( 0.95, 1.0, 1.06 ), uWeather.x * ( 1.0 - lamp ) ) * uWeather.y;
}`;

const DEPTH = /* glsl */`
uniform highp sampler2D tDepth; uniform vec2 uRes; uniform vec2 uNearFar;
float sceneZ( vec2 uv ) { float d = textureLod( tDepth, uv, 0.0 ).x; return uNearFar.x * uNearFar.y / ( uNearFar.y - ( uNearFar.y - uNearFar.x ) * d ); }`;

// The scene's reflection map in any direction, as the materials see it.
const SKY = /* glsl */`
#include <common>
#include <cube_uv_reflection_fragment>
uniform sampler2D envMap; uniform mat3 uEnvRot; uniform float uEnvGain;
uniform vec4 uBoxMin; uniform vec3 uBoxMax; uniform vec3 uProbe;
${WEATHER}
vec3 sky( vec3 R, vec3 P, float rough ) {
  if ( uBoxMin.w > 0.5 ) {
    vec3 S = mix( vec3( 1e-4 ), R, step( vec3( 1e-4 ), abs( R ) ) ), f = max( ( uBoxMax - P ) / S, ( uBoxMin.xyz - P ) / S );
    R = P + R * min( min( f.x, f.y ), f.z ) - uProbe;
  }
  vec3 c = overcast( textureCubeUV( envMap, uEnvRot * R, rough ).rgb * uEnvGain );
  // the same haze the picture has (COPY), or reflections that leave the frame would jump
  return uWeather.z > 0.0 ? mix( c, uHaze, 1.0 - exp( - uWeather.z * mix( 45.0, 170.0, smoothstep( 0.06, 0.40, R.y ) ) ) ) : c;
}`;

const COPY = /* glsl */`
varying vec2 vUv; uniform sampler2D tScene; uniform mat4 uUnproject; uniform vec4 uEye; ${DEPTH} ${WEATHER}
// The photo backdrop has no depth: its floor is where the ray meets the ground, its trees and walls
// stand some 45 m away (uEye.w; much further on the open road), the sky behind them further.
float away( vec2 uv ) {
  float z = sceneZ( uv ); if ( z < uNearFar.y * 0.98 ) return min( z, uEye.w );
  vec4 w = uUnproject * vec4( uv * 2.0 - 1.0, 1.0, 1.0 ); float y = normalize( w.xyz / w.w - uEye.xyz ).y;
  return y < -0.002 ? min( uEye.y / - y, uEye.w ) : mix( uEye.w, 170.0, smoothstep( 0.06, 0.40, y ) );
}
void main() {
  vec3 c = min( max( textureLod( tScene, vUv, 0.0 ).rgb, vec3( 0.0 ) ), vec3( 400.0 ) );
  if ( c.r != c.r || c.g != c.g || c.b != c.b ) c = vec3( 0.0 );
  if ( uWeather.x > 0.0 || uWeather.z > 0.0 ) {
    c = overcast( c );
    c = mix( c, uHaze, 1.0 - exp( - away( vUv ) * uWeather.z ) );
  }
  gl_FragColor = vec4( c, 1.0 );
}`;
const DOWN = /* glsl */`
varying vec2 vUv; uniform sampler2D tScene; uniform vec2 uTexel;
void main() {
  vec3 c = vec3( 0.0 );
  for ( int i = 0; i < 4; i ++ ) c += min( textureLod( tScene, vUv + ( vec2( i & 1, i >> 1 ) - 0.5 ) * 2.0 * uTexel, 0.0 ).rgb, vec3( 40.0 ) );
  gl_FragColor = vec4( c * 0.25, 1.0 );
}`;

// Index map: each drop writes (offset to its centre, radius, seed + stretch) into the texels it touches.
const DROP_V = /* glsl */`
attribute vec4 drop; attribute vec3 look; uniform vec2 uAtlas; uniform vec2 uFlowDir[ PANES ]; varying vec3 vDrop; varying vec2 vLook; varying vec2 vFlow;
void main() {
  float reach = drop.z * ( 1.15 + look.y * 3.0 ) + 1.0;
  vDrop = drop.xyz; vLook = look.xy; vFlow = uFlowDir[ int( look.z + 0.5 ) ];
  gl_Position = vec4( ( drop.xy + position.xy * 2.0 * reach ) / uAtlas * 2.0 - 1.0, 0.0, drop.z > 0.0 ? 1.0 : 0.0 );
}`;
const DROP_F = /* glsl */`
varying vec3 vDrop; varying vec2 vLook; varying vec2 vFlow;
void main() {
  vec2 d = vDrop.xy - gl_FragCoord.xy;
  float along = - dot( d, vFlow ), across = dot( d, vec2( - vFlow.y, vFlow.x ) );
  if ( along < 0.0 ) along /= 1.0 + 2.6 * vLook.y;                // the tail
  if ( length( vec2( along, across ) ) > vDrop.z * 1.2 + 0.75 ) discard;
  gl_FragColor = vec4( d, vDrop.z, floor( vLook.y * 31.0 ) + vLook.x * 0.96 );
}`;

// Wetness map: spray builds up, films drain and dry, blades clear what they pass over.
const STATE = /* glsl */`
varying vec2 vUv; uniform sampler2D tPrev; uniform vec4 uStep; uniform vec4 uFront; uniform vec4 uBlade[ 4 ]; uniform vec2 uLen; uniform vec4 uCarry; uniform vec2 uFlow;
// uStep: dt, rain, texel size (m), drying; uFront: pane rectangle in uv; uBlade: centre + direction, now and before
void main() {
  vec4 c = textureLod( tPrev, vUv, 0.0 );
  float dt = uStep.x;
  c.r += uStep.y * mod( c.a, 2.0 ) * dt * 0.26 - uStep.w * dt * 0.045;
  c.g = max( c.g, 0.0 ) * exp( - dt * ( 0.95 + 0.7 * c.g ) ) - dt * 0.02;
  c.b -= dt * ( 0.38 + 0.6 * uStep.w );
  vec2 q = ( vUv - uFront.xy ) * uFront.zw;               // metres in the windscreen pane
  if ( vUv.x < uFront.x + 1.0 / uFront.z * uLen.y && q.x >= 0.0 && q.y >= 0.0 && uLen.x > 0.0 ) {
    // film drains down the slope (or is blown up it)
    vec4 above = textureLod( tPrev, vUv + uFlow * dt / uFront.zw * -1.0, 0.0 );
    c.g = mix( c.g, max( c.g, above.g * 0.97 ), 0.5 );
    for ( int i = 0; i < 2; i ++ ) {
      vec4 B = uBlade[ i * 2 ], O = uBlade[ i * 2 + 1 ];
      vec2 d = q - B.xy, e = q - O.xy;
      float a = dot( d, B.zw ), b = d.y * B.z - d.x * B.w, a0 = dot( e, O.zw ), b0 = e.y * O.z - e.x * O.w;
      float along = min( abs( a ), abs( a0 ) );
      float carry = i == 0 ? uCarry.x : uCarry.y, dir = i == 0 ? uCarry.z : uCarry.w;
      if ( along < uLen.x ) {
        bool swept = b * b0 < 0.0 && dir != 0.0;
        if ( swept || abs( b ) < 0.003 ) {
          float wet = clamp( c.r * 0.9 + c.g + carry * 0.35, 0.0, 1.0 );
          if ( c.r > 0.004 ) c.a = mod( c.a + 2.0, 32.0 );            // the next drops land elsewhere
          c.r = 0.0; c.g = dir != 0.0 ? min( c.g, 0.30 * wet ) : 0.0; if ( dir != 0.0 ) c.b = max( c.b * 0.6, wet );
        } else if ( dir != 0.0 ) {
          // the wave the blade pushes ahead of it (b shrinks as the arm swings up)
          float lead = - b * dir;
          if ( lead > 0.0 && lead < 0.016 ) c.g = max( c.g, carry * smoothstep( 0.016, 0.004, lead ) * smoothstep( uLen.x, uLen.x * 0.93, along ) );
        }
      } else if ( along < uLen.x + 0.007 && b * b0 < 0.0 && dir != 0.0 ) c.g = max( c.g, 0.25 + 0.6 * carry );
    }
  }
  c.rgb = clamp( c.rgb, 0.0, 1.0 );
  gl_FragColor = c;
}`;
const STAMP_V = 'attribute vec4 stamp; uniform vec2 uAtlas; varying vec2 vQ; varying float vG; void main() { vQ = position.xy * 2.0; vG = stamp.w; gl_Position = vec4( ( stamp.xy + vQ * stamp.z ) / uAtlas * 2.0 - 1.0, 0.0, 1.0 ); }';
const STAMP_F = 'varying vec2 vQ; varying float vG; void main() { float k = smoothstep( 1.0, 0.25, length( vQ ) ); if ( k <= 0.0 ) discard; gl_FragColor = vec4( 0.0, vG * k, 0.0, k ); }';

const GLASS_V = /* glsl */`
attribute vec2 atlas; attribute vec2 metres; attribute vec3 tang; attribute float pane;
uniform vec2 uFlowDir[ PANES ];
varying vec2 vAt; varying vec2 vM; varying vec3 vN; varying vec3 vT; varying vec3 vV; varying vec3 vW; varying vec2 vFlow; varying float vPane;
void main() {
  vAt = atlas; vM = metres; vPane = pane; vFlow = uFlowDir[ int( pane + 0.5 ) ];
  vec4 w = modelMatrix * vec4( position, 1.0 ), v = viewMatrix * w;
  vW = w.xyz; vV = v.xyz;
  vN = normalize( mat3( viewMatrix ) * ( mat3( modelMatrix ) * normal ) ); vT = normalize( mat3( viewMatrix ) * ( mat3( modelMatrix ) * tang ) );
  gl_Position = projectionMatrix * v;
}`;
const GLASS_F = /* glsl */`
precision highp float;
varying vec2 vAt; varying vec2 vM; varying vec3 vN; varying vec3 vT; varying vec3 vV; varying vec3 vW; varying vec2 vFlow; varying float vPane;
uniform sampler2D tDrops; uniform sampler2D tState; uniform sampler2D tBlur; uniform sampler2D tNoise;
uniform mat4 projectionMatrix; uniform vec2 uInvAtlas; uniform float uMpt; uniform vec4 uPivot; uniform float uTime; uniform vec3 uSunDir; uniform vec3 uSunCol; uniform float uBlurMax;
${DEPTH} ${HASH} ${SKY}

// Outline and dome of one drop. d in radii; returns coverage, t = outward slope (0 centre, 1 rim).
float dome( vec2 d, float seed, float stretch, float r, float aa, out vec2 t ) {
  if ( stretch > 0.0 ) {
    // a running drop: round in front, drawn out to a tail behind
    float along = dot( d, vFlow ), across = dot( d, vec2( - vFlow.y, vFlow.x ) );
    float back = max( - along, 0.0 );
    along /= along > 0.0 ? 1.0 : 1.0 + 2.6 * stretch;
    across *= 1.0 + stretch * back * 0.35;
    d = vFlow * along + vec2( - vFlow.y, vFlow.x ) * across;
  }
  float l = length( d ); vec2 e = d / max( l, 1e-4 );
  vec3 w = fract( seed * vec3( 7.13, 13.7, 29.1 ) ) - 0.5;
  float big = smoothstep( 0.0010, 0.0035, r );
  float rim = 1.0 + ( 0.10 + 0.24 * big ) * ( w.x * ( e.x * e.x - e.y * e.y ) + w.y * 2.0 * e.x * e.y ) + 0.30 * big * w.z * e.x * ( e.x * e.x - 3.0 * e.y * e.y ) - 0.10 * big * e.y;
  l /= rim;
  t = e * pow( min( l, 1.0 ), 1.0 + 0.9 * big );           // big drops flatten on top
  return 1.0 - smoothstep( 1.0 - aa, 1.0 + aa * 0.25, l );
}
// fine spray: one droplet per cell, showing once the glass there is wet enough
float spray( vec2 p, float cell, float r0, float r1, float full, float px, out vec2 t ) {
  p.x += cell * fract( floor( p.y / cell ) * 0.618 );        // no straight columns
  vec2 id = floor( p / cell ), o = ( id + 0.5 ) * cell - p;
  vec4 w = texelFetch( tState, ivec2( ( vAt + o / uMpt ) * 0.5 ), 0 ); float grow = w.r;
  vec4 h = hash4( id + vPane * 61.0 + cell * 9973.0 + floor( w.a * 0.5 ) * 7.0 );
  float r = mix( r0, r1, h.z * h.z ) * smoothstep( h.w * 0.86, h.w * 0.86 + 0.14, grow );
  t = vec2( 0.0 );
  if ( r < r0 * 0.4 || fract( h.x * 41.0 + h.y * 17.0 ) > full ) return 0.0;
  vec2 d = ( - o - ( h.xy - 0.5 ) * ( cell - 2.0 * r ) ) / r;
  return dome( d, h.x, 0.0, r, clamp( px / r, 0.03, 1.0 ), t ) * min( 1.0, r / px );
}
vec3 behind( vec2 uv, float lod ) { return textureLod( tBlur, clamp( uv, 0.002, 0.998 ), min( lod, uBlurMax ) ).rgb; }

void main() {
  vec2 suv = gl_FragCoord.xy / uRes;
  if ( gl_FragCoord.z > textureLod( tDepth, suv, 0.0 ).x + 2e-6 ) discard;
  vec2 fw = fwidth( vM ); float px = max( max( fw.x, fw.y ) * 0.6, 0.00015 );       // metres per pixel
  vec4 st = textureLod( tState, vAt * uInvAtlas, 0.0 );
  vec4 id = texelFetch( tDrops, ivec2( vAt ), 0 );

  vec2 tilt = vec2( 0.0 ), t2; float cover = 0.0, r = 0.0006;
  if ( id.z > 0.0 ) {
    r = id.z * uMpt;
    vec2 d = ( vAt - ( floor( vAt ) + 0.5 + id.xy ) ) / id.z;
    cover = dome( d, fract( id.w ) / 0.96, floor( id.w ) / 31.0, r, clamp( px / r, 0.02, 1.0 ), tilt ) * min( 1.0, r / px );
  }
  float fine = 1.0 - smoothstep( 0.0007, 0.0022, px );
  float bold = 1.0 - smoothstep( 0.0016, 0.0050, px );
  if ( cover < 0.6 && st.r > 0.01 && bold > 0.0 ) {
    float c2 = spray( vM + 0.0063, 0.0088, 0.0008, 0.0040, 0.55, px, t2 ) * bold;
    if ( c2 > cover ) { cover = c2; tilt = t2; r = 0.002; }
  }
  if ( cover < 0.6 && st.r > 0.01 && fine > 0.0 ) {
    float c2 = spray( vM, 0.0046, 0.0004, 0.0016, 0.75, px, t2 ) * fine;
    if ( c2 > cover ) { cover = c2; tilt = t2; r = 0.001; }
    if ( cover < 0.6 ) { c2 = spray( vM + 0.0171, 0.0021, 0.00016, 0.0006, 0.9, px, t2 ) * fine; if ( c2 > cover ) { cover = c2; tilt = t2; r = 0.0004; } }
  }

  // the sheet between the drops: ripples of uneven thickness, drying streaks behind the blades
  vec2 wave = vec2( 0.0 ); float film = st.g;
  if ( film > 0.004 ) {
    vec2 q = vM + vFlow * uTime * -0.05;
    wave = ( texture2D( tNoise, q * vec2( 9.0, 4.2 ) ).gb - 0.5 ) * 0.9 + ( texture2D( tNoise, vM * 2.3 + 0.4 ).gb - 0.5 ) * 0.9;
    wave *= smoothstep( 0.0, 0.7, film );
    // the sheet's own edges and runs stand proud of the glass
    vec2 e = uInvAtlas * 2.0;
    vec2 grad = vec2( textureLod( tState, vAt * uInvAtlas + vec2( e.x, 0.0 ), 0.0 ).g - textureLod( tState, vAt * uInvAtlas - vec2( e.x, 0.0 ), 0.0 ).g,
      textureLod( tState, vAt * uInvAtlas + vec2( 0.0, e.y ), 0.0 ).g - textureLod( tState, vAt * uInvAtlas - vec2( 0.0, e.y ), 0.0 ).g );
    wave -= grad * 1.5;
  }
  if ( vPane < 0.5 && st.b > 0.01 ) {
    // concentric with the spindle that drew them, one set per blade
    vec2 a = vM - uPivot.xy, b = vM - uPivot.zw; float ra = length( a ), rb = length( b );
    vec2 c = ra < rb + 0.1 && a.x < 0.12 ? a : b; float rho = length( c ), o = c == a ? 0.23 : 0.71;
    float n = texture2D( tNoise, vec2( rho * 1.21, o ) ).r, m = texture2D( tNoise, vec2( rho * 0.37, o + 0.3 + 0.02 * atan( c.y, c.x ) ) ).g;
    float n1 = texture2D( tNoise, vec2( rho * 1.21 + 0.004, o ) ).r;
    float s = smoothstep( 0.50, 0.72, n * 0.65 + m * 0.45 ) * smoothstep( 0.0, 0.5, st.b );
    wave += c / rho * ( n1 - n ) * 7.0 * s; film = max( film, s * 0.46 );
  }
  // unresolved spray from further away: a frosted sparkle instead of drops
  float far = st.r * ( 1.0 - fine );
  if ( far > 0.01 ) { vec4 h = texture2D( tNoise, vM * 4.1 ); vec4 g = texture2D( tNoise, vM * 11.0 + 0.2 ); wave += ( ( h.gb + g.bg ) - 1.0 ) * 0.42 * far; film = max( film, far * 0.6 ); }

  if ( cover < 0.004 && film < 0.012 ) discard;

  vec3 N = normalize( vN ), T = normalize( vT - N * dot( vT, N ) ), B = cross( N, T ), V = normalize( vV );
  vec3 I = vec3( dot( V, T ), dot( V, B ), dot( V, N ) );
  float dist = length( vV );
  mat3 toWorld = transpose( mat3( viewMatrix ) );
  bool inside = I.z > 0.0;
  vec4 col = vec4( 0.0 );

  if ( film > 0.012 ) {
    vec2 w = wave / ( 1.0 + 2.2 * length( wave ) ), o = ( T.xy * w.x + B.xy * w.y ) * 0.022 / max( dist, 0.4 );
    // what touches the glass (blade, seals) is seen straight through; only the distance swims
    vec2 to = suv + o * vec2( uRes.y / uRes.x, 1.0 );
    float gap = smoothstep( 0.03, 0.40, sceneZ( suv ) + vV.z ), gap2 = smoothstep( 0.03, 0.40, sceneZ( to ) + vV.z );
    vec3 c = behind( mix( suv, to, min( gap, step( 0.5, gap2 ) ) ), ( 0.35 + film * 2.6 ) * gap );
    // the film's own reflection, broken up by its waves
    if ( ! inside ) {
      vec3 n = normalize( vec3( wave * 0.7, 1.0 ) ), R = reflect( I, n ); float F = pow( 1.0 - clamp( - dot( I, n ), 0.0, 1.0 ), 5.0 );
      c *= 1.0 - 0.35 * min( dot( wave, wave ) * 2.0, 1.0 );
      c += sky( toWorld * ( T * R.x + B * R.y + N * R.z ), vW, 0.12 + 0.3 * far ) * ( 0.025 + 0.6 * F ) * min( film * 1.4, 1.0 );
    }
    col = vec4( c, clamp( film * 2.2, 0.0, 1.0 ) );
  }
  if ( cover > 0.004 ) {
    // contact angle 55-65 degrees: refraction flips the picture, the rim goes dark by itself
    vec2 s = tilt * mix( 0.80, 0.90, fract( id.w ) );
    vec3 n = vec3( s, sqrt( max( 1.0 - dot( s, s ), 0.05 ) ) ), P = vW, c;
    if ( inside ) {
      vec3 r1 = refract( I, vec3( 0.0, 0.0, -1.0 ), 1.0 / 1.333 ), r2 = refract( r1, - n, 1.333 );
      if ( dot( r2, r2 ) < 0.5 ) c = behind( suv, 6.0 ) * 0.10;                       // total reflection: the rim
      else {
        vec3 v = T * r2.x + B * r2.y + N * r2.z, w = toWorld * v;
        // drops are strong, short lenses: a tiny, wide picture, so take it from a blurred level
        float rough = clamp( 0.05 + 0.00028 / max( r, 2e-4 ) + px / r * 0.10, 0.05, 0.42 );
        c = sky( w, P, rough );
        // near things (bonnet, lit road) come from the image itself where it shows them
        vec4 h = projectionMatrix * vec4( vV + v * 9.0, 1.0 ); vec2 uv = h.xy / h.w * 0.5 + 0.5;
        if ( h.w > 0.0 && uv.x > 0.0 && uv.x < 1.0 && uv.y > 0.0 && uv.y < 1.0 && sceneZ( uv ) > dist + 0.5 )
          c = mix( c, behind( uv, 3.0 + 40.0 * rough * rough ), 0.75 * smoothstep( 0.0, 0.06, min( min( uv.x, 1.0 - uv.x ), min( uv.y, 1.0 - uv.y ) ) ) );
        c *= 0.86 - 0.45 * smoothstep( 0.72, 1.0, length( tilt ) );
      }
    } else {
      vec3 r1 = refract( I, n, 1.0 / 1.333 ), r2 = refract( r1, vec3( 0.0, 0.0, 1.0 ), 1.333 );
      if ( dot( r2, r2 ) < 0.5 ) r2 = r1;
      vec3 v = T * r2.x + B * r2.y + N * r2.z;
      vec4 h = projectionMatrix * vec4( vV + v * 0.55, 1.0 );
      c = behind( h.xy / h.w * 0.5 + 0.5, 2.5 ) * ( 1.0 - 0.35 * dot( tilt, tilt ) );
      vec3 R = reflect( I, n ); float F = 0.02 + 0.98 * pow( 1.0 - clamp( - dot( I, n ), 0.0, 1.0 ), 5.0 );
      vec3 w = toWorld * ( T * R.x + B * R.y + N * R.z );
      c += sky( w, P, clamp( 0.04 + px / r * 0.12, 0.04, 0.3 ) ) * F;
      // the light gathered at the lower edge, thrown there by the lens itself
      c += sky( toWorld * ( T * - s.x + B * - s.y + N * 0.8 ), P, 0.3 ) * 0.035 * smoothstep( 0.25, 0.9, - tilt.y ) * smoothstep( 1.0, 0.8, length( tilt ) );
      c += uSunCol * min( pow( max( dot( w, uSunDir ), 0.0 ), 900.0 ) * 260.0, 40.0 ) * F;
    }
    col = mix( col, vec4( c, 1.0 ), cover );
    col.rgb = col.a > 0.0 ? col.rgb : c;
  }
  gl_FragColor = vec4( min( col.rgb, vec3( 60.0 ) ), col.a );
}`;

// Wet ground: darker, glossy, mirror-like in the puddles, broken by the rings of falling drops.
const GROUND_V = 'attribute float rim; varying vec3 vW; varying float vRim; varying float vZ; void main() { vRim = rim; vec4 w = modelMatrix * vec4( position, 1.0 ); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; vZ = gl_Position.w; }';
const GROUND_F = /* glsl */`
precision highp float;
varying vec3 vW; varying float vRim; varying float vZ;
uniform sampler2D tScene; uniform sampler2D tBlur; uniform sampler2D tNoise; uniform mat4 uVP; uniform mat4 uCarInv; uniform float uTime; uniform vec4 uGround; uniform float uFalling; uniform float uBlurMax; uniform vec3 uCentre;
// uCentre: car x, z, 1 = seen from inside it (which then has no visible reflection)
// uGround: wetness, darkening, mirror gain, how rough the dry surface is
${DEPTH} ${HASH} ${SKY}
vec2 rings( vec2 p, float cell, float t, float salt ) {
  vec2 id = floor( p / cell ), f = p - ( id + 0.5 ) * cell; vec4 h = hash4( id + salt );
  float k = t * ( 0.9 + 0.7 * h.x ) + h.y * 9.0, ph = fract( k ); vec4 g = hash4( id + salt + floor( k ) * 17.0 );
  if ( g.z > uFalling ) return vec2( 0.0 );
  f -= ( g.xy - 0.5 ) * cell * 0.45;
  float d = length( f ), R = ph * cell * 0.46, x = ( d - R ) / ( 0.006 + 0.010 * ph );
  return f / max( d, 1e-4 ) * sin( x * 2.4 ) * exp( - x * x * 0.7 ) * ( 1.0 - ph ) * ( 1.0 - ph ) * smoothstep( 0.0, 0.05, ph );
}
void main() {
  vec2 suv = gl_FragCoord.xy / uRes;
  // the floors' own triangles are huge, which costs depth precision with the square of the distance
  if ( vZ > sceneZ( suv ) + 0.002 + 4e-4 * vZ * vZ ) discard;
  vec3 toP = vW - cameraPosition; float dist = length( toP ); vec3 V = toP / dist;
  float px = length( fwidth( vW.xz ) );
  float edge = ( 1.0 - smoothstep( 26.0, 58.0, length( vW.xz - uCentre.xy ) ) ) * smoothstep( 1.0, 0.96, vRim );
  // low spots fill first
  float lie = texture2D( tNoise, vW.xz * 0.055 + 0.13, 0.8 ).r * 0.72 + texture2D( tNoise, vW.zx * 0.21, 2.5 ).r * 0.28;
  float puddle = smoothstep( 0.62, 0.38, lie + 0.16 * ( 1.0 - uGround.x ) ) * smoothstep( 0.35, 0.9, uGround.x );
  float grain = uGround.w * ( 1.0 - puddle );
  vec4 g1 = texture2D( tNoise, vW.xz * 1.7 ), g2 = texture2D( tNoise, vW.xz * 7.1 + 0.3 );
  vec2 slope = ( ( g1.gb - 0.5 ) * 0.022 + ( g2.gb - 0.5 ) * 0.10 * exp( - px * 60.0 ) ) * grain;
  slope += ( texture2D( tNoise, vW.xz * 0.9 + uTime * 0.02 ).gb - 0.5 ) * 0.006 * puddle;
  float see = exp( - px * 55.0 );
  if ( uFalling > 0.01 && see > 0.02 ) slope += ( rings( vW.xz, 0.17, uTime, 3.0 ) + rings( vW.zx + 5.3, 0.23, uTime, 41.0 ) + rings( vW.xz + 9.1, 0.11, uTime, 83.0 ) * 0.7 ) * 0.30 * mix( 0.22, 1.0, puddle ) * see;
  vec3 N = normalize( vec3( - slope.x, 1.0, - slope.y ) ), R = reflect( V, N ); R.y = max( R.y, 0.004 );
  float rough = mix( 0.10 + 0.30 * uGround.w, 0.02, puddle );

  // mirror image: first the car (marched through the depth buffer inside its box), then the distance
  vec3 refl; float hit = 0.0, blurCar = 0.0; vec2 hitUv = vec2( 0.0 );
  vec3 o = ( uCarInv * vec4( vW, 1.0 ) ).xyz, d = mat3( uCarInv ) * R;
  vec3 i0 = ( vec3( -2.15, 0.0, -1.02 ) - o ) / d, i1 = ( vec3( 2.15, 1.17, 1.02 ) - o ) / d, mn = min( i0, i1 ), mx = max( i0, i1 );
  float t0 = max( max( mn.x, mn.y ), max( mn.z, 0.01 ) ), t1 = min( min( mx.x, mx.y ), mx.z );
  if ( t1 > t0 && uCentre.z < 0.5 ) {
    float jit = fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) );
    float prev = -1.0, tp = t0;
    for ( int i = 0; i < SSR_STEPS; i ++ ) {
      float t = mix( t0, t1, ( float( i ) + jit ) / float( SSR_STEPS ) );
      vec4 c = uVP * vec4( vW + R * t, 1.0 ); if ( c.w < 0.05 ) break;
      vec2 uv = c.xy / c.w * 0.5 + 0.5; if ( uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0 ) break;
      float dz = c.w - sceneZ( uv );
      if ( dz > 0.0 && dz < 0.9 ) {
        float th = prev < 0.0 && i > 0 ? mix( tp, t, clamp( - prev / ( dz - prev ), 0.0, 1.0 ) ) : t;
        c = uVP * vec4( vW + R * th, 1.0 ); hitUv = c.xy / c.w * 0.5 + 0.5;
        vec2 b = smoothstep( vec2( 0.0 ), vec2( 0.05 ), min( hitUv, 1.0 - hitUv ) );
        hit = b.x * b.y; blurCar = th; break;
      }
      prev = dz; tp = t;
    }
  }
  float foot = max( abs( o.x ) - 2.0, abs( o.z ) - 0.86 );
  vec4 far = uVP * vec4( vW + R * 70.0, 1.0 ); vec2 fuv = far.xy / far.w * 0.5 + 0.5;
  refl = sky( R, vW, rough + 0.12 );
  vec2 fb = smoothstep( vec2( 0.0 ), vec2( 0.08 ), min( fuv, 1.0 - fuv ) );
  float on = far.w > 0.0 ? fb.x * fb.y * ( 1.0 - uCentre.z ) : 0.0;                  // from the seats the window frames would smear in
  if ( on > 0.0 && sceneZ( fuv ) > 7.0 ) refl = mix( refl, textureLod( tBlur, fuv, min( 1.6 + rough * 9.0, uBlurMax ) ).rgb, on );
  refl *= mix( 0.10, 1.0, smoothstep( -0.05, 0.30, foot + 0.25 * ( 1.0 - clamp( R.y * 2.0, 0.0, 1.0 ) ) ) );
  if ( hit > 0.0 ) refl = mix( refl, textureLod( tBlur, hitUv, clamp( rough * 7.0 * min( blurCar * 1.5, 1.4 ) + 0.4, 0.0, uBlurMax ) ).rgb * 1.35, hit );

  float cosV = clamp( - dot( V, N ), 0.0, 1.0 ), F = 0.02 + 0.98 * pow( 1.0 - cosV, 5.0 );
  F *= mix( 0.62 + 0.25 * smoothstep( 0.35, 0.05, cosV ), 1.0, puddle );                         // stones stand out of the film between puddles
  vec2 bend = slope * vec2( 1.0, 1.0 ) * 0.12 / max( dist, 1.0 );
  vec3 base = textureLod( tScene, suv + bend, 0.0 ).rgb;
  float soak = mix( 0.75, 1.0, puddle );
  base = mix( base, base * base / max( dot( base, vec3( 0.3333 ) ), 1e-3 ), 0.25 * uGround.y ) * ( 1.0 - uGround.y * soak );
  vec3 c = base * ( 1.0 - F * uGround.z ) + min( refl, vec3( 30.0 ) ) * F * uGround.z;
  gl_FragColor = vec4( c, edge * smoothstep( 0.0, 0.35, uGround.x ) );
}`;

// Falling rain: thin streaks, as long as a film camera's shutter makes them.
const LAMPS = /* glsl */`
uniform vec4 uSpotP[ 4 ]; uniform vec4 uSpotD[ 4 ]; uniform vec3 uSpotC;
float lampLight( vec3 P ) {
  float s = 0.0;
  for ( int i = 0; i < 4; i ++ ) if ( uSpotP[ i ].w > 0.0 ) {
    vec3 d = P - uSpotP[ i ].xyz; float r2 = dot( d, d ) + 0.05, c = dot( d, uSpotD[ i ].xyz ) * inversesqrt( r2 );
    s += uSpotP[ i ].w * smoothstep( uSpotD[ i ].w, mix( uSpotD[ i ].w, 1.0, 0.6 ), c ) / r2;
  }
  return s;
}`;
const FALL_V = /* glsl */`
attribute vec4 seed; uniform vec3 uBox; uniform vec3 uVel; uniform vec3 uShift; uniform float uAmount; uniform vec4 uStreak; uniform mat4 uCarInv; uniform sampler2D tBlur; uniform float uBlurMax; uniform vec2 uRes;
varying vec2 vQ; varying vec4 vCol; varying float vZ;
${LAMPS}
void main() {
  vQ = vec2( position.x * 2.0, position.y + 0.5 ); vCol = vec4( 0.0 ); gl_Position = vec4( 0.0, 0.0, 2.0, 1.0 ); vZ = 0.0;
  if ( seed.w > uAmount ) return;
  float fall = 0.82 + 0.36 * fract( seed.w * 37.0 );                               // big drops are faster
  vec3 rel = fract( seed.xyz + ( uShift * vec3( 1.0, fall, 1.0 ) - cameraPosition ) / uBox );
  vec3 P = cameraPosition + ( rel - vec3( 0.5, 0.42, 0.5 ) ) * uBox;
  if ( uStreak.w > 0.0 && ( P.y < 0.0 || P.y > uStreak.w ) ) return;
  // nothing falls through the car
  vec3 q = ( uCarInv * vec4( P, 1.0 ) ).xyz;
  float top = q.x > 0.82 ? 0.86 - 0.16 * ( q.x - 0.82 ) : q.x > 0.06 ? 0.84 + ( 0.82 - q.x ) * 0.415 : q.x > -0.75 ? 1.16 : 1.16 - 0.2 * ( - 0.75 - q.x );
  float wide = mix( 0.95, 0.62, smoothstep( 0.75, 1.12, q.y ) );
  if ( abs( q.x ) < 2.12 && abs( q.z ) < wide && q.y < top ) return;
  vec3 dir = uVel * vec3( 1.0, fall, 1.0 ), a = P, b = P - dir * uStreak.x;
  vec4 A = viewMatrix * vec4( a, 1.0 ), E = viewMatrix * vec4( b, 1.0 );
  if ( A.z > - 0.12 || E.z > - 0.12 ) return;
  vec4 v = mix( A, E, vQ.y );
  vec2 s = normalize( ( E.xy / - E.z - A.xy / - A.z ) + vec2( 1e-6, 1e-5 ) ), n = vec2( - s.y, s.x );
  float pix = - v.z * 2.0 / ( projectionMatrix[ 1 ][ 1 ] * uRes.y ), w = uStreak.y * ( 0.6 + 0.8 * fract( seed.w * 91.0 ) ), ww = max( w, pix * 0.75 );
  v.xy += n * vQ.x * ww;
  gl_Position = projectionMatrix * v; vZ = - v.z;
  // a drop shows the sky behind the camera as much as the scene in front: about the mean of the picture
  vec3 mean = textureLod( tBlur, vec2( 0.5, 0.62 ), uBlurMax ).rgb, local = textureLod( tBlur, clamp( gl_Position.xy / gl_Position.w * 0.5 + 0.5, 0.05, 0.95 ), max( uBlurMax - 3.0, 0.0 ) ).rgb;
  float near = smoothstep( 0.3, 2.0, - v.z );
  vec3 c = ( mean * 0.75 + local * 0.55 ) * 1.25 + min( uSpotC * lampLight( P ) * 0.020, vec3( 0.8 ) );
  vCol = vec4( c, uStreak.z * min( 1.0, w / ww * 1.4 ) * near * ( 1.0 - smoothstep( 0.32, 0.5, length( rel.xz - 0.5 ) ) ) );
}`;
const FALL_F = /* glsl */`
varying vec2 vQ; varying vec4 vCol; varying float vZ; ${DEPTH}
void main() {
  float z = sceneZ( gl_FragCoord.xy / uRes ); if ( vZ > z ) discard;
  float a = ( 1.0 - vQ.x * vQ.x ) * smoothstep( 0.0, 0.25, vQ.y ) * smoothstep( 1.0, 0.55, vQ.y ) * min( 1.0, ( z - vZ ) * 8.0 );
  gl_FragColor = vec4( min( vCol.rgb, vec3( 20.0 ) ), vCol.a * a );
}`;

// Splashes: each drop that hits something throws up a few tiny ones. GROUND picks random places
// round the view, otherwise points sampled from the car's upper surfaces are used in turn.
const SPLASH_V = /* glsl */`
attribute vec4 seed; attribute vec4 spot; attribute vec3 dir; uniform float uTime; uniform float uAmount; uniform mat4 uModel[ 5 ]; uniform mat4 uCarInv; uniform vec4 uFocus; uniform sampler2D tBlur; uniform float uBlurMax; uniform vec2 uRes;
varying vec2 vQ; varying vec4 vCol; varying float vZ;
${HASH} ${LAMPS}
void main() {
  vQ = vec2( position.x * 2.0, position.y + 0.5 ); vCol = vec4( 0.0 ); gl_Position = vec4( 0.0, 0.0, 2.0, 1.0 ); vZ = 0.0;
  float rate = 2.6 + 2.0 * seed.y, k = uTime * rate + seed.x * 31.0, ph = fract( k ), n = floor( k );
  vec4 h = hash4( vec2( seed.z * 713.0 + n, seed.x * 97.0 + n * 0.37 ) );
  if ( h.w > uAmount ) return;
  float t = ph / rate;
  #ifdef GROUND
    vec2 c = uFocus.xy + ( fract( h.xy + seed.xy - uFocus.xy / uFocus.z ) - 0.5 ) * uFocus.z;
    vec3 P = vec3( c.x, 0.004, c.y ), up = vec3( 0.0, 1.0, 0.0 );
    vec3 q = ( uCarInv * vec4( P, 1.0 ) ).xyz; if ( abs( q.x ) < 2.08 && abs( q.z ) < 0.92 ) return;
    float speed = 0.75 + 0.75 * h.z;
  #else
    mat4 M = uModel[ int( spot.w + 0.5 ) ]; vec3 P = ( M * vec4( spot.xyz, 1.0 ) ).xyz, up = normalize( mat3( M ) * dir );
    float speed = 0.55 + 0.75 * h.z;
  #endif
  float az = seed.w * 6.2832 + h.x * 6.0;
  vec3 v0 = normalize( up + vec3( cos( az ), 0.25, sin( az ) ) * ( 0.35 + 0.5 * h.y ) ) * speed;
  vec3 a = P + v0 * t - vec3( 0.0, 4.9 * t * t, 0.0 ), v1 = v0 - vec3( 0.0, 9.8 * t, 0.0 );
  if ( dot( a - P, up ) < 0.0 ) return;
  vec4 A = viewMatrix * vec4( a, 1.0 ), E = viewMatrix * vec4( a - v1 * 0.010, 1.0 );
  if ( A.z > - 0.15 ) return;
  vec4 v = mix( A, E, vQ.y ); vec2 s = normalize( E.xy - A.xy + vec2( 1e-6, 1e-5 ) );
  float pix = - v.z * 2.0 / ( projectionMatrix[ 1 ][ 1 ] * uRes.y ), w = 0.0009, ww = max( w, pix * 0.7 );
  v.xy += vec2( - s.y, s.x ) * vQ.x * ww - s * ( vQ.y < 0.5 ? ww : - ww );
  gl_Position = projectionMatrix * v; vZ = - v.z;
  vec3 light = textureLod( tBlur, vec2( 0.5, 0.62 ), uBlurMax ).rgb * 1.3 + uSpotC * lampLight( P ) * 0.03;
  vCol = vec4( light, 0.50 * min( 1.0, w / ww * 1.6 ) * ( 1.0 - ph ) * smoothstep( 0.35, 1.2, - v.z ) );
}`;

// Washer jets: droplets followed on the CPU, drawn as short streaks.
const JET_V = /* glsl */`
attribute vec4 pos; attribute vec3 vel; uniform sampler2D tBlur; uniform float uBlurMax; uniform vec2 uRes; varying vec2 vQ; varying vec4 vCol; varying float vZ;
void main() {
  vQ = vec2( position.x * 2.0, position.y + 0.5 ); vCol = vec4( 0.0 ); gl_Position = vec4( 0.0, 0.0, 2.0, 1.0 ); vZ = 0.0;
  if ( pos.w <= 0.0 ) return;
  vec4 A = viewMatrix * vec4( pos.xyz, 1.0 ), E = viewMatrix * vec4( pos.xyz - vel * 0.016, 1.0 );
  if ( A.z > - 0.05 || E.z > - 0.05 ) return;
  vec4 v = mix( A, E, vQ.y ); vec2 s = normalize( E.xy / - E.z - A.xy / - A.z + vec2( 1e-6, 1e-5 ) );
  float pix = - v.z * 2.0 / ( projectionMatrix[ 1 ][ 1 ] * uRes.y ), ww = max( pos.w, pix * 0.75 );
  v.xy += vec2( - s.y, s.x ) * vQ.x * ww;
  gl_Position = projectionMatrix * v; vZ = - v.z;
  vCol = vec4( textureLod( tBlur, vec2( 0.5, 0.65 ), uBlurMax ).rgb * 1.9 + 0.004, 0.9 * min( 1.0, pos.w / ww * 1.6 ) );
}`;

// --- water on glass ------------------------------------------------------------------------------
// Which triangles belong to which pane. `rain`: how much of the falling rain lands on it; `grip`:
// radius (m) up to which a drop clings there; `wind`: which way the airstream pushes, in pane axes;
// `share`: of the drop list, so that a window that is never wiped cannot use it up.
const PANES = [
  { key: 'front', w: 1.56, h: 0.86, share: 0.52, rain: 1.0, grip: 0.0041, wind: [0, 1] },
  { key: 'doorL', w: 1.04, h: 0.40, share: 0.13, rain: 0.55, grip: 0.0030, wind: [1, 0.1] },
  { key: 'doorR', w: 1.04, h: 0.40, share: 0.13, rain: 0.55, grip: 0.0030, wind: [-1, 0.1] },
  { key: 'quarterL', w: 0.80, h: 0.30, share: 0.07, rain: 0.55, grip: 0.0031, wind: [1, 0.1] },
  { key: 'quarterR', w: 0.80, h: 0.30, share: 0.07, rain: 0.55, grip: 0.0031, wind: [-1, 0.1] },
  { key: 'rear', w: 1.36, h: 0.42, share: 0.10, rain: 0.18, grip: 0.0031, wind: [0, 0] },
];
const GRID = 0.008;                       // neighbour search cell, metres

class GlassWater {
  constructor(renderer, car, { lite }) {
    this.renderer = renderer; this.car = car;
    this.mpt = lite ? 0.0026 : 0.0020;                  // metres per texel of the index map
    this.max = lite ? 1300 : 3200;
    this.quantum = 0;
    this.layout();
    this.collect();
    const n = this.max;
    this.x = new Float32Array(n); this.y = new Float32Array(n); this.r = new Float32Array(n); this.v = new Float32Array(n);
    this.seed = new Float32Array(n); this.str = new Float32Array(n); this.left = new Float32Array(n); this.pane = new Uint8Array(n);
    this.n = 0; this.moving = 0;
    this.debt = PANES.map(() => 0);
    this.count = PANES.map(() => 0);
    this.flow = PANES.map(() => new THREE.Vector2(0, -1));
    this.push = PANES.map(() => 1);
    this.carry = [0, 0];
    this.wet = 0;                                       // seconds of water left on the glass, roughly
    this.gw = Math.ceil(this.W * this.mpt / GRID); this.gh = Math.ceil(this.H * this.mpt / GRID);
    this.head = new Int32Array(this.gw * this.gh); this.next = new Int32Array(n);

    const half = { type: THREE.HalfFloatType, depthBuffer: false, generateMipmaps: false };
    this.index = new THREE.WebGLRenderTarget(this.W, this.H, { ...half, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    this.state = [0, 1].map(() => new THREE.WebGLRenderTarget(this.W >> 1, this.H >> 1, half));
    const quad = new THREE.PlaneGeometry(1, 1), atlas = { value: new THREE.Vector2(this.W, this.H) };
    const inst = (attrs, count) => {
      const g = new THREE.InstancedBufferGeometry(); g.index = quad.index; g.setAttribute('position', quad.attributes.position);
      for (const [k, size] of Object.entries(attrs)) { const a = new THREE.InstancedBufferAttribute(new Float32Array(count * size), size); a.setUsage(THREE.DynamicDrawUsage); g.setAttribute(k, a); }
      g.instanceCount = 0; return g;
    };
    const raw = o => new THREE.ShaderMaterial({ depthTest: false, depthWrite: false, toneMapped: false, blending: THREE.NoBlending, ...o });
    this.flowU = { value: this.flow };
    this.drops = new THREE.Mesh(inst({ drop: 4, look: 3 }, n), raw({ vertexShader: DROP_V, fragmentShader: DROP_F, uniforms: { uAtlas: atlas, uFlowDir: this.flowU }, defines: { PANES: PANES.length } }));
    this.stamps = new THREE.Mesh(inst({ stamp: 4 }, 600), raw({ vertexShader: STAMP_V, fragmentShader: STAMP_F, uniforms: { uAtlas: atlas },
      transparent: true, blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor }));
    this.drops.frustumCulled = this.stamps.frustumCulled = false;
    this.nStamp = 0;
    const front = PANES[0], U = this.W * this.mpt, V = this.H * this.mpt;
    this.stepPass = new FullScreenQuad(raw({ vertexShader: VERT, fragmentShader: STATE, uniforms: {
      tPrev: { value: null }, uStep: { value: new THREE.Vector4() }, uFront: { value: new THREE.Vector4(front.px / this.W, front.py / this.H, U, V) },
      uBlade: { value: [0, 1, 2, 3].map(() => new THREE.Vector4()) }, uLen: { value: new THREE.Vector2(0, front.w) }, uCarry: { value: new THREE.Vector4() }, uFlow: { value: new THREE.Vector2(0, -0.05) } } }));
    this.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.clear();
  }

  // shelves: windscreen; the two doors; the rear quarters; the rear window
  layout() {
    const t = m => Math.ceil(m / this.mpt), gap = 6;
    let W = 0, y = gap;
    for (const row of [['front'], ['doorL', 'doorR'], ['quarterL', 'quarterR'], ['rear']]) {
      let x = gap, h = 0;
      for (const k of row) { const p = PANES.find(q => q.key === k); p.px = x; p.py = y; x += t(p.w) + gap; h = Math.max(h, t(p.h)); }
      W = Math.max(W, x); y += h + gap;
    }
    this.W = Math.ceil(W / 2) * 2; this.H = Math.ceil(y / 2) * 2;
  }

  // The outward faces of every window, with their pane coordinates. One mesh per moving frame.
  collect() {
    const car = this.car, body = car.body, G = car.wipers.glass;
    body.updateWorldMatrix(true, true);
    const inv = body.matrixWorld.clone().invert(), up = new THREE.Vector3(0, 1, 0);
    const parts = new Map();                            // source mesh -> per pane triangle soup
    const v = [0, 1, 2].map(() => new THREE.Vector3()), n = [0, 1, 2].map(() => new THREE.Vector3()), M = new THREE.Matrix4(), NM = new THREE.Matrix3();
    const mid = new THREE.Vector3(), f = new THREE.Vector3(), e = new THREE.Vector3();
    body.traverse(o => {
      if (!o.isMesh || !/WindowFront|glass_windshield|glass_door|glass_toll|glass_quarter|rear_window$/.test(o.name) || !o.geometry.index) return;
      M.multiplyMatrices(inv, o.matrixWorld); NM.getNormalMatrix(M);
      const P = o.geometry.attributes.position, N = o.geometry.attributes.normal, I = o.geometry.index, soup = {};
      for (let i = 0; i < I.count; i += 3) {
        for (let k = 0; k < 3; k++) { v[k].fromBufferAttribute(P, I.getX(i + k)).applyMatrix4(M); n[k].fromBufferAttribute(N, I.getX(i + k)).applyMatrix3(NM).normalize(); }
        mid.copy(v[0]).add(v[1]).add(v[2]).divideScalar(3);
        f.subVectors(v[1], v[0]).cross(e.subVectors(v[2], v[0]));
        if (f.dot(e.set(mid.x + 0.2, mid.y - 0.55, mid.z)) <= 0) continue;               // inner face
        const side = mid.z < 0 ? 'L' : 'R';
        const key = /door|toll/.test(o.name) ? 'door' + side : /rear_window/.test(o.name) ? 'rear' : mid.x > -0.2 ? 'front' : 'quarter' + side;
        (soup[key] ||= { tris: [], sum: new THREE.Vector3() }).sum.add(f);
        soup[key].tris.push(...[0, 1, 2].map(k => [v[k].clone(), n[k].clone()]));
      }
      if (Object.keys(soup).length) parts.set(o, soup);
    });
    // pane axes: up the slope, and across so that (across, up, outward) is right-handed
    PANES.forEach((p, i) => {
      p.i = i; const sum = new THREE.Vector3(), all = [];
      for (const s of parts.values()) if (s[p.key]) { sum.add(s[p.key].sum); all.push(...s[p.key].tris); }
      if (!all.length) { p.area = 0; return; }
      if (p.key === 'front') { p.N = new THREE.Vector3(G.nx, G.ny, 0); p.B = new THREE.Vector3(-G.ny, G.nx, 0); p.T = new THREE.Vector3(0, 0, -1); }
      else { p.N = sum.normalize().clone(); p.B = up.clone().addScaledVector(p.N, -p.N.y).normalize(); p.T = new THREE.Vector3().crossVectors(p.B, p.N); }
      let u0 = Infinity, v0 = Infinity, u1 = -Infinity, v1 = -Infinity;
      for (const [q] of all) { const a = q.dot(p.T), b = q.dot(p.B); u0 = Math.min(u0, a); v0 = Math.min(v0, b); u1 = Math.max(u1, a); v1 = Math.max(v1, b); }
      p.o = p.key === 'front' ? [-0.78, G.ox * p.B.x + G.oy * p.B.y - 0.03] : [(u0 + u1 - p.w) / 2, (v0 + v1 - p.h) / 2];
      p.box = [Math.max(0, u0 - p.o[0]), Math.max(0, v0 - p.o[1]), Math.min(p.w, u1 - p.o[0]), Math.min(p.h, v1 - p.o[1])];
      p.area = (p.box[2] - p.box[0]) * (p.box[3] - p.box[1]);
      p.fall = Math.sqrt(1 - p.N.y * p.N.y);            // sine of the slope
    });
    this.meshes = [];
    for (const [src, soup] of parts) {
      const pos = [], nor = [], tan = [], at = [], me = [], pa = [];
      const back = new THREE.Matrix4().multiplyMatrices(inv, src.matrixWorld).invert(), bn = new THREE.Matrix3().setFromMatrix4(back);
      for (const [key, s] of Object.entries(soup)) {
        const p = PANES.find(q => q.key === key), t = p.T.clone().applyMatrix3(bn);
        for (const [q, m] of s.tris) {
          const a = q.dot(p.T) - p.o[0], b = q.dot(p.B) - p.o[1], l = q.clone().applyMatrix4(back), k = m.clone(); if (k.dot(p.N) < 0) k.negate(); k.applyMatrix3(bn);
          pos.push(l.x, l.y, l.z); nor.push(k.x, k.y, k.z); tan.push(t.x, t.y, t.z); me.push(a, b); at.push(p.px + a / this.mpt, p.py + b / this.mpt); pa.push(p.i);
        }
      }
      const g = new THREE.BufferGeometry();
      for (const [k, a, z] of [['position', pos, 3], ['normal', nor, 3], ['tang', tan, 3], ['atlas', at, 2], ['metres', me, 2], ['pane', pa, 1]]) g.setAttribute(k, new THREE.Float32BufferAttribute(a, z));
      this.meshes.push({ src, g });
    }
  }

  clear() {
    const r = this.renderer, prev = r.getRenderTarget(), col = r.getClearColor(new THREE.Color()), a = r.getClearAlpha();
    // alpha of the state map = how much rain that pane catches
    r.setClearColor(0x000000, 0);
    for (const t of [this.index, ...this.state]) { r.setRenderTarget(t); r.clear(); }
    r.autoClear = false;
    const m = new THREE.ShaderMaterial({ vertexShader: 'void main() { gl_Position = vec4( position.xy, 0.0, 1.0 ); }', fragmentShader: 'uniform float a; void main() { gl_FragColor = vec4( 0.0, 0.0, 0.0, a ); }', uniforms: { a: { value: 1 } }, depthTest: false, blending: THREE.NoBlending }), q = new FullScreenQuad(m);
    for (const t of this.state) for (const p of PANES) { m.uniforms.a.value = p.rain * 1.0; const x = (p.px - 3) >> 1, y = (p.py - 3) >> 1; t.viewport.set(x, y, Math.ceil(p.w / this.mpt / 2) + 3, Math.ceil(p.h / this.mpt / 2) + 3); r.setRenderTarget(t); q.render(r); }
    for (const t of this.state) t.viewport.set(0, 0, t.width, t.height);
    r.autoClear = true;
    r.setRenderTarget(prev); r.setClearColor(col, a);
    m.dispose(); q.dispose(); this.n = 0;
  }

  // --- drop list
  cell(i) { const p = PANES[this.pane[i]]; const cx = Math.floor((p.px * this.mpt + this.x[i]) / GRID), cy = Math.floor((p.py * this.mpt + this.y[i]) / GRID); return clamp(cy, 0, this.gh - 1) * this.gw + clamp(cx, 0, this.gw - 1); }
  hash() { this.head.fill(-1); for (let i = 0; i < this.n; i++) if (this.r[i] > 0) { const c = this.cell(i); this.next[i] = this.head[c]; this.head[c] = i; } }
  // a neighbour that touches drop i, or -1
  touching(i) {
    const c = this.cell(i), X = this.x[i], Y = this.y[i], R = this.r[i], P = this.pane[i];
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const k = c + dy * this.gw + dx; if (k < 0 || k >= this.head.length) continue;
      for (let j = this.head[k]; j >= 0; j = this.next[j]) {
        if (j === i || this.r[j] <= 0 || this.pane[j] !== P) continue;
        const a = this.x[j] - X, b = this.y[j] - Y, d = (this.r[j] + R) * 0.92;
        if (a * a + b * b < d * d) return j;
      }
    }
    return -1;
  }
  // a new drop; it joins one that is already there
  add(pane, x, y, r, seed = rnd()) {
    if (this.n >= this.max || this.count[pane] >= this.max * PANES[pane].share) return -1;
    const i = this.n; this.pane[i] = pane; this.x[i] = x; this.y[i] = y; this.r[i] = r; this.v[i] = 0; this.seed[i] = seed; this.str[i] = 0; this.left[i] = 0.004 + rnd() * 0.012; this.next[i] = -1;
    const j = this.touching(i);
    if (j >= 0) { this.merge(j, i); this.r[i] = 0; return j; }
    this.n++; this.count[pane]++; const c = this.cell(i); this.next[i] = this.head[c]; this.head[c] = i;
    return i;
  }
  merge(a, b) {                                         // b flows into a
    const ra = this.r[a] ** 3, rb = this.r[b] ** 3, t = rb / (ra + rb);
    if (this.v[a] < this.v[b]) this.v[a] = this.v[b];
    this.x[a] += (this.x[b] - this.x[a]) * t; this.y[a] += (this.y[b] - this.y[a]) * t;
    this.r[a] = Math.min(0.0068, Math.cbrt(ra + rb));
  }
  stamp(pane, x, y, r, g) {
    const a = this.stamps.geometry.attributes.stamp, m = this.mpt, p = PANES[pane];
    if (this.nStamp >= 600) return;
    a.setXYZW(this.nStamp++, p.px + x / m, p.py + y / m, r / m, g);
  }

  step(dt, rain, speed, wipers) {
    const { x, y, r, v, str, left, pane } = this;
    // which way water runs on each pane: gravity down the slope against the airstream
    const air = Math.min(3, (speed / 15) ** 2) * Math.sign(speed || 1);
    PANES.forEach((p, i) => {
      if (!p.area) return;
      const fx = p.wind[0] * air * 0.8, fy = -p.fall + p.wind[1] * air * 0.62, l = Math.hypot(fx, fy);
      const k = Math.min(1, dt * 3); this.flow[i].set(this.flow[i].x + (fx / Math.max(l, 1e-3) - this.flow[i].x) * k, this.flow[i].y + (fy / Math.max(l, 1e-3) - this.flow[i].y) * k).normalize();
      this.push[i] = l;
    });
    this.hash();
    // landing
    if (rain > 0.01) for (const p of PANES) {
      if (!p.area) continue;
      this.debt[p.i] += dt * rain * p.rain * p.area * 420 * (this.max > 2000 ? 1 : 0.55);
      while (this.debt[p.i] >= 1) {
        this.debt[p.i]--;
        const q = rnd(), px = p.box[0] + rnd() * (p.box[2] - p.box[0]), py = p.box[1] + rnd() * (p.box[3] - p.box[1]);
        if (p.i === 0 && !wipers.glass.inside(px - 0.78, py - 0.03)) continue;
        this.add(p.i, px, py, 0.0011 + 0.0021 * q * q * q);
      }
    }
    // the blades take what they pass over
    const now = wipers.units.map(u => u.pose), old = wipers.units.map(u => u.last), halfL = wipers.units[0].bladeL / 2, B = this.stepPass.material.uniforms;
    wipers.units.forEach((u, k) => {
      const N = now[k], O = old[k], swing = N.dl * O.ds - N.ds * O.dl, dir = Math.abs(swing) < 1e-6 ? 0 : (u.dir || 1);
      B.uBlade.value[k * 2].set(N.lat + 0.78, N.s + 0.03, N.dl, N.ds); B.uBlade.value[k * 2 + 1].set(O.lat + 0.78, O.s + 0.03, O.dl, O.ds);
      if (dir) {
        let got = 0;
        for (let i = 0; i < this.n; i++) {
          if (pane[i] !== 0 || r[i] <= 0) continue;
          const a = x[i] - 0.78, b = y[i] - 0.03;
          const d0 = a - N.lat, d1 = b - N.s, e0 = a - O.lat, e1 = b - O.s;
          if (Math.abs(d0 * N.dl + d1 * N.ds) > halfL) continue;
          const c = d1 * N.dl - d0 * N.ds, c0 = e1 * O.dl - e0 * O.ds;
          // the leading edge is a couple of millimetres ahead of the centre line
          if (c * c0 < 0 || Math.abs(c) < 0.004) { got += r[i] ** 3; r[i] = 0; }
        }
        this.carry[k] = Math.min(1, this.carry[k] * (1 - dt * 0.8) + got * 6e5 + rain * dt * 0.5);
        // water escapes round the outer end of the blade and is left as beads along its arc
        if (this.carry[k] > 0.06 && rnd() < dt * 60 * this.carry[k] * 0.8) for (const e of [1, -1]) if (e > 0 || rnd() < 0.35) {
          const off = halfL + 0.003 + rnd() * 0.006; this.add(0, N.lat + N.dl * off * e + 0.78, N.s + N.ds * off * e + 0.03, 0.0007 + rnd() * rnd() * 0.0022);
        }
        // at the turn the whole wave stays behind as a line of beads
        if (u.dir !== u.wasDir) {
          if (u.wasDir !== undefined) for (let q = Math.floor(this.carry[k] * 46); q > 0; q--) {
            const t = (rnd() * 2 - 1) * halfL, o = -u.wasDir * (0.006 + rnd() * rnd() * 0.012);
            this.add(0, O.lat + O.dl * t - O.ds * o + 0.78, O.s + O.ds * t + O.dl * o + 0.03, 0.0008 + rnd() * rnd() * 0.0026);
          }
          this.carry[k] *= 0.25; u.wasDir = u.dir;
        }
      }
      B.uCarry.value.setComponent(k, this.carry[k]); B.uCarry.value.setComponent(k + 2, dir);
    });
    B.uLen.value.x = halfL;
    // running
    this.moving = 0;
    const dry = rain > 0.01 ? 0 : 1;
    for (let i = 0; i < this.n; i++) {
      if (r[i] <= 0) continue;
      const p = PANES[pane[i]], F = this.flow[pane[i]], grip = p.grip * (0.82 + 0.36 * this.seed[i]);
      if (dry) { r[i] -= dt * (0.00006 + 0.00007 * this.seed[i]); if (r[i] < 0.0004) { r[i] = 0; continue; } }
      else if (r[i] < grip * 1.05) r[i] += dt * rain * p.rain * 0.00006;
      const over = r[i] / grip * Math.sqrt(Math.max(this.push[pane[i]], 0.2) / Math.max(p.fall, 0.2)) - (v[i] > 0 ? 0.72 : 1);
      if (over <= 0) { v[i] = 0; str[i] = Math.max(0, str[i] - dt * 1.6); continue; }
      // stick and slip: speed wanders with the ground covered
      const hop = 0.35 + 0.65 * Math.abs(Math.sin(y[i] * 61 + this.seed[i] * 40) * Math.sin(y[i] * 23 + x[i] * 31));
      v[i] += (Math.min(0.55, (0.03 + over * 0.34) * hop * (0.6 + this.push[pane[i]])) - v[i]) * Math.min(1, dt * 9);
      const d = v[i] * dt; this.moving++;
      x[i] += F.x * d + Math.sin(y[i] * 47 + this.seed[i] * 90) * d * 0.16; y[i] += F.y * d;
      str[i] += (clamp(v[i] * 7, 0.15, 1) - str[i]) * Math.min(1, dt * 6);
      if (x[i] < p.box[0] - 0.01 || y[i] < p.box[1] - 0.01 || x[i] > p.box[2] + 0.01 || y[i] > p.box[3] + 0.01) { r[i] = 0; continue; }
      if (d > 0) {
        this.stamp(pane[i], x[i] - F.x * r[i] * 0.6, y[i] - F.y * r[i] * 0.6, r[i] * 1.15 + 0.002, 0.34);
        left[i] -= d; r[i] = Math.max(0.0012, r[i] - d * r[i] * 0.55);
        if (left[i] <= 0) {                             // sheds small beads
          left[i] = 0.005 + rnd() * 0.022; const s = r[i] * (0.16 + rnd() * 0.24), b = r[i] * (3.4 + str[i] * 1.5);
          if (s > 0.0004 && this.n < this.max * 0.97) { const j = this.n; this.pane[j] = pane[i]; x[j] = x[i] - F.x * b + (rnd() - 0.5) * r[i]; y[j] = y[i] - F.y * b; r[j] = s; v[j] = 0; str[j] = 0; this.seed[j] = rnd(); left[j] = 0.01; this.next[j] = -1; this.n++; }
        }
      }
      const j = this.touching(i);
      if (j >= 0) { this.merge(i, j); r[j] = 0; }
    }
    // close the gaps in the list
    let m = 0; this.count.fill(0);
    for (let i = 0; i < this.n; i++) if (r[i] > 0) { this.count[pane[i]]++; if (m !== i) { x[m] = x[i]; y[m] = y[i]; r[m] = r[i]; v[m] = v[i]; str[m] = str[i]; left[m] = left[i]; pane[m] = pane[i]; this.seed[m] = this.seed[i]; } m++; }
    if (m !== this.n) { this.n = m; this.hash(); }        // numbers changed: washer drops land before the next step
    if (rain > 0.01 || this.nStamp || this.n) this.wet = 5; else this.wet = Math.max(0, this.wet - dt);
    // wetness map
    const rr = this.renderer, prev = rr.getRenderTarget(), [src, dst] = this.state;
    B.tPrev.value = src.texture; B.uStep.value.set(dt, rain, this.mpt * 2, dry); B.uFlow.value.set(this.flow[0].x * 0.05 * this.push[0], this.flow[0].y * 0.10 * this.push[0]);
    rr.setRenderTarget(dst); this.stepPass.render(rr);
    if (this.nStamp) {
      const g = this.stamps.geometry; g.attributes.stamp.clearUpdateRanges(); g.attributes.stamp.addUpdateRange(0, this.nStamp * 4); g.attributes.stamp.needsUpdate = true; g.instanceCount = this.nStamp;
      const ac = rr.autoClear; rr.autoClear = false; rr.render(this.stamps, this.cam); rr.autoClear = ac; this.nStamp = 0;
    }
    rr.setRenderTarget(prev);
    this.state.reverse();
  }

  // write the list into the index map
  draw() {
    const g = this.drops.geometry, D = g.attributes.drop, L = g.attributes.look, m = this.mpt;
    for (let i = 0; i < this.n; i++) {
      const p = PANES[this.pane[i]];
      D.setXYZW(i, p.px + this.x[i] / m, p.py + this.y[i] / m, this.r[i] / m, 0); L.setXYZ(i, this.seed[i], this.str[i], this.pane[i]);
    }
    for (const a of [D, L]) { a.clearUpdateRanges(); a.addUpdateRange(0, this.n * a.itemSize); a.needsUpdate = true; }
    g.instanceCount = this.n;
    const r = this.renderer, prev = r.getRenderTarget(), col = r.getClearColor(new THREE.Color()), al = r.getClearAlpha();
    r.setClearColor(0x000000, 0); r.setRenderTarget(this.index); r.clear();
    const ac = r.autoClear; r.autoClear = false; if (this.n) r.render(this.drops, this.cam); r.autoClear = ac;
    r.setRenderTarget(prev); r.setClearColor(col, al);
  }
}

// Tiling noise: R = smooth relief, G/B = two more independent layers (used as slopes), A = grain.
function noiseTexture(N = 256) {
  const d = new Uint8Array(N * N * 4), out = [0, 1, 2, 3].map(() => new Float32Array(N * N));
  let s = 1337; const next = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
  out.forEach((o, c) => {
    for (const [P, w] of c === 3 ? [[64, 0.5], [128, 0.5]] : [[8, 0.42], [16, 0.28], [32, 0.17], [64, 0.13]]) {
      const g = Float32Array.from({ length: P * P }, next);
      for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
        const u = x / N * P, v = y / N * P, i = Math.floor(u), j = Math.floor(v); let a = u - i, b = v - j; a = a * a * (3 - 2 * a); b = b * b * (3 - 2 * b);
        const at = (p, q) => g[(q % P) * P + p % P];
        o[y * N + x] += w * ((at(i, j) * (1 - a) + at(i + 1, j) * a) * (1 - b) + (at(i, j + 1) * (1 - a) + at(i + 1, j + 1) * a) * b);
      }
    }
    for (let i = 0; i < o.length; i++) d[i * 4 + c] = 255 * clamp((o[i] - 0.5) * 1.9 + 0.5, 0, 1);
  });
  const t = new THREE.DataTexture(d, N, N);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true;
  return t;
}

// A property another module owns, scaled while it rains and handed back unharmed afterwards.
class Dimmer {
  constructor(get, set) { this.get = get; this.set = set; this.written = NaN; this.base = 0; }
  scale(k) { const v = this.get(); if (v !== this.written) this.base = v; this.written = this.base * k; if (this.written !== v) this.set(this.written); }
}

// How each scene takes the rain. grey/dim: overcast light; ground: wetness darkening, mirror gain,
// roughness of the dry surface; ceiling: where indoor rain starts falling (the rain rig's height)
const LOOK = {
  day: { grey: 0.80, dim: 0.82, haze: 0.0045, fog: [0.42, 0.45, 0.48], ground: [0.52, 1.0, 1.0], ceiling: 200, streak: 0.34 },
  sunset: { grey: 0.55, dim: 0.75, haze: 0.0040, fog: [0.40, 0.33, 0.30], ground: [0.50, 1.0, 1.0], ceiling: 200, streak: 0.34 },
  dusk: { grey: 0.10, dim: 0.95, haze: 0.0030, fog: [0.05, 0.05, 0.055], ground: [0.50, 1.0, 0.8], ceiling: 200, streak: 0.36 },
  night: { grey: 0.10, dim: 0.95, haze: 0.0040, fog: [0.030, 0.030, 0.032], ground: [0.50, 1.0, 0.8], ceiling: 200, streak: 0.36 },
  showroom: { grey: 0, dim: 1, haze: 0, fog: [0, 0, 0], ground: [0.25, 0.7, 0.12], ceiling: 4.3, streak: 0.40 },
  studio: { grey: 0, dim: 0.97, haze: 0, fog: [0, 0, 0], ground: [0.30, 0.8, 0.15], ceiling: 9, streak: 0.30 },
};

export class Rain {
  constructor({ renderer, scene, car, carRoot, lamps, env, pipeline, rig, sim, state, lite }) {
    Object.assign(this, { renderer, scene, car, carRoot, lamps, env, pipeline, rig, sim, state, lite: !!lite });
    this.level = 0;                 // rain falling now, eased
    this.body = 0;                  // how wet the bodywork is
    this.ground = 0;
    this.time = 0;
    this.shift = new THREE.Vector3();
    this.levels = { roof: 0, glass: 0, ambient: 0, sweep: 0, flips: 0, pump: 0, wet: 0 };   // for audio.js
    this.dimSun = new Dimmer(() => env.sun.intensity, v => { env.sun.intensity = v; });
    this.dimShadow = new Dimmer(() => env.catcher.material.opacity, v => { env.catcher.material.opacity = v; });
    this.dimEnv = new Dimmer(() => scene.environmentIntensity, v => { scene.environmentIntensity = v; });
    this.jets = [];
    this.wasActive = false;
    this.view = new THREE.Vector2();
  }

  get active() { return this.level > 0.004 || this.body > 0.004 || this.ground > 0.004 || (this.glass?.wet ?? 0) > 0 || this.jets.length > 0; }

  // 0 idle, 1 drying, 2 falling or running water (main.js decides from this when to redraw)
  activity() {
    const g = this.glass;
    if (this.level > 0.004 || this.jets.length || g?.moving) return 2;
    if (this.active !== this.wasActive) { this.wasActive = this.active; return 2; }
    return this.active ? 1 : 0;
  }

  // Built on first use: a car that never sees rain costs nothing but this check.
  build() {
    const { renderer, lite } = this, N = this.car.nodes;
    this.frames = [this.car.body, N.doorL, N.doorR, N.hood, N.lid].map(o => o || this.car.body);        // what splashes can ride on
    this.glass = new GlassWater(renderer, this.car, { lite });
    const u = this.uniforms = {
      tScene: { value: null }, tBlur: { value: null }, tDepth: { value: null }, tNoise: { value: noiseTexture() }, uRes: { value: this.view }, uNearFar: { value: new THREE.Vector2() },
      uTexel: { value: new THREE.Vector2() }, uBlurMax: { value: 6 }, uTime: { value: 0 },
      envMap: { value: null }, uEnvRot: { value: new THREE.Matrix3() }, uEnvGain: { value: 1 }, uBoxMin: SHADE.uBoxMin, uBoxMax: SHADE.uBoxMax, uProbe: SHADE.uProbe, uCarInv: SHADE.uCarInv,
      uWeather: { value: new THREE.Vector4(0, 1, 0, 0) }, uHaze: { value: new THREE.Vector3() }, uSunDir: { value: new THREE.Vector3(0, 1, 0) }, uSunCol: { value: new THREE.Vector3() },
      tDrops: { value: this.glass.index.texture }, tState: { value: null }, uInvAtlas: { value: new THREE.Vector2(1 / this.glass.W, 1 / this.glass.H) }, uMpt: { value: this.glass.mpt },
      uPivot: { value: new THREE.Vector4(...this.car.wipers.units.flatMap(w => [w.pivotY + 0.78, w.pivotS + 0.03])) }, uFlowDir: this.glass.flowU,
      uVP: { value: new THREE.Matrix4() }, uUnproject: { value: new THREE.Matrix4() }, uEye: { value: new THREE.Vector4() }, uGround: { value: new THREE.Vector4() }, uFalling: { value: 0 }, uCentre: { value: new THREE.Vector3() },
      uSpotP: { value: [0, 1, 2, 3].map(() => new THREE.Vector4()) }, uSpotD: { value: [0, 1, 2, 3].map(() => new THREE.Vector4()) }, uSpotC: { value: new THREE.Vector3(1, 0.88, 0.72) },
      uBox: { value: new THREE.Vector3(12, 7.5, 12) }, uVel: { value: new THREE.Vector3(0.7, -7.6, 0.35) }, uShift: { value: this.shift }, uAmount: { value: 0 }, uStreak: { value: new THREE.Vector4(0.020, 0.0009, 0.35, 200) },
      uModel: { value: this.frames.map(() => new THREE.Matrix4()) }, uFocus: { value: new THREE.Vector4(0, 0, 9, 0) },
    };
    const quad = (fragmentShader, defines = {}) => new FullScreenQuad(new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader, uniforms: u, defines, depthTest: false, depthWrite: false, toneMapped: false, blending: THREE.NoBlending }));
    this.copy = quad(COPY); this.down = quad(DOWN);
    const over = (vertexShader, fragmentShader, defines = {}, extra = {}) => new THREE.ShaderMaterial({ vertexShader, fragmentShader, uniforms: u, defines, transparent: true, depthTest: false, depthWrite: false, toneMapped: false, side: THREE.DoubleSide, ...extra });
    this.envMats = [];
    const world = this.world = new THREE.Scene(); world.matrixWorldAutoUpdate = false;
    const put = (mesh, order) => { mesh.frustumCulled = false; mesh.renderOrder = order; world.add(mesh); return mesh; };

    // wet ground
    const gm = over(GROUND_V, GROUND_F, { SSR_STEPS: lite ? 9 : 16 }); this.envMats.push(gm);
    this.groundMesh = put(new THREE.Mesh(new THREE.BufferGeometry(), gm), 0);

    // windows
    const wm = over(GLASS_V, GLASS_F, { PANES: PANES.length }); this.envMats.push(wm);
    this.panes = this.glass.meshes.map(({ src, g }) => { const m = put(new THREE.Mesh(g, wm), 10); m.matrixAutoUpdate = false; m.userData.src = src; return m; });

    // falling drops, splashes, washer jets: one quad each, many instances
    const plane = new THREE.PlaneGeometry(1, 1);
    const many = (n, attrs) => {
      const g = new THREE.InstancedBufferGeometry(); g.index = plane.index; g.setAttribute('position', plane.attributes.position);
      for (const [k, size, fill] of attrs) { const a = new Float32Array(n * size); if (fill) for (let i = 0; i < a.length; i++) a[i] = rnd(); g.setAttribute(k, new THREE.InstancedBufferAttribute(a, size)); }
      g.instanceCount = n; return g;
    };
    this.fall = put(new THREE.Mesh(many(lite ? 3000 : 8500, [['seed', 4, true]]), over(FALL_V, FALL_F)), 5);
    this.splash = put(new THREE.Mesh(many(lite ? 500 : 1500, [['seed', 4, true], ['spot', 4], ['dir', 3]]), over(SPLASH_V, FALL_F, { GROUND: '' })), 6);
    const spots = this.roofSpots(lite ? 420 : 1300), sg = many(spots.length * 2, [['seed', 4, true], ['spot', 4], ['dir', 3]]);
    for (let i = 0; i < spots.length * 2; i++) { const s = spots[i >> 1]; sg.attributes.spot.setXYZW(i, ...s.p); sg.attributes.dir.setXYZ(i, ...s.n); if (i & 1) for (const c of [0, 1, 2]) sg.attributes.seed.setComponent(i, c, sg.attributes.seed.getComponent(i - 1, c)); }
    this.bounce = put(new THREE.Mesh(sg, over(SPLASH_V, FALL_F)), 7);
    this.jetMax = lite ? 340 : 760;
    this.jetMesh = put(new THREE.Mesh(many(this.jetMax, [['pos', 4], ['vel', 3]]), over(JET_V, FALL_F)), 8);
    this.jetMesh.geometry.instanceCount = 0;
    // the headlamps have no three.js lights of their own (lamps.js): cones as wide as the beams' cores
    this.lampList = !this.lamps ? [] : [['lowL', -1], ['lowR', 1], ['highL', -1], ['highR', 1]].map(([k, side]) => ({ light: this.lamps.lights[k], side,
      cone: Math.cos(k[0] === 'l' ? 0.52 : 0.28), dir: k[0] === 'l' ? [20, -0.65, 0] : [20, -0.15, 0] }));
  }

  // The wet floor reaches to where the photographed ground ends (walls, kerbs), or 60 m on an open one.
  shapeGround() {
    const { env } = this, key = env.current + !!env.onCourse; if (key === this.groundKey) return;
    this.groundKey = key;
    const M = !env.onCourse && env.preset.backdrop ? env.metaCache?.[env.current] || {} : {}, [ox, oz] = M.offset || [0, 0], N = 120, rings = [0, 0.3, 0.7, 0.96, 1], pos = [], rim = [], idx = [];
    for (let c = 0; c <= N; c++) {
      const az = c / N * 360 - 180, a = az * Math.PI / 180, end = M.ground?.length ? Math.min(groundEnd(M.ground, az), 60) : 60;
      for (const f of rings) { pos.push(ox + end * f * Math.cos(a), 0, oz + end * f * Math.sin(a)); rim.push(f); }
      if (c < N) for (let k = 0, i = c * rings.length; k < rings.length - 1; k++) idx.push(i + k, i + k + 1, i + k + rings.length, i + k + 1, i + k + 1 + rings.length, i + k + rings.length);
    }
    const g = this.groundMesh.geometry; g.dispose();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('rim', new THREE.Float32BufferAttribute(rim, 1)); g.setIndex(idx);
    this.groundMoves = !M.ground;
  }

  // Random points on the upward faces of the shell, as [x, y, z, frame] in the frame of the panel they
  // are on (area-weighted, only what the sky sees).
  roofSpots(count) {
    const { frames } = this, body = this.car.body, inv = body.matrixWorld.clone().invert(), M = new THREE.Matrix4(), v = [0, 1, 2].map(() => new THREE.Vector3()), n = new THREE.Vector3(), e = new THREE.Vector3();
    const tris = [], out = []; let total = 0;
    body.traverse(o => {
      if (!o.isMesh || o.userData.interior || !o.geometry.index || o.material.defines?.CABIN !== undefined || !/CarPaint|RoughBlack|SmoothBlack|WindowFront|^glass_|Stainless|hood|roof|body|EngineLid|louvre|fender|wing|door_(L|R)$/i.test(o.name) || /interior/i.test(o.name)) return;
      let f = 0; for (let p = o; p && p !== body; p = p.parent) { const k = frames.indexOf(p); if (k > 0) f = k; }
      M.multiplyMatrices(inv, o.matrixWorld);
      const P = o.geometry.attributes.position, I = o.geometry.index;
      for (let i = 0; i < I.count; i += 3) {
        for (let k = 0; k < 3; k++) v[k].fromBufferAttribute(P, I.getX(i + k)).applyMatrix4(M);
        n.subVectors(v[1], v[0]).cross(e.subVectors(v[2], v[0]));
        const area = n.y; n.normalize();
        if (n.y < 0.5 || v[0].y < 0.6) continue;
        total += area; tris.push([total, v.map(q => q.clone()), n.clone(), f]);
      }
    });
    if (!tris.length) return out;
    const N = 72, top = new Float32Array(N * N).fill(-1), at = p => clamp(Math.floor((p.x + 2.2) / 4.4 * N), 0, N - 1) * N + clamp(Math.floor((p.z + 1.1) / 2.2 * N), 0, N - 1);
    const cand = Array.from({ length: count * 8 }, () => {
      const q = rnd() * total; let lo = 0, hi = tris.length - 1; while (lo < hi) { const m = (lo + hi) >> 1; if (tris[m][0] < q) lo = m + 1; else hi = m; }
      const [, [A, B, C], nn, f] = tris[lo]; let a = rnd(), b = rnd(); if (a + b > 1) { a = 1 - a; b = 1 - b; }
      return [A.clone().multiplyScalar(1 - a - b).addScaledVector(B, a).addScaledVector(C, b), nn, f];
    });
    for (const [p] of cand) top[at(p)] = Math.max(top[at(p)], p.y);
    const back = frames.map(f => f.matrixWorld.clone().invert().multiply(body.matrixWorld));
    for (const [p, q, f] of cand) {
      if (out.length >= count) break;
      if (p.y > top[at(p)] - 0.05) out.push({ p: [...p.applyMatrix4(back[f]).toArray(), f], n: q.clone().transformDirection(back[f]).toArray() });
    }
    return out;
  }

  // --- simulation, once per step of main.js
  update(dt) {
    const want = clamp(+this.state.rain || 0, 0, 1), W = this.car.wipers;
    this.level += clamp(want - this.level, -dt / 1.6, dt / 1.8);
    const L = this.level, V = this.sim?.speed || 0;
    if (!this.active && !W.washing && W.spray === 0) { if (this.wasWet) this.dry(); this.sound(0); return; }
    if (!this.glass) this.build();
    this.wasWet = true;
    this.time += dt;
    this.body += (L > this.body ? Math.min(1, L * 1.25) - this.body : -this.body * 0.6 - 0.05) * dt * (L > this.body ? 0.55 : 0.12);
    this.body = clamp(this.body, 0, 1);
    this.ground += (L > 0.02 ? (Math.min(1, 0.45 + L * 0.7) - this.ground) * 0.42 : -0.035) * dt;
    this.ground = clamp(this.ground, 0, 1);
    this.spray(dt, W, V);
    this.glass.step(dt, L, V, W);
    // a dry pane makes the blades judder
    W.drag = clamp(Math.max(L * 4, this.glass.wet > 4 ? 0.7 : 0, W.spray), 0, 1);
    this.shift.addScaledVector(this.uniforms.uVel.value, dt);
    WET.uWet.value.set(this.body, this.time, L, V);
    WET.uWetInv.value.copy(this.car.body.matrixWorld).invert();
    // overcast light
    const look = this.env.onCourse ? LOOK.day : LOOK[this.state.env] || LOOK.studio, k = smooth(0, 0.8, L);
    this.dimSun.scale(look.grey > 0.5 ? 1 - 0.93 * k : 1);
    this.dimShadow.scale(look.grey > 0.5 ? 1 - 0.45 * k : 1);
    this.dimEnv.scale(1 - (1 - look.dim) * k);
    this.sound(L);
  }

  dry() {
    this.out?.dispose(); this.blur?.dispose(); this.view.set(0, 0);               // full-screen buffers: hand the memory back
    this.wasWet = false; this.body = this.ground = this.level = 0; this.glass?.clear();
    WET.uWet.value.set(0, 0, 0, 0);
    for (const d of [this.dimSun, this.dimShadow, this.dimEnv]) d.scale(1);
  }

  sound(L) {
    const s = this.levels, W = this.car.wipers;
    s.roof = L; s.glass = L * 0.9; s.ambient = L; s.sweep = W.motorLoad ? W.sweep : 0; s.flips = W.flips; s.pump = W.spray; s.wet = clamp(L * 3 + W.spray, 0, 1);
  }

  // Washer: a short fan of drops from the jet on each arm, thrown up the glass ahead of the blade.
  spray(dt, W, speed) {
    const G = W.glass, J = this.jets, glass = this.glass;
    if (W.spray > 0.05) {
      this.jetDebt = (this.jetDebt || 0) + dt * 1500 * W.spray * (this.lite ? 0.5 : 1);
      for (const c = {}; this.jetDebt >= 1 && J.length < this.jetMax; this.jetDebt--) {
        const k = J.length & 1, u = W.units[k]; G.toPlane(u.jet, c);
        // three streams per jet that break up on the way; the little pump makes them pulse
        const fan = (Math.floor(rnd() * 3) - 1) * 0.42, a = fan + (rnd() + rnd() + rnd() - 1.5) * 0.13, p = (0.75 + 0.25 * W.spray) * (0.92 + 0.08 * Math.sin(this.time * 71));
        const reach = (2.0 + 1.9 * Math.sqrt(rnd())) * p, q = u.pose, ax = q.dl * 0.30 + q.ds * 0.55, as = q.ds * 0.30 - q.dl * 0.55 + 0.6, l = Math.hypot(ax, as);
        const dx = (ax * Math.cos(a) - as * Math.sin(a)) / l, dy = (as * Math.cos(a) + ax * Math.sin(a)) / l;
        J.push({ lat: c.lat, s: c.s, h: c.h, vl: dx * reach, vs: dy * reach, vh: 0.62 + 0.30 * rnd(), r: 0.0007 + rnd() * rnd() * 0.0013 });
      }
    }
    for (let i = J.length - 1; i >= 0; i--) {
      const d = J[i];
      d.vs -= (9.81 * G.nx - speed * 0.55) * dt; d.vh -= 9.81 * G.ny * dt;
      d.lat += d.vl * dt; d.s += d.vs * dt; d.h += d.vh * dt;
      const h = G.height(d.lat, d.s), hit = d.h <= h;
      if (hit && G.inside(d.lat, d.s)) {
        glass.stamp(0, d.lat + 0.78, d.s + 0.03, 0.009 + rnd() * rnd() * 0.026, 0.95);
        if (rnd() < 0.30) glass.add(0, d.lat + 0.78, d.s + 0.03, 0.0010 + rnd() * rnd() * 0.0042);
      }
      if (hit || d.h > h + 1.5 || Math.abs(d.lat) > 1.2 || d.s > 1.2) { J[i] = J[J.length - 1]; J.pop(); }
    }
  }

  // --- drawing, called by the pipeline between the scene and its post effects; returns the picture
  overlay(pipe, camera, inside = this.rig?.inside) {
    const src = pipe.scenePass;
    if (!this.glass || !this.active || !this.wasWet) return src.texture;
    const r = this.renderer, u = this.uniforms, look = this.env.onCourse ? LOOK.day : LOOK[this.state.env] || LOOK.studio, L = this.level, k = smooth(0, 0.8, L);
    if (this.view.x !== src.width || this.view.y !== src.height) this.resize(src.width, src.height);
    this.environment();
    u.tScene.value = src.texture; u.tDepth.value = src.depthTexture; u.uNearFar.value.set(camera.near, camera.far); u.uTime.value = this.time;
    u.uWeather.value.set(look.grey * k, look.dim < 0.9 ? 1 - (1 - look.dim) * k : 1, look.haze * L, 0); u.uHaze.value.fromArray(look.fog);
    u.uVP.value.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    u.uUnproject.value.copy(u.uVP.value).invert(); { const e = camera.matrixWorld.elements; u.uEye.value.set(e[12], e[13], e[14], this.env.onCourse ? 170 : 45); }
    const c = this.carRoot.position; u.uCentre.value.set(c.x, c.z, inside ? 1 : 0); this.shapeGround(); this.groundMesh.position.set(this.groundMoves ? c.x : 0, 0.0032, this.groundMoves ? c.z : 0); this.groundMesh.updateMatrixWorld();
    u.uGround.value.set(this.ground, look.ground[0] * smooth(0, 0.7, this.ground), look.ground[1], look.ground[2]); u.uFalling.value = L;
    u.tState.value = this.glass.state[0].texture;
    u.uAmount.value = L; u.uStreak.value.z = look.streak; u.uStreak.value.w = this.env.onCourse ? -1 : look.ceiling;
    this.frames.forEach((f, i) => u.uModel.value[i].copy(f.matrixWorld));
    u.uSunDir.value.copy(this.env.sun.position).sub(this.env.sunTarget.position).normalize(); { const s = this.env.sun; u.uSunCol.value.set(s.color.r, s.color.g, s.color.b).multiplyScalar(look.grey > 0.05 ? s.intensity : 0); }
    this.lampList.forEach((l, i) => {
      const P = u.uSpotP.value[i], D = u.uSpotD.value[i], at = LAMP.uBeamPos.value, W = this.car.body.matrixWorld;
      const a = tmpA.set(at.x, at.y, at.z * l.side).applyMatrix4(W), b = tmpB.set(...l.dir).transformDirection(W);
      P.set(a.x, a.y, a.z, l.light.intensity); D.set(b.x, b.y, b.z, l.cone);
    });
    // splashes on the ground: around where the view meets it
    const dir = camera.getWorldDirection(tmpA), eye = tmpB.setFromMatrixPosition(camera.matrixWorld), t = Math.min(7, dir.y < -0.02 ? eye.y / -dir.y : 7) * 0.75, F = Math.max(5, Math.min(11, 4 + t));
    u.uFocus.value.set(eye.x + dir.x * t, eye.z + dir.z * t, F, 0);
    // The race road follows the terrain. Never draw the studio floor or
    // parked car's pane transforms across the course.
    this.groundMesh.visible = !this.env.onCourse && this.ground > 0.01;
    this.fall.visible = L > 0.01;
    this.splash.visible = !this.env.onCourse && this.fall.visible;
    this.bounce.visible = this.car.root.visible && this.fall.visible;
    this.fall.renderOrder = inside ? 5 : 15; this.splash.renderOrder = inside ? 4 : 11; this.bounce.renderOrder = inside ? 6 : 12; this.jetMesh.renderOrder = inside ? 7 : 13;
    for (const p of this.panes) { p.matrixWorld.copy(p.userData.src.matrixWorld); p.visible = this.car.root.visible && p.userData.src.visible; }
    this.drawJets();
    this.glass.draw();
    // graded copy of the scene, its blurred pyramid, then the water on top
    const draw = (q, t) => { r.setRenderTarget(t); q.render(r); };
    draw(this.copy, this.out);
    u.tScene.value = this.out.texture; u.uTexel.value.set(1 / this.view.x, 1 / this.view.y);
    draw(this.down, this.blur);
    u.tBlur.value = this.blur.texture; u.uBlurMax.value = Math.log2(Math.min(this.blur.width, this.blur.height)) - 1.5;
    u.tScene.value = src.texture;
    const ac = r.autoClear, bg = r.shadowMap.needsUpdate; r.autoClear = false; r.shadowMap.needsUpdate = false;
    r.setRenderTarget(this.out); r.render(this.world, camera);
    r.autoClear = ac; r.shadowMap.needsUpdate = bg;
    return this.out.texture;
  }

  drawJets() {
    const g = this.jetMesh.geometry, P = g.attributes.pos, V = g.attributes.vel, G = this.car.wipers.glass, M = this.car.body.matrixWorld;
    this.jets.forEach((d, i) => {
      G.fromPlane(d.lat, d.s, d.h, tmpA).applyMatrix4(M); tmpB.set(-d.vs * G.ny + d.vh * G.nx, d.vs * G.nx + d.vh * G.ny, -d.vl).transformDirection(M).multiplyScalar(Math.hypot(d.vl, d.vs, d.vh));
      P.setXYZW(i, tmpA.x, tmpA.y, tmpA.z, d.r); V.setXYZ(i, tmpB.x, tmpB.y, tmpB.z);
    });
    g.instanceCount = this.jets.length; this.jetMesh.visible = this.jets.length > 0; P.needsUpdate = V.needsUpdate = true;
  }

  resize(w, h) {
    this.view.set(w, h);
    this.out?.dispose(); this.blur?.dispose();
    this.out = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, depthBuffer: false, generateMipmaps: false });
    this.blur = new THREE.WebGLRenderTarget(w >> 1, h >> 1, { type: THREE.HalfFloatType, depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
  }

  // the prefiltered reflection map in use, and the layout its shader functions expect
  environment() {
    const s = this.scene, u = this.uniforms, t = s.environment; u.envMap.value = t; u.uEnvGain.value = s.environmentIntensity;
    const e = s.environmentRotation; u.uEnvRot.value.setFromMatrix4(tmpM.makeRotationFromEuler(tmpE.set(-e.x, -e.y, -e.z, e.order)));
    const h = t?.image?.height ?? t?.source?.data?.height; if (!h || h === this.envH) return;
    this.envH = h; const mip = Math.log2(h) - 2;
    for (const m of this.envMats) { Object.assign(m.defines, { ENVMAP_TYPE_CUBE_UV: '', CUBEUV_TEXEL_WIDTH: (1 / (3 * Math.max(2 ** mip, 7 * 16))).toFixed(10), CUBEUV_TEXEL_HEIGHT: (1 / h).toFixed(10), CUBEUV_MAX_MIP: mip.toFixed(1) }); m.needsUpdate = true; }
  }
}
const tmpA = new THREE.Vector3(), tmpB = new THREE.Vector3(), tmpM = new THREE.Matrix4(), tmpE = new THREE.Euler();
