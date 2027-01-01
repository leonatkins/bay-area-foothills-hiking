import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const { outputFiles } = await build({
  stdin: {
    contents: "export * from './src/world/ephemeris'; export * from './src/world/assetCache';",
    resolveDir: process.cwd(),
  },
  bundle: true,
  write: false,
  platform: 'node',
  format: 'esm',
});
const mod = await import(
  'data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64')
);

const LAT = 37.4085;
const LON = -122.1795;

test('computeSolarPosition follows real Bay Area seasonal and diurnal geometry', () => {
  const winterNoonH = mod.findSolarNoonDecimalHours(LAT, LON, 1);
  const summerNoonH = mod.findSolarNoonDecimalHours(LAT, LON, 172);
  const winterNoon = mod.computeSolarPosition(LAT, LON, 1, winterNoonH);
  const summerNoon = mod.computeSolarPosition(LAT, LON, 172, summerNoonH);

  assert.ok(summerNoon.elevationRad > winterNoon.elevationRad + 0.7, 'Summer noon must be far higher than winter noon');
  assert.ok(winterNoon.dir.z > 0.7, `Noon sun at 37.4°N must lie due South (+Z), got z=${winterNoon.dir.z}`);
  assert.ok(summerNoon.dir.z > 0.2, `Summer noon sun at 37.4°N must lie South (+Z), got z=${summerNoon.dir.z}`);

  const morning = mod.computeSolarPosition(LAT, LON, 172, 8.0);
  const afternoon = mod.computeSolarPosition(LAT, LON, 172, 18.0);
  assert.ok(morning.dir.x > 0.4, 'Morning sun should be East (+X)');
  assert.ok(afternoon.dir.x < -0.4, 'Afternoon sun should be West (-X)');
});

test('findGoldenHourDecimalHours resolves ~7.5 deg elevation across winter and summer', () => {
  for (const doy of [1, 172]) {
    const h = mod.findGoldenHourDecimalHours(LAT, LON, doy, 7.5);
    const { elevationRad } = mod.computeSolarPosition(LAT, LON, doy, h);
    const deg = (elevationRad * 180) / Math.PI;
    assert.ok(Math.abs(deg - 7.5) < 0.25, `DOY ${doy} expected ~7.5° golden hour, got ${deg.toFixed(2)}°`);
  }
});

test('computeLunarPosition returns unit vector and valid phase fraction', () => {
  const lunar = mod.computeLunarPosition(LAT, LON, 1, 22.0, 9862.5);
  assert.ok(Math.abs(lunar.dir.length() - 1) < 1e-4);
  assert.ok(lunar.phaseFrac >= 0 && lunar.phaseFrac <= 1);
});

test('BRIGHT_STARS catalog includes Polaris, Sirius, Vega and builds NaN-free geometry', () => {
  assert.ok(mod.BRIGHT_STARS.some(([, dec]) => dec > 89), 'Catalog must include Polaris');
  assert.ok(mod.BRIGHT_STARS.some(([, , mag]) => mag < -1), 'Catalog must include Sirius');
  assert.ok(mod.BRIGHT_STARS.length >= 60);

  const geo = mod.buildRealStarfieldGeometry(52000);
  const pos = geo.getAttribute('position');
  assert.equal(pos.count, mod.BRIGHT_STARS.length);
  for (let i = 0; i < pos.array.length; i++) {
    assert.ok(Number.isFinite(pos.array[i]), `Non-finite vertex coord at index ${i}`);
  }
  geo.dispose();
});

test('cachedFetch, prefetchAssetTier, and clearAssetCache handle CacheStorage and fallback cleanly', async () => {
  const store = new Map();
  let netCalls = 0;
  const mockCache = {
    match: async (url) => store.get(url),
    put: async (url, res) => { store.set(url, res); },
  };
  const mockStorage = {
    open: async () => mockCache,
    delete: async (name) => {
      if (name === mod.ASSET_CACHE_NAME) { store.clear(); return true; }
      return false;
    },
  };
  const mockFetch = async (url) => {
    netCalls++;
    return new Response(`body:${url}`, { status: 200 });
  };

  const url = 'https://example.test/shared/dish/manifest.json';
  const r1 = await mod.cachedFetch(url, mockStorage, mockFetch);
  assert.equal(await r1.text(), `body:${url}`);
  const r2 = await mod.cachedFetch(url, mockStorage, mockFetch);
  assert.equal(await r2.text(), `body:${url}`);
  assert.equal(netCalls, 1, 'Second fetch must hit CacheStorage');

  const pref = await mod.prefetchAssetTier([url, 'https://example.test/shared/a.bin'], mockStorage, mockFetch);
  assert.equal(pref.cached, 1);
  assert.equal(pref.skipped, 1);

  assert.equal(await mod.clearAssetCache(mockStorage), true);
  assert.equal(store.size, 0);

  // Graceful fallback without CacheStorage
  const r3 = await mod.cachedFetch('data:text/plain,ok', undefined, mockFetch);
  assert.equal(await r3.text(), 'body:data:text/plain,ok');
});
