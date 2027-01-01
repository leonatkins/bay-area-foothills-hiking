import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

// Mock minimal 2D canvas and DOM for BrassCompass3D dial generation in Node.
const noop = () => {};
const ctxStub = new Proxy(
  { measureText: () => ({ width: 10 }) },
  { get: (t, k) => (k in t ? t[k] : noop), set: () => true }
);
globalThis.document = {
  createElement: () => ({ width: 512, height: 512, getContext: () => ctxStub }),
  getElementById: () => ({ classList: { remove: noop, add: noop } }),
};

const { outputFiles } = await build({
  stdin: {
    contents:
      "export * from './src/render/hardwareProbe'; export * from './src/diegetic/gear3d'; export * from './src/types';",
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

test('classifyHardware assigns green/red preset recommendations accurately', () => {
  const rtx5080 = mod.classifyHardware({
    webgpuAvailable: true,
    adapterName: 'NVIDIA GeForce RTX 5080',
    maxTextureSize: 16384,
    isMobile: false,
    supportsFloat16: true,
    supportsCompressedTex: true,
  });
  assert.equal(rtx5080.highestRecommended, 'photorealistic');
  assert.equal(rtx5080.activeBackend, 'webgl2');
  for (const q of mod.QUALITY_ORDER) assert.equal(rtx5080.recommended[q], true);

  const m3pro = mod.classifyHardware({
    webgpuAvailable: true,
    adapterName: 'Apple M3 Pro',
    maxTextureSize: 16384,
    isMobile: false,
    supportsFloat16: true,
    supportsCompressedTex: true,
  });
  assert.equal(m3pro.highestRecommended, 'ultra');
  assert.equal(m3pro.recommended.ultra, true);
  assert.equal(m3pro.recommended.photorealistic, false);

  const swift = mod.classifyHardware({
    webgpuAvailable: false,
    adapterName: 'Google Inc. (Google) ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device))',
    maxTextureSize: 8192,
    isMobile: false,
    supportsFloat16: false,
    supportsCompressedTex: false,
  });
  assert.equal(swift.highestRecommended, 'battery');
  assert.equal(swift.recommended.battery, true);
  assert.equal(swift.recommended.low, false);
});

test('Bay Area magnetic declination and BrassCompass3D fluid damping', () => {
  const decl = mod.computeMagneticDeclinationDeg(37.4085, -122.1795);
  assert.ok(decl >= 12.8 && decl <= 13.2, `Expected ~13°E at Stanford Dish, got ${decl}`);

  const compass = new mod.BrassCompass3D();
  compass.setDeclinationDeg(decl);
  compass.setHeld(true);
  const rad = (decl * Math.PI) / 180;

  for (let i = 0; i < 180; i++) compass.update(0.02, 0);
  assert.ok(Math.abs(compass.getNeedleAngle() + rad) < 0.01, 'Needle should point decl°E when facing True North');

  for (let i = 0; i < 180; i++) compass.update(0.02, -rad);
  assert.ok(Math.abs(compass.getNeedleAngle()) < 0.01, 'Needle should align straight ahead when facing Magnetic North');
});
