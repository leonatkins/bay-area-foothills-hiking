import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';

const { outputFiles } = await build({
  stdin: {
    contents: [
      "export * from './src/world/aircraft';",
      "export * from './src/world/colliders';",
      "export { generateDishCattleSites } from './src/world/wildlife';",
      "export { RealHeightmapTerrain } from './src/world/realTerrain';",
      "export { BAY_AREA_TRAILS } from './src/trails/trailData';",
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
const DISH_MID_ELEV_M = 128;

test('gpsToLocalENU preserves canonical Three.js ENU signs (+X=East, -Z=North, +Y=Up)', () => {
  const origin = mod.gpsToLocalENU(DISH_LAT, DISH_LON, DISH_MID_ELEV_M, DISH_LAT, DISH_LON, DISH_MID_ELEV_M);
  assert.equal(origin.x, 0);
  assert.equal(origin.y, 0);
  assert.equal(origin.z + 0, 0);

  const east = mod.gpsToLocalENU(DISH_LAT, DISH_LON + 0.01, DISH_MID_ELEV_M, DISH_LAT, DISH_LON, DISH_MID_ELEV_M);
  assert.ok(east.x > 800 && east.x < 950, `Expected +0.01° lon ~885 m East (+X), got x=${east.x}`);
  assert.equal(east.z + 0, 0);
  assert.equal(east.y, 0);

  const west = mod.gpsToLocalENU(DISH_LAT, DISH_LON - 0.01, DISH_MID_ELEV_M, DISH_LAT, DISH_LON, DISH_MID_ELEV_M);
  assert.ok(west.x < -800 && west.x > -950, `Expected -0.01° lon West (-X), got x=${west.x}`);

  const north = mod.gpsToLocalENU(DISH_LAT + 0.01, DISH_LON, DISH_MID_ELEV_M, DISH_LAT, DISH_LON, DISH_MID_ELEV_M);
  assert.ok(north.z < -1050 && north.z > -1150, `Expected +0.01° lat ~1110 m North (-Z), got z=${north.z}`);
  assert.equal(north.x, 0);

  const south = mod.gpsToLocalENU(DISH_LAT - 0.01, DISH_LON, DISH_MID_ELEV_M, DISH_LAT, DISH_LON, DISH_MID_ELEV_M);
  assert.ok(south.z > 1050 && south.z < 1150, `Expected -0.01° lat South (+Z), got z=${south.z}`);

  const up = mod.gpsToLocalENU(DISH_LAT, DISH_LON, DISH_MID_ELEV_M + 1250, DISH_LAT, DISH_LON, DISH_MID_ELEV_M);
  assert.equal(up.y, 1250, 'Upward altitude delta must map to +Y');

  const down = mod.gpsToLocalENU(DISH_LAT, DISH_LON, DISH_MID_ELEV_M - 40, DISH_LAT, DISH_LON, DISH_MID_ELEV_M);
  assert.equal(down.y, -40, 'Downward altitude delta must map to -Y');
});

test('computeAcousticDelayAndDoppler enforces 343 m/s lag and classical Doppler shift', () => {
  assert.equal(mod.SPEED_OF_SOUND_MPS, 343);
  const listener = { x: 0, y: 0, z: 0 };

  // Approaching aircraft along -X toward listener
  const approachPos = { x: 686, y: 343, z: 0 };
  const approachVel = { x: -120, y: 0, z: 0 };
  const approach = mod.computeAcousticDelayAndDoppler(approachPos, approachVel, listener);
  const expectedDist = Math.hypot(686, 343, 0);
  const expectedDelay = expectedDist / 343;

  assert.ok(Math.abs(approach.distanceM - expectedDist) < 1e-9);
  assert.ok(Math.abs(approach.delaySec - expectedDelay) < 1e-12, `Expected delaySec = d / 343`);
  assert.ok(Math.abs(approach.delayedPos.x - (approachPos.x - approachVel.x * expectedDelay)) < 1e-9);
  assert.ok(Math.abs(approach.delayedPos.y - (approachPos.y - approachVel.y * expectedDelay)) < 1e-9);
  assert.ok(Math.abs(approach.delayedPos.z - (approachPos.z - approachVel.z * expectedDelay)) < 1e-9);
  assert.ok(approach.dopplerRatio > 1.05, `Approaching aircraft must shift up (> 1), got ${approach.dopplerRatio}`);

  // Receding aircraft moving away along +X
  const recedePos = { x: 686, y: 343, z: 0 };
  const recedeVel = { x: 120, y: 0, z: 0 };
  const recede = mod.computeAcousticDelayAndDoppler(recedePos, recedeVel, listener);
  assert.ok(Math.abs(recede.delaySec - expectedDist / 343) < 1e-12);
  assert.ok(Math.abs(recede.delayedPos.x - (recedePos.x - recedeVel.x * recede.delaySec)) < 1e-9);
  assert.ok(recede.dopplerRatio < 0.95, `Receding aircraft must shift down (< 1), got ${recede.dopplerRatio}`);

  // Perpendicular emission geometry: velocity orthogonal to (listener - delayedPos) => dopplerRatio ≈ 1
  const vPerp = 70;
  const alt = 1200;
  const beta = vPerp / 343;
  const perpX = (alt * beta) / Math.sqrt(1 - beta * beta);
  const perp = mod.computeAcousticDelayAndDoppler(
    { x: perpX, y: alt, z: 0 },
    { x: vPerp, y: 0, z: 0 },
    listener
  );
  assert.ok(Math.abs(perp.delayedPos.x) < 1e-6, 'Emission point must lie directly overhead');
  assert.ok(
    Math.abs(perp.dopplerRatio - 1) < 1e-6,
    `Perpendicular aircraft must have dopplerRatio ≈ 1, got ${perp.dopplerRatio}`
  );
});

test('MAX_VISIBLE_AIRCRAFT keeps airspace sparse (<= 2)', () => {
  assert.ok(
    mod.MAX_VISIBLE_AIRCRAFT >= 1 && mod.MAX_VISIBLE_AIRCRAFT <= 2,
    `Expected sparse MAX_VISIBLE_AIRCRAFT <= 2, got ${mod.MAX_VISIBLE_AIRCRAFT}`
  );
});

test('generateDishCattleSites places 10 cattle strictly off-road, clear of Dish, and outside Shot 02/06 ridge box', async () => {
  const manifest = JSON.parse(await readFile('public/shared/dish/dish_manifest.json', 'utf8'));
  const heights = await readFile('public/shared/dish/height_513.bin');
  const heightU16 = new Uint16Array(heights.buffer, heights.byteOffset, heights.length / 2);
  const dishTrail = mod.BAY_AREA_TRAILS.find((t) => t.id === 'dish-trail');
  assert.ok(dishTrail, 'dish-trail definition must exist');

  const terrain = new mod.RealHeightmapTerrain(dishTrail, { manifest, heightU16, instances: [] });
  const sites = mod.generateDishCattleSites(terrain);

  assert.equal(sites.length, 10, `Expected exactly 10 Dish cattle sites, got ${sites.length}`);
  for (let i = 0; i < sites.length; i++) {
    const s = sites[i];
    const roadDist = terrain.queryTrail(s.x, s.z).dist;
    const dishDist = Math.hypot(s.x - 10, s.z - 140);
    const inRidgeBox = s.x >= -20 && s.x <= 125 && s.z >= 65 && s.z <= 160;

    assert.ok(roadDist > 18, `Cow #${i} at (${s.x.toFixed(1)}, ${s.z.toFixed(1)}) is ${roadDist.toFixed(1)}m from road (must be > 18m)`);
    assert.ok(dishDist > 55, `Cow #${i} at (${s.x.toFixed(1)}, ${s.z.toFixed(1)}) is ${dishDist.toFixed(1)}m from Dish (must be > 55m)`);
    assert.equal(inRidgeBox, false, `Cow #${i} at (${s.x.toFixed(1)}, ${s.z.toFixed(1)}) intrudes on Shot 02/06 ridge box`);
    assert.ok(s.breed === 'angus' || s.breed === 'hereford', `Unexpected cattle breed: ${s.breed}`);
  }
});

test('CollisionWorld resolves circle, oriented box, and gate wing colliders smoothly without penetration', () => {
  const playerR = 0.45;

  // 1. Circle collider
  const world = new mod.CollisionWorld();
  world.addCircle(10, -5, 1.2);
  const missCircle = world.resolvePosition(14, -5, playerR);
  assert.equal(missCircle.collided, false);
  assert.equal(missCircle.x, 14);
  assert.equal(missCircle.z, -5);

  const hitCircle = world.resolvePosition(10.8, -5.2, playerR);
  assert.equal(hitCircle.collided, true);
  const circleDist = Math.hypot(hitCircle.x - 10, hitCircle.z - -5);
  assert.ok(circleDist >= 1.2 + playerR - 1e-4, `Expected clearance >= ${1.2 + playerR}, got ${circleDist}`);

  // 2. Oriented box collider (rotated 35 deg)
  const boxWorld = new mod.CollisionWorld();
  const rotY = (35 * Math.PI) / 180;
  const cx = 30;
  const cz = 20;
  const halfW = 3.0;
  const halfD = 0.6;
  boxWorld.addOrientedBox(cx, cz, halfW, halfD, rotY);

  const cosR = Math.cos(rotY);
  const sinR = Math.sin(rotY);
  const toWorld = (lx, lz) => ({
    x: cx + lx * cosR + lz * sinR,
    z: cz - lx * sinR + lz * cosR,
  });
  const toLocal = (wx, wz) => {
    const dx = wx - cx;
    const dz = wz - cz;
    return {
      lx: dx * cosR - dz * sinR,
      lz: dx * sinR + dz * cosR,
    };
  };

  // Penetrating near the rotated long wall and inside center
  for (const probe of [toWorld(1.1, 0.7), toWorld(0, 0), toWorld(-2.9, -0.5)]) {
    const res = boxWorld.resolvePosition(probe.x, probe.z, playerR);
    assert.equal(res.collided, true);
    const loc = toLocal(res.x, res.z);
    const clampedX = Math.max(-halfW, Math.min(halfW, loc.lx));
    const clampedZ = Math.max(-halfD, Math.min(halfD, loc.lz));
    const distFromBox = Math.hypot(loc.lx - clampedX, loc.lz - clampedZ);
    assert.ok(
      distFromBox >= playerR - 1e-4,
      `Resolved point still penetrated oriented box: clearance=${distFromBox}`
    );
    // Re-resolving must be stable (zero residual penetration)
    const again = boxWorld.resolvePosition(res.x, res.z, playerR);
    assert.ok(Math.hypot(again.x - res.x, again.z - res.z) < 1e-5);
  }

  // 3. Gate wing colliders (matches landmark_gate in sharedAssets.ts: posts at ±2.6m, wings at ±3.6m)
  const gateWorld = new mod.CollisionWorld();
  const gateX = -40;
  const gateZ = 15;
  const gateRot = 0.52;
  gateWorld.addLocalCircle(gateX, gateZ, gateRot, -2.6, 0, 0.35);
  gateWorld.addLocalCircle(gateX, gateZ, gateRot, 2.6, 0, 0.35);
  gateWorld.addLocalBox(gateX, gateZ, gateRot, -3.6, 0, 1.2, 0.25);
  gateWorld.addLocalBox(gateX, gateZ, gateRot, 3.6, 0, 1.2, 0.25);

  const gCos = Math.cos(gateRot);
  const gSin = Math.sin(gateRot);
  const gateLocalToWorld = (lx, lz) => ({
    x: gateX + lx * gCos + lz * gSin,
    z: gateZ - lx * gSin + lz * gCos,
  });

  // Walking through the open 4.5m center gate gap succeeds cleanly
  const centerPass = gateLocalToWorld(0, 0);
  const passRes = gateWorld.resolvePosition(centerPass.x, centerPass.z, playerR);
  assert.equal(passRes.collided, false, 'Center gate opening must stay walkable');

  // Walking into left and right gate wings is blocked and pushed out smoothly
  for (const side of [-3.6, 3.6]) {
    const hitPt = gateLocalToWorld(side, 0.15);
    const res = gateWorld.resolvePosition(hitPt.x, hitPt.z, playerR);
    assert.equal(res.collided, true, `Gate wing at lx=${side} must block player`);
    const dx = res.x - gateX;
    const dz = res.z - gateZ;
    const resolvedLz = dx * gSin + dz * gCos;
    assert.ok(
      Math.abs(resolvedLz) >= 0.25 + playerR - 1e-4,
      `Gate wing push must clear halfD+playerR (${0.25 + playerR}), got |lz|=${Math.abs(resolvedLz)}`
    );
  }
});
