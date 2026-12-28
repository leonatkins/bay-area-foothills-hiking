import * as T from 'three';
import { SeededRandom } from '../utils/prng';
import { SharedDishBundleData } from './sharedAssets';
import { leaf, noiseGLSL } from './goldenHour';

// Build oak crowns around the existing surveyed instance locations.
function oaks(scene:T.Scene, bundle:SharedDishBundleData, height:(x:number,z:number)=>number) {
  const trees=bundle.instances.filter(o=>bundle.manifest.assetTypes[o.typeId].startsWith('oak_'));
  const wood = new T.MeshLambertMaterial({color:leaf(.9).multiplyScalar(.15)});
  const trunk = new T.InstancedMesh(new T.CylinderGeometry(.23,.55,5.7,7),wood,trees.length);
  const canopy = new T.MeshLambertMaterial();
  canopy.onBeforeCompile = shader => {
    shader.vertexShader = 'varying vec3 branch;\n'+shader.vertexShader.replace('#include <begin_vertex>', `
      #include <begin_vertex>
      branch=(instanceMatrix*vec4(position,1.)).xyz;
    `);
    shader.fragmentShader = noiseGLSL+'\nvarying vec3 branch;\n'+shader.fragmentShader.replace('#include <map_fragment>', `
      vec2 patchPos=branch.xy+branch.zy*.71;
      float foliage=.56*grain(patchPos*2.3)+.44*grain(patchPos*12.);
      if(foliage<.35)discard;
      diffuseColor.rgb*=.2+2.*foliage;
    `);
  };
  const crown = new T.InstancedMesh(new T.IcosahedronGeometry(1,1),canopy,trees.length*12);
  const rng=new SeededRandom(6785), transform=new T.Object3D();
  trees.forEach((o,i)=>{
    const x=o.east, z=-o.north, y=height(x,z), size=o.scale;
    trunk.setMatrixAt(i,new T.Matrix4().makeScale(size,size,size).setPosition(x,y+2.5*size,z));
    for(let j=0;j<12;j++){
      const a=j*2.4, r=4*Math.sqrt(j/12);
      transform.position.set(x+Math.sin(a)*r*size,y+(7-.48*r+rng.range(-.6,.6))*size,z+Math.cos(a)*r*size);
      transform.rotation.set(0,a,rng.range(-.45,.45));
      transform.scale.set(2.45,2,2.15).multiplyScalar(size*rng.range(.8,1.22));
      transform.updateMatrix();
      crown.setMatrixAt(i*12+j,transform.matrix);
      crown.setColorAt(i*12+j,leaf(rng.range(0,.2)).multiplyScalar(rng.range(.29,.72)));
    }
  });
  scene.add(trunk,crown);
}

export function hillsideBrush(
  scene: T.Scene, bundle: SharedDishBundleData,
  road: T.BufferAttribute | T.InterleavedBufferAttribute,
  height: (x: number, z: number) => number
) {
  oaks(scene,bundle,height);
  const rng = new SeededRandom(483);
  const size = bundle.manifest.worldSizeM;
  const half = size / 2;
  const mask = new Uint8Array(size * size);

  // One cell per metre. Use the actual path centreline, including the loop seam.
  for (let i = 5; i < road.count; i += 11) {
    const u = Math.floor(road.getX(i) + half), v = Math.floor(road.getZ(i) + half);
    for (let j = v - 4; j <= v + 4; j++) mask.fill(1, j * size + u - 4, j * size + u + 5);
  }
  const shrubs: T.Matrix4[] = [];
  const colors: T.Color[] = [];

  function plant(x: number, z: number, scale: number) {
    if (Math.abs(x) >= half - 6 || Math.abs(z) >= half - 6) return;
    const u = Math.floor(x + half), v = Math.floor(z + half);
    if (mask[v * size + u] || Math.hypot(x - 10, z - 140) < 29) return;
    const y = height(x, z);
    const width = scale * rng.range(.88, 1.28);
    shrubs.push(new T.Matrix4().makeScale(width, scale, 1).setPosition(x, y - .08, z));
    colors.push(leaf(rng.range(.04,.34)).multiplyScalar(rng.range(.43,.81)));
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
  // Procedural bush silhouettes and rounded normals from local coordinates.
  // No offscreen renders, image maps or shadow buffers are needed.
  const material = new T.MeshLambertMaterial();
  material.onBeforeCompile = shader => {
    shader.vertexShader = 'varying vec3 shrub;\n'+shader.vertexShader.replace('#include <project_vertex>', `
      vec3 base = instanceMatrix[3].xyz;
      shrub=vec3(uv*2.-1.,base.x+base.z);
      vec3 right = normalize(vec3(viewMatrix[0][0], 0., viewMatrix[2][0]));
      vec3 world = base + right * position.x * instanceMatrix[0][0];
      world.y += position.y * instanceMatrix[1][1];
      vec4 mvPosition = viewMatrix * vec4(world, 1.);
      gl_Position = projectionMatrix * mvPosition;
    `);
    shader.fragmentShader = noiseGLSL+'\nvarying vec3 shrub;\n'+shader.fragmentShader.replace('#include <map_fragment>', `
      vec2 p=shrub.xy;
      float roll=grain(p*4.+shrub.z);
      float leaves=grain(p*31.+shrub.z);
      float d=length(p)+.43*(roll-.5)+.25*(leaves-.5);
      if(d>.85) discard;
      diffuseColor.rgb*=(.5+.45*p.y)*(.6+.75*roll+leaves);
    `).replace('#include <normal_fragment_begin>', `
      #include <normal_fragment_begin>
      normal=normalize(vec3(p.x, p.y+.48, .7)+vec3(roll-.5,leaves-.5,0.)*1.5);
    `);
  };
  const cards = new T.InstancedMesh(new T.PlaneGeometry(3.5, 2.25).translate(0, .79, 0), material, shrubs.length);
  shrubs.forEach((matrix, i) => {
    cards.setMatrixAt(i, matrix);
    cards.setColorAt(i, colors[i]);
  });
  scene.add(cards);
  return mask;
}
