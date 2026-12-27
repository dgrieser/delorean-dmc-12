// Materials of the race cars (geometry: tools/model/race_car.py). They are the show car's own materials,
// rebuilt so that many cars share one draw call: every mesh is instanced, and what differs from car to
// car travels with the instance. `aCar`: x = wheel flag, y = brake lamps, z = reversing lamps, w = lights on.
import * as THREE from 'three';
import { brushedSteel, enhance, thinGlass } from '../materials.js';
import { lensMaterial, sealedBeamMaterial } from '../lamp-optics.js';
import { WET } from '../wet.js';
import { courseLit } from './light.js';

// Tyres, rims, hub badges and number plates on one sheet; CELL in race_car.py holds the same layout.
function sheets(car, lib) {
  const N = 1024, pic = {};
  car.root.traverse(o => { if (o.isMesh && /^(Tyre|Rim|RimBadge)_F/.test(o.name)) pic[o.name.split('_')[0]] ||= o.material; });
  const make = draw => { const c = document.createElement('canvas'); c.width = c.height = N; draw(c.getContext('2d')); const t = new THREE.CanvasTexture(c); t.flipY = false; t.anisotropy = 8; return t; };
  const map = make(g => {
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, N, N);
    if (pic.Tyre?.map?.image) g.drawImage(pic.Tyre.map.image, 0, 0, 512, 512); else { g.fillStyle = '#1a1a1a'; g.fillRect(0, 0, 512, 512); }
    if (pic.RimBadge?.map?.image) g.drawImage(pic.RimBadge.map.image, 0, 512, 256, 256);
    if (lib.Decal_Plate?.map?.image) g.drawImage(lib.Decal_Plate.map.image, 0, 768, 256, 128);
  });
  map.colorSpace = THREE.SRGBColorSpace;
  const normal = make(g => {
    g.fillStyle = 'rgb(128,128,255)'; g.fillRect(0, 0, N, N);
    if (pic.Tyre?.normalMap?.image) g.drawImage(pic.Tyre.normalMap.image, 0, 0, 512, 512);
    if (pic.Rim?.normalMap?.image) g.drawImage(pic.Rim.normalMap.image, 512, 0, 512, 512);
  });
  return { map, normal };
}

