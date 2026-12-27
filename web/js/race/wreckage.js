// Roadside objects stay in the scenery batches, including both levels of detail.
// Keep the original vertices of struck objects so replay can run in either direction.
import * as THREE from 'three';

const STEP = 1 / 40, v = new THREE.Vector3(), axis = new THREE.Vector3(), rot = new THREE.Quaternion();
function notify(buffer, start, count) {
  // An invisible batch may wait a long time for the next upload.
  if (!buffer.updateRanges.some(r => r.start === start && r.count === count)) buffer.addUpdateRange(start, count);
  buffer.needsUpdate = true;
}

function trajectory(course, event) {
  const { prop, spin } = event, { first, count, positions } = prop.ranges[0], path = [], surface = {};
  let bottom = Infinity, top = -Infinity;
  for (let i = first; i < first + count; i++) {
    const y = positions.array[5 * i + 1]; bottom = Math.min(bottom, y); top = Math.max(top, y);
  }
  const cy = (bottom + top) / 2, h = (top - bottom) / 2, r = prop.kind === 'hay' ? 0.62 : 0.07;
  let { vx, vy, vz } = event, { x, z } = prop, y = cy, angle = 0, rate = Math.abs(spin);
  for (let i = 0; i <= 160; i++) {
    path.push({ x, y, z, angle });
    x += vx * STEP; z += vz * STEP; vy -= 9.81 * STEP; y += vy * STEP; angle += rate * STEP;
    const floor = course.surface(x, z, undefined, surface).y;
    const support = h * Math.abs(Math.cos(angle)) + r * Math.abs(Math.sin(angle));
    if (y < floor + support && vy < 0) {
      y = floor + support; vy *= -0.31; vx *= 0.72; vz *= 0.72; rate *= 0.72;
    }
    if (i > 120) {
      // Damp the last rocking motion into a flat resting pose.
      angle += (Math.PI * (Math.floor(angle / Math.PI) + 0.5) - angle) * 0.24;
      y += (floor + r - y) * 0.24;
    }
  }
  return { path, cy };
}

export class Wreckage {
  constructor(course, rails) {
    this.course = course; this.rails = rails; this.changed = new Set(); this.air = [];
  }

  edit(object, change) {
    for (const range of object.ranges) {
      const { positions: p, normals: n, first, count } = range;
      if (!range.original) {
        range.original = p.array.slice(first * 5, (first + count) * 5);
        range.directions = n.array.slice(first * 4, (first + count) * 4);
      }
      this.changed.add(range);
      change(range);
      notify(p, first * 5, count * 5); notify(n, first * 4, count * 4);
    }
  }

  dent({ x, z, nx, nz, force }) {
    for (const rail of this.rails) if ((x - rail.x) ** 2 + (z - rail.z) ** 2 < 21) {
      this.edit(rail, ({ first, count, positions: { array: p }, original: a }) => {
        for (let j = 0; j < count * 5; j += 5) {
          const i = first * 5 + j, d = (a[j] - x) ** 2 + (a[j + 2] - z) ** 2;
          const bend = 0.28 * force * Math.max(0, 1 - d / 5) ** 2;
          if (bend <= Math.hypot(p[i] - a[j], p[i + 2] - a[j + 2])) continue;
          p[i] = a[j] - nx * bend; p[i + 1] = a[j + 1] - bend * 0.23; p[i + 2] = a[j + 2] - nz * bend;
        }
      });
    }
  }

  move(event, time) {
    const { prop, vx, vz, spin } = event, { path, cy } = event.track ||= trajectory(this.course, event);
    const f = Math.min(path.length - 1, (time - event.t) / STEP), a = path[Math.floor(f)], b = path[Math.ceil(f)];
    const mix = k => a[k] + (b[k] - a[k]) * (f % 1);
    const x = mix('x'), y = mix('y'), z = mix('z');
    rot.setFromAxisAngle(axis.set(vz, 0, -vx).normalize(), mix('angle'));
    rot.premultiply(new THREE.Quaternion().setFromAxisAngle(axis.set(0, 1, 0), mix('angle') * Math.sign(spin) * 0.23));
    this.edit(prop, ({ first, count, positions: p, normals: n, original, directions, sphere }) => {
      for (let j = 0; j < count; j++) {
        const k = first + j;
        v.fromArray(original, j * 5).sub(axis.set(prop.x, cy, prop.z)).applyQuaternion(rot).add(axis.set(x, y, z)).toArray(p.array, k * 5);
        v.fromArray(directions, j * 4).applyQuaternion(rot).toArray(n.array, k * 4);
      }
      sphere.radius = Math.max(sphere.radius, sphere.center.distanceTo(v.set(x, y, z)) + 3);
    });
    return f < path.length - 1;
  }

  update({ solids, clock, round }) {
    if (this.round !== round || clock < this.time) {
      for (const { first, count, positions: p, normals: n, original, directions } of this.changed) {
        p.array.set(original, first * 5); n.array.set(directions, first * 4);
        notify(p, first * 5, count * 5); notify(n, first * 4, count * 4);
      }
      this.changed.clear(); this.air.length = this.dented = this.thrown = 0; this.round = round;
    }
    this.time = clock;
    while (solids.dents[this.dented]?.t <= clock) this.dent(solids.dents[this.dented++]);
    while (solids.flights[this.thrown]?.t <= clock) this.air.push(solids.flights[this.thrown++]);
    for (let i = this.air.length - 1; i >= 0; i--) if (!this.move(this.air[i], clock)) this.air.splice(i, 1);
  }
}
