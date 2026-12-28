import * as THREE from 'three';

// The wet surface and the photograph share the same floor, even in free roam.
const FLOOR_RADIUS = 17, EYE_MARGIN = 1.4;
export const floorRadius = (eye, minimum = FLOOR_RADIUS) => Math.max(minimum, EYE_MARGIN * Math.hypot(eye.x, eye.z));

// A single ray per pixel hits the local ground or an upright panorama.
// Keep the cylinder outside the eye even in free roam. Above the ground
// the azimuth is independent of elevation, so posts and facades stay upright.
// The box supplies world-space rays for the main camera and the mirrors.
// The safe patch in each photograph is measured from the car to the
// nearest obstacle. Use a wider floor for open vistas with distant horizons.
export function groundedBackdrop(map, { height = 1.6, radius = FLOOR_RADIUS, floor = FLOOR_RADIUS, offset = [0, 0] }) {
  map.wrapS = THREE.RepeatWrapping;
  const mat = new THREE.MeshBasicMaterial({ map, side: THREE.BackSide, depthWrite: false, fog: false });
  mat.userData.floor = floor;
  mat.userData.eye = new THREE.Vector3(offset[0], height, offset[1]).divideScalar(radius);
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), mat);
  mesh.frustumCulled = false;
  mesh.raycast = () => {}; // the sky has no physical surface
  return mesh;
}

// The colour and temporal reprojection passes must see the same surface.
const PROJECT = /* glsl */ `
  vRay = position;
  vec4 mvPosition = vec4( mat3( viewMatrix ) * position, 1.0 );
  gl_Position = projectionMatrix * mvPosition;
  gl_Position.z = gl_Position.w;
`;
const INTERSECT = /* glsl */ `
  vec3 ray = normalize( vRay );
  float radius = max( uFloorRadius, ${EYE_MARGIN} * length( cameraPosition.xz ) );
  // Positive root of |cameraPosition.xz + t * ray.xz|^2 = radius^2.
  float b = dot( ray.xz, cameraPosition.xz );
  float a = max( 1e-8, dot( ray.xz, ray.xz ) );
  float wall = ( sqrt( b*b + a * ( radius*radius - dot(cameraPosition.xz,cameraPosition.xz) ) ) - b ) / a;
  float floorDist = max( cameraPosition.y, 0.001 ) / max( -ray.y, 1e-7 );
  float dist = min( wall, floorDist );
`;

// Temporal history needs positive view depth, not the length of an oblique ray.
// Keep the zenith finite in the half-float target.
export function backdropDistance() {
  return new THREE.ShaderMaterial({
    depthTest: false, depthWrite: false, toneMapped: false, blending: THREE.NoBlending,
    uniforms: { uFloorRadius: { value: FLOOR_RADIUS } },
    vertexShader: `varying vec3 vRay; void main() { ${PROJECT} }`,
    fragmentShader: `uniform float uFloorRadius; varying vec3 vRay; void main() {
      ${INTERSECT}
      float z = - ( mat3( viewMatrix ) * ray ).z * dist;
      gl_FragColor = vec4( min( z, 65000.0 ), 0.0, 0.0, 1.0 );
    }`,
  });
}

// The panorama is looked up by direction per pixel (interpolated uvs swim on the big floor triangles),
// and the 'soft' curve is undone: prep_hdri.py stores x / (1 + x) so that the sun and the lamps
// survive 8 bits.
// Near the car a close camera sees far more of the floor than the photo resolved: the grain of a real
// asphalt photograph (`detail`, 2 metres a tile, as a ratio to its own mean) carries on.
export function backdropShader(mat, curve, detail = null, turnout = null) {
  mat.onBeforeCompile = sh => {
    if (detail) sh.uniforms.tDetail = { value: detail };
    sh.uniforms.uFloorRadius = { value: mat.userData.floor };
    sh.uniforms.uTurnout = { value: new THREE.Vector3(...(turnout || [0, 0, 0])) };
    sh.uniforms.uPhotoEye = { value: mat.userData.eye };
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vRay;')
      .replace('#include <uv_vertex>', 'vMapUv = vec2( 0.0 );')
      .replace('#include <project_vertex>', PROJECT);
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
        varying vec3 vRay;
        uniform vec3 uPhotoEye, uTurnout; uniform float uFloorRadius;
        ${detail ? 'uniform sampler2D tDetail;' : ''}`)
      .replace('#include <map_fragment>', `
        ${INTERSECT}
        vec3 photo = uPhotoEye * radius;
        vec3 vBgPos = cameraPosition + ray * dist;
        vec3 vBgDir = vBgPos - photo;
        vec3 bd = normalize( vBgDir );
        vec2 buv = vec2( atan( bd.z, bd.x ) * 0.15915494 + 0.5, asin( clamp( bd.y, -1.0, 1.0 ) ) * 0.31830989 + 0.5 );
        // u jumps from 1 to 0 at the seam: unwrap the derivatives or it picks the smallest mip there
        vec2 bdx = dFdx( buv ), bdy = dFdy( buv );
        bdx.x -= floor( bdx.x + 0.5 ); bdy.x -= floor( bdy.x + 0.5 );
        vec3 bg = textureGrad( map, buv, bdx, bdy ).rgb;
        ${curve === 'soft' ? 'bg = min( bg, vec3( 0.985 ) ); bg /= 1.0 - bg;' : ''}
        ${detail ? `if ( vBgPos.y < 0.004 ) {
          vec2 duv = vBgPos.xz * 0.5;
          float grain = texture2D( tDetail, duv ).g / max( textureLod( tDetail, duv, 12.0 ).g, 0.01 );
          // A graded gravel clearing fades into the photographed hillside.
          ${turnout ? `float edge = length(vBgPos.xz) + 1.8 * (texture2D(tDetail, duv * 0.1).g - 0.5);
          bg = mix(uTurnout, bg, smoothstep(5.5, 12.0, edge));` : ''}
          bg *= mix( 1.0, grain, 0.85 * ( 1.0 - smoothstep( 5.0, 18.0, dist ) ) );
        }` : ''}
        diffuseColor.rgb *= bg;`);
  };
  mat.customProgramCacheKey = () => 'backdrop-' + curve + !!detail + !!turnout;
}
