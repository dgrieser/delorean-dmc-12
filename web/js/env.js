// Environment presets: showroom, studio and four photographed places. HDR lighting, grounded backdrop, sun,
// contact shadows, light-receiving ground (for the car's own lamps) and a glossy studio floor.
import * as THREE from 'three';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';
import { bindShade, SHADE } from './shading.js';
import { Showroom, ROOM, makeFloor } from './stage.js';
import { litBackdrop, litShadow, litWalls } from './lamp-optics.js';
import { fetchBinary } from './fetchbin.js';
import { HorizontalBlurShader } from 'three/addons/shaders/HorizontalBlurShader.js';
import { VerticalBlurShader } from 'three/addons/shaders/VerticalBlurShader.js';
import { groundedBackdrop, backdropShader } from './groundproj.js';

// Day, sunset, dusk, night: photographic HDRIs (CC0, Poly Haven, see assets/env/NOTES.md). The
// over-bright key light (sun / lamp) was clamped out of each map by tools/tex/prep_hdri.py; its
// measured direction and irradiance (assets/env/env.json) drive a shadow-casting DirectionalLight
// instead, and a ground-projected 4k backdrop shows the place. Studio: a procedural car studio
// (tools/tex/studio_env.py: overhead softbox, strip boxes, shaded floor) lights the car while a
// white cyclorama set is what the camera sees, as in the studio reference photos.
export const PRESETS = {
  showroom: { exposure: 1.0, envIntensity: 1.0, keyScale: 1.0, keySpec: 0, shadowRadius: 170, room: true, maxDistance: 10,
              metaOverride: { keyDir: [0.05, 1, 0.10], keyIrradiance: [1.7, 1.64, 1.55] },
              ground: { kind: 'polished', color: [0.034, 0.034, 0.035], rough: 0.6, refl: 2.4, blur: 0.045, env: 0.55, mottle: 0.7, pool: [2.0, 0.6, 3.4, 1] },
              bg: { color: [0.01, 0.01, 0.012] }, grade: { bloom: 0.05 } },
  studio: { hdr: 'studio.hdr', maxDistance: 14, exposure: 0.62, envIntensity: 1.25, keyScale: 1.0, keySpec: 0, shadowRadius: 90, cyc: true, followCamera: true,
            ground: { kind: 'studio', color: [0.78, 0.78, 0.78], rough: 0.55, refl: 0.8, blur: 0.12, env: 1.0 }, bg: { color: [0.45, 0.45, 0.46] }, cabinExposure: 1.5,
            grade: { exposure: 2.15, contrast: 1.72, bloom: 0.035 } },
  day: { hdr: 'day.hdr', maxDistance: 12, exposure: 1.0, envIntensity: 1.0, keyScale: 1.0, shadowRadius: 26,
         backdrop: { jpg: 'day_bg', radius: 17 }, cabinGain: 1.5,
         ground: { kind: 'asphalt', color: [0.62, 0.60, 0.58], rough: 0.92, refl: 0.0, env: 0.8 }, bg: { intensity: 1, blur: 0 }, fog: [70, 480], cabinExposure: 1.6,
         grade: { exposure: 1.7, contrast: 1.4, sat: 1.2, bloom: 0.035 } },
  sunset: { hdr: 'sunset.hdr', maxDistance: 12, exposure: 1.0, envIntensity: 1.0, keyScale: 0.95, keySpec: 0.8, shadowRadius: 30,
         metaOverride: { keyIrradiance: [11.7, 8.2, 4.3] },     // the camera's white balance takes some of the orange out
         backdrop: { jpg: 'sunset_bg', radius: 12 }, cabinGain: 1.5,
         ground: { kind: 'asphalt', color: [0.52, 0.50, 0.48], rough: 0.9, refl: 0.0, env: 0.8 }, bg: { intensity: 1, blur: 0 }, fog: [70, 480], cabinExposure: 1.7,
         grade: { exposure: 1.7, contrast: 1.4, sat: 1.2, bloom: 0.06 } },
  dusk: { night: true, hdr: 'dusk.hdr', maxDistance: 12, exposure: 1.0, envIntensity: 1.0, keyScale: 0.8, shadowRadius: 40,
           backdrop: { jpg: 'dusk_bg', radius: 27, floor: 52, lampTop: -3.4, turnout: [0.092, 0.078, 0.105] }, cabinGain: 1.6,
           ground: { kind: 'asphalt', color: [0.34, 0.34, 0.35], rough: 0.55, refl: 0.0, env: 1.0 }, bg: { intensity: 1, blur: 0 }, fog: [40, 380], keySpec: 0.45, cabinExposure: 1.5,
           grade: { exposure: 1.0, contrast: 1.5, sat: 1.15, bloom: 0.075 } },
  night: { night: true, hdr: 'night.hdr', maxDistance: 12, exposure: 1.0, envIntensity: 1.15, keyScale: 0.72, shadowRadius: 40,
           backdrop: { jpg: 'night_bg', radius: 27, floor: 52, lampTop: -3.4, turnout: [0.039, 0.044, 0.066] }, cabinGain: 3.2,
           ground: { kind: 'asphalt', color: [0.34, 0.34, 0.35], rough: 0.55, refl: 0.0, env: 1.0 }, bg: { intensity: 1, blur: 0 }, fog: [40, 380], keySpec: 0.45, cabinExposure: 1.5,
           grade: { exposure: 1.3, contrast: 1.5, sat: 1.15, bloom: 0.075 } },
};

