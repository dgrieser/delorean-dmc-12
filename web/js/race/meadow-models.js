// Local +X is the nose, +Y up, +Z the animal's right. Each part is built at
// its pivot, in metres. Only its instance transform changes during the race.
import * as THREE from 'three';

const { sin, cos, PI } = Math, ivory = 0xe9dbc2, dark = 0x221b19;
const X = new THREE.Vector3(1, 0, 0), DOWN = new THREE.Vector3(0, -1, 0), Z = new THREE.Vector3(0, 0, 1);
const coats = [0x8d3f1f, 0x282320, 0x986440, 0x7d4e2c, 0x9f5c30, 0xab5e2c];

// Loft elliptical rings [x, y, z, radius, second radius] along a centreline.
// Fixed section planes keep the shoulders, jaw and limbs smooth at tight bends.
function model(draw, hide = null) {
  const pos = [], colors = [], uv = [], indices = [], c = new THREE.Color();
  function sweep(tint, rows, sides = 8, axis, fleece = false) {
    const start = pos.length / 3, at = i => new THREE.Vector3(...rows[i]);
    const dir = axis || at(rows.length - 1).sub(at(0)).normalize();
    const ref = Math.abs(dir.z) > .85 ? X : Z;
    for (let i = 0; i < rows.length; i++) {
      const t = axis || at(Math.min(i + 1, rows.length - 1)).sub(at(Math.max(i - 1, 0))).normalize();
      const a = new THREE.Vector3().crossVectors(ref, t).normalize(), b = new THREE.Vector3().crossVectors(t, a);
      const [, , , ra, rb = ra] = rows[i];
      for (let j = 0; j < sides; j++) {
        const angle = j * 2 * PI / sides;
        const p = at(i).addScaledVector(a, ra * cos(angle)).addScaledVector(b, rb * sin(angle));
        const u = start + i * sides + j, v = u - j + (j + 1) % sides;
        pos.push(p.x, p.y, p.z);
        if (tint === null) {
          // Planar coat projection across the torso and thighs in the standing pose.
          const { strip, x, y, z, length = 1 } = hide, deer = strip >= 3;
          const h = (p.y * length + y) * (deer ? .83 : .625), side = p.z + z;
          uv.push(.5 + (p.x + x) * (deer ? .55 : .4) + side * .14,
            (strip + THREE.MathUtils.clamp(h + side * .055, .05, .95)) * 256 / 1600);
          c.setScalar(.54 + .46 * THREE.MathUtils.smoothstep(h, .26, .71));
        } else {
          c.setHex(typeof tint === 'function' ? tint(p, i, j) : tint);
          if (fleece) uv.push(.25 + p.x + p.z*.38, (1549 + 44*(p.y + .43) + 10*p.z) / 1600);
          else uv.push(.5, .995); // untextured
        }
        c.toArray(colors, colors.length);
        if (i) indices.push(u - sides, v - sides, u, v - sides, v, u);
      }
    }
    const end = pos.length / 3 - sides;
    for (let j = 1; j < sides - 1; j++) indices.push(start, start + j + 1, start + j, end, end + j, end + j + 1);
  }
  function oval(tint, x, y, z, rx, ry, rz, n = 8) {
    const rows = [];
    for (let i = 0; i <= n / 2; i++) {
      const a = PI * 2 * i / n;
      rows.push([x - rx * cos(a), y, z, ry * sin(a), rz * sin(a)]);
    }
    sweep(tint, rows, n, X);
  }
  draw(sweep, oval);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(indices); g.computeVertexNormals();
  return g;
}

