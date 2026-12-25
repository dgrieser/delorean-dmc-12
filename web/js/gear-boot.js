// The gear lever is a rigid rod: its leather sleeve follows it as one piece, and only the skirt between
// the console hem and a third of the height folds.
import * as THREE from 'three';

export function initGearBoot(root, shifter, settings) {
  if (!settings || !shifter) return null;
  const span = settings.top - settings.base;
  const restP = shifter.position.clone(), unturn = shifter.quaternion.clone().invert();
  const lastQ = new THREE.Quaternion(), lastP = new THREE.Vector3(Infinity, 0, 0);
  const pieces = [];
  root.traverse(mesh => {
    if (!mesh.isMesh || !mesh.name.startsWith('gear_boot_')) return;
    const geometry = mesh.geometry, p = geometry.attributes.position, n = geometry.attributes.normal;
    const weight = new Float32Array(p.count);
    for (let i = 0; i < p.count; i++) weight[i] = THREE.MathUtils.smoothstep(p.getY(i), settings.base + 0.004, settings.base + 0.34 * span);
    pieces.push({ p, n, p0: p.array.slice(), n0: n.array.slice(), weight });
    // Conservative bounds include every gear position without rescanning each frame.
    geometry.boundingBox.expandByScalar(.05);
    geometry.boundingSphere.radius += .05;
  });
  const q = new THREE.Quaternion(), v = new THREE.Vector3(), turned = new THREE.Vector3();
  return () => {
    if (lastQ.angleTo(shifter.quaternion) < 1e-5 && lastP.distanceToSquared(shifter.position) < 1e-12) return;
    lastQ.copy(shifter.quaternion); lastP.copy(shifter.position);
    q.copy(shifter.quaternion).multiply(unturn);
    for (const { p, n, p0, n0, weight } of pieces) {
      for (let i = 0; i < p.count; i++) {
        const j = i * 3, w = weight[i];
        v.set(p0[j], p0[j + 1], p0[j + 2]).sub(restP).applyQuaternion(q).add(shifter.position);
        p.setXYZ(i, p0[j] + w * (v.x - p0[j]), p0[j + 1] + w * (v.y - p0[j + 1]), p0[j + 2] + w * (v.z - p0[j + 2]));
        v.set(n0[j], n0[j + 1], n0[j + 2]); turned.copy(v).applyQuaternion(q); v.lerp(turned, w).normalize();
        n.setXYZ(i, v.x, v.y, v.z);
      }
      p.needsUpdate = true; n.needsUpdate = true;
    }
  };
}
