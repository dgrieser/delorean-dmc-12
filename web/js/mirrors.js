// Live mirrors: the two door mirrors and the interior rear-view mirror.
//
// Each glass shows its own small render of the scene. The virtual camera stands where the eye
// appears behind the glass and looks out through it, its image plane parallel to the glass, so
//  - the frustum is fitted to the outline of the glass and every texel lands on it,
//  - the near plane is the glass plane: nothing behind the mirror can get in the way.
// The image is fixed to the glass and depends on where the eye is, not on where it looks: turning
// the head in the driver's seat costs nothing. At most one mirror is redrawn per frame.
import * as THREE from 'three';
import { bindShade } from './shading.js';
import { KEY } from './materials.js';

const V3 = THREE.Vector3, { clamp, smoothstep } = THREE.MathUtils;
const DEG = Math.PI / 180;
const LIP = 0.018;                                  // metres; what stands less far off the glass is its own housing
const FAR_T = 8;                                    // metres along a reflected ray at which it is looked up

// look: where the driver wants to look (body frame); radius: US cars have a flat glass on the
// driver's side and a convex one on the passenger's. free: how far the glass itself turns in its
// housing for that; the rest of the aim goes into the reflection only, so the edges stay seated.
const SPEC = {
  L: { look: [-1, -0.006, -0.043], radius: 0, free: 4 * DEG },
  R: { look: [-1, -0.014, 0.12], radius: 1.4, free: 4 * DEG, text: 'OBJECTS IN MIRROR ARE CLOSER THAN THEY APPEAR' },
  M: { at: [-0.95, 1.035, 0], radius: 0, free: 1.5 * DEG },
};
const LIMIT = 0.17;                                 // end stop of the adjustment, radians
const DRIVER = [-0.44, 0.985, -0.37];

const PARS = /* glsl */`
varying vec3 vGlass;
uniform sampler2D tMirror; uniform sampler2D tEdge; uniform mat4 uMirror; uniform vec3 uEye; uniform vec2 uLean; uniform vec4 uFrame;
uniform float uCurve; uniform float uLive; uniform float uKeySpec; uniform vec3 uSilver;
#ifdef ETCHED
uniform sampler2D tText; uniform vec4 uTextX; uniform vec2 uTextY;
#endif
vec3 mirrorNormal() { return normalize( vec3( uLean + vGlass.xy * uCurve, 1.0 ) ); }`;

const NORMAL = /* glsl */`
// the optical surface, not the coarse mesh: dead flat, or one clean sphere
normal = normalize( normalMatrix * mirrorNormal() );
nonPerturbedNormal = normal;`;

