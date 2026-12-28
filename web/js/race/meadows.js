// Grazing routes in open grass. Metres along the road, lateral offset and
// walking radius, allowing room for the head and a stride clear of obstacles.
import * as THREE from 'three';
import { courseLit } from './light.js';
import { animal, paraglider } from './meadow-models.js';

const pastures = [
  [[224,-11,1.47], [220,-11,1.48], [228,-12,1.61], [224,-17,1.43]],
  [[723,8,1.39], [721,13,1.45], [715,10,1.62], [715,16,1.58], [722,19,1.57], [704,11,1.38]],
  [[1603,-9,1.66], [1608,-9,1.4], [1598,-9,1.39], [1588,-10,1.41], [1601,-14,1.5], [1593,-10,1.65]],
  [[2696,-13,1.38], [2688,-13,1.38], [2703,-10,1.38], [2680,-12,1.42]],
  [[5514,-9,1.66], [5513,-15,1.43], [5522,-11,1.56], [5508,-11,1.54]],
];
const clearings = [
  [[565,-9,1], [570,-8,1.07]], [[2045,-9,1.05], [2039,-9,1.04], [2046,-13,.96]],
  [[3000,9,.87], [2994,16,.95], [3001,18,1.02]], [[4756,-11,.95], [4751,-9,.85]],
  [[4919,9,.89], [4897,7,.99]], [[5200,-10,.85], [5212,-10,.95], [5224,-9,.93]],
];
const { sin, cos, PI, floor, hypot } = Math, { smoothstep, clamp, lerp } = THREE.MathUtils;
const tau = PI * 2;
const up = new THREE.Vector3(), forward = new THREE.Vector3(), side = new THREE.Vector3();
const root = new THREE.Matrix4(), neck = new THREE.Matrix4(), head = new THREE.Matrix4(), m = new THREE.Matrix4();
const rot = new THREE.Euler(0, 0, 0, 'YXZ');
const vec = new THREE.Vector3(), next = new THREE.Vector3(), hip = new THREE.Vector3(), joint = new THREE.Vector3();

// Walk to the next tuft, slow to a stop and graze. Evaluate at absolute time,
// including for the hooves, so a replay seek never needs a simulation warm-up.
function angleAt(a, t) {
  const section = t / a.period, stop = floor(section);
  const u = (section - stop) / a.walk;
  return a.start + a.direction * (stop + smoothstep(u, 0, 1)) * tau / a.stops;
}

// A hoof stays at the footprint beneath the shoulder at mid-stance. On the
// swing beat it arcs to the next footprint. Offset all four beats in a walk.
function footprint(a, leg, t, out) {
  const angle = angleAt(a, t), c = cos(angle), s = sin(angle);
  const r = a.radius - leg.z * a.scale * a.direction;
  const x = (leg.x + leg.s * .047) * a.scale * a.direction;
  out.set(a.pos.x + r*c - x*s, 0, a.pos.z + r*s + x*c);
}
function plant(a, leg, t, course) {
  const phase = t / a.stride + leg.beat, u = phase - floor(phase);
  const stance = t + (.315 - u) * a.stride;
  const p = leg.print;
  footprint(a, leg, stance, p);
  let lift = 0;
  if (u > .63) {
    footprint(a, leg, stance + a.stride, next);
    const swing = smoothstep(u, .63, 1);
    lift = sin(PI * swing) * Math.min(.13 * a.scale, p.distanceTo(next) * .23);
    p.lerp(next, swing);
  }
  p.y = course.ground(p.x, p.z) + lift + (a.deer ? .076 : .109) * a.scale;
}

// Align the local -Y axis between joints. Keep the cross-section constant
// even when the leg reaches downhill.
function bone(mesh, id, a, b, scale) {
  up.subVectors(a, b);
  const length = up.length();
  up.normalize();
  forward.crossVectors(up, side).normalize().multiplyScalar(scale);
  vec.crossVectors(forward, up);
  mesh.setMatrixAt(id, m.makeBasis(forward, up.multiplyScalar(length), vec).setPosition(a));
}

