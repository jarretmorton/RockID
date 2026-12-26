// icons.js — the line icons used below the banner (the banner's own are in
// index.html), in the same style: a 24px grid, 1.75 stroke, round caps, the
// text's colour. No emoji or symbols: those look different on every device.
const PATHS = {
  camera: '<path d="M4 8.5h3.2L8.8 6h6.4l1.6 2.5H20a1 1 0 0 1 1 1V18a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9.5a1 1 0 0 1 1-1z"/><circle cx="12" cy="13.3" r="3.4"/>',
  redo: '<path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3L19.5 9"/><path d="M19.5 4.5V9H15"/>',
  library: '<path d="M4.5 4.5v15M8.5 7.5v12M12.5 6v13.5M15.8 6.6l4 13"/>',
  rock: '<path d="M3.5 15.5 7 8l6-3 6 4.5 1.5 6.5-5 3.5H7z"/><path d="M7 8l3.5 5L19 9.5M10.5 13 9 19.5"/>',
};

export function icon(name, size = 16) {
  const box = document.createElement('span');
  box.innerHTML = `<svg class="icon" viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${PATHS[name]}</svg>`;
  return box.firstChild;
}

// Fills every data-icon="name" in the page.
export function fillIcons(root = document) {
  root.querySelectorAll('[data-icon]').forEach((n) => n.replaceChildren(icon(n.dataset.icon)));
}
