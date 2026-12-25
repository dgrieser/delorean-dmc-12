// Photo backdrop on a flat floor with upright surroundings. three's GroundedSkybox bends the floor up
// into a sphere, so whatever stands on the ground (walls, posts, trees) is smeared across it. Here the
// floor stays flat out to `radius`, and in front of that the picture stands upright from where the
// photo's ground really ends: a distance per direction (env.json `ground`: [azimuth deg, metres,
// degrees the top reaches above the horizon], measured on the panorama by tools/tex/prep_hdri.py).
// The uprights face the photo's centre only, so an orbit camera that backs out behind one still sees
// the car and the floor.
import * as THREE from 'three';

const RAD = Math.PI / 180;
const wrap = a => ((a % 360) + 360) % 360;

// Where the ground ends at an azimuth: the straight line between the two measured corners either
// side of it (in polar form 1/d is a mix of sines), so walls stay straight.
export function groundEnd(P, az) {
  const n = P.length;
  let i = P.findIndex(p => p[0] > az);
  if (i < 0) i = 0;
  const a = P[(i - 1 + n) % n], b = P[i];
  const span = wrap(b[0] - a[0]) || 360, u = wrap(az - a[0]);
  if (span >= 120) return a[1] + (b[1] - a[1]) * u / span;
  return Math.sin(span * RAD) / (Math.sin((span - u) * RAD) / a[1] + Math.sin(u * RAD) / b[1]);
}

// top of what stands there, degrees above the horizon (third number of a pair, 12 if it is missing)
function topOf(P, az) {
  let i = P.findIndex(p => p[0] > az);
  if (i < 0) i = 0;
  const a = P[(i - 1 + P.length) % P.length], b = P[i];
  const t = wrap(az - a[0]) / (wrap(b[0] - a[0]) || 360);
  return (a[2] ?? 12) + ((b[2] ?? 12) - (a[2] ?? 12)) * t;
}

export function groundedBackdrop(map, { height = 1.6, radius = 60, ground = null, offset = [0, 0] }) {
  const COLS = 288, pos = [], look = [], idx = [];
  const azOf = c => c / COLS * 360 - 180;
  const end = az => (ground?.length ? Math.min(groundEnd(ground, az), radius) : radius);
  const near = (a, b) => Math.min(end(a), end(b)) < radius * 0.97;
  const jump = (a, b) => Math.max(end(a), end(b)) > 1.6 * Math.min(end(a), end(b));

  // The photo cannot show what a near wall hides, but an orbit camera looks round its corner. There
  // the background beside the corner goes on mirrored: `hidden` lists those corners.
  const hidden = [];
  for (let c = 0; ground && c < COLS; c++) {
    const a = azOf(c), b = azOf(c + 1);
    if (near(a, b) && jump(a, b)) hidden.push(end(a) < end(b) ? { at: b, side: -1 } : { at: a, side: 1 });
  }
  const behind = az => {
    for (const h of hidden) {
      const u = wrap((az - h.at) * h.side);                    // degrees into the hidden side
      if (u < 45) return { az: h.at - h.side * u };
    }
    return null;
  };

  // one vertical strip per column: point(t, az) gives distance and height from the photo's centre and,
  // where the picture comes from elsewhere, the distance and azimuth it is looked up at
  const sheet = (rows, point, keep) => {
    const base = pos.length / 3;
    for (let c = 0; c <= COLS; c++) {
      const az = azOf(c);
      for (let r = 0; r <= rows; r++) {
        const [d, y, l = d, la = az] = point(r / rows, az);
        pos.push(d * Math.cos(az * RAD), y, d * Math.sin(az * RAD));
        look.push(l * Math.cos(la * RAD), y, l * Math.sin(la * RAD));
      }
    }
    for (let c = 0; c < COLS; c++) {
      if (keep && !keep(azOf(c), azOf(c + 1))) continue;
      for (let r = 0; r < rows; r++) {
        const a = base + c * (rows + 1) + r, b = a + rows + 1;
        idx.push(a, b, a + 1, b, b + 1, a + 1);                // front faces look at the centre
      }
    }
  };
  // upright at distance D up to `top` degrees above the horizon (the roof line or tree tops), then
  // back out to the far dome, so that the sky over a near building does not move with it
  const upright = (D, top, t) => {
    const e0 = -Math.atan2(height, D), el = e0 + (Math.PI / 2 - e0) * t * (0.4 + 0.6 * t);
    const wall = D / Math.max(Math.cos(el), 0.6);
    const len = wall + (radius - wall) * THREE.MathUtils.smoothstep(el, top * RAD, (top + 14) * RAD);
    return [len * Math.cos(el), len * Math.sin(el)];
  };
  // painter's order: floor, floor behind the uprights, far dome, uprights
  sheet(12, (t, az) => [end(az) * t * t, -height]);
  if (ground) {
    sheet(8, (t, az) => {
      const D = end(az), d = D + (radius - D) * t * t, h = behind(az);
      return h ? [d, -height, d, h.az] : [d, -height, Math.max(2 * D - d, D * 0.4)];
    }, near);
  }
  sheet(28, (t, az) => { const [d, y] = upright(radius, 0, t); return [d, y, d, behind(az)?.az ?? az]; });
  if (ground) sheet(28, (t, az) => upright(end(az), topOf(ground, az), t), (a, b) => near(a, b) && !jump(a, b));

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('look', new THREE.Float32BufferAttribute(look, 3));
  geo.setIndex(idx);
  const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map, depthWrite: false, fog: false }));
  mesh.position.set(offset[0], height - 0.001, offset[1]);
  mesh.frustumCulled = false;
  return mesh;
}

// The panorama is looked up by direction per pixel (interpolated uvs swim on the big floor triangles),
// and the 'soft' curve is undone: prep_hdri.py stores x / (1 + x) so that the sun and the lamps
// survive 8 bits.
// Near the car a close camera sees far more of the floor than the photo resolved: the grain of a real
// asphalt photograph (`detail`, 1 / uDetail metres a tile, as a ratio to its own mean) carries on.
export function backdropShader(mat, curve, detail = null) {
  mat.onBeforeCompile = sh => {
    if (detail) sh.uniforms.tDetail = { value: detail };
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec3 look; varying vec3 vBgDir; varying vec3 vBgPos;')
      .replace('#include <uv_vertex>', 'vMapUv = vec2( 0.0 );')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvBgDir = look; vBgPos = ( modelMatrix * vec4( position, 1.0 ) ).xyz;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec3 vBgDir; varying vec3 vBgPos; ${detail ? 'uniform sampler2D tDetail;' : ''}`)
      .replace('#include <map_fragment>', `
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
          bg *= mix( 1.0, grain, 0.85 * smoothstep( 14.0, 5.0, length( vBgPos - cameraPosition ) ) );
        }` : ''}
        diffuseColor.rgb *= bg;`);
  };
  mat.customProgramCacheKey = () => 'backdrop-' + curve + !!detail;
}