function step(mesh, a, leg) {
  hip.set(leg.x, leg.y, leg.z).applyMatrix4(root);
  // Two-link inverse kinematics. The front knee flexes forwards while the
  // hock folds back. Shift the pivot within the shoulder/haunch when the
  // outside leg reaches around a turn, then distribute any remaining stretch.
  const lower = .36, full = leg.length + lower;
  let length = hip.distanceTo(leg.print) / a.scale;
  if (length > full) {
    const shift = Math.min(length - full, leg.front ? .088 : .064);
    hip.lerp(leg.print, shift / length);
    length -= shift;
  }
  const along = length > full ? length * leg.length / full :
    (leg.length ** 2 - lower ** 2 + length ** 2) / (2 * length);
  const bend = Math.sqrt(Math.max(.001, leg.length ** 2 - along ** 2));
  vec.subVectors(hip, leg.print).cross(side).normalize();
  joint.lerpVectors(hip, leg.print, along / length).addScaledVector(vec, (leg.front ? 1 : -1) * bend * a.scale);
  bone(mesh, leg.thigh, hip, joint, a.scale);
  bone(mesh, leg.shank, joint, leg.print, a.scale);
  mesh.setMatrixAt(leg.foot, m.copy(root).setPosition(leg.print));
}

function animate(mesh, a, course, car, t) {
  const { scale, parts } = a, clock = t + a.phase;
  const angle = angleAt(a, clock), c = cos(angle), s = sin(angle);
  const x = a.pos.x + a.radius*c, z = a.pos.z + a.radius*s;
  const fx = -s*a.direction, fz = c*a.direction;
  const gait = tau * clock / a.stride;
  const speed = Math.abs(angleAt(a, clock + .18) - angleAt(a, clock - .18)) * a.radius / .36;
  const walk = smoothstep(speed, 0, .6 * scale);
  // Follow the slope under the trunk, then solve each leg to the actual ground.
  up.set(course.ground(x-.5,z) - course.ground(x+.5,z), 1, course.ground(x,z-.5) - course.ground(x,z+.5)).normalize();
  forward.set(fx, 0, fz);
  side.crossVectors(forward, up).normalize();
  forward.crossVectors(up, side);
  const sway = .026 * sin(gait) * walk * scale;
  const bob = ((.016 * sin(2*gait) - .019) * walk + .006 * sin(2.2 * clock)) * scale;
  root.makeBasis(forward, up, side).scale(vec.setScalar(scale)).setPosition(x-fz*sway, course.ground(x,z)+bob, z+fx*sway);
  mesh.setMatrixAt(parts.body, root);
  for (const leg of a.legs) {
    plant(a, leg, clock, course);
    step(mesh, a, leg);
  }

  lookAround(mesh, a, car, clock, course, gait, walk);
}