// photographed asphalt (CC0), tiles every ASPH_TILE metres
const ASPH_TILE = 2.0;
function asphaltTextures() {
  const mk = (file, srgb) => {
    const t = new THREE.TextureLoader().load('assets/tex/ground/' + file);
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 16;
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    return t;
  };
  return { map: mk('asphalt_c.jpg', true), rough: mk('asphalt_r.jpg', false), normal: mk('asphalt_n.jpg', false) };
}

// painted parking-bay lines around the car (decal plane)
function bayLines() {
  const c = document.createElement('canvas'); c.width = 1024; c.height = 512;
  const g = c.getContext('2d');
  g.clearRect(0, 0, 1024, 512);
  g.fillStyle = 'rgba(236,232,220,0.92)';
  const L = 1024 / 7.0;          // px per metre (7 m x 3.5 m decal)
  g.fillRect(0.5 * L, 0.25 * L, 6.0 * L, 0.12 * L);           // side lines along the car
  g.fillRect(0.5 * L, 3.13 * L, 6.0 * L, 0.12 * L);
  g.fillRect(0.5 * L, 0.25 * L, 0.12 * L, 3.0 * L);            // front/back stop line
  const img = g.getImageData(0, 0, 1024, 512);
  for (let i = 0; i < img.data.length; i += 4) if (img.data[i + 3] > 0) img.data[i + 3] *= 0.75 + Math.random() * 0.25;
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  const m = new THREE.Mesh(new THREE.PlaneGeometry(7, 3.5), new THREE.MeshStandardMaterial({ map: t, transparent: true, roughness: 0.7, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }));
  m.rotation.x = -Math.PI / 2;
  m.position.set(-0.4, 0.002, 0);
  m.receiveShadow = true;
  m.renderOrder = 1;
  return m;
}

// always a fog object, so that driving off does not recompile every material
const NO_FOG = new THREE.Fog(0, 1e6, 2e6);

