// Four sewn panels between the console and a close-fitting sleeve on the steel lever.
import * as THREE from 'three';

const { sin, cos, PI } = Math;
const COLUMNS = 32, SUBDIV = 3, RING = COLUMNS * SUBDIV;
// Distance out from the sleeve (fraction of the opening), rise above the hem (mm).
// Leave extra hide in two folds so one side can open as the opposite side bunches.
const PROFILE = [
  [1, 0], [.948, 3.9], [.84, 6], [.73, 7], [.62, 7], [.56, 6], [.5, 4],
  [.45, 6], [.418, 12], [.399, 18], [.34, 20], [.26, 19], [.2, 16],
  [.13, 19], [.07, 26], [.02, 33], [0, 40], [0, 47],
];
const NECK = PROFILE.length - 2;
const vector = () => new THREE.Vector3();

function pattern(center, base, top) {
  const rest = [];
  for (let j = 0; j < PROFILE.length + 5; j++) {
    const [r, rise] = PROFILE[j] || [0, 0];
    const y = j < PROFILE.length ? base + rise * .001 : THREE.MathUtils.lerp(base + .047, top + .002, (j - NECK - 1) / 5);
    for (let i = 0; i < COLUMNS; i++) {
      const a = i * 2 * PI / COLUMNS, c = cos(a), s = sin(a);
      // Rounded rectangular retainer, circular neck. Bias the creases
      // diagonally and gather the corners where the panels are sewn.
      const k = (c ** 4 + s ** 4) ** -.25;
      const t = THREE.MathUtils.clamp((j - 1) / (NECK - 1), 0, 1);
      const envelope = sin(PI * t) ** 1.4;
      const gather = r * (1 + envelope * (.13 * sin(5*a + 4*t) + .08 * sin(3*a - j*.3)));
      const seam = i % 8 === 4 ? .0021 : 0;
      const ridge = .005 * cos(4*a + 1.4) + .0044 * sin(7*a + j*.55) + .0021 * sin(11*a + j*.31);
      const wrinkle = .005 * sin(2*a - .4) + .005 * cos(3*a - j*.42) + .0028 * cos(6*a + j*.31);
      const fold = THREE.MathUtils.lerp(ridge, wrinkle, THREE.MathUtils.smoothstep(t, .14, .52)) - seam;
      const radius = .0086 + .00025 * cos(4*a);
      rest.push(new THREE.Vector3(
        center.x + radius*c + gather * (.138 - center.x + (.086*k - radius)*c),
        Math.max(y + Math.min(1, envelope * 1.7) * fold * (.55 + .45 * THREE.MathUtils.smoothstep(Math.abs(j-7), 0, 3)), j > 1 ? base + .0038 : base),
        center.z + radius*s + gather * (-.008 - center.z + (.054*k - radius)*s)));
    }
  }
  return rest;
}