function lookAround(mesh, a, car, clock, course, gait, walk) {
  const { deer, parts, scale } = a;
  vec.setFromMatrixPosition(root);
  // At speed a passing car catches their attention from farther away.
  const dx = car ? car.pose.x - vec.x : 0, dz = car ? car.pose.z - vec.z : 0;
  const distance = car ? hypot(dx,dz) : Infinity;
  const notice = (deer ? 6 : 3) + Math.min(Math.abs(car?.speed || 0), 30) * (deer ? .59 : .18);
  const alert = 1 - smoothstep(distance, notice, 2 * notice);
  const graze = (1 - alert) * (1 - walk) * smoothstep(sin(clock * .71 + a.start), deer ? -.36 : -.93, deer ? .29 : -.52);
  const look = alert * clamp(-(dx*side.x + dz*side.z) / Math.max(distance, .1), -1, 1);
  const chew = sin(clock * (deer ? 9 : 7.3)) * (.34 + .66 * graze);
  const turn = .19 * sin(clock * 1.12) + .43 * look;
  const nibble = graze * (.035 * sin(3.9 * clock) + .022 * chew);
  const reach = deer ? .55 : .584;
  const shoulder = deer ? .346 : .637, height = deer ? .872 : 1.093;
  const facePitch = lerp((deer ? -.17 : -.46) + .15*alert, -1.29, graze) + nibble;
  // Measure the grass at the muzzle, rather than at the hind feet.
  vec.set(shoulder + (deer ? .45 : .51), 0, -turn*.48).applyMatrix4(root);
  const ground = (course.ground(vec.x, vec.z) - vec.y) / scale;
  const feeding = -Math.asin(clamp((height - (deer ? .437 : .61) - ground) / reach, .35, .988));
  const pitch = lerp((deer ? .97 : .1) + .13*alert + .054*sin(2*gait)*walk, feeding, graze) + nibble;
  neck.makeRotationFromEuler(rot.set(0, turn, pitch)).setPosition(shoulder, height, 0).premultiply(root);
  mesh.setMatrixAt(parts.neck, neck);
  head.makeRotationFromEuler(rot.set(.044*sin(clock), 0, facePitch - pitch)).setPosition(reach, 0, 0).premultiply(neck);
  mesh.setMatrixAt(parts.head, head);
  if (a.muzzle) a.muzzle.set(.46, -.04, 0).applyMatrix4(head);
  m.makeRotationZ(-.035 - .034*chew).setPosition(0, 0, .009*chew).premultiply(head);
  mesh.setMatrixAt(parts.jaw, m);
  for (let sign = -1; sign <= 1; sign += 2) {
    const twitch = sin(clock*18) * smoothstep(sin(clock*1.95 + sign), .88, 1);
    rot.set(sign * (.24*twitch - .14*alert), sign * (.21*sin(clock + sign) + .42*twitch), 0);
    m.makeRotationFromEuler(rot).setPosition(0, deer ? .063 : .078, sign * (deer ? .068 : .141)).premultiply(head);
    mesh.setMatrixAt(sign < 0 ? parts.left : parts.right, m);
  }
  const flick = sin(6.7 * clock) * smoothstep(sin(clock*1.72), .21, 1);
  rot.set(.11*sin(gait)*walk + .68*flick, 0, deer ? -.13-.75*alert : -.1*Math.abs(flick));
  m.makeRotationFromEuler(rot).setPosition(deer ? -.576 : -.87, deer ? .966 : 1.325, 0).premultiply(root);
  mesh.setMatrixAt(parts.tail, m);
}

