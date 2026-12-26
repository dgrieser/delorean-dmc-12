// Materials of the race cars (geometry: tools/model/race_car.py). They are the show car's own materials,
// rebuilt so that many cars share one draw call: every mesh is instanced, and what differs from car to
// car travels with the instance. `aCar`: x = livery, y = brake lamps, z = reversing lamps, w = lights on.
import * as THREE from 'three';
import { brushedSteel, enhance, thinGlass } from '../materials.js';
import { lensMaterial, sealedBeamMaterial } from '../lamp-optics.js';
import { WET } from '../wet.js';
import { courseLit } from './light.js';

export const CUP = 8;                                          // liveries: 0 is the player's
// cup colours (linear), start numbers; the player's car only carries its number
export const LIVERIES = [
  { number: '81', color: null }, { number: '7', color: [0.62, 0.030, 0.018] }, { number: '12', color: [0.012, 0.085, 0.36] },
  { number: '23', color: [0.72, 0.30, 0.008] }, { number: '5', color: [0.010, 0.17, 0.060] }, { number: '46', color: [0.75, 0.11, 0.006] },
  { number: '31', color: [0.030, 0.33, 0.42] }, { number: '64', color: [0.20, 0.022, 0.20] },
];
const cup = { uCup: { value: LIVERIES.map(l => new THREE.Vector4(...(l.color || [0, 0, 0]), l.color ? 1 : 0)) } };

// --- the numbers, brushed on by hand ------------------------------------------------------------
// Strokes of each digit in a 1 x 1.5 box, y down.
const DIGITS = {
  0: [[[0.5, 0], [0.12, 0.12], [0.04, 0.75], [0.12, 1.38], [0.5, 1.5], [0.88, 1.38], [0.96, 0.75], [0.88, 0.12], [0.52, 0]]],
  1: [[[0.22, 0.30], [0.50, 0.10], [0.60, 0.0], [0.60, 0.0], [0.59, 0.75], [0.60, 1.5]]],
  2: [[[0.06, 0.40], [0.12, 0.06], [0.52, -0.03], [0.94, 0.10], [0.90, 0.52], [0.56, 0.92], [0.05, 1.46], [0.05, 1.46], [0.98, 1.45]]],
  3: [[[0.08, 0.02], [0.90, 0.0], [0.90, 0.0], [0.46, 0.58], [0.46, 0.58], [0.92, 0.62], [1.00, 1.10], [0.74, 1.52], [0.32, 1.52], [0.04, 1.28]]],
  4: [[[0.64, 0.0], [0.34, 0.54], [0.0, 1.04], [0.0, 1.04], [1.02, 1.02]], [[0.72, 0.56], [0.71, 1.52]]],
  5: [[[0.90, 0.0], [0.20, 0.01], [0.20, 0.01], [0.12, 0.64], [0.12, 0.64], [0.52, 0.46], [0.94, 0.66], [0.98, 1.18], [0.66, 1.52], [0.26, 1.50], [0.04, 1.30]]],
  6: [[[0.84, 0.02], [0.40, 0.20], [0.06, 0.80], [0.08, 1.38], [0.52, 1.54], [0.94, 1.34], [0.92, 0.84], [0.52, 0.68], [0.12, 1.00]]],
  7: [[[0.04, 0.02], [0.96, 0.0], [0.96, 0.0], [0.62, 0.62], [0.42, 1.52]]],
  8: [[[0.52, 0.68], [0.14, 0.46], [0.20, 0.08], [0.52, -0.01], [0.86, 0.10], [0.88, 0.46], [0.50, 0.70], [0.08, 1.00], [0.12, 1.40], [0.52, 1.52], [0.90, 1.38], [0.94, 1.00], [0.54, 0.69]]],
  9: [[[0.90, 0.52], [0.52, 0.80], [0.10, 0.62], [0.10, 0.20], [0.48, -0.01], [0.88, 0.14], [0.93, 0.62], [0.72, 1.16], [0.34, 1.52]]],
};
function brush(g, text, x, y, h, color, weight, rnd) {
  const w = h / 1.5, gap = w * 1.28, x0 = x - gap * (text.length - 1) / 2 - w / 2;
  g.save(); g.lineCap = g.lineJoin = 'round'; g.strokeStyle = color;
  // several passes of a slightly dry brush: full in the middle, ragged at the edges
  for (let pass = 0; pass < 7; pass++) {
    const o = pass ? (pass - 3.5) / 3 * weight * h * 0.32 : 0;
    g.lineWidth = weight * h * (pass ? 0.40 : 0.80); g.globalAlpha = pass ? 0.75 : 1;
    [...text].forEach((d, i) => {
      for (const s of DIGITS[d]) {
        const p = s.map(([u, v]) => [x0 + i * gap + u * w + o + (rnd() - 0.5) * h * 0.012, y - h / 2 + v * w + o * 0.35 + (rnd() - 0.5) * h * 0.012]);
        g.beginPath(); g.moveTo(...p[0]);
        for (let k = 1; k < p.length - 1; k++) g.quadraticCurveTo(...p[k], (p[k][0] + p[k + 1][0]) / 2, (p[k][1] + p[k + 1][1]) / 2);
        g.lineTo(...p.at(-1)); g.stroke();
      }
    });
  }
  g.restore();
}
const random = s => () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;