const SHOW = /* glsl */`
{
  vec3 seen = reflectedLight.indirectSpecular;
  #if defined( USE_ENVMAP ) && ! defined( CABIN )
    // The environment map knows nothing of the car. A plain box stands in for its flank and dark
    // windows, so that a far mirror does not flash when it changes over to the live picture.
    if ( uLive < 1.0 ) {
      vec3 cp = ( uCarInv * vec4( dmcWorldPos(), 1.0 ) ).xyz, cr = mat3( uCarInv ) * dmcToWorld( reflect( - geometryViewDir, normal ) );
      cr = mix( vec3( 1e-4 ), cr, step( vec3( 1e-4 ), abs( cr ) ) );
      vec3 a = ( vec3( - 1.9, 0.2, - 0.80 ) - cp ) / cr, b = ( vec3( 0.70, 1.06, 0.80 ) - cp ) / cr, lo = min( a, b ), hi = max( a, b );
      float into = max( max( lo.x, max( lo.y, lo.z ) ), 0.0 ), hit = smoothstep( 0.0, 0.15, min( hi.x, min( hi.y, hi.z ) ) - into );
      seen *= mix( 1.0, mix( 0.55, 0.14, smoothstep( 0.74, 0.84, cp.y + cr.y * into ) ), hit );
    }
  #endif
  if ( uLive > 0.0 ) {
    vec3 r = reflect( normalize( vGlass - uEye ), mirrorNormal() );
    vec4 q = uMirror * vec4( vGlass + r * ${FAR_T.toFixed(1)}, 1.0 );
    vec3 live = clamp( texture2D( tMirror, q.xy / max( q.w, 1e-4 ) * 0.5 + 0.5 ).rgb, vec3( 0.0 ), vec3( 300.0 ) ) * uSilver;
    seen = mix( seen, live, uLive );
  }
  // distance to the outline in millimetres
  float d = texture2D( tEdge, vGlass.xy * uFrame.zw + uFrame.xy ).r * 12.0;
  float w = max( fwidth( d ), 0.05 );
  // the silvering thins out towards the rim, then the ground edge: a dark line with a fine glint
  seen *= mix( 0.80, 1.0, smoothstep( 1.0, 11.0, d ) );
  #ifdef ETCHED
    vec2 t = vec2( dot( vGlass.xy, uTextX.xy ) + uTextX.z, dot( vGlass.xy, vec2( - uTextX.y, uTextX.x ) ) * uTextY.x + uTextY.y );
    t.x *= uTextX.w;
    float ink = ( t.x > 0.0 && t.x < 1.0 && t.y > 0.0 && t.y < 1.0 ) ? texture2D( tText, t ).r : 0.0;
    #ifdef USE_ENVMAP
      seen = mix( seen, getIBLRadiance( geometryViewDir, normal, 0.9 ) * 1.2, 0.82 * ink );
    #endif
  #endif
  float bevel = 1.0 - smoothstep( 1.0 - w, 1.0 + w, d );
  float glint = smoothstep( 0.8 - w, 0.8, d ) * ( 1.0 - smoothstep( 1.2, 1.2 + w, d ) );
  seen = seen * mix( 1.0, 0.10, bevel ) + seen * glint * 0.20;
  outgoingLight = seen + min( reflectedLight.directSpecular, vec3( 60.0 ) ) * uKeySpec * ( 1.0 - bevel ) + totalEmissiveRadiance;
}
#include <opaque_fragment>`;

export class Mirrors {
  constructor({ renderer, scene, pipeline, car, floor, lite = false, still = false }) {
    Object.assign(this, { renderer, scene, pipeline, car, floor, still });
    this.maxW = lite ? 384 : 768;
    this.refine = lite ? 6 : 14;                    // jittered redraws per mirror while a still image settles
    this.enabled = true;
    this.frame = 0;
    this.quiet = 0;                                 // frames since something last moved
    this.camera = new THREE.PerspectiveCamera();
    this.camera.matrixAutoUpdate = false;
    this.camera.layers.enableAll();                 // the small cabin parts have a layer of their own
    this.list = [];
    car.root.updateWorldMatrix(true, true);
    for (const [key, mesh] of Object.entries(findGlasses(car))) this.list.push(this.build(key, mesh));
  }

  get(key) { return this.list.find(m => m.key === key); }

  // Turn a glass, as its adjuster motor (or a hand on the interior mirror) does. Radians from the
  // driver's own setting about the car's axes, like the poses in controls.js: yaw > 0 aims further
  // to the car's right, pitch > 0 further down. An interior mirror with its own pivot is turned as a
  // whole by controls.js; its reflection follows the node without being told.
  setTilt(key, yaw, pitch) {
    const m = this.get(key);
    if (!m || m.pivot) return;
    m.yaw = clamp(yaw, -LIMIT, LIMIT); m.pitch = clamp(pitch, -LIMIT, LIMIT);
    m.pose();
    m.dirty = this.turned = true;
  }

  // everything in the glasses is out of date (another scene, another colour)
  invalidate() { for (const m of this.list) m.dirty = true; }

  // for extraActivity in main.js: wakes a settled picture after setTilt
  activity() { const a = this.turned ? 2 : 0; this.turned = false; return a; }

  build(key, mesh) {
    const spec = SPEC[key], body = this.car.body, g = mesh.geometry;
    // --- the glass's own frame: x = right as the viewer sees it, y = up, z = out of the glass
    const toBody = body.matrixWorld.clone().invert().multiply(mesh.matrixWorld);
    const { centre, normal } = facing(g, toBody);
    const up = new V3(0, 1, 0).addScaledVector(normal, -normal.y).normalize(), right = up.clone().cross(normal);
    const frame = new THREE.Matrix4().makeBasis(right, up, normal).setPosition(centre);
    const local = g.clone().applyMatrix4(frame.clone().invert().multiply(toBody));
    const P = local.attributes.position, N = local.attributes.normal, flat = [];
    for (let i = 0; i < P.count; i++) if (!N || N.getZ(i) > 0.6) flat.push([P.getX(i), P.getY(i)]);
    const outline = rounded(hull(flat));
    const box = outline.reduce((b, [x, y]) => [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x), Math.max(b[3], y)], [1, 1, -1, -1]);

