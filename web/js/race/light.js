// Light on the course: one late-afternoon sun. Close to the camera the sun's shadows are drawn live;
// further away, and for the light of the sky under trees and between houses, they come from a baked map.
import * as THREE from 'three';
import { bindShade } from '../shading.js';

// towards the sun: azimuth 240 degrees (WSW), 18 degrees high. tools/course bakes with the same direction.
export const SUN = new THREE.Vector3(-0.82364, 0.30902, 0.47553).normalize();
export const shadowRange = lite => lite ? 50 : 78;
export const LIGHT = {
  uSunDir: { value: SUN },
  tBake: { value: null },                                   // R: sun reaches the ground, G: share of open sky
  uBakeRect: { value: new THREE.Vector4(0, 0, 1, 1) },      // x0, z0, 1 / width, 1 / depth
  uLive: { value: 60 },                                     // metres from the camera with live shadows
  uHaze: { value: new THREE.Vector4(1 / 13000, 1 / 2600, 0, 1) },   // density at height 0, fall-off with height
  uHazeCol: { value: new THREE.Color(0.40, 0.50, 0.68) }, uHazeSun: { value: new THREE.Color(0.86, 0.78, 0.66) },
};
const white = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1); white.needsUpdate = true;
LIGHT.tBake.value = white;

export const COURSE_GLSL = /* glsl */`
uniform vec3 uSunDir; uniform sampler2D tBake; uniform vec4 uBakeRect; uniform float uLive; uniform vec4 uHaze; uniform vec3 uHazeCol, uHazeSun;
vec2 courseBake( vec3 p ) { return texture2D( tBake, ( p.xz - uBakeRect.xy ) * uBakeRect.zw ).rg; }
// air between eye and point: thins out with height, glows towards the sun
vec3 courseHaze( vec3 col, vec3 eye, vec3 p ) {
  vec3 d = p - eye; float l = length( d ), h = d.y * uHaze.y;
  float t = uHaze.x * l * exp( - max( eye.y, 0.0 ) * uHaze.y ) * ( abs( h ) > 1e-3 ? ( 1.0 - exp( - h ) ) / h : 1.0 );
  float s = pow( max( dot( d / max( l, 1e-3 ), uSunDir ), 0.0 ), 6.0 );
  vec3 k = exp( - t * vec3( 0.75, 1.0, 1.45 ) );
  return col * k + mix( uHazeCol, uHazeSun, s * 0.75 ) * ( 1.0 - k );
}
`;

/**
 * Give a MeshStandardMaterial (or a subclass) the light of the course. Call it once, after setting the
 * material's own onBeforeCompile if it has one. In the fragment shader `vCourse` is the world position,
 * `courseVis` (sun, sky) is available after the lights have been summed up.
 *   sky: false   the object brings its own ambient occlusion
 */
export function courseLit(m, { sky = true, key = '' } = {}) {
  const own = m.onBeforeCompile, k0 = m.customProgramCacheKey?.bind(m);
  m.onBeforeCompile = (sh, r) => {
    own?.call(m, sh, r);
    bindShade(sh); Object.assign(sh.uniforms, LIGHT);
    if (!sh.vertexShader.includes('vCourse')) sh.vertexShader = 'varying vec3 vCourse;\n' + sh.vertexShader.replace('#include <fog_vertex>', `#include <fog_vertex>
      vec4 courseP = vec4( transformed, 1.0 );
      #ifdef USE_BATCHING
        courseP = batchingMatrix * courseP;
      #endif
      #ifdef USE_INSTANCING
        courseP = instanceMatrix * courseP;
      #endif
      vCourse = ( modelMatrix * courseP ).xyz;`);
    sh.fragmentShader = '#define COURSE_LIGHT\nvarying vec3 vCourse;\n' + COURSE_GLSL + sh.fragmentShader
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        vec2 courseVis = courseBake( vCourse );
        { float far = smoothstep( uLive * 0.72, uLive * 0.95, distance( vCourse, cameraPosition ) ), sun = mix( 1.0, courseVis.x, far );
          reflectedLight.directDiffuse *= sun; reflectedLight.directSpecular *= sun;
          ${sky ? 'reflectedLight.indirectDiffuse *= courseVis.y; reflectedLight.indirectSpecular *= courseVis.y;' : ''} }`)
      .replace('#include <fog_fragment>', 'gl_FragColor.rgb = courseHaze( gl_FragColor.rgb, cameraPosition, vCourse );');
  };
  m.customProgramCacheKey = () => `course|${sky}|${key}|${k0 && own ? own.toString().length : ''}`;
  return m;
}