// Roundels for doors and bonnet: 4 x 2 cells. Alpha: where there is paint.
function roundels(size = 256) {
  const c = document.createElement('canvas'); c.width = size * 4; c.height = size * 2;
  const g = c.getContext('2d'), rnd = random(4711);
  LIVERIES.forEach((l, i) => {
    const x = (i % 4 + 0.5) * size, y = ((i >> 2) + 0.5) * size, R = size * 0.455;
    g.fillStyle = 'rgb(233,230,220)';
    for (let k = 0; k < 5; k++) {                              // the brush went round more than once
      g.beginPath();
      for (let a = 0; a <= 64; a++) { const t = a / 64 * 2 * Math.PI, r = R * (1 - 0.012 * k + 0.012 * Math.sin(t * (3 + k) + k * 2.1) + (rnd() - 0.5) * 0.010); g[a ? 'lineTo' : 'moveTo'](x + r * Math.cos(t), y + r * Math.sin(t)); }
      g.globalAlpha = 0.9; g.fill();
    }
    g.globalAlpha = 0.05; g.lineWidth = size * 0.012;
    for (let k = 0; k < 70; k++) {                             // bristle marks
      const t = rnd() * 6.28, r = R * (0.15 + 0.8 * rnd()), d = 0.3 + rnd();
      g.strokeStyle = rnd() < 0.5 ? '#8c8878' : '#ffffff'; g.beginPath(); g.arc(x, y, r, t, t + d); g.stroke();
    }
    g.globalAlpha = 0.9; g.strokeStyle = '#1b1b1e'; g.lineCap = 'round';
    for (let k = 0; k < 3; k++) {                              // a thin ring, drawn free-hand
      g.lineWidth = size * (0.014 + 0.006 * rnd()); g.beginPath();
      for (let a = 0; a <= 66; a++) { const t = a / 64 * 2 * Math.PI + k, r = R * (0.955 + 0.008 * Math.sin(t * 2 + k) + 0.004 * Math.sin(t * 5)); g[a ? 'lineTo' : 'moveTo'](x + r * Math.cos(t), y + r * Math.sin(t)); }
      g.stroke();
    }
    g.globalAlpha = 1;
    brush(g, l.number, x + size * 0.005, y, size * (l.number.length > 1 ? 0.50 : 0.56), '#17171a', 0.155, rnd);
  });
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; t.flipY = false;
  return t;
}