// A small position-based cloth solver. The rest lengths include the sewn-in folds.
// Two-edge links resist bending, particularly along the four thicker seams.
function leather(rest, base) {
  const points = rest.map(p => p.clone()), previous = rest.map(p => p.clone());
  const first = 3 * COLUMNS, end = NECK * COLUMNS;
  const free = i => i >= first && i < end;
  const links = [];
  function link(a, b, stiffness) {
    const wa = +free(a), wb = +free(b);
    if (!wa && !wb) return;
    const k = stiffness / (wa + wb);
    links.push({ a: points[a], b: points[b], length: rest[a].distanceTo(rest[b]), wa: k*wa, wb: k*wb });
  }
  for (let j = 1; j <= NECK; j++) for (let i = 0; i < COLUMNS; i++) {
    const a = j * COLUMNS + i, b = j * COLUMNS + (i + 1) % COLUMNS;
    link(a, b, .85);
    link(a, a + COLUMNS, .91);
    link(a, b + COLUMNS, .45);
    link(b, a + COLUMNS, .45);
    link(a, j * COLUMNS + (i + 2) % COLUMNS, .21);
    link(a, a + 2 * COLUMNS, i % 8 === 4 ? .62 : .28);
  }
  const d = vector(), target = vector(), axis = vector(), origin = vector();
  function step(transform, center) {
    origin.copy(center).applyMatrix4(transform);
    axis.set(0, 1, 0).transformDirection(transform);
    for (let i = first; i < points.length; i++) {
      const p = points[i];
      target.copy(rest[i]).applyMatrix4(transform);
      if (i >= end) { p.copy(target); continue; }
      // Damped inertia and shape memory of the tanned leather.
      const w = THREE.MathUtils.smoothstep(Math.floor(i / COLUMNS), 2, NECK);
      target.lerp(rest[i], 1 - w);
      d.subVectors(p, previous[i]);
      previous[i].copy(p);
      p.addScaledVector(d, .61).lerp(target, .12);
      p.y -= .00015;
    }
    for (let pass = 0; pass < 4; pass++) {
      for (const l of links) {
        d.subVectors(l.b, l.a);
        const error = 1 - l.length / Math.max(1e-8, d.length());
        l.a.addScaledVector(d, l.wa * error);
        l.b.addScaledVector(d, -l.wb * error);
      }
      for (let i = first; i < end; i++) {
        const p = points[i];
        d.subVectors(p, origin);
        d.addScaledVector(axis, -axis.dot(d));
        const radius = d.length();
        if (radius > 0 && radius < .0084) p.addScaledVector(d, .0084 / radius - 1);
        p.y = Math.max(base + .0036, p.y);
      }
    }
  }
  return { points, step };
}

// Periodic Catmull-Rom around the lever, clamped from the hem to the knob.
// Precompute stencils once and reuse the interpolated rings for the stitching.
function smooth(points) {
  const rows = points.length / COLUMNS;
  const pass = (count, wrap) => Array.from({ length: wrap ? count * SUBDIV : (count - 1) * SUBDIV + 1 }, (_, i) => {
    const t = i % SUBDIV / SUBDIV, u = 1 - t, j = Math.floor(i / SUBDIV);
    const at = k => wrap ? (k + count) % count : THREE.MathUtils.clamp(k, 0, count - 1);
    return { a: at(j-1), b: at(j), c: at(j+1), d: at(j+2),
      wa: -.5*t*u*u, wb: 1 - t*t*(2.5 - 1.5*t), wc: 1 - u*u*(2.5 - 1.5*u), wd: -.5*u*t*t };
  });
  const col = pass(COLUMNS, true), row = pass(rows, false);
  const mid = Array.from({length: rows*RING}, vector), surface = Array.from({length: row.length*RING}, vector);
  function sample(out, src, index, stride, w) {
    out.copy(src[index + stride*w.a]).multiplyScalar(w.wa)
      .addScaledVector(src[index + stride*w.b], w.wb).addScaledVector(src[index + stride*w.c], w.wc)
      .addScaledVector(src[index + stride*w.d], w.wd);
  }
  return () => {
    for (let j = 0; j < rows; j++) for (let i = 0; i < RING; i++)
      sample(mid[j*RING+i], points, j*COLUMNS, 1, col[i]);
    for (let j = 0; j < row.length; j++) for (let i = 0; i < RING; i++)
      sample(surface[j*RING+i], mid, i, RING, row[j]);
    return surface;
  };
}