    const rt = new THREE.WebGLRenderTarget(8, 8, { type: THREE.HalfFloatType, samples: 4, generateMipmaps: false });
    const pad = 0.002, sx = 1 / (box[2] - box[0] + 2 * pad), sy = 1 / (box[3] - box[1] + 2 * pad);
    const uniforms = {
      tMirror: { value: rt.texture }, tEdge: { value: edgeTexture(outline, box, pad) }, uFrame: { value: new THREE.Vector4((pad - box[0]) * sx, (pad - box[1]) * sy, sx, sy) },
      uMirror: { value: new THREE.Matrix4() }, uEye: { value: new V3() }, uLean: { value: new THREE.Vector2() }, uCurve: { value: spec.radius ? 1 / spec.radius : 0 },
      uLive: { value: 0 }, uKeySpec: KEY.spec, uSilver: { value: new THREE.Color().setRGB(0.735, 0.775, 0.80, THREE.LinearSRGBColorSpace) },
    };
    if (spec.text) Object.assign(uniforms, etched(spec.text, outline, box));
    mesh.geometry = local;
    mesh.material = glassMaterial(mesh.material.name, uniforms, !!spec.text);

    // --- a node that carries the glass, unless the car brings its own pivot (interior mirror head)
    const holder = new THREE.Group(), parent = mesh.parent;
    holder.name = 'MirrorGlass_' + key;
    parent.updateWorldMatrix(true, false);
    new THREE.Matrix4().copy(parent.matrixWorld).invert().multiply(body.matrixWorld).multiply(frame).decompose(holder.position, holder.quaternion, holder.scale);
    parent.add(holder);
    holder.add(mesh);
    mesh.position.set(0, 0, 0); mesh.quaternion.identity(); mesh.scale.setScalar(1);
    holder.updateMatrix();
    const opening = new THREE.Plane(new V3(0, 0, 1), -LIP).applyMatrix4(holder.matrix);
    let pivot = null;
    for (let p = parent; p && p !== body; p = p.parent) if (p.name === 'RearMirror_Pivot') pivot = p;
    holder.updateWorldMatrix(true, false);

