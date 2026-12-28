// Plan cuts once per recording, so a seek lands on the same shot as playback.
// Distances surround the actual car, even when it leaves the course.
const SHOTS = {
  rear: [2.78, 8, 2.2], front: [-0.52, 9.5, 1.1], side: [1.95, 10, 2.5],
  slide: [-2.27, 9, 3.8], crash: [1.12, 10, 5.2], jump: [-1.76, 11, 1.3],
};
const cycle = ['rear', 'front', 'side'];
export function planShots(replay) {
  let shot, hold = 0, normal = 0;
  for (let i = 0; i < replay.count; i++) {
    const frame = replay.at(i), c = frame.cars[0], t = frame.time;
    const event = c.impact > 0.18 || c.tumbling ? 'crash'
      : c.wheels.every(w => w.air) ? 'jump'
      : Math.abs(c.latAccel) > 6 || (c.slip > 0.35 && Math.abs(c.speed) > 8) ? 'slide' : null;
    const reset = !shot || c.resets !== shot.resets;
    const special = event && event !== shot?.name &&
      (event === 'crash' || t >= hold || (event === 'jump' && shot?.name !== 'crash'));
    if (reset || special || (t >= hold && !event)) {
      const name = event || cycle[normal++ % cycle.length];
      shot = { name, time: t, resets: c.resets, yaw: Math.hypot(c.vx, c.vz) > 3 ? Math.atan2(-c.vz, c.vx) : c.pose.yaw };
      hold = t + (event ? 1.65 : 3.4);
    }
    frame.shot = shot;
  }
}

const limit = (x, min, max) => Math.min(max, Math.max(min, x));
export function orbitControls(surface, orbit) {
  const points = new Map();
  const gap = () => {
    const [a, b] = points.values();
    return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
  };
  const zoom = scale => { orbit.radius = limit(orbit.radius * scale, 2.55, 60); };
  surface.onpointerdown = e => {
    if (points.size === 2 || e.button !== 0) return;
    surface.setPointerCapture(e.pointerId); points.set(e.pointerId, e);
  };
  surface.onpointermove = e => {
    const last = points.get(e.pointerId);
    if (!last) return;
    const before = points.size === 2 ? gap() : 0;
    points.set(e.pointerId, e);
    if (points.size === 2) {
      if (before > 2 && gap() > 2) zoom(before / gap());
    } else {
      const scale = 4 / Math.max(240, surface.clientHeight);
      orbit.angle -= (e.clientX - last.clientX) * scale;
      orbit.pitch = limit(orbit.pitch + (e.clientY - last.clientY) * scale, -1.55, 1.55);
    }
  };
  surface.onpointerup = surface.onpointercancel = surface.onlostpointercapture = e => points.delete(e.pointerId);
  surface.addEventListener('wheel', e => {
    e.preventDefault();
    zoom(Math.exp(limit(e.deltaY * (e.deltaMode ? 0.04 : 0.001), -0.5, 0.5)));
  }, { passive: false });
}

// Test sight lines against the same walls, trees and terrain as the car.
// Samples are closer together than the padded diameter of even a thin post.
function blocked(game, aim, eye, sample) {
  const n = Math.ceil(eye.distanceTo(aim) / 0.45), solids = game.solids;
  for (let i = 1; i <= n; i++) {
    sample.lerpVectors(aim, eye, i / n);
    const { x, y, z } = sample;
    if (game.course.ground(x, z) > y - 0.15) return true;
    const cell = solids?.near(x, z);
    if (!cell) continue;
    const L = solids.list;
    for (const id of cell) {
      if (solids.removed.has(id)) continue;
      const k = id * 5, ax = x - L[k], az = z - L[k + 1], dx = L[k + 2] - L[k], dz = L[k + 3] - L[k + 1];
      const t = limit((ax * dx + az * dz) / (dx * dx + dz * dz || 1), 0, 1);
      const b = solids.bounds[id];
      if (b && (y < b.base + b.rise * t || y > b.top + b.rise * t)) continue;
      if ((ax - t * dx) ** 2 + (az - t * dz) ** 2 < (L[k + 4] + 0.31) ** 2) return true;
    }
  }
  return false;
}

export function replayCamera(rig, root, game) {
  const c = rig.camera, aim = rig._aim.set(0, 0.61, 0).applyQuaternion(root.quaternion).add(root.position);
  const p = c.position, shot = game.shot, free = rig.view === 'free';
  if (free) {
    const { radius, pitch, angle } = game.orbit;
    // Keep the orbit outside the body when dragging below road level.
    // In a jump the same gesture can look up at the underside.
    const floor = game.course.surface(aim.x, aim.z, game.player.s, rig._u).y;
    const elevation = Math.max(radius * Math.sin(pitch), Math.min(0, floor + 0.16 - aim.y));
    const r = Math.sqrt(Math.max(0, radius * radius - elevation * elevation));
    p.set(r * Math.cos(angle), elevation, -r * Math.sin(angle)).add(aim);
    rig.clear(p, game.player.s, 0.16);
    c.fov = rig.lens(48);
  } else {
    const [offset, radius, height] = SHOTS[shot.name];
    if (rig.first || rig.shot !== shot) {
      rig.shot = shot; rig.alternate = 0; rig.pipeline?.cut();
    }
    const yaw = shot.name === 'crash' ? shot.yaw : game.player.pose.yaw;
    const angle = yaw + offset + Math.min(4, game.clock - shot.time) * 0.14;
    // Keep an alternate angle until it too is obstructed, avoiding cut chatter.
    for (let i = 0; i <= 4; i++) {
      const alt = (rig.alternate + i) % 4, a = angle + alt * Math.PI / 2;
      if (i === 4) p.set(0.01, radius, 0).add(aim);
      else p.set(radius * Math.cos(a), height + (alt ? 2 : 0), -radius * Math.sin(a)).add(aim);
      rig.clear(p, game.player.s, 0.6);
      if (i < 4 && blocked(game, aim, p, rig._b)) continue;
      if (rig.alternate !== alt || rig.overhead !== (i === 4)) rig.pipeline?.cut();
      rig.alternate = alt; rig.overhead = i === 4;
      break;
    }
    // Fit a sphere around the body in the narrower dimension, including rollovers.
    const d = p.distanceTo(aim);
    c.fov = 360 / Math.PI * Math.atan(3.55 / (Math.sqrt(d * d - 6.25) * Math.min(1, c.aspect)));
  }
  c.near = 0.08; c.lookAt(aim);
  // Leave the bottom of short screens clear for the timeline.
  c.rotateX(-Math.atan(Math.tan(c.fov * Math.PI / 360) * Math.min(0.34, 112 / (rig.pipeline?.viewportHeight || innerHeight))));
}