export async function build({ course }) {
  const map = await new THREE.TextureLoader().loadAsync('assets/course/forest/coats.webp');
  map.colorSpace = THREE.SRGBColorSpace; map.flipY = false;
  const cows = [animal(0), animal(1), animal(2)], calf = animal(0, true);
  const deer = [animal(3), animal(4), animal(5)];
  const wings = [paraglider(0xf55413), paraglider(0x10a9bf)];
  const gliders = [
    { x: 450, y: 238, z: -249, radius: 36, phase: 0 },
    { x: 471, y: 253, z: -232, radius: 35, phase: 3 },
    { x: -453, y: 146, z: -304, radius: 31, phase: 1.5 },
  ];
  // Reuse the same geometry for every animal of a kind, including the four
  // identical shanks and hooves. All moving parts share a single draw batch.
  const geos = new Set(wings), animals = [];
  let instances = gliders.length;
  function place([s, offset, radius], kind, scale) {
    const road = course.at(s), x = road.x - road.tz * offset, z = road.z + road.tx * offset;
    const pos = new THREE.Vector3(x, course.ground(x,z), z);
    const seed = s * 1.78 + offset * .93, stops = kind.deer ? 3 : 4;
    const period = (kind.deer ? 6.8 : 8.4) + 1.4 * sin(seed);
    const grade = hypot(course.ground(x-.5,z) - course.ground(x+.5,z), course.ground(x,z-.5) - course.ground(x,z+.5));
    const stride = (kind.deer ? .8 : 1.12) * Math.sqrt(scale) * (1 - Math.min(.18, grade * .4));
    const walk = radius * tau / stops / (kind.deer ? .85 : .66) / period / Math.sqrt(scale);
    const parts = { ...kind.parts };
    const legs = kind.limbs.map(leg => {
      const beat = (leg.s > 0 ? .5 : 0) + (leg.front ? .75 : 0);
      return { ...leg, print: new THREE.Vector3(), beat };
    });
    function collect(g) { geos.add(g); instances++; }
    Object.values(parts).forEach(collect);
    for (const leg of legs) { collect(leg.thigh); collect(leg.shank); collect(leg.foot); }
    const a = { pos, radius, period, stride, stops, walk, direction: sin(seed*2) < 0 ? -1 : 1,
      phase: 20 + 19*sin(seed*4), start: seed, scale, parts, legs, deer: kind.deer };
    animals.push(a);
    return a;
  }
  // One adult per pasture supplies a moving sound source. Start at the
  // grazing spot even if the herd has not yet been drawn.
  course.cattle = [];
  pastures.forEach((herd,i) => herd.forEach((site,j) => {
    const a = place(site, j === 2 ? calf : cows[(i+j) % cows.length], j === 2 ? .72 : 1 + .06*cos(site[0]));
    if (!j) {
      a.muzzle = a.pos.clone();
      course.cattle.push(a.muzzle);
    }
  }));
  clearings.forEach(herd => herd.forEach((site,j) => place(site, deer[j], [1.13,1,.71][j])));

  const mat = courseLit(new THREE.MeshStandardMaterial({ map, vertexColors: true, roughness: .92 }));
  const mesh = new THREE.BatchedMesh(instances, [...geos].reduce((n,g) => n + g.attributes.position.count, 0),
    [...geos].reduce((n,g) => n + g.index.count, 0), mat);
  mesh.sortObjects = mesh.frustumCulled = false;    // per-instance frustum culling, including the mirrors
  mesh.castShadow = mesh.receiveShadow = true;
  const ids = new Map([...geos].map(g => [g, mesh.addGeometry(g)]));
  const add = g => mesh.addInstance(ids.get(g));
  for (const a of animals) {
    a.first = mesh.instanceCount;
    for (const name in a.parts) a.parts[name] = add(a.parts[name]);
    for (const leg of a.legs) {
      leg.thigh = add(leg.thigh); leg.shank = add(leg.shank); leg.foot = add(leg.foot);
    }
    a.end = mesh.instanceCount;
  }
  gliders.forEach((g,i) => { g.id = add(wings[i % wings.length]); });

  // The race clock starts at green. Keep the same lead-in for the live lap
  // and its replays so that changing cameras or seeking never resets a herd.
  let leadIn = 0;
  function update({ camera, game, paused }, dt = 0) {
    if (!paused && (game?.phase === 'grid' || game?.phase === 'countdown')) leadIn += dt;
    const t = leadIn + (game?.clock || 0);
    for (const a of animals) {
      const distance2 = a.pos.distanceToSquared(camera.position);
      const visible = distance2 < 280 ** 2;
      if (visible !== a.visible) {
        for (let id = a.first; id < a.end; id++) mesh.setVisibleAt(id, visible);
        a.visible = visible;
      }
      if (!visible) continue;
      animate(mesh, a, course, game?.player, t);
    }
    for (const g of gliders) {
      const theta = g.phase + t * 7 / g.radius;
      rot.set(.17, -theta - PI / 2, .04 * sin(theta));
      m.makeRotationFromEuler(rot).setPosition(g.x + g.radius * cos(theta), g.y + 3 * sin(theta), g.z + g.radius * sin(theta));
      mesh.setMatrixAt(g.id, m);
    }
  }
  return { group: mesh, update, dispose() { mesh.dispose(); mat.dispose(); map.dispose(); } };
}
