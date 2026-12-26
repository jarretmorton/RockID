// Small checks on the files themselves. Run with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const exists = (path) => existsSync(new URL(`../${path}`, import.meta.url));
const html = read('index.html');
const main = read('js/main.js');
const scripts = readdirSync(new URL('../js/', import.meta.url)).filter((f) => f.endsWith('.js'));

test('the version is the same everywhere', () => {
  const version = main.match(/APP_VERSION = '([\d.]+)'/)[1];
  const stamped = [...html.matchAll(/(?:href|src)="[^"]+\?v=([\d.]+)"/g)].map((m) => m[1]);
  assert.deepEqual(stamped, [version, version], 'styles.css and js/main.js in index.html carry ?v=');
});

test('every script main.js loads is in the version list in index.html', () => {
  const listed = html.match(/\[([^\]]+)\]\.forEach\(function \(name\)/)[1].match(/[\w-]+/g).sort();
  const files = scripts.map((f) => f.replace('.js', '')).filter((f) => f !== 'main').sort();
  assert.deepEqual(listed, files);
});

test('every import names a file and something it exports', () => {
  for (const file of scripts) {
    for (const [, names, from] of read(`js/${file}`).matchAll(/^import\s+(?:\{([^}]*)\}|\* as \w+)\s+from '\.\/([^']+)'/gm)) {
      assert.ok(exists(`js/${from}`), `${file} imports ${from}`);
      const source = read(`js/${from}`);
      for (const name of (names || '').split(',').map((n) => n.trim().split(' as ')[0]).filter(Boolean)) {
        assert.match(source, new RegExp(`^export (async )?(function|const|let|class) ${name}\\b`, 'm'), `${file} imports ${name} from ${from}`);
      }
    }
  }
});

test('every element main.js looks up is in index.html', () => {
  const ids = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));
  const wanted = [...main.matchAll(/\$\('([\w-]+)'\)|'(screen-[\w-]+)'/g)].map((m) => m[1] || m[2]);
  assert.deepEqual([...new Set(wanted)].filter((id) => !ids.has(id)), []);
});

test('the icons and manifest exist', () => {
  const { icons } = JSON.parse(read('manifest.webmanifest'));
  const linked = [...html.matchAll(/<link rel="(?:icon|apple-touch-icon|manifest)"[^>]*href="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(icons.length && linked.length);
  for (const path of [...icons.map((i) => i.src), ...linked]) assert.ok(exists(path), path);
});