function torso({ strip, deer, calf }) {
  return model((sweep, oval) => {
    // Broad hips, tapered flank behind the ribs, raised withers and deep brisket.
    const profile = deer ? [
      [-.67,.88,0,0], [-.645,.88,.107,.116], [-.587,.87,.185,.176], [-.49,.86,.221,.199],
      [-.38,.86,.225,.188], [-.23,.86,.207,.16], [-.09,.84,.209,.162], [.06,.819,.238,.186],
      [.21,.813,.249,.188], [.31,.83,.246,.18], [.404,.859,.211,.153], [.486,.857,.137,.107], [.53,.854,0,0],
    ] : [
      [-1,1.11,0,0], [-.971,1.1,.187,.178], [-.922,1.085,.282,.299], [-.84,1.071,.348,.362],
      [-.738,1.064,.394,.387], [-.635,1.049,.411,.39], [-.53,1.043,.394,.373], [-.414,1.038,.39,.357],
      [-.263,1.007,.416,.386], [-.083,.98,.44,.402], [.11,.973,.461,.402], [.276,.976,.469,.38],
      [.42,1.007,.458,.35], [.55,1.035,.436,.33], [.68,1.024,.388,.303], [.766,1.015,.316,.257],
      [.833,.981,.18,.176], [.865,.98,0,0],
    ];
    sweep(null, profile.map(([x,y,a,b]) => [x,y,0,a,b]), deer ? 16 : 22, X);
    if (!deer && !calf) {
      oval(0xc4937d, -.46,.592,0, .246,.16,.181, 12);
      for (const x of [-.54,-.38]) for (const s of [-1,1])
        sweep(0xad7562, [[x,.481,.072*s,.029], [x-.008,.397,.077*s,.021], [x-.012,.383,.078*s,.009]], 6);
    }
  }, { strip, x: 0, y: 0, z: 0 });
}

function neck({ deer, stag, coat }) {
  return model(sweep => {
    const top = stag ? 0x583625 : coat;
    sweep((p, i) => p.y > -.05 ? top : deer && i > 3 ? 0xb69572 : stag ? 0x38221a : coat, deer ? [
      [-.126,-.018,0,.129,.114], [-.053,-.02,0,.178,.134], [.022,-.025,0,.186,.142], [.115,-.03,0,.168,.132],
      [.238,-.018,0,.138,.108], [.354,-.005,0,.113,.09], [.485,0,0,.09,.078], [.565,0,0,.084,.074],
    ] : [
      [-.185,-.04,0,.26,.23], [-.08,-.041,0,.332,.286], [0,-.044,0,.322,.271], [.105,-.048,0,.296,.243],
      [.207,-.05,0,.27,.227], [.33,-.042,0,.219,.189], [.45,-.02,0,.186,.157], [.60,0,0,.15,.13],
    ], 16, X, true);
    if (!deer) sweep(coat, [[.055,-.29,0,.122,.082], [.17,-.286,0,.093,.062], [.29,-.242,0,.072,.036], [.46,-.135,0,.036,.027]], 8, X);
  });
}

function antler(sweep, s) {
  const branch = rows => sweep((p, i) => i === rows.length - 1 ? 0xe0ccaa : 0x856341,
    rows.map(([x,y,z,r]) => [x,y,z*s,r]), 6);
  branch([[.028,.084,.052,.027], [.015,.158,.085,.023], [-.049,.241,.15,.02], [-.138,.32,.213,.017],
    [-.186,.415,.253,.014], [-.167,.506,.278,.01], [-.129,.577,.286,.002]]);
  branch([[.004,.166,.096,.018], [.094,.208,.124,.012], [.155,.277,.135,.002]]);
  branch([[-.082,.27,.17,.015], [-.039,.354,.187,.012], [.026,.42,.202,.002]]);
  branch([[-.174,.396,.242,.014], [-.255,.461,.26,.009], [-.287,.529,.25,.002]]);
  branch([[-.174,.474,.268,.01], [-.192,.535,.311,.008], [-.174,.58,.35,.002]]);
}

