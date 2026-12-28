import { build } from 'vite';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const result = await build({
  configFile: false,
  build: { write: false, target: 'es2022', rollupOptions: { input: 'src/hike.ts' } },
});
const code = result.output.find(item => item.isEntry).code;
const data = (file, mime) =>
  'data:' + mime + ';base64,' + readFileSync('public/' + file).toString('base64');
const manifest = JSON.parse(readFileSync('public/shared/dish/dish_manifest.json','utf8'));
const files = [
  'dish/dish_manifest.json', 'dish/height_513.bin', 'dish/dish_instances.bin',
  ...['SunsetClouds','SpringMeadow','DishAsphalt','FoothillDirt'].map(n => 'common/textures/T_'+n+'_Albedo.webp'),
  ...['oak_live_0','oak_blue_1','coyote_brush_0','wild_oat_0',
    ...manifest.assetTypes.filter(n => n.startsWith('landmark_'))].map(n => 'common/models/'+n+'.glb'),
];
const assets = Object.fromEntries(files.map(file => [
  file, data('shared/'+file, file.endsWith('.webp') ? 'image/webp' : 'application/octet-stream')
]));
const html = readFileSync('index.html','utf8')
  .replace('/breeze.mp3',data('breeze.mp3','audio/mpeg'))
  .replace('<script type="module" src="/src/hike.ts"></script>',() =>
    `<script type="module">window.hikeAssets=${JSON.stringify(assets)};\n${code.replaceAll('</script','<\\/script')}</script>`);
mkdirSync('dist',{recursive:true});
writeFileSync('dist/Stanford-Dish.html',html);
