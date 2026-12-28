import * as T from 'three';
import { SeededRandom } from '../utils/prng';
import { loadSharedModel, SharedDishBundleData } from './sharedAssets';

// Bake a dense coyote brush clump once. The distant hills can then share a
// single texture and draw just two triangles per plant, at any distance.
function brushTexture(renderer: T.WebGLRenderer, model: T.Group, light: T.DirectionalLight, fill: T.HemisphereLight) {
  const target = new T.WebGLRenderTarget(256, 160, {
    generateMipmaps: true, minFilter: T.LinearMipMapLinearFilter
  });
  const studio = new T.Scene();
  const sun = new T.DirectionalLight(light.color, light.intensity * .55);
  sun.position.set(-2, 4, 1);
  studio.add(sun, fill.clone());
  for (let i = 0; i < 7; i++) {
    const plant = model.clone();
    plant.rotation.y = i * 2.4;
    plant.scale.setScalar(i === 0 ? 1 : .58 + .13 * Math.sin(i));
    plant.position.set(i ? Math.cos(i * 2.4) * .89 : 0, -.18, i ? Math.sin(i * 2.4) * .76 : 0);
    studio.add(plant);
  }
  const camera = new T.OrthographicCamera(-2.25, 2.25, 2.3, -.51, .1, 15);
  camera.position.set(0, 1.55, 6);
  camera.lookAt(0, 0, 0);
  const alpha = renderer.getClearAlpha();
  renderer.setClearAlpha(0);
  renderer.setRenderTarget(target);
  renderer.render(studio, camera);
  renderer.setRenderTarget(null);
  renderer.setClearAlpha(alpha);
  return target.texture;
}

export async function hillsideBrush(
  renderer: T.WebGLRenderer, scene: T.Scene, bundle: SharedDishBundleData,
  road: T.BufferAttribute | T.InterleavedBufferAttribute,
  height: (x: number, z: number) => number, light: T.DirectionalLight, fill: T.HemisphereLight
) {
  const model = await loadSharedModel('common/models/coyote_brush_0.glb');
  const rng = new SeededRandom(483);
  const size = bundle.manifest.worldSizeM;
  const half = size / 2;
  const mask = new Uint8Array(size * size);
  const shade = new Uint8Array(size * size).fill(255);
  // One cell per metre. Use the actual path centreline, including the loop seam.
  for (let i = 5; i < road.count; i += 11) {
    const u = Math.floor(road.getX(i) + half), v = Math.floor(road.getZ(i) + half);
    for (let j = v - 4; j <= v + 4; j++) mask.fill(1, j * size + u - 4, j * size + u + 5);
  }
  const shrubs: T.Matrix4[] = [];
  const colors: T.Color[] = [];
  const close: T.Matrix4[] = [];
  function plant(x: number, z: number, scale: number) {
    if (Math.abs(x) >= half - 6 || Math.abs(z) >= half - 6) return;
    const u = Math.floor(x + half), v = Math.floor(z + half);
    if (mask[v * size + u] || Math.hypot(x - 10, z - 140) < 29) return;
    const y = height(x, z);
    const width = scale * rng.range(.88, 1.28);
    shrubs.push(new T.Matrix4().makeScale(width, scale, 1).setPosition(x, y - .08, z));
    colors.push(new T.Color().setScalar(rng.range(.75, 1.18)));
    close.push(new T.Matrix4().makeRotationY(rng.range(0, Math.PI * 2))
      .scale(new T.Vector3(width, scale, width)).setPosition(x, y - .1, z));
    // Soft contact shade stays under the foliage beyond the moving shadow map.
    const radius = 1.1 + width * 1.65;
    for (let j = -3; j <= 3; j++) for (let i = -3; i <= 3; i++) {
      const index = (v + j) * size + u + i;
      const d = Math.hypot(i + .5 - (x + half - u), j + .5 - (z + half - v));
      shade[index] = Math.min(shade[index], 255 - 179 * Math.max(0, 1 - d / radius));
    }
  }
  function patch(x: number, z: number) {
    const n = rng.int(4, 13);
    const spread = rng.range(3, 14);
    for (let i = 0; i < n; i++) {
      const angle = rng.range(0, Math.PI * 2), r = rng.next() * spread;
      plant(x + r * Math.cos(angle), z + r * Math.sin(angle), rng.range(.34, 1.04));
    }
  }
  for (const inst of bundle.instances) {
    if (/^(coyote_brush|shrub_)/.test(bundle.manifest.assetTypes[inst.typeId])) {
      patch(inst.east, -inst.north);
    }
  }
  for (let i = 0; i < 6100; i++) patch(rng.range(-half, half), rng.range(-half, half));
  // Add bands of brush following both shoulders, then scatter smaller plants
  // between thickets to avoid broad gaps on open slopes.
  for (let i = 5; i < road.count; i += 11 * 13) {
    const x = road.getX(i), z = road.getZ(i);
    const normal = new T.Vector2(road.getX(i+5) - x, road.getZ(i+5) - z).normalize();
    for (const side of [-1, 1]) {
      const distance = side * rng.range(6, 58);
      patch(x + normal.x * distance, z + normal.y * distance);
    }
  }
  for (let i = 0; i < 17000; i++) {
    plant(rng.range(-half, half), rng.range(-half, half), rng.range(.47, 1.14));
  }
  const shadeMap = new T.DataTexture(shade, size, size, T.RedFormat);
  shadeMap.magFilter = T.LinearFilter;
  shadeMap.minFilter = T.LinearMipMapLinearFilter;
  shadeMap.generateMipmaps = true;
  shadeMap.needsUpdate = true;

  const material = new T.MeshBasicMaterial({ map: brushTexture(renderer, model, light, fill), alphaTest: .25 });
  material.onBeforeCompile = shader => {
    shader.vertexShader = shader.vertexShader.replace('#include <project_vertex>', `
      vec3 base = instanceMatrix[3].xyz;
      vec3 right = normalize(vec3(viewMatrix[0][0], 0., viewMatrix[2][0]));
      vec3 world = base + right * position.x * instanceMatrix[0][0];
      world.y += position.y * instanceMatrix[1][1];
      vec4 mvPosition = viewMatrix * vec4(world, 1.);
      gl_Position = projectionMatrix * mvPosition;
    `);
    shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', `
      #include <map_fragment>
      diffuseColor.rgb *= mix(.4, 1.18, vMapUv.y);
    `);
  };
  const cards = new T.InstancedMesh(new T.PlaneGeometry(4.5, 2.81).translate(0, .895, 0), material, shrubs.length);
  shrubs.forEach((matrix, i) => {
    cards.setMatrixAt(i, matrix);
    cards.setColorAt(i, colors[i]);
  });
  scene.add(cards);

  // Add branches and leaves in the foreground without removing the distant layer.
  const nearby: T.InstancedMesh[] = [];
  model.traverse(obj => {
    if (!(obj instanceof T.Mesh)) return;
    const mesh = new T.InstancedMesh(obj.geometry, obj.material, 256);
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    nearby.push(mesh);
    scene.add(mesh);
  });
  function update(p: T.Vector3) {
    let count = 0;
    for (const matrix of close) {
      const e = matrix.elements;
      if ((e[12] - p.x) ** 2 + (e[14] - p.z) ** 2 > 34 ** 2) continue;
      for (const mesh of nearby) mesh.setMatrixAt(count, matrix);
      if (++count === 256) break;
    }
    for (const mesh of nearby) {
      mesh.count = count;
      mesh.instanceMatrix.needsUpdate = true;
    }
  }
  return { shadeMap, update, mask };
}