function face({ deer, stag, calf, strip, coat }) {
  const blaze = strip === 2 ? coat : ivory;
  return model((sweep, oval) => {
    const muzzle = deer ? .34 : .462, tip = deer ? .043 : .086;
    sweep(({ y, z }, i) => {
      if (deer) return y < -.057 ? 0xcda880 : Math.abs(z) < .053 && i > 4 ? 0x75462c : coat;
      return i < 4 && Math.abs(z) > .083 ? coat : i > 6 ? 0xd7bca2 : blaze;
    }, deer ? [
      [-.092,0,0,.052,.061], [-.045,.013,0,.105,.093], [.018,.014,0,.122,.105],
      [.085,.018,0,.106,.091], [.139,.012,0,.085,.075], [.198,0,0,.062,.054],
      [.275,-.009,0,.053,.048], [.334,-.014,0,.038,.045],
    ] : [
      [-.123,0,0,.099,.098], [-.057,.011,0,.156,.155], [.018,.013,0,.195,.181],
      [.093,.006,0,.183,.182], [.172,.006,0,.15,.15], [.238,.005,0,.127,.123],
      [.303,-.005,0,.103,.101], [.383,-.022,0,.095,.102], [.461,-.039,0,.085,.113],
    ], 16, X, true);
    // Wet nose, lower lip and one cheek on each side.
    const nose = deer || strip === 2 ? dark : 0xa26257;
    oval(nose, muzzle, deer ? -.011 : -.031, 0, tip*.84, tip, tip*1.38, 12);
    oval(0x39211b, muzzle-.02, deer ? -.055 : -.11, 0, tip, tip*.18, tip*1.1);
    for (const s of [-1,1]) {
      const [x,y,z,r] = deer ? [.117,.047,.085*s,.018] : [.154,.068,.15*s,.023];
      oval(deer ? 0xbd956d : blaze, x-.007, y+.006, z*.969, r*1.98,r*1.34,r*.78);
      oval(0x412c22, x,y,z*1.025, r*1.58,r*1.17,r*.74);
      oval(0x110e0d, x+.003,y,z*1.09, r*1.18,r*.88,r*.61);
      oval(0xece5d8, x+.009,y+.005,z*1.09+s*r*.54, .004,.004,.003, 6);
      oval(0x211715, muzzle+tip*.48, deer ? -.004 : -.014, s*tip*.99, tip*.22,tip*.285,tip*.19);
      if (stag) antler(sweep, s);
      else if (!deer && !calf) sweep((p, i) => i < 2 ? 0xb69b77 : 0xd8c19a,
        [[.006,.128,.1*s,.053], [.003,.187,.172*s,.042], [.026,.205,.226*s,.029],
          [.074,.217,.264*s,.016], [.122,.249,.28*s,.001]]);
    }
  });
}

function jaw({ deer, coat }) {
  return model(sweep => sweep(({x}) => x > .27 ? 0xc4a387 : deer ? 0xd0b08b : coat, deer ? [
    [-.019,-.036,0,.058,.068], [.065,-.047,0,.072,.085], [.141,-.064,0,.049,.061],
    [.256,-.076,0,.024,.044], [.311,-.072,0,.022,.038], [.344,-.065,0,.009,.022],
  ] : [
    [-.04,-.028,0,.104,.124], [.065,-.086,0,.109,.147], [.149,-.109,0,.08,.134], [.23,-.111,0,.055,.086],
    [.337,-.113,0,.042,.076], [.428,-.129,0,.038,.093], [.47,-.124,0,.026,.076], [.49,-.119,0,.006,.034],
  ], 12, X));
}

function ear({ deer, coat }, s) {
  return model(sweep => {
    const rim = deer ? [[0,0,0,.021], [-.032,.042,.062*s,.045], [-.072,.081,.124*s,.048], [-.09,.116,.156*s,.032], [-.098,.138,.18*s,.002]] :
      [[0,0,0,.028], [-.038,.008,.072*s,.046], [-.052,.008,.138*s,.061], [-.05,.006,.2*s,.039], [-.023,.018,.239*s,.003]];
    sweep(({x}, i) => x > rim[i][0] + .009 && i > 0 && i < 4 ? 0xb37c66 : coat, rim.map(([x,y,z,r]) => [x,y,z,r,.57*r]));
    if (!deer) sweep(0xe2a225, [[-.029,-.021,.151*s,.006,.02], [-.029,-.077,.151*s,.006,.024]], 6, DOWN);
  });
}

