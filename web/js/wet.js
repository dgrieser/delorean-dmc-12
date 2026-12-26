// Water on the car's own surfaces, patched into every `enhance`d material (materials.js):
// standing beads, thin runnels down the flanks, darker and glossier trim. One uniform branch skips
// all of it while the car is dry. Kept apart from rain.js so that materials.js can import it.
import * as THREE from 'three';

export const WET = {
  uWet: { value: new THREE.Vector4(0, 0, 0, 0) },      // wetness 0..1, seconds, rain falling now, airflow
  uWetInv: { value: new THREE.Matrix4() },             // world -> car body
};

const PARS = /* glsl */`
varying vec3 vWetP;
uniform vec4 uWet; uniform mat4 uWetInv;
vec4 wetHash( vec2 p ) {
  vec4 q = fract( p.xyxy * vec4( 0.1031, 0.1030, 0.0973, 0.1099 ) ); q += dot( q, q.wzxy + 33.33 );
  return fract( ( q.xxyz + q.yzzw ) * q.zywx );
}
// one bead per cell: xy = outward slope of its dome, z = coverage
vec3 wetBead( vec2 p, float cell, float r0, float r1, float amount, float px ) {
  vec2 id = floor( p / cell ); vec4 h = wetHash( id + cell * 7919.0 );
  float r = mix( r0, r1, h.z * h.z * h.z ) * smoothstep( h.w * 0.8, h.w * 0.8 + 0.2, amount );
  if ( r < r0 * 0.5 ) return vec3( 0.0 );
  vec2 d = ( p - ( id + 0.5 ) * cell - ( h.xy - 0.5 ) * ( cell - 2.0 * r ) ) / r;
  d *= 1.0 + ( h.xy - 0.5 ) * 0.5;                       // no two alike, few of them round
  d += 0.16 * sin( d.yx * 2.6 + h.zw * 40.0 );
  float l = length( d ), aa = clamp( px / r, 0.02, 1.0 );
  // smaller than a pixel: fade by the area it covers, or the panel would shimmer
  float s = r / px; return vec3( d * min( l, 1.0 ), ( 1.0 - smoothstep( 1.0 - aa, 1.0 + aa * 0.3, l ) ) * min( 1.0, s * s * 0.9 ) );
}
// runnels: slow drops in wandering columns, each drawing a thin wet line behind it. p.y = height
vec3 wetRun( vec2 p, float t, float amount, float px ) {
  const float W = 0.034;
  float col = floor( p.x / W ); vec4 h = wetHash( vec2( col, 17.0 ) );
  if ( h.x > amount * 0.75 ) return vec3( 0.0 );
  float span = 0.55 + h.y * 0.5, k = t * ( 0.035 + 0.06 * h.z ) + h.w * 7.0, cyc = floor( k );
  vec4 g = wetHash( vec2( col, cyc ) );
  // stick and slip on the way down
  float y0 = 1.0 - span * ( fract( k ) + 0.035 * sin( fract( k ) * 31.0 + g.z * 6.0 ) ) - g.y * 0.35;
  float x = p.x - ( col + 0.5 ) * W - ( g.x - 0.5 ) * W * 0.4 - 0.0022 * sin( p.y * 43.0 + g.w * 9.0 ) - 0.0011 * sin( p.y * 131.0 );
  float r = 0.0018 + 0.0012 * g.z, up = p.y - y0;
  vec2 d = vec2( x, up > 0.0 ? up * 0.45 : up ) / r;
  float head = 1.0 - smoothstep( 0.75, 1.1, length( d ) );
  float tail = step( 0.0, up ) * ( 1.0 - smoothstep( 0.0, 0.26, up ) );
  float w = r * 0.55, line = ( 1.0 - smoothstep( w - px * 0.5, w + px * 0.5, abs( x ) ) ) * tail * 0.75 * min( 1.0, w / px + 0.25 );
  float c = max( head, line );
  return vec3( c > 0.0 ? clamp( x / w, -1.0, 1.0 ) * 0.9 : 0.0, head > line ? d.y * 0.7 : 0.0, c );
}`;