// Replace the three baked pieces in place so trim colours and visibility
// still follow the cabin. Only positions and normals change during a shift.
function piece(mesh, vertices, faces, ao, uv) {
  const g = new THREE.BufferGeometry();
  const attr = () => new THREE.BufferAttribute(new Float32Array(vertices*3), 3).setUsage(THREE.DynamicDrawUsage);
  const position = attr(), normal = attr();
  g.setAttribute('position', position); g.setAttribute('normal', normal);
  if (uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('ao', new THREE.Float32BufferAttribute(ao, 1));
  g.setIndex(faces);
  mesh.geometry.dispose(); mesh.geometry = g;
  return {
    set(i, p, n) { p.toArray(position.array, 3*i); n.toArray(normal.array, 3*i); },
    update() {
      position.needsUpdate = normal.needsUpdate = true;
      if (!g.boundingBox) {
        g.computeBoundingBox(); g.boundingBox.expandByScalar(.05);
        g.computeBoundingSphere(); g.boundingSphere.radius += .05;
      }
    },
  };
}

function tailor(meshes, surface, base) {
  const rows = surface.length / RING, width = RING / 4;
  const normals = surface.map(vector);
  const along = vector(), across = vector(), p = vector(), n = vector();
  const at = (j, i) => j*RING + (i + RING) % RING;
  const faces = [], uv = [], ao = [], indices = [];
  // Cut the UVs at each seam. Measure grain in metres on the unstrained
  // material, including the returns of the folds, to keep it from swimming.
  for (let side = 0; side < 4; side++) {
    const start = side*width + width/2;
    const length = new Float32Array(width+1);
    for (let j = 0; j < rows; j++) {
      const first = indices.length;
      let u = 0;
      for (let i = 0; i <= width; i++) {
        const k = at(j, start+i), v = indices.length;
        if (j) length[i] += surface[k].distanceTo(surface[k-RING]);
        if (i) u += surface[k].distanceTo(surface[at(j, start+i-1)]);
        uv.push(u, length[i]);
        indices.push(k);
        const h = surface[k].y - base;
        ao.push((.39 + .61*THREE.MathUtils.smoothstep(h, .002, .011)) * (i && i < width ? 1 : .72));
        if (i < width && j < rows-1) {
          const b = v + width+1;
          faces.push(v,b,v+1, v+1,b,b+1);
        }
      }
      for (let i = first; i < indices.length; i++) uv[i*2] -= .5*u;
    }
  }
  const leather = piece(meshes.leather, indices.length, faces, ao, uv);
  const trim = [], stitches = [];
  // Store centre lines in material coordinates. The rolled edge and thread
  // then move with the very same samples as the skin, even in reverse.
  for (const j of [0, rows-1]) {
    const path = [];
    for (let i = 0; i <= RING; i++) path.push(at(j,i));
    trim.push({ path, radius: j ? .00085 : .00145, hem: true });
  }
  for (let side = 0; side < 4; side++) {
    const path = [];
    let length = 0, next = .007;
    for (let j = 0; j < rows; j++) {
      const k = at(j, side*width + width/2);
      path.push(k);
      if (!j) continue;
      const span = surface[k].distanceTo(surface[k-RING]);
      while (next < length + span) {
        stitches.push({ k, t: (next - length)/span });
        next += .0032;
      }
      length += span;
    }
    trim.push({ path, radius: .00054, hem: false });
  }
  const sides = 8, circle = Array.from({length: sides}, (_,i) => [cos(2*PI*i/sides), sin(2*PI*i/sides)]);
  function tubes(mesh, paths) {
    const faces = [];
    let count = 0;
    for (const path of paths) {
      for (let j = 1; j < path; j++) for (let i = 0; i < sides; i++) {
        const a = count+(j-1)*sides+i, b = count+(j-1)*sides+(i+1)%sides;
        faces.push(a,b,a+sides, b,b+sides,a+sides);
      }
      count += path*sides;
    }
    return piece(mesh, count, faces, new Float32Array(count).fill(.8));
  }
  const piping = tubes(meshes.piping, trim.map(t => t.path.length));
  const thread = tubes(meshes.thread, stitches.map(() => 2));
  const tangent = vector(), bitangent = vector(), axis = vector(), center = vector();
  function section(mesh, v, radius) {
    for (const [x,y] of circle) {
      n.copy(axis).multiplyScalar(x).addScaledVector(bitangent,y);
      p.copy(center).addScaledVector(n, radius);
      mesh.set(v++, p, n);
    }
    return v;
  }
  return () => {
    for (let j = 0; j < rows; j++) for (let i = 0; i < RING; i++) {
      across.subVectors(surface[at(j,i+1)], surface[at(j,i-1)]);
      along.subVectors(surface[at(Math.min(j+1,rows-1),i)], surface[at(Math.max(j-1,0),i)]);
      normals[at(j,i)].crossVectors(along,across).normalize();
    }
    for (let i = 0; i < indices.length; i++) leather.set(i, surface[indices[i]], normals[indices[i]]);
    let v = 0;
    for (const {path, radius, hem} of trim) {
      for (let j = 0; j < path.length; j++) {
        const k = path[j];
        const a = j ? j-1 : hem ? path.length-2 : 0;
        const b = j+1 < path.length ? j+1 : hem ? 1 : j;
        tangent.subVectors(surface[path[b]], surface[path[a]]).normalize();
        axis.copy(normals[k]);
        bitangent.crossVectors(tangent, axis).normalize();
        center.copy(surface[k]).addScaledVector(axis, hem ? 0 : .00023);
        v = section(piping, v, radius);
      }
    }
    v = 0;
    for (const {k,t} of stitches) {
      tangent.subVectors(surface[k], surface[k-RING]).normalize();
      axis.lerpVectors(normals[k-RING], normals[k], t).normalize();
      bitangent.crossVectors(tangent, axis).normalize();
      center.lerpVectors(surface[k-RING], surface[k], t).addScaledVector(axis,.00032)
        .addScaledVector(bitangent,.00115).addScaledVector(tangent,-.00117);
      v = section(thread, v, .00019);
      center.addScaledVector(tangent,.00234);
      v = section(thread, v, .00019);
    }
    leather.update(); piping.update(); thread.update();
  };
}

export function initGearBoot(root, shifter, settings) {
  if (!settings || !shifter) return null;
  const meshes = {};
  root.traverse(o => {
    if (o.isMesh && o.name.startsWith('gear_boot_')) meshes[o.name.slice('gear_boot_'.length)] = o;
  });
  if (!meshes.leather || !meshes.piping || !meshes.thread) return null;
  const [x, y, z] = settings.anchor, base = settings.base - .002;
  const bottom = base - shifter.position.y - .024, top = y + .014;
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(.0065, .0065, top - bottom, 32),
    new THREE.MeshStandardMaterial({ color: 0x585350, roughness: .34, metalness: .85 }));
  shaft.name = 'GearShaft';
  shaft.position.set(x, (top+bottom)/2, z);
  shifter.add(shaft);
  shifter.updateMatrix();
  const inverse = shifter.matrix.clone().invert(), transform = new THREE.Matrix4();
  const center = new THREE.Vector3(x, y, z).applyMatrix4(shifter.matrix);
  const rest = pattern(center, base, settings.top);
  const cloth = leather(rest, base), sample = smooth(cloth.points);
  const draw = tailor(meshes, sample(), base);
  const lastQ = shifter.quaternion.clone(), lastP = shifter.position.clone();
  // Settle under gravity before the first frame. Limit catch-up on slow
  // devices and stop both simulation and GPU uploads once the boot is still.
  for (let i = 0; i < 32; i++) cloth.step(transform, center);
  sample(); draw();
  let time = 0, remaining = 0;
  return dt => {
    const moved = !lastQ.equals(shifter.quaternion) || !lastP.equals(shifter.position);
    if (moved) {
      lastQ.copy(shifter.quaternion); lastP.copy(shifter.position);
      shifter.updateMatrix();
      transform.multiplyMatrices(shifter.matrix, inverse);
      remaining = 32;
    }
    if (!remaining) return false;
    time += Math.min(dt, .05) * 90;
    const steps = Math.min(remaining, Math.max(moved ? 1 : 0, Math.floor(time)));
    if (!steps) return false;
    time = Math.max(0, time - steps);
    remaining -= steps;
    for (let i = 0; i < steps; i++) cloth.step(transform, center);
    sample(); draw();
    return true;
  };
}