    // --- aim: the glass normal halves the angle between the driver's eye and what it should show
    const eye = new V3(...(this.car.cameraEyes?.driver || DRIVER));
    const look = spec.at ? new V3(...spec.at).sub(centre) : new V3(...spec.look);
    const want = eye.sub(centre).normalize().add(look.normalize()).normalize();
    const aim = { yaw: Math.atan2(want.dot(right), want.dot(normal)), pitch: Math.atan2(want.dot(up), want.dot(normal)) };
    const m = { key, mesh, holder, pivot, opening, uniforms, rt, outline, spec, yaw: 0, pitch: 0, size: [box[2] - box[0], box[3] - box[1]],
      centre: new V3((box[0] + box[2]) / 2, (box[1] + box[3]) / 2, 0), radius: Math.hypot(box[2] - box[0], box[3] - box[1]) / 2,
      eye: new V3(), last: new Float64Array(19), dirty: true, drawn: -1, passes: 0, seen: false, live: 0, buf: [0, 0] };
    const node = pivot || holder, base = node.quaternion.clone(), tilt = new THREE.Quaternion(), e = new THREE.Euler();
    // glass axes expressed in the frame of the node that turns
    const G = node.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(holder.getWorldQuaternion(new THREE.Quaternion())), Gi = G.clone().invert();
    m.pose = () => {
      const yaw = aim.yaw + m.yaw, pitch = aim.pitch - m.pitch;
      const f = pivot ? 1 : Math.min(1, spec.free / Math.max(1e-6, Math.hypot(yaw, pitch)));
      uniforms.uLean.value.set(Math.tan(yaw * (1 - f)), Math.tan(pitch * (1 - f)));
      tilt.setFromEuler(e.set(-pitch * f, yaw * f, 0, 'YXZ'));
      node.quaternion.copy(base).multiply(G).multiply(tilt).multiply(Gi);
    };
    m.pose();
    return m;
  }

  // Where and how large does the camera see this glass? Sets eye, seen and the wanted texture size.
  look(m, cam, refining) {
    const W = m.holder.matrixWorld, H = this.pipeline.H, w = this.pipeline.W;
    m.eye.copy(cam.position).applyMatrix4(_m.copy(W).invert());
    const dist = m.eye.distanceTo(m.centre);
    m.seen = false;
    if (m.eye.z < 0.004) return 0;                  // behind the glass, or exactly edge-on
    _s.center.copy(m.centre).applyMatrix4(W); _s.radius = m.radius;
    if (!_f.intersectsSphere(_s)) return 0;
    m.seen = true;
    // projected size of its two axes in pixels
    const scale = H / 2 * cam.projectionMatrix.elements[5] / dist, e = _v.copy(m.eye).sub(m.centre).divideScalar(dist);
    const pw = Math.min(m.size[0] * scale * Math.sqrt(1 - e.x * e.x), w * 1.5), ph = Math.min(m.size[1] * scale * Math.sqrt(1 - e.y * e.y), H * 1.5);
    m.px = Math.sqrt(pw * ph);
    const fit = (v, have, max) => {
      const need = Math.min(max, 2 ** (Math.ceil(Math.log2(Math.max(32, v * 1.15)) * 2) / 2));
      return Math.min(max, Math.round((have >= need && have <= need * 2.1 ? have : need) / 8) * 8);
    };
    m.want = [fit(pw, m.buf[0], this.maxW), fit(ph, m.buf[1], this.maxW)];
    // Far away the plain environment reflection does; a still image can afford the real one.
    const near = refining ? 1 : 1 - smoothstep(dist, 3.0, 3.6);
    return near * smoothstep(m.px, 14, 24);
  }

  // Call once per drawn frame, before the scene. moving: panels, wipers or the car itself are in
  // motion; activity: whatever else changed (needles, switches, glows, rain), see main.js.
  // Redraws at most one mirror and keeps the still image open until every visible one is current.
  update(cam, moving, activity, dt = 1 / 60) {
    const pipe = this.pipeline;
    this.frame++;
    this.quiet = moving || pipe.count === 0 ? 0 : this.quiet + 1;
    const refining = this.quiet > 2 || this.still;
    cam.updateMatrixWorld();
    this.far = Math.max(500, cam.far);              // on the course the mirrors show the mountains too
    _f.setFromProjectionMatrix(_m.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
    if (this.place !== this.scene.environment || this.sky !== this.scene.background) {
      this.place = this.scene.environment; this.sky = this.scene.background;                // another scene was chosen
      this.invalidate();
    }
    let next = null, best = 0, waiting = 0, stirred = 0, fading = false;
    for (const m of this.list) {
      const goal = this.enabled ? this.look(m, cam, refining) : 0, u = m.uniforms;
      // what the glass shows depends on the eye relative to it, on its own pose and on the scene
      const e = m.holder.matrixWorld.elements, L = m.last;
      let d = (Math.abs(m.eye.x - L[16]) + Math.abs(m.eye.y - L[17]) + Math.abs(m.eye.z - L[18])) / (1 + m.eye.length());
      for (let i = 0; i < 16; i++) d = Math.max(d, Math.abs(e[i] - L[i]));
      if (moving || d > 1.5e-3) m.dirty = true;     // less is the idling engine's tremble
      else if (activity || d > 1e-4) m.stirred = true;
      if (goal > 0) {
        if (m.drawn < 0 || m.want[0] > m.buf[0] || m.want[1] > m.buf[1]) m.dirty = true;
        // Needles, switches and glows hardly show in a mirror: a look now and then will do. A picture
        // coming to rest gets a few more passes for clean edges.
        const due = m.dirty || (m.stirred && this.frame - m.drawn > (activity > 1 ? 3 : 6)) || (refining && !activity && !m.stirred && m.passes < this.refine);
        const score = due ? (m.dirty ? 1000 : 1) * m.px * (1 + this.frame - m.drawn) : 0;
        if (score > best) { best = score; next = m; }
        if (m.dirty) waiting++; else if (m.stirred) stirred++;
      }
      u.uEye.value.copy(m.eye);
      const target = m.drawn < 0 ? 0 : goal;
      m.live += (target - m.live) * (this.still ? 1 : Math.min(1, dt * 9));
      if (Math.abs(target - m.live) < 0.01) m.live = target; else fading = true;
      if (!goal && !m.live) m.drawn = -1;           // out of sight: start afresh
      u.uLive.value = m.live;
    }
    if (next) {
      const wasDirty = next.dirty, first = next.drawn < 0;
      if (!wasDirty && next.stirred) stirred--;
      this.draw(next, refining && !wasDirty);
      if (wasDirty) waiting--;
      if (first && this.still) next.uniforms.uLive.value = next.live = this.look(next, cam, refining);
    }
    // never let the still image settle on an outdated reflection
    if (waiting) pipe.invalidate();
    else if (stirred || fading || (next && next.passes === 1)) pipe.nudge();
  }

  // Meshes worth a closer look before they are drawn: the seats alone are half the cabin's triangles,
  // and the renderer's own sphere test keeps them for every glance along the flank. grain = typical
  // edge length of a triangle: seams and stitches finer than a texel only add noise.
  heavy() {
    const root = this.car.root, rev = root.parent?.userData.revision;
    if (this.parts && this.partsOf === rev) return this.parts;
    this.partsOf = rev; this.parts = [];
    root.traverse(o => {
      const I = o.isMesh && o.geometry.index, n = I ? I.count / 3 : 0;
      if (n < 2000) return;
      const P = o.geometry.attributes.position, step = 3 * Math.max(1, Math.floor(n / 300));
      let area = 0, k = 0;
      for (let t = 0; t < I.count; t += step, k++) {
        _x.fromBufferAttribute(P, I.array[t]); _y.fromBufferAttribute(P, I.array[t + 1]).sub(_x); _d.fromBufferAttribute(P, I.array[t + 2]).sub(_x);
        area += _y.cross(_d).length();
      }
      if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
      this.parts.push({ mesh: o, grain: Math.sqrt(area / k) });
    });
    return this.parts;
  }

  // hide what cannot be in the picture; returns the list to show again
  cull(m, c) {
    const parts = this.heavy(), hidden = [];
    _f.setFromProjectionMatrix(_m.multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse));
    _n.setFromMatrixPosition(c.matrixWorld);
    const texel = 2 / (c.projectionMatrix.elements[5] * m.buf[1]);       // angular size
    for (const { mesh, grain } of parts) {
      if (!mesh.visible) continue;
      _b.copy(mesh.geometry.boundingBox).applyMatrix4(mesh.matrixWorld);
      if (_f.intersectsBox(_b) && grain > texel * _b.distanceToPoint(_n)) continue;
      mesh.visible = false; hidden.push(mesh);
    }
    return hidden;
  }

  draw(m, jitter) {
    const { renderer: r, scene, camera: c } = this, u = m.uniforms, R = m.spec.radius;
    if (m.buf[0] !== m.want[0] || m.buf[1] !== m.want[1]) { m.rt.setSize(...m.want); m.buf = m.want; }
    // --- the eye's mirror image behind the glass; a convex glass brings it closer (paraxial)
    const n = _n.set(u.uLean.value.x, u.uLean.value.y, 1).normalize(), E = m.eye;
    const h = Math.max(E.dot(n), 0.003), s = E.length(), cos = Math.max(0.2, h / s);
    const k = R ? 1 / (1 + s * (cos + 1 / cos) / R) : 1;
    const I = _i.copy(E).addScaledVector(n, -2 * h).multiplyScalar(k);
    // --- image plane parallel to the glass, frustum through its outline
    const y = _y.set(0, 1, 0).addScaledVector(n, -n.y).normalize(), x = _x.crossVectors(n, y);
    let l = 1e9, rr = -1e9, b = 1e9, t = -1e9;
    for (const [px, py] of m.outline) {
      const p = _p.set(px, py, 0), d = _d.copy(p).sub(E).normalize();
      if (R) _q.set(u.uLean.value.x + px / R, u.uLean.value.y + py / R, 1).normalize(); else _q.copy(n);
      p.addScaledVector(d.reflect(_q), FAR_T).sub(I);
      const z = Math.max(p.dot(n), 1e-3), a = p.dot(x) / z, c2 = p.dot(y) / z;
      l = Math.min(l, a); rr = Math.max(rr, a); b = Math.min(b, c2); t = Math.max(t, c2);
    }
    const mx = (rr - l) * 0.012, my = (t - b) * 0.012, near = Math.max(h * k, 0.004);
    l -= mx; rr += mx; b -= my; t += my;
    c.projectionMatrix.makePerspective(l * near, rr * near, t * near, b * near, near, this.far);
    c.matrix.makeBasis(x, y, _d.copy(n).negate()).setPosition(I).premultiply(m.holder.matrixWorld);
    c.updateMatrixWorld(true);
    // near plane = the opening of the housing: whichever way the glass is tilted, its own rim stays out
    const P = c.projectionMatrix.elements;
    _c.copy(m.opening).applyMatrix4(m.holder.parent.matrixWorld).applyMatrix4(c.matrixWorldInverse);
    const N = _c.normal, qz = (1 + P[10]) / P[14], f = 2 / ((Math.sign(N.x) + P[8]) / P[0] * N.x + (Math.sign(N.y) + P[9]) / P[5] * N.y - N.z + _c.constant * qz);
    P[2] = N.x * f; P[6] = N.y * f; P[10] = N.z * f + 1; P[14] = _c.constant * f;
    u.uMirror.value.multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse).multiply(m.holder.matrixWorld);
    if (jitter) {
      // the still image averages these, so slightly shifted copies add up to smooth edges
      const i = m.passes + 1;
      P[8] += (halton(i, 2) - 0.5) * 2 / m.buf[0]; P[9] += (halton(i, 3) - 0.5) * 2 / m.buf[1];
    }
    c.projectionMatrixInverse.copy(c.projectionMatrix).invert();

    // --- draw: shadow maps are reused, the floor falls back to its generic reflection (its planar
    // one belongs to the main camera), and other mirrors show the environment only
    const F = this.floor?.uniforms, keep = { rt: r.getRenderTarget(), sm: r.shadowMap.needsUpdate, refl: F?.uReflStrength.value, spec: F?.uEnvSpec.value };
    if (F) { F.uReflStrength.value = 0; F.uEnvSpec.value = 1; }
    for (const o of this.list) o.uniforms.uLive.value = 0;
    m.mesh.visible = false;
    this.onDraw?.(c);
    const hidden = this.cull(m, c);
    r.shadowMap.needsUpdate = false;
    r.setRenderTarget(m.rt);
    r.clear();
    r.render(scene, c);
    r.setRenderTarget(keep.rt);
    r.shadowMap.needsUpdate = keep.sm;
    m.mesh.visible = true;
    for (const o of hidden) o.visible = true;
    for (const o of this.list) o.uniforms.uLive.value = o.live;
    if (F) { F.uReflStrength.value = keep.refl; F.uEnvSpec.value = keep.spec; }

    m.passes = m.dirty ? 1 : (m.stirred ? Math.max(m.passes, this.refine - 3) : m.passes) + 1;
    m.dirty = m.stirred = false;
    m.drawn = this.frame;
    m.last.set(m.holder.matrixWorld.elements); m.last[16] = E.x; m.last[17] = E.y; m.last[18] = E.z;
  }
}

