// Materials and rig settings for the separately packaged donor car.
import * as THREE from 'three';
import { enhance, thinGlass, brushedSteel } from './materials.js';

export async function loadDonorMaterials() {
  const response = await fetch('assets/donor/config.json');
  if (!response.ok) throw new Error('Could not load imported car configuration');
  const config = await response.json();
  const loader = new THREE.TextureLoader(), textures = new Map(), materials = {};
  const texture = (file, srgb, repeat = 1) => {
    const key = file + ':' + srgb + ':' + repeat;
    if (!textures.has(key)) textures.set(key, loader.loadAsync('assets/donor/' + file).then(t => {
      t.flipY = false; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8;
      t.repeat.setScalar(repeat);
      t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      return t;
    }));
    return textures.get(key);
  };
  await Promise.all(Object.entries(config.materials).map(async ([name, spec]) => {
    const m = new THREE.MeshPhysicalMaterial({ name, color: new THREE.Color().setRGB(...spec.color),
      roughness: spec.roughness ?? .5, metalness: spec.metalness ?? 0, alphaTest: spec.alphaTest ?? 0 });
    if (spec.map && !name.includes('phong4SG')) m.map = await texture(spec.map, true);
    if (spec.emissiveMap) m.emissiveMap = await texture(spec.emissiveMap, true);
    if (spec.normalMap) { m.normalMap = await texture(spec.normalMap, false); m.normalScale.set(.6, .6); }
    if (name.includes('phong4SG')) brushedSteel(m);
    if (spec.detail === 'boot_leather') {
      m.normalMap = await texture('../tex/cabin/boot_n.jpg', false, 1 / .048);
      m.roughnessMap = await texture('../tex/cabin/boot_r.jpg', false, 1 / .048);
      m.normalScale.setScalar(.88); m.roughness = .68;
      m.clearcoat = .28; m.clearcoatRoughness = .38;
    } else if (spec.detail === 'leather') {
      m.normalMap = await texture('../tex/cabin/hide_n.jpg', false, 6.25);     // 16 cm of hide a tile
      m.roughnessMap = await texture('../tex/cabin/hide_r.jpg', false, 6.25);
      m.normalScale.setScalar(.75); m.roughness = .82;
      m.clearcoat = .35; m.clearcoatRoughness = .42;
    }
    if (spec.detail === 'carpet') {
      m.map = await texture('../tex/cabin/carpet_c.jpg', true, 4);
      m.normalMap = await texture('../tex/cabin/carpet_n.jpg', false, 4);
      m.normalScale.set(.6, .6); m.sheen = .25;
      m.sheenColor.setRGB(.12, .12, .13); m.sheenRoughness = 1;
    }
    if (spec.detail === 'rubber') {
      m.normalMap = await texture('../tex/cabin/plastic_n.jpg', false, 8);
      m.normalScale.set(.35, .35);
    }
    if (spec.detail === 'cloth' || spec.detail === 'webbing') {
      const knit = spec.detail === 'cloth';
      if (knit) m.map = await texture('../tex/cabin/headliner_c.jpg', true, 5);
      m.normalMap = await texture('../tex/cabin/headliner_n.jpg', false, knit ? 5 : 16);
      m.normalScale.set(.5, .5);
    }
    if (spec.detail === 'seat_mark') {
      const canvas = document.createElement('canvas'); canvas.width = 1024; canvas.height = 192;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#e3e3dd'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.font = '600 148px Arial, sans-serif'; ctx.fillText('RECARO', 512, 99, 985);
      // Fine diagonal thread bands stay inside the embroidered letter mask.
      ctx.globalCompositeOperation = 'source-atop';
      ctx.strokeStyle = 'rgba(80,82,78,.28)'; ctx.lineWidth = 1;
      for (let x = -192; x < 1024; x += 4) {
        ctx.beginPath(); ctx.moveTo(x,192); ctx.lineTo(x+144,0); ctx.stroke();
      }
      m.map = new THREE.CanvasTexture(canvas); m.map.colorSpace = THREE.SRGBColorSpace;
      m.bumpMap = m.map; m.bumpScale = .00010;
      m.map.flipY = false; m.map.anisotropy = 8; m.alphaTest = .5;
    }
    if (name.includes('Wheel1A')) m.specularIntensity = .4;             // porous rubber hardly shines
    if (spec.kind === 'glass') {
      Object.assign(m, { roughness: .07, envMapIntensity: .7 });
      thinGlass(m, .22); enhance(m);
    }
    if (spec.kind === 'mirror') { m.metalness = 1; m.roughness = .035; }
    if (spec.kind === 'lamp') {
      m.emissive.setRGB(...spec.emissive); m.emissiveIntensity = 0;
      m.roughness = .16; m.clearcoat = .4;
    }
    if (spec.opacity !== undefined) Object.assign(m, { transparent: true, opacity: spec.opacity, depthWrite: false });
    if (spec.trim) m.side = THREE.DoubleSide;
    m.userData.donorTrim = !!spec.trim;
    m.userData.cabinTrim = spec.cabinTrim;
    // Thin overlapping trim is a poor receiver for strong vertex AO. Keep the
    // bake as soft contact shading, not a multiplier on the direct studio light.
    // The outer panels keep all of it: their only baked shade is in the shut lines.
    const panel = name.includes('phong4SG');
    m.userData.aoStr = { value: name === 'Donor_DoorSteel' ? 0 : panel ? 1 : .62 };
    m.userData.aoDirect = { value: panel ? .9 : 0 };
    // dash, door cards, column: moulded vinyl grain over the atlas (triplanar, 11 tiles per metre)
    if (name.includes('phong8SG1') || spec.detail === 'grain') {
      m.userData.tri = { normal: await texture('../tex/cabin/plastic_n.jpg', false, 1), rough: await texture('../tex/cabin/plastic_r.jpg', false, 1), scale: 8.3, normalScale: .8 };
      m.defines.TRI_DETAIL = '';
      if (name.includes('phong8SG1')) m.defines.NEUTRAL = '';      // the atlas paints black trim olive
    }
    // The same two-pose occlusion and studio-light accounting as the original car.
    if (!['glass', 'mirror', 'lamp'].includes(spec.kind)) enhance(m);
    materials[name] = m;
  }));
  return { config, materials, setTrim(name) {
    for (const m of Object.values(materials)) {
      if (m.userData.donorTrim) m.color.setScalar(name === 'black' ? .28 : 1);
      const kind = m.userData.cabinTrim;
      if (kind) {
        const colors = name === 'black'
          ? { leather: [.015,.015,.0155], carpet: [.52,.53,.56], piping: [.020,.021,.022] }
          : { leather: [.18,.185,.19], carpet: [1.2,1.24,1.28], piping: [.09,.095,.10] };
        m.color.setRGB(...colors[kind]);
      }
    }
  } };
}
