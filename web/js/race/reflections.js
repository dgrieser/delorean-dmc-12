// What the cars' steel and glass mirror: pictures of the surroundings, taken every 20 m along the lap by
// tools/course/probes.mjs. Two neighbours are blended by the car's place on the lap and turned into
// three's prefiltered map (PMREM), which the car materials take as `envMap`. No part of the world has to be
// drawn a second time, and trees and hills behind the camera are in the picture although they are culled.
import * as THREE from 'three';
import { fetchBinary } from '../fetchbin.js';

export class Reflections {
  constructor({ renderer, lite }) {
    this.renderer = renderer; this.lite = lite;
    this.size = lite ? 32 : 64; this.every = lite ? 6 : 3;       // px per face; frames between two updates
    this.cube = new THREE.WebGLCubeRenderTarget(this.size, { type: THREE.HalfFloatType, generateMipmaps: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false });
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.map = this.quiet(() => this.pmrem.fromCubemap(this.cube.texture));
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.s = null; this.tick = 0; this.quad = null;
  }

  get texture() { return this.map.texture; }

  // without the pictures (while probes.mjs takes them) the cars reflect nothing
  async load(url = 'assets/course/car/probes') {
    const [meta, data] = await Promise.all([fetch(url + '.json').then(r => { if (!r.ok) throw new Error(`${url}: ${r.status}`); return r.json(); }), fetchBinary(url + '.webp')]);
    const k = this.size / meta.size, scale = k < 1 ? { resizeWidth: meta.width * k, resizeHeight: meta.height * k, resizeQuality: 'medium' } : {};
    const image = await createImageBitmap(new Blob([data], { type: 'image/webp' }), { premultiplyAlpha: 'none', colorSpaceConversion: 'none', ...scale });
    const t = new THREE.Texture(image);
    t.minFilter = t.magFilter = THREE.LinearFilter; t.generateMipmaps = false; t.flipY = false; t.needsUpdate = true;
    t.onUpdate = () => { image.close?.(); t.onUpdate = null; };
    this.meta = meta;
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
      depthTest: false, depthWrite: false, toneMapped: false, blending: THREE.NoBlending,
      uniforms: { tSheet: { value: t }, uProbe: { value: new THREE.Vector3() }, uFace: { value: 0 }, uGrid: { value: new THREE.Vector4(meta.columns * 6, meta.height / meta.size, meta.columns, 0.5 / this.size) }, uRange: { value: meta.range } },
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4( position.xy, 0.0, 1.0 ); }',
      fragmentShader: /* glsl */`varying vec2 vUv; uniform sampler2D tSheet; uniform vec3 uProbe; uniform float uFace, uRange; uniform vec4 uGrid;
        vec3 probe( float i ) {
          vec2 q = clamp( vUv, uGrid.w, 1.0 - uGrid.w );
          vec3 c = texture2D( tSheet, ( vec2( mod( i, uGrid.z ) * 6.0 + uFace, floor( i / uGrid.z ) ) + q ) / uGrid.xy ).rgb;
          return c * c * c * uRange;
        }
        void main() { gl_FragColor = vec4( mix( probe( uProbe.x ), probe( uProbe.y ), uProbe.z ), 1.0 ); }` }));
    this.quad.frustumCulled = false;
  }

  update(s) {
    if (!this.quad) return;
    const jump = this.s === null || Math.abs(s - this.s) > 40;
    if (!jump && (++this.tick % this.every || Math.abs(s - this.s) < 0.4)) return;
    this.s = s;
    const { meta, quad, renderer: r } = this, u = quad.material.uniforms, f = ((s % meta.length) + meta.length) % meta.length / meta.length * meta.count, a = Math.floor(f) % meta.count;
    u.uProbe.value.set(a, (a + 1) % meta.count, f - Math.floor(f));
    this.quiet(() => {
      const rt = r.getRenderTarget(), face = r.getActiveCubeFace();
      for (let k = 0; k < 6; k++) { u.uFace.value = k; r.setRenderTarget(this.cube, k); r.render(quad, this.camera); }
      r.setRenderTarget(rt, face);
      this.pmrem.fromCubemap(this.cube.texture, this.map);
    });
  }

  // small pictures of our own must not use up the redraw of the shadow map that the next frame asked for
  quiet(draw) { const m = this.renderer.shadowMap, k = m.needsUpdate, a = m.autoUpdate; m.needsUpdate = m.autoUpdate = false; const out = draw(); m.needsUpdate = k; m.autoUpdate = a; return out; }
}