const _m = new THREE.Matrix4(), _f = new THREE.Frustum(), _s = new THREE.Sphere(), _c = new THREE.Plane(), _b = new THREE.Box3();
const _v = new V3(), _n = new V3(), _i = new V3(), _x = new V3(), _y = new V3(), _p = new V3(), _d = new V3(), _q = new V3();
const halton = (i, b) => { let f = 1, r = 0; while (i > 0) { f /= b; r += f * (i % b); i = Math.floor(i / b); } return r; };

function glassMaterial(name, uniforms, text) {
  const m = new THREE.MeshStandardMaterial({ name, metalness: 1, roughness: 0.03, color: uniforms.uSilver.value });
  if (text) m.defines.ETCHED = '';
  m.onBeforeCompile = sh => {
    bindShade(sh);
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vGlass;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGlass = position;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform mat3 normalMatrix;\n' + PARS)
      .replace('#include <normal_fragment_maps>', NORMAL)
      // the sun glints on the glass (its shadow map knows what hides it); lamps are in the picture
      .replace('#include <lights_fragment_begin>', THREE.ShaderChunk.lights_fragment_begin
        .replace('#if ( NUM_POINT_LIGHTS > 0 ) && defined( RE_Direct )', '#if 0').replace('#if ( NUM_SPOT_LIGHTS > 0 ) && defined( RE_Direct )', '#if 0'))
      .replace('#include <opaque_fragment>', SHOW);
  };
  m.customProgramCacheKey = () => 'live-mirror';
  return m;
}

