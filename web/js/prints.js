// Printed legends of the rebuilt cabin parts: the symbols on both column stalks and the starting
// instructions on the sun visors. The model carries blank panels with 0..1 UVs (donor_controls.py).
import * as THREE from 'three';
import { FONT } from './instrument-face.js';
import { enhance } from './materials.js';

const INK = '#c9ccc4';

function texture(w, h, paint) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d');
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  const draw = () => { g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, w, h); paint(g, w, h); t.needsUpdate = true; };
  draw();
  document.fonts?.load(`600 40px "Barlow Semi Condensed"`).then(draw, () => {});
  return t;
}
const stroke = (g, points, close) => { g.beginPath(); points.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); if (close) g.closePath(); g.stroke(); };
const at = (g, x, y, s, fn) => { g.save(); g.translate(x, y); g.scale(s, s); fn(); g.restore(); };

const SYMBOL = {
  arrows(g) { for (const s of [-1, 1]) stroke(g, [[s * 6, -7], [s * 16, -7], [s * 16, -15], [s * 32, 0], [s * 16, 15], [s * 16, 7], [s * 6, 7]], true); },
  beam(g) {
    g.beginPath(); g.moveTo(4, -16); g.quadraticCurveTo(30, -14, 30, 0); g.quadraticCurveTo(30, 14, 4, 16); g.closePath(); g.stroke();
    for (const y of [-12, -4, 4, 12]) stroke(g, [[-4, y], [-26, y]]);
  },
  horn(g) { stroke(g, [[-20, -4], [-6, -4], [18, -15], [18, 15], [-6, 4], [-20, 4]], true); stroke(g, [[-20, -9], [-20, 9]]); stroke(g, [[24, -6], [31, -9]]); stroke(g, [[24, 0], [32, 0]]); stroke(g, [[24, 6], [31, 9]]); },
  wiper(g) {
    g.beginPath(); g.moveTo(-28, -6); g.quadraticCurveTo(0, -24, 28, -6); g.lineTo(19, 17); g.quadraticCurveTo(0, 8, -19, 17); g.closePath(); g.stroke();
    stroke(g, [[0, 12], [15, -11]]);
  },
  washer(g) {
    SYMBOL.wiper(g);
    g.setLineDash([3, 4]); g.beginPath(); g.moveTo(0, -14); g.quadraticCurveTo(-4, -28, -14, -26); g.moveTo(0, -14); g.quadraticCurveTo(4, -28, 14, -26); g.stroke(); g.setLineDash([]);
  },
};
function legend(items) {
  return (g, w, h) => {
    g.fillStyle = '#17181a'; g.fillRect(0, 0, w, h);
    g.strokeStyle = g.fillStyle = INK; g.lineWidth = 3.4; g.lineJoin = g.lineCap = 'round'; g.textAlign = 'center'; g.textBaseline = 'middle';
    items.forEach((it, i) => {
      const x = w * (i + 0.5) / items.length;
      if (SYMBOL[it]) at(g, x, h / 2, h / 68, () => SYMBOL[it](g)); else { g.font = `600 ${h * 0.52}px ${FONT}`; g.fillText(it, x, h * 0.53); }
    });
  };
}

// the factory visor plate gives the starting sequence
function placard(g, w, h) {
  const s = g.createLinearGradient(0, 0, w, 0); s.addColorStop(0, '#7b7d7c'); s.addColorStop(0.45, '#8f9190'); s.addColorStop(1, '#7f8180');
  g.fillStyle = s; g.fillRect(0, 0, w, h);
  let seed = 7;
  const next = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  for (let i = 0; i < 2600; i++) { g.fillStyle = i % 2 ? '#ffffff0a' : '#0000000a'; g.fillRect(next() * w - 60, next() * h, 60 + next() * 220, 1); }      // short brush marks
  g.fillStyle = '#17181a'; g.textBaseline = 'middle'; g.textAlign = 'center';
  g.font = `600 ${h * 0.125}px ${FONT}`; g.fillText('STARTING PROCEDURE', w / 2, h * 0.13);
  g.fillRect(w * 0.06, h * 0.215, w * 0.88, 2);
  g.textAlign = 'left'; g.font = `500 ${h * 0.098}px ${FONT}`;
  ['1. Apply the handbrake. Move the gear lever to neutral.', '2. Press the clutch pedal to the floor.', '3. Press the accelerator one quarter and hold it there.',
    '4. Turn the key to III.', '5. When the engine starts, release the key and the accelerator.'].forEach((line, i) => g.fillText(line, w * 0.06, h * (0.31 + i * 0.138)));
}

export function applyPrints(root) {
  const make = {
    stalk_print_L: () => texture(1024, 250, legend(['arrows', 'beam', 'horn'])),
    stalk_print_R: () => texture(1024, 208, legend(['wiper', 'O', '1', '2', 'washer'])),
    visor_placard_L: () => texture(1024, 328, placard),
  };
  root.traverse(o => {
    if (o.name === 'visor_placard_R') o.visible = false;       // the plate faces the driver only
    const name = Object.keys(make).find(k => o.isMesh && (o.name === k || o.parent?.name === k));
    if (!name) return;
    const m = o.material = enhance(o.material.clone());        // clones lose their shader hooks
    m.map = make[name](); m.color.setScalar(1);
    if (name.startsWith('visor')) { m.metalness = 0.35; m.roughness = 0.42; }
    m.needsUpdate = true;
  });
}
