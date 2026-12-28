// What the player has chosen (kept between visits), and what input, cameras and display tell each other.

const KEY = 'dmc12.race';
const VALID = {
  laps: [1, 2, 3], rivals: [0, 1, 2, 3, 4, 5], level: ['easy', 'medium', 'hard'],
  steering: ['slide', 'buttons', 'tilt'], auto: [false, true], motion: [true, false],
  view: ['chase', 'far', 'bonnet', 'bumper', 'cockpit', 'tv'],
};
export const options = { laps: 1, rivals: 3, level: 'easy', steering: 'slide', auto: false, motion: true, view: 'chase' };
try {
  const saved = JSON.parse(localStorage.getItem(KEY)) || {};
  for (const k in VALID) if (VALID[k].includes(saved[k])) options[k] = saved[k];
} catch { /* storage unavailable or damaged: the defaults stand */ }

const listeners = new Set();
export function setOption(key, value) {
  if (options[key] === value || !VALID[key].includes(value)) return;
  options[key] = value;
  try { localStorage.setItem(KEY, JSON.stringify(options)); } catch { /* storage unavailable */ }
  for (const f of listeners) f(key, value);
}
export const onOption = f => { listeners.add(f); };

// Keys, d-pad and touch buttons know only full lock. At once they give a small correction, held they turn in to full lock
// within four tenths of a second; without that every tap throws the car from one side of the road to the other.
export const pressed = (v, to, dt) => {
  if (!to || v * to < 0) return to ? 0 : v < 0 ? Math.min(0, v + dt * 14) : Math.max(0, v - dt * 14);
  const step = dt * (Math.abs(v) < 0.4 ? 9 : 1.8); return Math.abs(to - v) < step ? to : v + Math.sign(to - v) * step;
};

export const coarse = matchMedia('(pointer: coarse)');
export const calm = matchMedia('(prefers-reduced-motion: reduce)');

// device: 'keys', 'pad' or 'touch', whichever was used last.
// menu: while a menu is open, the function that takes 'up', 'down', 'left', 'right', 'ok' and 'back'.
// say: shows a short message. rumble(strong, weak, ms): shakes the gamepad or the phone.
export const live = { device: coarse.matches ? 'touch' : 'keys', menu: null, say: () => {}, rumble: () => {}, onDevice: () => {} };
export function useDevice(name) {
  if (live.device === name) return;
  live.device = name; live.onDevice(name);
}