// Tyres, rims, hub badges and number plates on one sheet; CELL in race_car.py holds the same layout.
function sheets(car, lib) {
  const N = 1024, pic = {};
  car.root.traverse(o => { if (o.isMesh && /^(Tyre|Rim|RimBadge)_F/.test(o.name)) pic[o.name.split('_')[0]] ||= o.material; });
  const make = draw => { const c = document.createElement('canvas'); c.width = c.height = N; draw(c.getContext('2d')); const t = new THREE.CanvasTexture(c); t.flipY = false; t.anisotropy = 8; return t; };
  const map = make(g => {
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, N, N);
    if (pic.Tyre?.map?.image) g.drawImage(pic.Tyre.map.image, 0, 0, 512, 512); else { g.fillStyle = '#1a1a1a'; g.fillRect(0, 0, 512, 512); }
    if (pic.RimBadge?.map?.image) g.drawImage(pic.RimBadge.map.image, 0, 512, 256, 256);
    LIVERIES.forEach((l, i) => {
      const x = i % 4 * 256, y = 768 + (i >> 2) * 128;
      if (!i && lib.Decal_Plate?.map?.image) { g.drawImage(lib.Decal_Plate.map.image, x, y, 256, 128); return; }
      // the rivals show their number at the back as well, on a board in their colour
      const c = new THREE.Color().setRGB(...(l.color || [0.5, 0.5, 0.5]), THREE.LinearSRGBColorSpace).getStyle();
      g.fillStyle = c; g.fillRect(x, y, 256, 128); g.fillStyle = '#eceade'; g.fillRect(x + 9, y + 9, 238, 110);
      brush(g, l.number, x + 128, y + 64, 84, '#17171a', 0.16, random(77 + i));
    });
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
  if ( vLook.x > 50.0 ) return 1.0;                             // wheels turn in a frame of their own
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
const VARY = 'varying vec3 vCarP; flat varying vec4 vLook; flat varying mat3 vFrame;\n';
function instanced(sh) {
  sh.vertexShader = 'attribute vec4 aCar;\n' + VARY + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
    vCarP = position; vLook = aCar;
    #ifdef USE_INSTANCING
      vFrame = mat3( instanceMatrix );
    #else
      vFrame = mat3( modelMatrix );
    #endif`);
  sh.fragmentShader = VARY + 'uniform vec4 uCup[ ' + CUP + ' ];\nvec4 cupColor() { return uCup[ int( mod( vLook.x, 50.0 ) + 0.5 ) ]; }\n'
    + sh.fragmentShader.replace('#include <envmap_physical_pars_fragment>', envChunk);
  Object.assign(sh.uniforms, cup);
}
// `patch` works on the finished source of a material; then the light of the course goes on top.
function finish(m, key, patch) {
  const base = m.onBeforeCompile;
  m.onBeforeCompile = (sh, r) => { base?.call(m, sh, r); instanced(sh); patch?.(sh); };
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
  const { map, normal } = sheets(car, lib), numbers = { value: roundels(lite ? 192 : 256) };

  // brushed stainless, with the roundels and a stripe painted on
  const steel = enhance(Object.assign(brushedSteel(new THREE.MeshPhysicalMaterial({ name: 'RaceSteel' })), { userData: { brushedSteel: true, aoStr: { value: 1 }, aoDirect: { value: 0.9 } } }));
  finish(steel, 'steel', sh => {
    sh.uniforms.tNumbers = numbers;
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
      uniform sampler2D tNumbers;
      // x: right as the reader sees it, y: down; both in diameters
      vec4 roundel( vec2 p ) {
        vec2 q = p + 0.5, k = vec2( 0.25, 0.5 );
        float i = floor( vLook.x + 0.5 );
        vec4 t = texture2DGradEXT( tNumbers, ( vec2( mod( i, 4.0 ), floor( i / 4.0 ) ) + clamp( q, 0.02, 0.98 ) ) * k, dFdx( vCarP.xy ) * k * 2.2, dFdy( vCarP.xy ) * k * 2.2 );
        return q == clamp( q, 0.02, 0.98 ) ? t : vec4( 0.0 );
      }
      vec4 livery() {
        vec3 c = vCarP; float side = sign( c.z );
        vec4 paint = vec4( 0.0 );
        if ( abs( c.z ) > 0.70 && c.y < 0.80 ) paint = roundel( vec2( ( c.x + 0.10 ) * side, 0.545 - c.y ) / 0.43 );
        else if ( c.x > 0.9 && c.y > 0.55 && abs( c.z ) < 0.6 ) paint = roundel( vec2( - c.z, c.x - 1.30 ) / 0.50 );
        vec4 col = cupColor();
        // twin stripes from the nose over the roof to the louvres
        float w = abs( abs( c.z ) - 0.115 ), aa = fwidth( c.z ) + 1e-4;
        float band = c.y > 0.60 ? ( 1.0 - smoothstep( 0.062 - aa, 0.062 + aa, w ) ) * col.a : 0.0;
        paint = mix( vec4( col.rgb, band ), paint, max( paint.a, 1.0 - band ) );
        return paint;
      }`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      {
        vec4 paint = livery();
        diffuseColor.rgb = mix( diffuseColor.rgb, paint.rgb, paint.a );
        metalnessFactor *= 1.0 - paint.a; roughnessFactor = mix( roughnessFactor, 0.38, paint.a );
      }`)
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
      if ( vKind == 3 ) vMapUv += vec2( mod( aCar.x, 4.0 ), floor( aCar.x / 4.0 ) ) * vec2( 0.25, 0.125 );
      vNormalMapUv = vMapUv;`);
    sh.fragmentShader = PARTS.replace(/attribute [^;]+;/g, '') + sh.fragmentShader
      .replace('#include <map_fragment>', `#include <map_fragment>
        // rivals are mostly seen from behind: the silver edge of the tail above the lamps carries their colour too
        bool tail = vLook.x < 50.0 && vCarP.x < -1.89 && vCarP.y > 0.868 && vTint.r > 0.2;
        bool cupPaint = cupColor().a > 0.5 && ( vKind == 1 || tail );
        diffuseColor.rgb *= cupPaint ? cupColor().rgb : vTint;`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = cupPaint ? 0.38 : vSurf.x;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = cupPaint ? 0.0 : vSurf.y;')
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
    // a coloured sun strip along the top of the windscreen
    sh.fragmentShader = sh.fragmentShader.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      {
        float aa = fwidth( vCarP.y ) + 1e-4, strip = vCarP.x > -0.05 && abs( vCarP.z ) < 0.62 && vCarP.x < 0.9 ? smoothstep( 1.022 - aa, 1.022 + aa, vCarP.y + 0.10 * vCarP.z * vCarP.z ) * cupColor().a : 0.0;
        diffuseColor.rgb = mix( diffuseColor.rgb, cupColor().rgb, strip ); diffuseColor.a = mix( diffuseColor.a, 1.0, strip ); roughnessFactor = mix( roughnessFactor, 0.25, strip );
      }`);
  });

  // rims at speed, faded in over the real ones (aCar.y)
  const blur = new THREE.MeshStandardMaterial({ name: 'RaceWheelBlur', color: new THREE.Color().setRGB(0.56, 0.57, 0.58), metalness: 0.9, roughness: 0.4, vertexColors: true, transparent: true, side: THREE.DoubleSide });
  finish(blur, 'blur', sh => {
    sh.fragmentShader = sh.fragmentShader.replace('#include <alphatest_fragment>', 'diffuseColor.a = 0.985 * vLook.y; if ( diffuseColor.a < 0.01 ) discard;');
  });

  return { steel, paint, glass, blur, lens: lenses(), beam: beams(lite), map, normal, numbers: numbers.value };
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
