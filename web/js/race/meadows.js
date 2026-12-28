// Pastures and forest clearings along the lap, in metres along / right of the road.
import * as THREE from 'three';
import { courseLit } from './light.js';

const pastures = [
  [[221,-10], [225,-11], [224,-16], [218,-11]],
  [[722,8], [723,12], [720,15], [726,7], [716,18], [721,20]],
  [[1601,-9], [1605,-8], [1598,-10], [1605,-12], [1601,-15], [1592,-11]],
  [[2697,-9], [2695,-13], [2703,-10], [2700,-15]],
  [[5515,-8], [5520,-9], [5513,-12], [5517,-16]],
];
const clearings = [
  [[566,-7], [561,-10]], [[2046,-9], [2040,-10], [2047,-13]], [[2996,7], [2999,9], [3003,12]],
  [[4754,-10], [4741,-9]], [[4915,8], [4926,7]], [[5200,-10], [5206,-8], [5197,-7]],
];
const { sin, cos, PI } = Math, up = new THREE.Vector3(0, 1, 0);
const ivory = 0xf2e5ce, dark = 0x251e1a, hoof = 0x443832;

// Loft elliptical rings along a centreline. Use one vertex-coloured geometry per
// moving part, so a change of coat, hooves or face markings needs no extra draw.
function model(draw) {
  const pos = [], colors = [], indices = [], c = new THREE.Color();
  function sweep(tint, rows, sides = 8) {
    const start = pos.length / 3, at = i => new THREE.Vector3(...rows[i]);
    const axis = at(rows.length - 1).sub(at(0)).normalize();
    const ref = Math.abs(axis.z) > 0.85 ? up : new THREE.Vector3(0, 0, 1);
    for (let i = 0; i < rows.length; i++) {
      const t = at(Math.min(i + 1, rows.length - 1)).sub(at(Math.max(i - 1, 0))).normalize();
      const a = new THREE.Vector3().crossVectors(ref, t).normalize(), b = new THREE.Vector3().crossVectors(t, a);
      const [, , , ra, rb = ra] = rows[i];
      for (let j = 0; j < sides; j++) {
        const angle = j * 2 * PI / sides;
        const p = at(i).addScaledVector(a, ra * cos(angle)).addScaledVector(b, rb * sin(angle));
        const u = start + i * sides + j, v = u - j + (j + 1) % sides;
        pos.push(p.x, p.y, p.z);
        c.setHex(typeof tint === 'function' ? tint(p, i, j) : tint).toArray(colors, colors.length);
        if (i) indices.push(u - sides, v - sides, u, v - sides, v, u);
      }
    }
    const end = pos.length / 3 - sides;
    for (let j = 1; j < sides - 1; j++) indices.push(start, start + j + 1, start + j, end, end + j, end + j + 1);
  }
  draw(sweep);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  g.setIndex(indices); g.computeVertexNormals();
  return g;
}

