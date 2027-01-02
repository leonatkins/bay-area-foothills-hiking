import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const { outputFiles } = await build({
  stdin: {
    contents: [
      "export * from './src/diegetic/gearRegistry';",
      "export { buildHorizonMountainSkirt } from './src/world/skyline';",
      "export { computeSolarPosition, findGoldenHourDecimalHours } from './src/world/ephemeris';",
    ].join('\n'),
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

const DISH_LAT = 37.4085;
const DISH_LON = -122.1795;

test('GEAR_CATALOG covers all 6 gear slots with starter defaults and >= 2 camera models', () => {
  const expectedSlots = ['camera', 'watch', 'binoculars', 'headlamp', 'compass', 'backpack'];
  assert.ok(Array.isArray(mod.GEAR_CATALOG) && mod.GEAR_CATALOG.length >= expectedSlots.length);

  for (const slot of expectedSlots) {
    const models = mod.getGearModelsBySlot(slot);
    assert.ok(models.length >= 1, `Expected at least 1 gear model for slot '${slot}'`);
    assert.ok(
      models.every((m) => m.slot === slot && typeof m.id === 'string' && m.displayName.length > 0),
      `Invalid gear model metadata for slot '${slot}'`
    );

    const def = mod.getDefaultGearModel(slot);
    assert.equal(def.slot, slot, `Default model slot mismatch for '${slot}'`);
    assert.equal(
      def.starterUnlocked,
      true,
      `Default gear model '${def.id}' for slot '${slot}' must have starterUnlocked === true`
    );
  }

  const cameras = mod.getGearModelsBySlot('camera');
  assert.ok(
    cameras.length >= 2,
    `Expected >= 2 camera models in GEAR_CATALOG, got ${cameras.length}`
  );
});

test('buildHorizonMountainSkirt builds a valid non-empty THREE.Mesh with zero NaN vertices', () => {
  const mesh = mod.buildHorizonMountainSkirt(180, 1337);
  assert.ok(mesh && mesh.isMesh, 'buildHorizonMountainSkirt must return a THREE.Mesh');
  const pos = mesh.geometry.getAttribute('position');
  assert.ok(pos && pos.count > 100, `Expected dense mountain skirt vertices, got ${pos?.count}`);
  for (let i = 0; i < pos.array.length; i++) {
    assert.ok(Number.isFinite(pos.array[i]), `Non-finite vertex coordinate at index ${i}`);
  }
  const idx = mesh.geometry.getIndex();
  if (idx) {
    assert.ok(idx.count > 100, 'Expected non-empty index buffer');
    for (let i = 0; i < idx.array.length; i++) {
      assert.ok(idx.array[i] < pos.count, `Out-of-range index ${idx.array[i]} >= ${pos.count}`);
    }
  }
  mesh.geometry.dispose();
  if (Array.isArray(mesh.material)) mesh.material.forEach((m) => m.dispose());
  else mesh.material.dispose();
});

test('findGoldenHourDecimalHours resolves both afternoon (morning=false) and morning (morning=true) 4.8 deg elevation', () => {
  for (const doy of [1, 172]) {
    const afternoonH = mod.findGoldenHourDecimalHours(DISH_LAT, DISH_LON, doy, 4.8, false);
    assert.ok(
      afternoonH > 14,
      `DOY ${doy} expected afternoon golden hour > 14h, got ${afternoonH.toFixed(3)}h`
    );
    const afternoonSolar = mod.computeSolarPosition(DISH_LAT, DISH_LON, doy, afternoonH);
    const afternoonDeg = (afternoonSolar.elevationRad * 180) / Math.PI;
    assert.ok(
      Math.abs(afternoonDeg - 4.8) <= 0.15,
      `DOY ${doy} afternoon golden hour expected 4.8° ± 0.15°, got ${afternoonDeg.toFixed(3)}°`
    );

    const morningH = mod.findGoldenHourDecimalHours(DISH_LAT, DISH_LON, doy, 4.8, true);
    assert.ok(
      morningH < 10,
      `DOY ${doy} expected morning golden hour < 10h, got ${morningH.toFixed(3)}h`
    );
    const morningSolar = mod.computeSolarPosition(DISH_LAT, DISH_LON, doy, morningH);
    const morningDeg = (morningSolar.elevationRad * 180) / Math.PI;
    assert.ok(
      Math.abs(morningDeg - 4.8) <= 0.15,
      `DOY ${doy} morning golden hour expected 4.8° ± 0.15°, got ${morningDeg.toFixed(3)}°`
    );
  }
});
