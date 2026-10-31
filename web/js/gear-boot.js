// Flex the donor's leather gaiter between its fixed console hem and moving neck.
import * as THREE from 'three';

export function initGearBoot(root, shifter, settings) {
  if (!settings || !shifter) return null;
  const span = settings.top - settings.base;
  const anchor = new THREE.Vector3(...settings.anchor);
  const rest = anchor.clone().applyQuaternion(shifter.quaternion).add(shifter.position);
  const delta = new THREE.Vector3(), last = new THREE.Vector3(Infinity, Infinity, Infinity);
  const pieces = [];
  root.traverse(mesh => {
    if (!mesh.isMesh || !mesh.name.startsWith('gear_boot_')) return;
    const geometry = mesh.geometry, p = geometry.attributes.position, n = geometry.attributes.normal;
    const weight = new Float32Array(p.count), slope = new Float32Array(p.count);
    for (let i = 0; i < p.count; i++) {
      const t = THREE.MathUtils.clamp((p.getY(i) - settings.base) / span, 0, 1);
      weight[i] = t*t*(3-2*t);
      slope[i] = 6*t*(1-t)/span;
    }
    pieces.push({p,n,restP:p.array.slice(),restN:n.array.slice(),weight,slope});
    // Conservative bounds include every gear position without rescanning each frame.
    geometry.boundingBox.expandByScalar(.05);
    geometry.boundingSphere.radius += .05;
  });
  return () => {
    delta.copy(anchor).applyQuaternion(shifter.quaternion).add(shifter.position).sub(rest);
    if (delta.distanceToSquared(last) < 1e-12) return;
    last.copy(delta);
    for (const {p,n,restP,restN,weight,slope} of pieces) {
      for (let i = 0; i < p.count; i++) {
        const j = i*3, w = weight[i], d = slope[i];
        p.setXYZ(i,restP[j]+w*delta.x,restP[j+1]+w*delta.y,restP[j+2]+w*delta.z);
        // Inverse transpose of the height-dependent displacement Jacobian.
        const nx=restN[j], nz=restN[j+2];
        const ny=restN[j+1]-d*(nx*delta.x+restN[j+1]*delta.y+nz*delta.z)/(1+d*delta.y);
        const length=Math.hypot(nx,ny,nz);
        n.setXYZ(i,nx/length,ny/length,nz/length);
      }
      p.needsUpdate=true; n.needsUpdate=true;
    }
  };
}