function animal(deer, coat, stag = false) {
  const body = model(sweep => {
    // Pied saddle and flank patches, pale belly and rump on the deer.
    const hide = ({ x, y, z }) => {
      if (deer) return y < 0.675 || x < -0.5 && y > 0.8 ? 0xd4bc97 : y > 1 ? 0x654130 : coat;
      return sin(7 * x + 4 * z + 1.8 * sin(6 * y)) + cos(11 * y - 5 * z) + .42 * sin(18 * x - 17 * z) > .62 || y < 0.66 ? ivory : coat;
    };
    // Cross sections along the spine: x, height, vertical radius, half width.
    const profile = deer ? [
      [-.66,.91,0,0], [-.59,.88,.17,.13], [-.45,.86,.23,.2], [-.15,.84,.21,.17],
      [.18,.83,.25,.19], [.38,.85,.23,.17], [.5,.9,.13,.11], [.54,.91,0,0],
    ] : [
      [-.99,1.08,0,0], [-.93,1.06,.27,.25], [-.79,1.05,.4,.36], [-.6,1.03,.43,.38],
      [-.38,1.01,.44,.38], [-.16,.98,.46,.39], [.07,.99,.47,.4], [.29,1.01,.44,.37],
      [.48,1.04,.43,.35], [.66,1.04,.38,.32], [.8,1,.25,.23], [.86,1,0,0],
    ];
    const rings = [];
    for (let i = 0; i < profile.length; i++) {
      const row = profile[i], next = profile[i + 1];
      rings.push([row[0], row[1], 0, row[2], row[3]]);
      if (next && !deer) {
        const [x,y,a,b] = row.map((v, j) => (v + next[j]) / 2);
        rings.push([x, y, 0, a, b]);
      }
    }
    sweep(hide, rings, deer ? 12 : 22);
    for (const front of [-1, 1]) for (const side of [-1, 1]) {
      const x = front === 1 ? .55 : -.66, z = side * .24, step = x + side * .095;
      const knee = step + (front === 1 ? 0 : -.12), toe = step + .055;
      // The hind leg folds back at the hock. Keep the legs slim below the joint.
      const leg = [[x,1.2,z*.78,.09], [x,.96,z,.184], [x,.79,z,.177], [x + .035,.61,z,.105],
        [knee,.39,z,.069], [step,.145,z,.046], [step,.089,z,.055]];
      if (deer) for (const p of leg) { p[0] *= .66; p[1] *= .88; p[2] *= .52; p[3] *= .53; }
      sweep((p, i) => i > 3 && !deer ? ivory : coat, leg);
      const foot = leg.at(-1), r = deer ? .037 : .072;
      sweep(hoof, [foot, [deer ? toe * .66 : toe, .005, foot[2], r, r * .8]]);
    }
    if (deer) sweep(ivory, [[-.55,.98,0,.065], [-.71,.86,0,.02]]);
    else {
      sweep(coat, [[-.89,1.31,0,.056], [-1.03,1,0,.033], [-1.03,.61,.09,.019], [-1,.42,.15,.016]]);
      sweep(dark, [[-1,.46,.14,.026], [-.99,.36,.15,.053], [-.98,.24,.14,.006]]);
    }
  });
  const head = model(sweep => {
    sweep(stag ? 0x67412a : coat, deer ? [[-.05,-.04,0,.18,.142], [.105,.135,0,.15,.115], [.208,.285,0,.1,.09], [.28,.43,0,.081]] :
      [[0,0,0,.32,.28], [.25,.06,0,.26,.23], [.5,.1,0,.19,.16]]);
    sweep(deer ? coat : ivory, deer ?
      [[.2,.46,0,.05], [.31,.48,0,.121,.1], [.43,.46,0,.104,.077], [.61,.39,0,.05,.05]] :
      [[.35,.1,0,.11], [.47,.116,0,.19,.18], [.61,.084,0,.17,.145], [.76,.005,0,.114,.106], [.87,-.085,0,.1,.11]]);
    sweep(deer ? dark : 0xb77b6c, deer ? [[.583,.4,0,.053], [.645,.377,0,.03]] :
      [[.8,-.045,0,.101,.122], [.89,-.091,0,.103,.124], [.95,-.106,0,.07,.094]]);
    for (const s of [-1, 1]) {
      const [x,y,z] = deer ? [.407,.5,.08*s] : [.574,.14,.154*s];
      sweep(0x171312, [[x-.026,y,z,.009], [x,y,z,.024], [x+.023,y,z,.009]], 6);
      sweep(coat, deer ? [[.29,.52,.06*s,.025], [.241,.619,.13*s,.05,.029], [.206,.68,.193*s,.003]] :
        [[.46,.195,.11*s,.032], [.433,.201,.259*s,.055,.077], [.39,.23,.37*s,.007]]);
      if (!deer) {
        sweep(dark, [[.905,-.072,.09*s,.024], [.946,-.077,.083*s,.014]], 6);
        sweep(0xdac6a0, [[.47,.24,.1*s,.043], [.46,.304,.216*s,.026], [.503,.393,.26*s,.004]]);
      } else if (stag) {
        sweep(0x907252, [[.336,.556,.05*s,.024], [.32,.71,.13*s,.021], [.15,.89,.23*s,.017], [.095,1.04,.272*s,.002]], 6);
        sweep(0xbc9a70, [[.32,.702,.13*s,.016], [.455,.83,.161*s,.003]], 5);
        sweep(0xbc9a70, [[.166,.874,.223*s,.013], [.232,1.023,.26*s,.002]], 5);
      }
    }
  });
  return { body, head, joint: new THREE.Matrix4().makeTranslation(deer ? .35 : .54, deer ? .86 : 1.04, 0), deer };
}

// Canopy, suspension lines and a pilot, circling in thermals above the valley.
function paraglider(color) {
  return model(sweep => {
    const wing = [];
    for (let i = -16; i <= 16; i++) {
      const t = i / 16, chord = 1.53 - .93 * t * t;
      wing.push([-.77 * t * t, 7.7 - 2.45 * t * t, 5.5 * sin(t * 1.24), chord, .18 * chord * (i % 2 ? .82 : 1)]);
    }
    sweep((p, i, j) => i === 3 || i === 29 || j === 5 || j === 7 ? ivory : color, wing, 12);
    for (const i of [1, 7, 13, 19, 25, 31]) {
      const [x,y,z] = wing[i];
      sweep(dark, [[0,.45,.17*Math.sign(z),.011], [x,y,z,.011]], 3);
    }
    sweep(dark, [[-.21,.64,0,.13], [-.24,.03,0,.27], [.2,-.26,0,.23], [.95,-.46,0,.07]]);
    sweep(ivory, [[-.2,.59,0,.12], [-.2,.78,0,.083]]);
  });
}