export class Environment {
  get presets() { return PRESETS; }
  constructor(renderer, scene, opts = {}) {
    this.lite = !!opts.lite;
    this.renderer = renderer;
    this.scene = scene; scene.fog = NO_FOG;
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.cache = {};
    this.group = new THREE.Group();
    scene.add(this.group);
    this.meta = fetch('assets/env/env.json').then(r => r.json()).catch(() => ({}));
    this.meta.then(m => { this.metaCache = m; });

    // key light (sun / lamp / softbox), shadow casting
    this.sun = new THREE.DirectionalLight(0xffffff, 3);
    this.sun.castShadow = true;
    const s = this.sun.shadow;
    s.mapSize.set(opts.lite ? 2048 : 4096, opts.lite ? 2048 : 4096);
    s.camera.left = -3.6; s.camera.right = 3.6; s.camera.top = 3.6; s.camera.bottom = -3.6;
    s.camera.near = 0.5; s.camera.far = 40;
    s.bias = -0.00015; s.normalBias = 0.015; s.radius = 3;
    this.sunTarget = new THREE.Object3D();
    this.sun.target = this.sunTarget;
    scene.add(this.sun, this.sunTarget);

    // studio floor: lit ground with optional planar reflection
    this.asphalt = asphaltTextures();
    this.floor = makeFloor(renderer, { lite: opts.lite });
    this.group.add(this.floor.mesh);
    this.showroom = new Showroom();
    this.group.add(this.showroom.group);
    litWalls(this.showroom.shell.material);
    this.cyc = makeCyc();
    this.group.add(this.cyc);
    this.bay = bayLines();
    this.bay.visible = false;
    this.group.add(this.bay);

    // projected backdrop scenes: shadow catcher (the car's own lamps light the backdrop, lamp-optics.js)
    const cm = new THREE.ShadowMaterial({ opacity: 0.6, color: 0x000000, depthWrite: false });
    cm.onBeforeCompile = sh => {
      bindShade(sh);
      // only the key light's shadow: the headlight spots' maps must not darken the photo ground
      sh.fragmentShader = sh.fragmentShader.replace('#include <shadowmask_pars_fragment>',
        THREE.ShaderChunk.shadowmask_pars_fragment.replace('#if NUM_SPOT_LIGHT_SHADOWS > 0', '#if 0').replace('#if NUM_POINT_LIGHT_SHADOWS > 0', '#if 0'));
    };
    this.catcher = new THREE.Mesh(new THREE.CircleGeometry(30, 64), litShadow(cm));
    this.catcher.rotation.x = -Math.PI / 2;
    this.catcher.position.y = 0.001;
    this.catcher.receiveShadow = true;
    this.catcher.renderOrder = 1;
    this.group.add(this.catcher);
    this.shadowPlane = this.catcher;

    this.contact = new ContactShadow(renderer, 6.0, 3.2, 1024);
    this.group.add(this.contact.mesh);
    this.skybox = null;
    this.current = null;
    this.onCourse = null;
  }

  async loadHDR(file) {
    const buf = await fetchBinary('assets/env/' + file);
    const d = new RGBELoader().setDataType(THREE.HalfFloatType).parse(buf);
    const hdr = new THREE.DataTexture(d.data, d.width, d.height, THREE.RGBAFormat, d.type);
    hdr.colorSpace = THREE.LinearSRGBColorSpace;
    hdr.minFilter = hdr.magFilter = THREE.LinearFilter;
    hdr.generateMipmaps = false;
    hdr.flipY = true;
    hdr.needsUpdate = true;
    hdr.mapping = THREE.EquirectangularReflectionMapping;
    return hdr;
  }

  async load(name) {
    if (this.cache[name]) return this.cache[name];
    const P = PRESETS[name];
    if (P.room) return this.cache[name] = { env: this.showroom.environment(this.pmrem, SHADE.uProbe.value), hdr: null, bg: null, rigs: null };
    const hdr = await this.loadHDR(P.hdr);
    const env = this.pmrem.fromEquirectangular(hdr).texture;
    // the studio's per-angle rigs (tools/tex/studio_env.py), blended by the camera's azimuth
    let rigs = null;
    const list = P.followCamera ? (await this.meta)?.[name]?.rigs : null;
    if (list?.length) rigs = await Promise.all(list.map(async ([az, file]) => ({ az, tex: await this.loadHDR(file) })));
    let bg = null;
    if (P.backdrop) {
      bg = await new THREE.TextureLoader().loadAsync('assets/env/' + P.backdrop.jpg + (this.lite ? '_4096' : '') + '.jpg');
      bg.colorSpace = THREE.SRGBColorSpace;
      bg.anisotropy = 16;
    }
    this.cache[name] = { hdr, env, bg, rigs };
    return this.cache[name];
  }

