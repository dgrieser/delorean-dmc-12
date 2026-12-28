// Resizable control panel: drag the latch to set any height (down to only the latch showing),
// tap the latch to unfold to the default height or to fold away.
const KEY = 'dmc12.panelHeight';

export function initPanel(rack, grip) {
  const rail = grip.parentElement;
  const gripH = () => rail.offsetHeight + 2;
  const maxH = () => Math.max(gripH(), innerHeight - parseFloat(getComputedStyle(rack).bottom) - 12);
  const defaultH = () => Math.min(maxH(), rack.offsetWidth > innerWidth * .7 ? Math.round(innerHeight * .44) : 780);
  let h = 0, drag = null, auto = true;

  function set(v, { save = true } = {}) {
    const min = gripH(), max = maxH();
    h = Math.max(min, Math.min(max, v));
    rack.style.height = h + 'px';
    rack.classList.toggle('folded', h <= min + 2);
    grip.setAttribute('aria-valuenow', String(Math.round((h - min) / Math.max(1, max - min) * 100)));
    if (save) {
      auto = false;
      try { localStorage.setItem(KEY, String(Math.round(h))); } catch { /* storage unavailable */ }
    }
  }
  const isFolded = () => rack.classList.contains('folded');
  const fold = () => set(gripH());
  const open = () => set(defaultH());
  const toggle = () => (isFolded() ? open() : fold());
  const resize = () => {
    if (rail.offsetHeight) set(isFolded() ? gripH() : auto ? defaultH() : h, { save: false });
  };
  let saved = NaN;
  try { saved = parseFloat(localStorage.getItem(KEY)); } catch { /* storage unavailable */ }
  auto = !Number.isFinite(saved);
  set(auto ? defaultH() : saved, { save: false });

  grip.addEventListener('pointerdown', e => {
    if (e.button !== undefined && e.button !== 0) return;
    drag = { y: e.clientY, h, moved: false, id: e.pointerId };
    grip.setPointerCapture?.(e.pointerId);
    e.preventDefault();
  });
  grip.addEventListener('pointermove', e => {
    if (!drag || e.pointerId !== drag.id) return;
    const dy = e.clientY - drag.y;
    if (!drag.moved && Math.abs(dy) < 5) return;
    if (!drag.moved) { drag.moved = true; rack.classList.add('dragging'); }
    set(drag.h - dy, { save: false });
  });
  const end = e => {
    if (!drag || (e && e.pointerId !== drag.id)) return;
    rack.classList.remove('dragging');
    if (!drag.moved) toggle();
    else if (h < gripH() + 48) fold();          // released near the bottom: tuck away
    else set(h);
    drag = null;
  };
  grip.addEventListener('pointerup', end);
  grip.addEventListener('pointercancel', end);
  grip.addEventListener('lostpointercapture', end);
  grip.addEventListener('keydown', e => {
    if (['Enter', ' ', 'ArrowUp', 'ArrowDown'].includes(e.key)) e.stopPropagation();
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); set(h + 60); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); set(h - 60); }
  });
  addEventListener('resize', resize);
  new ResizeObserver(resize).observe(rail);
  function reset() {
    try { localStorage.removeItem(KEY); } catch { /* session only */ }
    auto = true; set(defaultH(), { save: false });
  }
  return { reset, toggle, resize, fold, open, set, get height() { return h; }, get folded() { return isFolded(); } };
}
