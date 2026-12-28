import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'vite';
import { PerspectiveCamera } from 'three';

// Exercise the production TypeScript against the actual Dish bundle, without a GPU.
const vite = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom' });
try {
  const store = new Map();
  Object.defineProperty(globalThis, 'localStorage', { value: {
    getItem: key => store.get(key) ?? null,
    setItem: (key, value) => store.set(key, value),
  }, configurable: true });
  globalThis.window = new EventTarget();
  globalThis.document = new EventTarget();
  const load = path => vite.ssrLoadModule('/src/' + path + '.ts');
  const { BAY_AREA_TRAILS } = await load('trails/trailData');
  const { ProgressionManager } = await load('game/progression');
  const { RealHeightmapTerrain } = await load('world/realTerrain');
  const { FirstPersonController, hikingPace } = await load('player/firstPersonController');
  const { CollisionWorld } = await load('world/colliders');
  const manifest = JSON.parse(await readFile('public/shared/dish/dish_manifest.json', 'utf8'));
  const heights = await readFile('public/shared/dish/height_513.bin');
  const heightU16 = new Uint16Array(heights.buffer, heights.byteOffset, heights.length / 2);
  const trail = BAY_AREA_TRAILS.find(t => t.id === manifest.trailId);
  const terrain = new RealHeightmapTerrain(trail, { manifest, heightU16, instances: [] });
  const ids = manifest.landmarks.map(l => l.id);
  assert.deepEqual(trail.landmarks.map(l => l.id), ids);
  assert.equal(new Set(ids).size, ids.length);
  assert.deepEqual(terrain.landmarks.map(l => l.def.t), manifest.landmarks.map(l => l.t));
  assert.deepEqual(trail.landmarks.map(l => l.t), manifest.landmarks.map(l => l.t));
  const { trailDistances, DISTANCE_RANGE_M } = await load('world/trailDistance');
  const mask = trailDistances(terrain.samples, manifest.worldSizeM);
  const { width, data } = mask.image;
  const texel = n => Math.floor(width * (n / manifest.worldSizeM + 0.5));
  for (const { x, z } of terrain.samples) {
    const distance = data[texel(z) * width + texel(x)] * DISTANCE_RANGE_M / 255;
    assert.ok(distance < 0.8, 'Paving disconnected from Trail');
  }
  assert.equal(data[0], 255, 'Outside terrain marked as paved');
  mask.dispose();
  console.log('PASS • Trail paving follows all route samples');

  const progress = new ProgressionManager();
  const { WildlifeSystem } = await load('world/wildlife');
  const wildlife = new WildlifeSystem(terrain);
  wildlife.update(0.01, 1, 0, 0, 0);
  const view = new PerspectiveCamera();
  const target = wildlife.group.children[0].position;
  view.position.copy(target);
  view.position.z += 10;
  view.lookAt(target);
  const sighting = wildlife.findSpottedInView(view);
  assert.equal(sighting?.species, 'red-tailed-hawk');
  assert.equal(progress.recordWildlife(sighting.species, trail.shortName), true);
  assert.equal(new ProgressionManager().getData().wildlife[sighting.species].sightings, 1);
  wildlife.dispose();
  console.log('PASS • Binoculars target and saved Wildlife sighting');
  progress.onTrailLoaded(trail, ids[0]);
  assert.equal(progress.recordLandmark(trail.id, terrain.landmarks[0]), 'visited');
  progress.onFastTravel(ids[1]);
  progress.onWalkStep(41, 0.02, 300, 0.05);
  assert.equal(progress.getData().entries[ids[0]].tier, 'visited', 'Walking elsewhere credited the Trailhead');
  for (const lm of terrain.landmarks) {
    assert.equal(progress.recordLandmark(trail.id, lm), 'hiked');
  }
  const restored = new ProgressionManager();
  assert.equal(restored.isTrailCompleted(trail), true);
  assert.equal(restored.getTrailStats(trail).hiked, ids.length);
  const player = new FirstPersonController(new PerspectiveCamera(), new EventTarget(), {
    onWalkStep: (...args) => restored.onWalkStep(...args),
  });
  const gate = terrain.landmarks[0];
  const colliders = new CollisionWorld();
  const yaw = -Math.atan2(gate.tangent.x, -gate.tangent.z);
  for (const x of [-2.6, 2.6]) {
    colliders.addLocalCircle(gate.teleportPos.x, gate.teleportPos.z, yaw, x, 0, 0.35);
  }
  player.setTerrain(terrain, colliders);
  const input = (type, code) => window.dispatchEvent(Object.assign(new Event(type), { code }));
  player.teleportToPoint(gate.teleportPos.x - gate.tangent.x, gate.teleportPos.z - gate.tangent.z,
    gate.tangent.x, gate.tangent.z);
  input('keydown', 'KeyW');
  for (let i = 0; i < 20; i++) player.update(0.05);
  input('keyup', 'KeyW');
  const position = player.getSnapshot();
  assert.ok(position.distanceWalkedMiles > 0);
  const forward = (position.x - gate.teleportPos.x) * gate.tangent.x +
    (position.z - gate.teleportPos.z) * gate.tangent.z;
  assert.ok(forward > 0, 'Starting gate blocks the center of the Trail');
  console.log('PASS • Walk between the Trailhead gate posts');
  restored.flush();
  assert.ok(new ProgressionManager().getData().totalMilesHiked > 0.02, 'Short walk was lost on save');
  assert.equal(hikingPace(1.5, 0, 'paved', false), 1.5);
  assert.ok(hikingPace(1.5, -0.05, 'paved', false) > 1.5);
  for (const slope of [-0.25, 0.25]) assert.ok(hikingPace(1.5, slope, 'paved', false) < 1.5);
  assert.ok(hikingPace(1.5, 0, 'gravel', true) < hikingPace(1.5, 0, 'gravel', false));
  const flat = Object.assign(Object.create(terrain), {
    getHeight: () => 0, getSurfaceAt: () => 'paved', isInsideWater: () => false,
  });
  player.setTerrain(flat, new CollisionWorld());
  player.teleportToPoint(0, 0, 0, -1);
  input('keydown', 'KeyW');
  input('keydown', 'Space');
  for (let i = 0; i < 20; i++) player.update(0.05);
  assert.equal(player.getSnapshot().y, 0);
  assert.ok(Math.abs(player.getSnapshot().z + 1.5) < 0.001);
  input('keydown', 'ShiftLeft');
  for (let i = 0; i < 20; i++) player.update(0.05);
  assert.ok(Math.abs(player.getSnapshot().z + 4.7) < 0.001);
  console.log('PASS • Pace, grade, wet footing and grounded movement');
  console.log('PASS • Stanford Dish landmarks, Fast Travel, Journal completion, walking and reload');
} finally {
  await vite.close();
}