// ----------------------------------------------------------------------------------------------
// The mirror glasses of a car: { L, R, M }. A mesh may hold more than one; those are split up.
function findGlasses(car) {
  const found = {}, V = new V3(), toBody = car.body.matrixWorld.clone().invert(), M = new THREE.Matrix4();
  const meshes = [];
  car.root.traverse(o => { if (o.isMesh && (o.name === 'rear_mirror_glass' || /phong9SG|MirrorGlass/.test(o.material.name))) meshes.push(o); });
  const named = meshes.find(o => o.name === 'rear_mirror_glass');
  if (named) found.M = named;
  for (const mesh of meshes) {
    if (mesh === named) continue;
    M.multiplyMatrices(toBody, mesh.matrixWorld);
    const g = mesh.geometry, parts = {};
    for (const tris of islands(g)) {
      const c = new V3(); for (const t of tris) c.add(V.fromBufferAttribute(g.attributes.position, g.index.array[t]));
      c.divideScalar(tris.length).applyMatrix4(M);
      // doors and the middle of the windscreen; anything else (a vanity mirror) keeps its material
      const key = Math.abs(c.z) > 0.6 ? (c.z < 0 ? 'L' : 'R') : Math.abs(c.z) < 0.15 && c.x > 0 ? 'M' : 'rest';
      (parts[key] ??= []).push(...tris);
    }
    const keys = Object.keys(parts).filter(k => k !== 'rest' && !found[k]);
    if (!keys.length) continue;
    const single = Object.keys(parts).length === 1;
    for (const k of keys) {
      if (single) { found[k] = mesh; continue; }
      const piece = new THREE.Mesh(pick(g, parts[k]), mesh.material);
      piece.name = mesh.name + '_' + k; piece.userData = { ...mesh.userData };
      piece.castShadow = mesh.castShadow; piece.receiveShadow = mesh.receiveShadow;
      piece.applyMatrix4(mesh.matrix); mesh.parent.add(piece); piece.updateWorldMatrix(true, false);
      found[k] = piece; delete parts[k];
    }
    if (!single) mesh.geometry = pick(g, Object.values(parts).flat());
  }
  return found;
}