  // Blend the two rigs either side of the camera's azimuth round the car (degrees, 0 = in front)
  // into one equirect map and prefilter it for the materials. Skipped while the blend barely moves.
  blendRigs(az) {
    const R = this.rigs;
    let i = 0;
    while (i < R.length - 2 && az > R[i + 1].az) i++;
    const a = R[i], b = R[Math.min(i + 1, R.length - 1)];
    const t = b === a ? 0 : THREE.MathUtils.smoothstep(az, a.az, b.az);
    const key = i + t;
    if (this.rigKey !== undefined && Math.abs(key - this.rigKey) < 0.015) return;
    this.rigKey = key;
    if (!this.rigPass) {
      const [w, h] = [1024, 512];           // same size as the other maps: another one recompiles every material
      const rt = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, depthBuffer: false, generateMipmaps: false,
        minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
      rt.texture.mapping = THREE.EquirectangularReflectionMapping;
      rt.texture.colorSpace = THREE.LinearSRGBColorSpace;
      const mat = new THREE.ShaderMaterial({
        uniforms: { tA: { value: null }, tB: { value: null }, w: { value: 0 } },
        vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
        fragmentShader: 'varying vec2 vUv; uniform sampler2D tA; uniform sampler2D tB; uniform float w;\n' +
          'void main() { gl_FragColor = mix(texture2D(tA, vUv), texture2D(tB, vUv), w); }',
        depthTest: false, depthWrite: false, toneMapped: false,
      });
      const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
      quad.frustumCulled = false;
      const scene = new THREE.Scene(); scene.add(quad);
      this.rigPass = { rt, mat, scene, cam: new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1), env: null };
    }
    const p = this.rigPass;
    p.mat.uniforms.tA.value = a.tex; p.mat.uniforms.tB.value = b.tex; p.mat.uniforms.w.value = t;
    const prev = this.renderer.getRenderTarget();
    this.renderer.setRenderTarget(p.rt);
    this.renderer.render(p.scene, p.cam);
    this.renderer.setRenderTarget(prev);
    p.env = this.pmrem.fromEquirectangular(p.rt.texture, p.env);
    this.scene.environment = p.env.texture;
  }

  async set(name, extras = {}) {
    const request = this.request = {};
    const P = PRESETS[name];
    const [{ hdr, env, bg, rigs }, meta] = await Promise.all([this.load(name), this.meta]);
    if (this.request !== request) return;
    const M = { ...meta[name], ...P.metaOverride };
    const scene = this.scene;
    scene.environment = env;
    this.rigs = rigs;
    this.rigKey = undefined;
    scene.environmentIntensity = P.envIntensity;
    SHADE.uCabinGain.value = P.cabinGain || 1;            // eyes adapted to the dark cabin
    this.renderer.toneMappingExposure = P.exposure * (extras.exposureScale || 1);
    // key light from the measured HDR data
    let kd = new THREE.Vector3(...(M.keyDir || [0.3, 0.9, 0.3])).normalize();
    // optionally turn the panorama so the key light falls on the default view (studio)
    let rot = 0;
    if (P.keyAzimuth !== undefined) rot = Math.atan2(kd.z, kd.x) - P.keyAzimuth * Math.PI / 180;
    scene.environmentRotation.set(0, rot, 0);
    scene.backgroundRotation.set(0, rot, 0);
    kd.applyAxisAngle(new THREE.Vector3(0, 1, 0), rot);
    kd = kd.toArray();
    const E = M.keyIrradiance || [3, 3, 3];
    const lumE = E[0] * 0.2126 + E[1] * 0.7152 + E[2] * 0.0722;
    P.sun = { dir: kd };
    this.sun.color.setRGB(E[0] / lumE, E[1] / lumE, E[2] / lumE, THREE.LinearSRGBColorSpace);
    this.sun.intensity = lumE * P.keyScale;
    this.sun.shadow.radius = P.shadowRadius;
    this.sun.position.copy(new THREE.Vector3(...kd)).multiplyScalar(15);
    this.current = name;
    this.preset = P;
    this.bgTex = bg;
    this.hdrTex = hdr;
    this.applyGround();
    return P;
  }

  // The race course brings its own ground, sky and light (js/race): put the photo studio away meanwhile.
  // live: half the width of the ground, in metres, on which the sun casts live shadows.
  enterCourse({ environment, background, sun, dir, live }) {
    this.request = null; // a garage backdrop may still be loading
    const S = this.scene, L = this.sun, C = L.shadow.camera;
    this.onCourse = { live, dir: dir.clone().normalize(), box: [C.left, C.right, C.top, C.bottom, C.far], radius: L.shadow.radius, bias: L.shadow.normalBias };
    this.group.visible = false;
    S.environment = environment; S.environmentIntensity = 1; S.environmentRotation.set(0, 0, 0); S.backgroundRotation.set(0, 0, 0);
    S.background = background; S.backgroundBlurriness = 0; S.backgroundIntensity = 1; S.fog = NO_FOG;
    SHADE.uBoxMin.value.w = 0; SHADE.uCabinGain.value = 1.5;
    this.renderer.toneMappingExposure = 1;
    L.color.setRGB(...sun.color, THREE.LinearSRGBColorSpace); L.intensity = sun.intensity;
    C.left = C.bottom = -live; C.right = C.top = live; C.far = 400; C.updateProjectionMatrix();
    L.shadow.radius = 3.6; L.shadow.normalBias = 0.042;
  }

  leaveCourse() {
    const o = this.onCourse, L = this.sun, C = L.shadow.camera;
    this.onCourse = null; this.group.visible = true;
    [C.left, C.right, C.top, C.bottom, C.far] = o.box; C.updateProjectionMatrix();
    L.shadow.radius = o.radius; L.shadow.normalBias = o.bias;
    this.sunTarget.position.set(0, 0, 0);
  }

  // Keep the shadowed ground ahead of the camera, moved in whole shadow texels so that edges do not crawl.
  focusSun(at, camera) {
    const { live, dir } = this.onCourse, L = this.sun, texel = 2 * live / L.shadow.mapSize.x;
    const f = this._f ||= new THREE.Vector3(), M = this._m ||= new THREE.Matrix4(), O = this._o ||= new THREE.Vector3();
    camera.getWorldDirection(f).setY(0).normalize().multiplyScalar(live * 0.38).add(at);
    M.lookAt(dir, O.set(0, 0, 0), THREE.Object3D.DEFAULT_UP);
    const inv = (this._i ||= new THREE.Matrix4()).copy(M).invert();
    f.applyMatrix4(inv); f.x = Math.round(f.x / texel) * texel; f.y = Math.round(f.y / texel) * texel; f.applyMatrix4(M);
    this.sunTarget.position.copy(f); L.position.copy(f).addScaledVector(dir, 200);
    this.renderer.shadowMap.needsUpdate = true;
  }

  // The studio rig is authored relative to the camera (+X of the map = towards the camera), as
  // on a turntable shoot: turn the reflections with the camera's azimuth round the car. Like the
  // photographer's, the light set also changes with the angle the car is seen from (blendRigs).
  follow(camera, car) {
    if (!this.preset?.followCamera || this.onCourse) return;
    const dx = camera.position.x - car.position.x, dz = camera.position.z - car.position.z;
    if (dx * dx + dz * dz < 1e-6) return;
    const a = Math.atan2(-dz, dx);
    this.scene.environmentRotation.y = a;
    if (this.rigs) {
      const rel = a - car.rotation.y;
      this.blendRigs(Math.abs(Math.atan2(Math.sin(rel), Math.cos(rel))) * 180 / Math.PI);
    }
  }

  applyGround() {
    const P = this.preset, scene = this.scene;
    const projected = !!(P.backdrop && this.bgTex);
    if (this.skybox) { this.group.remove(this.skybox); this.skybox.geometry.dispose(); this.skybox.material.dispose(); this.skybox = null; }
    if (projected) {
      const B = P.backdrop, M = this.metaCache?.[this.current] || {};
      this.skybox = groundedBackdrop(this.bgTex, { height: M.height ?? 1.6, radius: B.radius, floor: B.floor, offset: M.offset });
      backdropShader(this.skybox.material, M.backdropCurve, this.asphalt.map, B.turnout);
      if (P.night) litBackdrop(this.skybox.material, { curve: M.backdropCurve, top: B.lampTop });
      // the jpeg holds a scaled, compressed radiance: undo it so exposure and grading match the car
      this.skybox.material.color.setScalar(1 / (M.backdropScale || 1));
      this.skybox.renderOrder = -1;
      this.group.add(this.skybox);
      scene.background = null;
      scene.fog = NO_FOG;
    } else {
      scene.background = new THREE.Color().setRGB(...P.bg.color, THREE.LinearSRGBColorSpace);
      scene.fog = NO_FOG;
    }
    // floor: studio and showroom only; the photographed places bring their own ground
    const G = P.ground, fm = this.floor.mesh.material;
    const showFloor = G.kind !== 'asphalt' || !projected;
    this.floor.mesh.visible = showFloor;
    fm.color.setRGB(...G.color, THREE.LinearSRGBColorSpace);
    fm.roughness = G.rough;
    fm.envMapIntensity = G.env;
    const asph = G.kind === 'asphalt';
    fm.map = asph ? this.asphalt.map : null;
    fm.roughnessMap = asph ? this.asphalt.rough : null;
    fm.normalMap = asph ? this.asphalt.normal : null;
    fm.needsUpdate = true;
    const U = this.floor.uniforms;
    U.uReflStrength.value = G.refl;
    U.uReflRough.value = G.blur ?? 0.2;
    U.uMottle.value = G.mottle ?? 0;
    U.uEnvSpec.value = G.refl > 0 ? 0 : 1;           // the planar reflection replaces the generic one
    U.uPool.value.fromArray(G.pool || [0, 0, 1, 0]);
    this.showroom.group.visible = !!P.room;
    SHADE.uBoxMin.value.set(-ROOM.x, 0, -ROOM.z, this.showroom.group.visible ? 1 : 0);
    SHADE.uBoxMax.value.set(ROOM.x, ROOM.h, ROOM.z);
    this.floor.uniforms.uWorldUV.value = asph ? 1 / ASPH_TILE : 0;
    this.cyc.visible = !!P.cyc;
    this.catcher.visible = projected;
    this.catcher.material.opacity = this.current === 'dusk' ? 0.16 : P.night ? 0.45 : 0.62;
    this.bay.visible = false;
  }
}