function tail({ deer, coat }) {
  return model(sweep => {
    if (deer) sweep(p => p.x < -.082 ? ivory : coat, [[0,0,0,.035], [-.083,-.052,0,.053], [-.127,-.122,0,.037], [-.138,-.18,0,.004]]);
    else {
      sweep(coat, [[0,0,0,.052], [-.092,-.142,0,.036], [-.117,-.37,0,.027], [-.106,-.63,.023,.02], [-.08,-.78,.036,.017]]);
      sweep(dark, [[-.084,-.735,.032,.018], [-.076,-.835,.046,.054], [-.069,-.93,.041,.045], [-.032,-1.06,.02,.004]]);
    }
  });
}

// Upper and lower legs are modelled downwards, one unit long. The walk
// solver scales only that axis between the hip, knee/hock and fetlock.
function legs({ deer, strip, coat }) {
  const shank = model(sweep => {
    const r = deer ? .036 : .062;
    sweep((p,i) => deer ? (i > 3 ? 0x68412a : coat) : strip === 2 ? coat : ivory,
      [[0,.09,0,r*.68], [0,0,0,r*1.04], [0,-.17,0,r*.81], [0,-.62,0,r*.64], [0,-.87,0,r*.79], [0,-.98,0,r*.98], [0,-1.06,0,r*.72]], 8, DOWN);
  });
  const foot = model(sweep => {
    const r = deer ? .55 : 1, h = deer ? .088 : .126;
    sweep(deer ? 0x65402d : strip === 2 ? coat : ivory,
      [[0,.018,0,.048*r], [.018*r,-h*.36,0,.057*r], [.047*r,-h*.72,0,.052*r]], 8, DOWN);
    for (const s of [-1,1]) sweep(0x362b25,
      [[.028*r,-h*.45,s*.026*r,.044*r,.027*r], [.051*r,-h*.68,s*.032*r,.07*r,.034*r],
        [.067*r,-h,s*.035*r,.082*r,.032*r]], 8, DOWN);
  });
  const limbs = [];
  for (const front of [false,true]) for (const s of [-1,1]) {
    const x = deer ? (front ? .344 : -.422) : (front ? .55 : -.655);
    const y = deer ? .856 : 1.055, z = (deer ? .121 : .233) * s;
    const length = (deer ? .43 : .615) - (front ? .025 : 0);
    const thigh = model(sweep => {
      const r = deer ? .58 : 1;
      const shape = front ? [
        [-.022,.29,.008], [-.022,.212,.093], [-.024,.118,.132], [0,-.12,.161], [-.03,-.35,.143],
        [-.054,-.52,.109], [-.018,-.72,.078], [0,-.929,.061], [0,-1,.067], [0,-1.048,.042],
      ] : [
        [-.023,.38,.008], [-.023,.31,.11], [-.02,.216,.167], [-.002,-.027,.205], [.038,-.24,.19],
        [.112,-.49,.142], [.088,-.678,.096], [.028,-.846,.064], [0,-.982,.076], [0,-1.058,.046],
      ];
      // Tuck the upper rings into the haunch so the joint stays covered at full stride.
      sweep(null, shape.map(([u, v, size]) => [u*r, v, -z * Math.max(v + .08, 0), size*r, size*r*.84]), 10, DOWN);
    }, { strip, x, y, z, length });
    limbs.push({ front, s, x, y, z, length, thigh, shank, foot });
  }
  return limbs;
}

export function animal(strip, calf = false) {
  const kind = { strip, coat: coats[strip], deer: strip >= 3, stag: strip === 3, calf };
  return {
    deer: kind.deer, limbs: legs(kind),
    parts: { body: torso(kind), neck: neck(kind), head: face(kind), jaw: jaw(kind), left: ear(kind, -1), right: ear(kind, 1), tail: tail(kind) },
  };
}

// Canopy, suspension lines and a pilot, circling in thermals above the valley.
export function paraglider(color) {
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
