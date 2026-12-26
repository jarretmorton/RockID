// Light, Dark or System, chosen in Settings (Appearance) and kept on this
// device. Light until someone picks: the light palette is made for reading
// outdoors in the sun. <html data-theme> always holds the theme shown; a small
// script in index.html sets it before first paint with the same key and rule.
// The header band is the same in both themes, so the phone's bars are too.
const KEY = 'rockid.theme';
const THEMES = [['light', 'Light'], ['dark', 'Dark'], ['system', 'System']];
const device = matchMedia('(prefers-color-scheme: dark)');

let pref = 'light';
try {
  const saved = localStorage.getItem(KEY);
  if (saved === 'dark' || saved === 'system') pref = saved;
} catch { /* blocked storage: Light */ }

function apply() {
  const dark = pref === 'dark' || (pref === 'system' && device.matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
}

export function mountTheme(box) {
  const buttons = THEMES.map(([id, name]) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = name;
    b.addEventListener('click', () => {
      pref = id;
      try { localStorage.setItem(KEY, id); } catch { /* lasts this visit only */ }
      apply();
      mark();
    });
    return b;
  });
  const mark = () => buttons.forEach((b, i) => b.setAttribute('aria-pressed', String(THEMES[i][0] === pref)));
  box.replaceChildren(...buttons);
  mark();
  apply();
  device.addEventListener('change', apply);
}