// groups of connected triangles (first index of each), welding vertices by position
function islands(g) {
  const P = g.attributes.position, I = g.index.array, at = new Map(), u = [];
  const root = i => { while (u[i] !== i) i = u[i] = u[u[i]]; return i; };
  for (let i = 0; i < P.count; i++) {
    const k = [P.getX(i), P.getY(i), P.getZ(i)].map(v => Math.round(v * 1e4)).join();
    if (!at.has(k)) at.set(k, i);
    u[i] = at.get(k);
  }
  for (let t = 0; t < I.length; t += 3) { const a = root(I[t]); u[root(I[t + 1])] = a; u[root(I[t + 2])] = a; }
  const out = new Map();
  for (let t = 0; t < I.length; t += 3) { const a = root(I[t]); if (!out.has(a)) out.set(a, []); out.get(a).push(t); }
  return [...out.values()];
}

function pick(g, tris) {
  const p = g.clone();
  p.setIndex(tris.flatMap(t => [g.index.array[t], g.index.array[t + 1], g.index.array[t + 2]]));
  return p;
}

// centre and mean direction of the reflecting face (the slab's narrow sides hardly count)
function facing(g, M) {
  const P = g.attributes.position, I = g.index.array, a = new V3(), b = new V3(), c = new V3(), n = new V3(), list = [];
  for (let t = 0; t < I.length; t += 3) {
    a.fromBufferAttribute(P, I[t]).applyMatrix4(M); b.fromBufferAttribute(P, I[t + 1]).applyMatrix4(M); c.fromBufferAttribute(P, I[t + 2]).applyMatrix4(M);
    const f = b.clone().sub(a).cross(c.clone().sub(a));
    n.add(f); list.push([f, a.clone().add(b).add(c).divideScalar(3)]);
  }
  n.normalize();
  const normal = new V3(), centre = new V3(); let area = 0;
  for (const [f, p] of list) {
    const A = f.length();
    if (f.dot(n) < 0.8 * A) continue;
    normal.add(f); centre.addScaledVector(p, A); area += A;
  }
  return { normal: normal.normalize(), centre: centre.divideScalar(area) };
}