// --- shader parts ---------------------------------------------------------------------------------
// The road beside a car lies in its shadow, and so does its reflection in sills and bumpers. shading.js
// does that for one car on level ground; here every car brings its own frame.
const FOOT = /* glsl */`float dmcFootprint( vec3 P, vec3 R, float rough ) {
  if ( vLook.x > 0.5 ) return 1.0;                             // wheels turn in a frame of their own
  vec3 r = R * vFrame, c = vCarP;
  if ( r.y > -0.01 ) return 1.0;
  vec3 g = c - r * ( c.y / r.y );
  vec2 q = abs( g.xz ) - uCarShade.xy;
  float d = length( max( q, 0.0 ) ) + min( max( q.x, q.y ), 0.0 ), soft = 0.10 + 0.5 * rough + 0.12 * length( g - c );
  return 1.0 - uCarShade.z * smoothstep( -0.01, -0.12, r.y ) * ( 1.0 - smoothstep( - soft, soft * 1.4, d ) );
}
`;
function envChunk() {
  const src = THREE.ShaderChunk.envmap_physical_pars_fragment, a = src.indexOf('float dmcFootprint('), b = src.indexOf('vec3 dmcEnv(');
  return a < 0 || b < a ? src : src.slice(0, a) + FOOT + src.slice(b);
}
const VARY = 'varying vec2 vDamage; varying vec3 vCarP; flat varying vec4 vLook; flat varying mat3 vFrame;\n';
function instanced(sh) {
  sh.vertexShader = 'attribute vec4 aCar, aDent, aCrush;\n' + VARY + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
    vCarP = position; vLook = aCar;
    vDamage = vec2(0.);
    // Shared local coordinates keep contiguous panels, glass and lamps together.
    if (any(greaterThan(aDent + aCrush, vec4(0.)))) {
      float leftRight = smoothstep(-0.56, 0.56, position.z);
      float nose = mix(aDent.x, aDent.y, leftRight);
      float tail = mix(aDent.z, aDent.w, leftRight);
      float end = (position.x > 0. ? nose : tail) * smoothstep(0.73, 2.08, abs(position.x));
      float side = mix(aCrush.x, aCrush.y, leftRight) * smoothstep(0.23, 0.86, abs(position.z))
                   * (1. - smoothstep(0.72, 1.94, abs(position.x)));
      float roof = aCrush.z * smoothstep(0.68, 1.16, position.y);
      float fold = sin(17. * position.x + 2.2 * position.z) * cos(4.5 * position.z);
      transformed.x -= sign(position.x) * end * (0.39 + 0.065 * fold);
      transformed.y += end * (0.083 * fold + 0.042) - roof * (0.24 + 0.07 * fold) + side * 0.055 * fold;
      transformed.z -= sign(position.z) * (side * (0.26 + 0.045 * fold) + end * 0.055);
      vDamage = vec2(max(max(side, end), roof), max(aCrush.w, max(roof, side)));
    }
    #ifdef USE_INSTANCING
      vFrame = mat3( instanceMatrix );
    #else
      vFrame = mat3( modelMatrix );
    #endif`);
  sh.fragmentShader = VARY + '#define WET_CAR_FRAME vFrame\n'
    + sh.fragmentShader.replace('#include <envmap_physical_pars_fragment>', envChunk);
}
// `patch` works on the finished source of a material; then the light of the course goes on top.
function finish(m, key, patch) {
  const base = m.onBeforeCompile;
  m.onBeforeCompile = (sh, r) => { base?.call(m, sh, r); instanced(sh); patch?.(sh);
    if (key !== 'blur') sh.fragmentShader = sh.fragmentShader.replace('#include <opaque_fragment>', `
      if (vDamage.x > 0.04) {
        float seam = sin(vCarP.x * 26. + vCarP.z * 15. + sin(vCarP.y * 85.));
        outgoingLight *= 1. - vDamage.x * (0.39 + 0.23 * seam);
        ${key === 'beam' || key === 'lens' ? `
          if (vDamage.x > 0.42) {
            vec2 uv = vec2(abs(vCarP.z), vCarP.y) * 47.;
            float shard = sin(floor(uv.x + uv.y) * 22. + floor(uv.x - uv.y) * 13.);
            if (vDamage.x > 0.76 && shard > 0.26) discard;
            outgoingLight = outgoingLight * 0.06 + vec3(0.055 * (1. + shard));
          }` : ''}
      }
      #include <opaque_fragment>`);
  };
  courseLit(m, { sky: false, key: 'race-' + key });
  const lit = m.onBeforeCompile;                               // lamp-optics.js and wet.js both have a `uWet`
  m.onBeforeCompile = (sh, r) => { lit.call(m, sh, r); if (sh.fragmentShader.includes('vec4 uWet;')) Object.assign(sh.uniforms, WET); };
  m.customProgramCacheKey = () => 'race-' + key;
  return m;
}

const PARTS = /* glsl */`
attribute vec3 tint; attribute vec4 surf; varying vec3 vTint; varying vec3 vSurf; flat varying int vKind;
`;