export function build({ course }) {
  const cows = [animal(false, 0x873f25), animal(false, 0x292422), animal(false, 0x9e5935)];
  const deer = [animal(true, 0x895335, true), animal(true, 0xa06439)];
  const wings = [paraglider(0xf55413), paraglider(0x10a9bf)];
  const gliders = [
    { x: 450, y: 238, z: -249, radius: 36, phase: 0 },
    { x: 471, y: 253, z: -232, radius: 35, phase: 3 },
    { x: -453, y: 146, z: -304, radius: 31, phase: 1.5 },
  ];
  const geos = [...cows, ...deer].flatMap(a => [a.body, a.head]).concat(wings);
  const count = pastures.flat().length + clearings.flat().length;
  const mat = courseLit(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .92 }));
  const mesh = new THREE.BatchedMesh(2 * count + gliders.length,
    geos.reduce((sum, g) => sum + g.attributes.position.count, 0), geos.reduce((sum, g) => sum + g.index.count, 0), mat);
  mesh.sortObjects = mesh.frustumCulled = false;    // per-instance frustum culling, including the mirrors
  mesh.castShadow = mesh.receiveShadow = true;
  const ids = new Map(geos.map(g => [g, mesh.addGeometry(g)]));
  const animals = [], h = (x, z) => course.ground(x, z);
  function place([s, offset], kind, angle, scale) {
    const road = course.at(s), x = road.x - road.tz * offset, z = road.z + road.tx * offset;
    const pos = new THREE.Vector3(x, h(x, z) - .035, z);
    const normal = new THREE.Vector3(h(x-.5,z) - h(x+.5,z), 1, h(x,z-.5) - h(x,z+.5)).normalize();
    const tilt = new THREE.Quaternion().setFromUnitVectors(up, normal);
    tilt.multiply(new THREE.Quaternion().setFromAxisAngle(up, Math.atan2(-road.tz, road.tx) + angle));
    const base = new THREE.Matrix4().compose(pos, tilt, new THREE.Vector3(scale, scale, scale));
    const body = mesh.addInstance(ids.get(kind.body)), head = mesh.addInstance(ids.get(kind.head));
    mesh.setMatrixAt(body, base);
    animals.push({ body, head, pos, neck: base.multiply(kind.joint), phase: s * 1.78, deer: kind.deer });
  }
  pastures.forEach((herd, i) => herd.forEach((site, j) =>
    place(site, cows[(i + j) % cows.length], sin(site[0]) * .85 + j * 2.4, j === 2 ? .72 : 1 + .06 * cos(site[0]))));
  clearings.forEach(herd => herd.forEach((site, j) =>
    place(site, deer[j ? 1 : 0], Math.sign(site[1]) * (.36 + .42 * cos(site[0])) + j * PI, 1.13 - j * .13)));
  gliders.forEach((g, i) => { g.id = mesh.addInstance(ids.get(wings[i % wings.length])); });

  const m = new THREE.Matrix4(), rot = new THREE.Euler(0, 0, 0, 'YXZ');
  function update({ camera, game }) {
    const t = game?.clock || 0, car = game?.player.pose;
    for (const a of animals) {
      const visible = a.pos.distanceToSquared(camera.position) < 280 ** 2;
      if (visible !== a.visible) {
        mesh.setVisibleAt(a.body, visible); mesh.setVisibleAt(a.head, visible); a.visible = visible;
      }
      if (!visible) continue;
      // Absolute race time keeps head poses and gliders consistent when scrubbing a replay.
      const d = car ? Math.hypot(car.x - a.pos.x, car.z - a.pos.z) : Infinity;
      const calm = THREE.MathUtils.smoothstep(d, a.deer ? 22 : 8, a.deer ? 41 : 18);
      const dip = THREE.MathUtils.smoothstep(sin(t * .53 + a.phase), a.deer ? .2 : -.88, a.deer ? .86 : -.35) * calm;
      rot.set(0, .28 * sin(t * .82 + a.phase), .045 * sin(t * 1.7 + a.phase) - (a.deer ? 2.03 : 1.36) * dip);
      mesh.setMatrixAt(a.head, m.makeRotationFromEuler(rot).premultiply(a.neck));
    }
    for (const g of gliders) {
      const theta = g.phase + t * 7 / g.radius;
      rot.set(.17, -theta - PI / 2, .04 * sin(theta));
      m.makeRotationFromEuler(rot).setPosition(g.x + g.radius * cos(theta), g.y + 3 * sin(theta), g.z + g.radius * sin(theta));
      mesh.setMatrixAt(g.id, m);
    }
  }
  return { group: mesh, update, dispose() { mesh.dispose(); mat.dispose(); } };
}
