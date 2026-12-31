// Bundle the current Web Edition for local file:// play without running a server.
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { extname } from 'node:path';
import { fileURLToPath } from 'node:url';

process.chdir(fileURLToPath(new URL('..', import.meta.url)));
const types = { '.glb': 'model/gltf-binary', '.webp': 'image/webp', '.json': 'application/json', '.bin': 'application/octet-stream' };
const assets = {};
async function pack(dir) {
  for (const item of await readdir('dist/shared/' + dir, { withFileTypes: true })) {
    const name = dir + item.name;
    if (item.isDirectory()) {
      await pack(name + '/');
    } else if (types[extname(name)]) {
      const bytes = await readFile('dist/shared/' + name);
      assets[name] = 'data:' + types[extname(name)] + ';base64,' + bytes.toString('base64');
    }
  }
}
await pack('');
if (!assets['dish/dish_manifest.json']) throw new Error('Missing Stanford Dish assets');

let html = await readFile('dist/index.html', 'utf8');
const script = html.match(/<script type="module"[^>]* src="(\/assets\/[^"]+\.js)"><\/script>/);
const style = html.match(/<link rel="stylesheet"[^>]* href="(\/assets\/[^"]+\.css)"[^>]*>/);
if (!script || !style) throw new Error('Unexpected Vite entry layout');
const js = await readFile('dist' + script[1], 'utf8');
const css = await readFile('dist' + style[1], 'utf8');
const license = await readFile('node_modules/three/LICENSE', 'utf8');
html = html
  .replace(/<link\b[^>]*href="https:\/\/fonts\.[^>]+>/g, '')
  .replace(style[0], () => '<style>' + css + '</style>')
  .replace(script[0], () => [
    '<!-- Three.js\n' + license + '\nMap data © OpenStreetMap contributors (https://www.openstreetmap.org/copyright). Terrain from USGS. CC0 materials from Poly Haven. -->',
    '<script type="module">',
    'window.__HIKE_ASSETS__=' + JSON.stringify(assets).replaceAll('<', '\\u003c') + ';',
    js.replace(/<\/script/gi, '<\\/script'),
    '</script>',
  ].join('\n'));
if (/<(?:script|link)\b[^>]*(?:src|href)="\/assets\//.test(html)) throw new Error('Unbundled asset');
await mkdir('playtest', { recursive: true });
await writeFile('playtest/Bay-Area-Foothills.html', html);
console.log('Built playtest/Bay-Area-Foothills.html with', Object.keys(assets).length, 'assets');