// ----------------------------------------------------------------------------------------------
// Contact shadow: orthographic depth render of the car from below, blurred, multiplied on ground
class ContactShadow {
  constructor(renderer, w, h, res) {
    this.renderer = renderer;
    this.rt = new THREE.WebGLRenderTarget(res, res / 2);
    this.rt.texture.generateMipmaps = false;
    this.rtB = new THREE.WebGLRenderTarget(res, res / 2);
    this.cam = new THREE.OrthographicCamera(-w / 2, w / 2, h / 2, -h / 2, 0, 0.9);
    this.cam.rotation.x = Math.PI / 2;
    this.cam.position.y = 0.0;
    this.depthMat = new THREE.ShaderMaterial({
      uniforms: { uDark: { value: 1.0 } },
      vertexShader: 'varying float vH; void main(){ vec4 w = modelMatrix*vec4(position,1.); vH = w.y; gl_Position = projectionMatrix*viewMatrix*w; }',
      fragmentShader: 'varying float vH; uniform float uDark; void main(){ float a = clamp(1.0 - vH/0.55, 0., 1.); a = a*a; gl_FragColor = vec4(0.,0.,0., a*uDark); }',
      side: THREE.DoubleSide, depthTest: false, transparent: true, blending: THREE.CustomBlending,
      blendEquation: THREE.MaxEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
    });
    this.hBlur = new THREE.ShaderMaterial(HorizontalBlurShader);
    this.vBlur = new THREE.ShaderMaterial(VerticalBlurShader);
    this.hBlur.depthTest = this.vBlur.depthTest = false;
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
    this.quadScene = new THREE.Scene();
    this.quadScene.add(this.quad);
    this.quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const mat = new THREE.MeshBasicMaterial({ map: this.rt.texture, transparent: true, opacity: 0.9, depthWrite: false, color: 0x000000 });
    mat.onBeforeCompile = sh => {
      sh.fragmentShader = sh.fragmentShader.replace('#include <map_fragment>',
        'vec4 sampledDiffuseColor = texture2D( map, vMapUv ); diffuseColor = vec4(0.0,0.0,0.0, sampledDiffuseColor.a);');
    };
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
    this.mesh.rotation.x = -Math.PI / 2;
    this.mesh.position.y = 0.0025;
    this.mesh.renderOrder = 2;
    this.strength = 1;
  }