export function createLooks({ car, lib, lite }) {
  const { map, normal } = sheets(car, lib);

  // Same brushed stainless as the parked car.
  const steel = enhance(Object.assign(brushedSteel(new THREE.MeshPhysicalMaterial({ name: 'RaceSteel' })), { userData: { brushedSteel: true, aoStr: { value: 1 }, aoDirect: { value: 0.9 } } }));
  finish(steel, 'steel', sh => {
    sh.fragmentShader = sh.fragmentShader
      // The grain scatters what it mirrors over a wide fan: sky, trees and road mix to silver. The small
      // pictures of reflections.js keep one colour over a whole panel, which looks like paint.
      .replace('vec3 totalDiffuse =', `reflectedLight.indirectSpecular = mix( vec3( dot( reflectedLight.indirectSpecular, vec3( 0.2126, 0.7152, 0.0722 ) ) ) * vec3( 1.02, 1.0, 0.97 ), reflectedLight.indirectSpecular, mix( 1.0, STEEL_HUE, metalnessFactor ) ) * mix( 1.0, STEEL_GAIN, metalnessFactor );
  vec3 totalDiffuse =`).replace('void main() {', '#define STEEL_HUE 0.42\n#define STEEL_GAIN 1.18\nvoid main() {');
  });

  // everything else that is opaque
  // two-sided: from under a car the wheels on its far side are seen from within, and their rims have no back
  const paint = new THREE.MeshStandardMaterial({ name: 'RacePaint', color: 0xffffff, map, normalMap: normal, roughness: 1, metalness: 1, side: THREE.DoubleSide });
  paint.normalScale.set(0.6, 0.6);
  finish(paint, 'paint', sh => {
    sh.vertexShader = PARTS + sh.vertexShader.replace('#include <uv_vertex>', `#include <uv_vertex>
      vTint = pow( tint, vec3( 2.2 ) ); vSurf = surf.xyz; vKind = int( surf.w * 255.0 + 0.5 );
      vNormalMapUv = vMapUv;`);
    sh.fragmentShader = PARTS.replace(/attribute [^;]+;/g, '') + sh.fragmentShader
      .replace('#include <map_fragment>', `#include <map_fragment>
        diffuseColor.rgb *= vTint;`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vSurf.x;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vSurf.y;')
      .replace('#include <emissivemap_fragment>', `
        if ( vKind == 8 || vKind == 13 ) totalEmissiveRadiance = vec3( 1.6, 0.034, 0.001 ) * ( vLook.w * 0.35 + vLook.y * 1.6 );
        if ( vKind == 10 ) totalEmissiveRadiance = vec3( 1.7, 1.45, 1.1 ) * vLook.z * 2.0;`)
      .replace('#include <aomap_fragment>', `{
        float open = vSurf.z;
        // the seats are seen, and lit, through tinted glass
        if ( vKind == 2 ) { open *= 0.62; reflectedLight.directDiffuse *= 0.55; reflectedLight.directSpecular *= 0.35; }
        reflectedLight.indirectDiffuse *= open;
        reflectedLight.indirectSpecular *= computeSpecularOcclusion( saturate( dot( geometryNormal, geometryViewDir ) ), open, material.roughness );
      }`);
  });

  const glass = new THREE.MeshPhysicalMaterial({ name: 'RaceGlass', color: new THREE.Color().setRGB(0.012, 0.014, 0.013), roughness: 0.07, envMapIntensity: 0.7 });
  Object.assign(glass.userData, { aoStr: { value: 0 }, aoDirect: { value: 0 } });         // no baked shade in its geometry
  thinGlass(glass, 0.22); enhance(glass);
  finish(glass, 'glass', sh => {
    sh.fragmentShader = sh.fragmentShader.replace('#include <opaque_fragment>', `
      if (vDamage.y > 0.24) {
        // Radiating fractures, then a missing centre in badly broken panes.
        vec2 p = vec2(vCarP.z + 0.29, vCarP.y * 1.8 - 1.64);
        float d = length(p);
        float a = atan(p.y, p.x) + 0.04 * sin(d * 52.);
        float spoke = abs(sin(a * 8. + sin(5. * a))) * d;
        float ring = abs(sin(29. * d + 2. * sin(7. * a) + sin(a * 13.)));
        float crack = (1. - smoothstep(0.001, 0.009, min(spoke, 0.08 * ring))) * (1. - smoothstep(0.1, vDamage.y, d));
        if (d + ring * 0.04 < vDamage.y - 0.82) discard;
        outgoingLight += vec3(0.66, 0.77, 0.81) * crack;
        diffuseColor.a = max(diffuseColor.a, crack);
      }
      #include <opaque_fragment>`);
  });

  // rims at speed, faded in over the real ones (aCar.y)
  const blur = new THREE.MeshStandardMaterial({ name: 'RaceWheelBlur', color: new THREE.Color().setRGB(0.56, 0.57, 0.58), metalness: 0.9, roughness: 0.4, vertexColors: true, transparent: true, side: THREE.DoubleSide });
  finish(blur, 'blur', sh => {
    sh.fragmentShader = sh.fragmentShader.replace('#include <alphatest_fragment>', 'diffuseColor.a = 0.985 * vLook.y; if ( diffuseColor.a < 0.01 ) discard;');
  });

  return { steel, paint, glass, blur, lens: lenses(), beam: beams(lite), map, normal };
}

// --- lamps ------------------------------------------------------------------------------------------
const RED = { tint: [0.37, 0.045, 0.058], hot: [2.3, 0.50, 0.05], em: [1.6, 0.034, 0.001] };
const AMBER = { tint: [0.86, 0.385, 0.075], hot: [2.8, 1.35, 0.35], em: [2.0, 0.48, 0.018] };
const CLEAR = { tint: [0.90, 0.91, 0.90], hot: [3.2, 2.7, 2.0], em: [1.7, 1.45, 1.10] };
// tail, rear indicator, reversing lamp, front indicator, side markers, number plate: as lamps.js sets them up
const LENSES = [
  { ...RED, axis: [-0.9631, 0.2672, 0.0319], box: [0.27, 0.1456, 0.5167, 0.2827], deep: 0.05, bulb: [0.3933, 0.221, 0.052, 0.13], optic: 0, mid: [0.3958, 0.0437], pitch: 0.005 },
  { ...AMBER, axis: [-0.9614, 0.2688, 0.0586], box: [0.4653, 0.1439, 0.5853, 0.2781], deep: 0.045, bulb: [0.5109, 0.2043, 0.048, 0.2], optic: 0, mid: [0, 0], pitch: 0.0042 },
  { ...CLEAR, axis: [-0.9627, 0.2704, 0.0098], box: [0.2633, 0.1387, 0.3102, 0.2762], deep: 0.045, bulb: [0.2867, 0.2075, 0.045, 0.22], optic: 0, mid: [0, 0], pitch: 0.0042 },
  { ...AMBER, axis: [0.9978, -0.0041, 0.0662], box: [0.3105, 0.4454, 0.4251, 0.4927], deep: 0.034, bulb: [0.3678, 0.469, 0.034, 0.16], optic: 2, mid: [0, 0], pitch: 0.0056 },
  { ...AMBER, axis: [0.1264, -0.0687, 0.9896], box: [1.4884, 0.5603, 1.6971, 0.5959], deep: 0.018, bulb: [1.5928, 0.5781, 0.042, 0.1], optic: 3, mid: [0, 0], pitch: 0.0042 },
  { ...RED, axis: [-0.0941, -0.0702, 0.9931], box: [1.5639, 0.6677, 1.7722, 0.6907], deep: 0.018, bulb: [1.668, 0.6792, 0.042, 0.1], optic: 3, mid: [0, 0], pitch: 0.0042 },
  { ...CLEAR, em: [1.5, 1.05, 0.58], axis: [0.2715, -0.9624, -0.0032], box: [0.0848, -1.7057, 0.1602, -1.6816], deep: 0.012, bulb: [0.1225, -1.6936, 0.03, 0.4], optic: 0, mid: [0, 0], pitch: 0.0032 },
];
// Both lens shaders work in the car's own axes; an instanced car has those in its instance matrix.
function inFrame(sh) {
  sh.vertexShader = 'attribute float kind; flat varying int vLamp;\n' + sh.vertexShader
    .replace('vLensW = mat3( modelMatrix );', 'vLensW = mat3( instanceMatrix ); vLamp = int( kind * 255.0 + 0.5 );')
    .replace('( inverse( modelMatrix ) * vec4( cameraPosition, 1.0 ) ).xyz', '( cameraPosition - instanceMatrix[ 3 ].xyz ) * mat3( instanceMatrix )');
  sh.fragmentShader = 'flat varying int vLamp;\n' + sh.fragmentShader;
}
// one draw call for all coloured lenses: the per-lamp uniforms of lamp-optics.js become tables
function lenses() {
  const m = lensMaterial({ name: 'RaceLens', ...RED, emissive: [1, 1, 1], axis: LENSES[0].axis, box: LENSES[0].box, bulb: LENSES[0].bulb });
  m.emissiveIntensity = 1;
  const table = (k, n) => ({ value: LENSES.map(l => n === 1 ? l[k] : new THREE['Vector' + n](...l[k])) }), n = LENSES.length;
  const T = { tAxis: table('axis', 3), tBox: table('box', 4), tDeep: table('deep', 1), tBulb: table('bulb', 4), tTint: table('tint', 3), tHot: table('hot', 3), tOptic: table('optic', 1), tMid: table('mid', 2), tPitch: table('pitch', 1), tEm: table('em', 3) };
  return finish(m, 'lens', sh => {
    inFrame(sh);
    Object.assign(sh.uniforms, T);
    const heads = [['Axis', 'vec3'], ['Box', 'vec4'], ['Deep', 'float'], ['Bulb', 'vec4'], ['Tint', 'vec3'], ['Hot', 'vec3'], ['Optic', 'float'], ['Mid', 'vec2'], ['Pitch', 'float']];
    let f = sh.fragmentShader;
    for (const [k, t] of heads) f = f.replace(`uniform ${t} u${k};`, `uniform ${t} t${k}[ ${n} ];`);
    f = f.replace('vec3 facet( vec2 p, float kind )', '#define uAxis ( tAxis[ vLamp ] * vec3( 1.0, 1.0, sign( vLensP.z ) ) )\n'
      + heads.slice(1).map(([k]) => `#define u${k} t${k}[ vLamp ]`).join('\n') + `\nuniform vec3 tEm[ ${n} ];\nvec3 facet( vec2 p, float kind )`);
    sh.fragmentShader = f
      // the cells of the tail lamps are flat with crisp edges
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nif ( vLamp < 3 ) normal = normalize( cross( dFdx( vViewPosition ), dFdy( vViewPosition ) ) );')
      .replace('dmcWorldPos(), emissive )', `dmcWorldPos(), tEm[ vLamp ] * ( vLamp == 0 ? vLook.w * 0.7 + vLook.y * 3.2 : vLamp == 1 ? 0.0 : vLamp == 2 ? vLook.z * 4.0 : vLook.w * ( vLamp == 3 ? 0.6 : vLamp == 4 ? 1.2 : vLamp == 5 ? 2.0 : 3.0 ) ) )`);
  });
}
// the sealed beams, low beam on
function beams(lite) {
  const m = sealedBeamMaterial({ high: false, lite, centre: new THREE.Vector3(), half: new THREE.Vector2(0.07645, 0.04367) });
  return finish(m, 'beam', sh => {
    inFrame(sh);
    sh.fragmentShader = sh.fragmentShader.replace('uniform vec3 uLampC;', '\n#define uLampC vec3( vLamp == 0 ? 2.00584 : 2.01666, 0.59577, sign( vLensP.z ) * ( vLamp == 0 ? 0.63848 : 0.45426 ) )\n')
      .replace('uniform vec2 uFil;', '\n#define uFil vec2( vLamp == 0 ? vLook.w : 0.0, 0.0 )\n');
  });
}