// After three has built the normal(s): bend them over the beads, gloss and darken what is wet.
const BODY = /* glsl */`
#ifndef CABIN
if ( uWet.x > 0.002 ) {
  float px = sqrt( length( dFdx( vWetP ) ) * length( dFdy( vWetP ) ) ) + 1e-6;          // metres per pixel
  #ifdef WET_CAR_FRAME
    // The race meshes are already in body coordinates. Each instance has
    // its own rigid rotation, including the pitch and roll of the road.
    vec3 wetC = vWetP;
    mat3 wetInv = transpose( WET_CAR_FRAME );
  #else
    vec3 wetW = ( vec4( - vViewPosition, 0.0 ) * viewMatrix ).xyz + cameraPosition;
    vec3 wetC = ( uWetInv * vec4( wetW, 1.0 ) ).xyz;
    mat3 wetInv = mat3( uWetInv );
  #endif
  vec3 wetN = wetInv * inverseTransformDirection( normal, viewMatrix );
  // sheltered: under the sills, inside the passenger cell and behind the louvres
  float wetOpen = smoothstep( -0.35, 0.05, wetN.y ) * smoothstep( 0.10, 0.30, wetC.y );
  float wetSide = mix( 0.735, 0.55, smoothstep( 0.78, 1.10, wetC.y ) );
  wetOpen *= 1.0 - smoothstep( -1.02, -0.95, wetC.x ) * ( 1.0 - smoothstep( 0.74, 0.80, wetC.x + 2.41 * ( wetC.y - 0.80 ) ) ) * step( wetC.y, 1.085 ) * ( 1.0 - smoothstep( wetSide - 0.02, wetSide, abs( wetC.z ) ) );
  float wetA = uWet.x * wetOpen;
  if ( wetA > 0.01 ) {
    vec3 an = abs( wetN );
    // the projection of the face it lies on: tops (length, width), flanks (length, height), nose and tail
    vec3 A, B; vec2 q;
    if ( an.y > 0.55 ) { q = vWetP.xz; A = vec3( 1.0, 0.0, 0.0 ); B = vec3( 0.0, 0.0, 1.0 ); }
    else if ( an.z > an.x ) { q = vWetP.xy; A = vec3( 1.0, 0.0, 0.0 ); B = vec3( 0.0, 1.0, 0.0 ); }
    else { q = vWetP.zy; A = vec3( 0.0, 0.0, 1.0 ); B = vec3( 0.0, 1.0, 0.0 ); }
    float flat_ = smoothstep( 0.45, 0.8, an.y );
    float near = 1.0 - smoothstep( 0.0018, 0.0052, px );
    vec3 bead = vec3( 0.0 );
    if ( near > 0.0 ) {
      bead = wetBead( q, 0.0118, 0.0011, 0.0046, wetA * mix( 0.62, 1.0, flat_ ), px );
      if ( bead.z < 0.5 && px < 0.0016 ) { vec3 b2 = wetBead( q + 0.37, 0.0052, 0.0005, 0.0019, wetA * mix( 0.8, 1.0, flat_ ), px ); if ( b2.z > bead.z ) bead = b2; }
      if ( flat_ < 1.0 ) { vec3 run = wetRun( q, uWet.y, wetA * uWet.z * ( 1.0 - flat_ ), px ); if ( run.z > bead.z ) bead = run; }
    }
    float cover = bead.z * near;
    vec3 tilt = mat3( viewMatrix ) * ( transpose( wetInv ) * ( A * bead.x + B * bead.y ) );
    tilt -= normal * dot( tilt, normal );
    vec3 wetTop = normalize( normal + tilt * 0.95 );
    float rim = length( bead.xy );
    // the metal or paint seen through the bead: a short lens, dark towards the light, a bright
    // crescent where it gathers it again (light comes from above)
    float lens = 1.0 + cover * ( 0.75 * smoothstep( 0.35, 0.8, rim ) * clamp( - dot( tilt, mat3( viewMatrix )[ 1 ] ) * 1.2 + 0.12, -0.6, 0.6 ) - 0.42 * smoothstep( 0.72, 1.0, rim ) );
    #if defined( USE_ENVMAP ) && defined( ENVMAP_TYPE_CUBE_UV )
      if ( cover > 0.02 ) {
        vec3 wetV = normalize( vViewPosition ); float wetF = 0.02 + 0.98 * pow( 1.0 - clamp( dot( wetV, wetTop ), 0.0, 1.0 ), 5.0 );
        totalEmissiveRadiance += getIBLRadiance( wetV, wetTop, 0.04 + 0.25 * clamp( px / 0.003, 0.0, 1.0 ) ) * min( wetF, 0.6 ) * cover;
      }
    #endif
    normal = normalize( normal + tilt * cover * 0.22 );
    // a film between the beads; from afar only its gloss and the darker trim remain
    float film = wetA * mix( 0.35, 0.75, flat_ );
    roughnessFactor = mix( roughnessFactor, min( roughnessFactor, 0.12 ), film * ( metalnessFactor > 0.5 ? 0.15 : 0.62 ) * ( 1.0 - 0.5 * cover ) );
    // porous and rough dielectrics soak dark; steel only loses a little to the water's own rim shading
    diffuseColor.rgb *= mix( 1.0, metalnessFactor > 0.5 ? 0.93 : 0.62, film + cover * 0.3 );
    diffuseColor.rgb *= lens;
  }
}
#endif
`;

// Hook for materials.js: call with the patched sources, get them back with the water added.
export function addWater(sh, v, f) {
  Object.assign(sh.uniforms, WET);
  return [
    v.replace('#include <common>', '#include <common>\nvarying vec3 vWetP;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvWetP = position;'),
    f.replace('#include <common>', '#include <common>\n' + PARS).replace('#include <clearcoat_normal_fragment_maps>', '#include <clearcoat_normal_fragment_maps>\n' + BODY),
  ];
}