  update(scene, target) {
    const r = this.renderer;
    const prevRT = r.getRenderTarget(), prevBG = scene.background, prevOv = scene.overrideMaterial;
    const prevClear = r.getClearAlpha();
    const vis = [];
    scene.traverse(o => { if (o.visible && o.isMesh && !o.userData.castsContact) { vis.push(o); } });
    for (const o of vis) o.visible = false;
    target.traverse(o => { if (o.isMesh && o.userData.contact !== false && !o.material.transparent && !o.material.transmission) o.visible = true; });
    scene.background = null;
    scene.overrideMaterial = this.depthMat;
    r.setClearColor(0x000000, 0);
    this.cam.updateMatrixWorld();
    r.setRenderTarget(this.rt);
    r.clear();
    r.render(scene, this.cam);
    scene.overrideMaterial = prevOv;
    scene.background = prevBG;
    target.traverse(o => { if (o.isMesh) o.visible = false; });
    for (const o of vis) o.visible = true;
    // blur passes
    for (let i = 0; i < 3; i++) {
      this.quad.material = this.hBlur; this.hBlur.uniforms.tDiffuse.value = this.rt.texture; this.hBlur.uniforms.h.value = (1.5 + i) / 1024;
      r.setRenderTarget(this.rtB); r.render(this.quadScene, this.quadCam);
      this.quad.material = this.vBlur; this.vBlur.uniforms.tDiffuse.value = this.rtB.texture; this.vBlur.uniforms.v.value = (1.5 + i) / 512;
      r.setRenderTarget(this.rt); r.render(this.quadScene, this.quadCam);
    }
    r.setRenderTarget(prevRT);
    r.setClearAlpha(prevClear);
  }

