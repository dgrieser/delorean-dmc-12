// The browser chooses the first language. Only an explicit change overrides it.
const key = 'dmc12.language';
const browser = /^de(?:-|$)/i.test(navigator.language) ? 'de' : 'en';
export let language = browser;
try {
  const saved = localStorage.getItem(key);
  if (saved === 'en' || saved === 'de') language = saved;
} catch { /* private browsing */ }
export const tr = (en, de) => language === 'de' ? de : en;

export function loadingText(progress) {
  if (progress >= 1) return tr('Ready', 'Bereit');
  const percent = Math.min(99, Math.round(progress * 100));
  return tr(`Loading… ${percent}%`, `Wird geladen … ${percent} %`);
}

// Keep the controls themselves (including focus, pointer captures and listeners)
// intact when relabelling a panel. Only leaf elements carry data-de.
export function translate(root) {
  for (const el of root.querySelectorAll('[data-de]')) {
    el.dataset.en ??= el.textContent;
    el.textContent = tr(el.dataset.en, el.dataset.de);
  }
  for (const el of root.querySelectorAll('[data-label-de]')) {
    el.dataset.labelEn ??= el.getAttribute('aria-label');
    const label = tr(el.dataset.labelEn, el.dataset.labelDe);
    el.setAttribute('aria-label', label);
    if (el.hasAttribute('title')) el.title = label;
  }
}

export function changeLanguage(next) {
  language = next || browser;
  document.documentElement.lang = language;
  try { if (next) localStorage.setItem(key, language); else localStorage.removeItem(key); } catch { /* session only */ }
}
document.documentElement.lang = language;