// convex hull, counter-clockwise
function hull(p) {
  p = p.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = pts => {
    const o = [];
    for (const q of pts) {
      while (o.length > 1 && (o.at(-1)[0] - o.at(-2)[0]) * (q[1] - o.at(-2)[1]) - (o.at(-1)[1] - o.at(-2)[1]) * (q[0] - o.at(-2)[0]) <= 1e-9) o.pop();
      o.push(q);
    }
    return o.slice(0, -1);
  };
  return [...half(p), ...half([...p].reverse())];
}

// one round of corner cutting: the coarse mesh outline becomes a smoothly ground edge
function rounded(p) {
  const o = [];
  p.forEach((a, i) => {
    const b = p[(i + 1) % p.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]), k = Math.min(0.25, 0.004 / L);
    o.push([a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k], [b[0] + (a[0] - b[0]) * k, b[1] + (a[1] - b[1]) * k]);
  });
  return o;
}

// distance to the outline, 0..12 mm
function edgeTexture(outline, box, pad) {
  const W = 192, H = 96, d = new Uint8Array(W * H * 4), n = outline.length;
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const x = box[0] - pad + (i + 0.5) / W * (box[2] - box[0] + 2 * pad), y = box[1] - pad + (j + 0.5) / H * (box[3] - box[1] + 2 * pad);
    let m = 1;
    for (let k = 0; k < n; k++) {
      const a = outline[k], b = outline[(k + 1) % n], ex = b[0] - a[0], ey = b[1] - a[1];
      m = Math.min(m, (ex * (y - a[1]) - ey * (x - a[0])) / Math.hypot(ex, ey));      // convex: the nearest half plane
    }
    d[(j * W + i) * 4] = clamp(m / 0.012, 0, 1) * 255;
  }
  const t = new THREE.DataTexture(d, W, H);
  t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true;
  return t;
}

// The warning US rules ask for on a convex glass, in letters 4.8 mm high along the lower edge.
function etched(text, outline, box) {
  const c = document.createElement('canvas'); c.width = 2048; c.height = 64;
  const g = c.getContext('2d');
  g.fillStyle = '#000'; g.fillRect(0, 0, 2048, 64);
  g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'alphabetic';
  g.font = '500 62px "Helvetica Neue", Arial, sans-serif';
  g.save(); g.translate(1024, 54); g.scale(2020 / g.measureText(text).width, 1); g.fillText(text, 0, 0); g.restore();
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.NoColorSpace; t.anisotropy = 8;
  // follow the lower edge, which need not be level
  const w = box[2] - box[0], cx = (box[0] + box[2]) / 2, low = [];
  for (let i = 0; i < outline.length; i++) {
    const a = outline[i], b = outline[(i + 1) % outline.length];
    if (b[0] > a[0]) for (const x of [cx - w * 0.3, cx + w * 0.3]) if (a[0] <= x && b[0] > x) low.push([x, a[1] + (b[1] - a[1]) * (x - a[0]) / (b[0] - a[0])]);
  }
  low.sort((a, b) => a[0] - b[0]);
  // a little off centre: from the driver's seat the housing hides the inner corner
  const [a, b] = low, ang = Math.atan2(b[1] - a[1], b[0] - a[0]), C = Math.cos(ang), S = Math.sin(ang);
  const len = w * 0.76, high = 0.0048 * 64 / 45, mid = [(a[0] + b[0]) / 2 + w * 0.05 - S * 0.0062, (a[1] + b[1]) / 2 + C * 0.0062];
  return { tText: { value: t }, uTextX: { value: new THREE.Vector4(C, S, len / 2 - (mid[0] * C + mid[1] * S), 1 / len) },
    uTextY: { value: new THREE.Vector2(1 / high, 0.15 - (-mid[0] * S + mid[1] * C) / high) } };
}