  // ride along with the car: the footprint only changes when a panel moves
  attach(carRoot) { carRoot.add(this.mesh, this.cam); }
}

// ----------------------------------------------------------------------------------------------
// White cyclorama: floor-to-wall cove all round the car (a lathe profile), matte, lit by the
// studio environment like a real one. The reflective floor inside it stays the gloss floor.
function makeCyc() {
  const pts = [];
  const R0 = 16, cove = 4.0, top = 34;     // wall beyond the orbit camera's reach
  pts.push(new THREE.Vector2(R0 - 0.5, 0.0005));
  for (let i = 0; i <= 16; i++) {
    const a = (i / 16) * Math.PI / 2;
    pts.push(new THREE.Vector2(R0 + Math.sin(a) * cove, cove - Math.cos(a) * cove + 0.0005));
  }
  pts.push(new THREE.Vector2(R0 + cove, top));
  const geo = new THREE.LatheGeometry(pts, 96);
  const mat = new THREE.MeshStandardMaterial({ color: new THREE.Color().setRGB(0.78, 0.78, 0.78, THREE.LinearSRGBColorSpace), roughness: 0.95, side: THREE.DoubleSide, envMapIntensity: 1.0 });
  const m = new THREE.Mesh(geo, mat);
  m.visible = false;
  return m;
}
