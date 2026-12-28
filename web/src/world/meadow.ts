import * as T from 'three';
import { SeededRandom } from '../utils/prng';

import { leaf, noiseGLSL } from './goldenHour';

export function addMeadow(scene: T.Scene, size: number, pathMask: Uint8Array,
  height: (x: number, z: number) => number) {
  const material = new T.MeshLambertMaterial({side: T.DoubleSide});
  material.onBeforeCompile = shader => {
    shader.vertexShader = 'varying vec2 tuftUV;\n'+shader.vertexShader.replace('#include <begin_vertex>', `
      #include <begin_vertex>
      tuftUV=uv;
      float d=distance(cameraPosition.xz, instanceMatrix[3].xz);
      transformed.y-=smoothstep(115.,165.,d)*1.2;
    `);
    shader.fragmentShader = noiseGLSL+'\nvarying vec2 tuftUV;\n'+shader.fragmentShader.replace('#include <map_fragment>', `
      float y=tuftUV.y;
      float blade=tuftUV.x*68.-y*y*3.-grain(vec2(tuftUV.x*20.,y*1.2))*3.;
      float h=(.32+.68*hash21(vec2(floor(blade),2.)))*sin(tuftUV.x*3.14159);
      if(y>h || abs(fract(blade)-.5)>.54-.5*y/max(.01,h)) discard;
      diffuseColor.rgb*=.36+1.32*y;
    `).replace('#include <normal_fragment_begin>', `
      #include <normal_fragment_begin>
      normal *= faceDirection;
    `);
  };
  const geometry = new T.PlaneGeometry(1, 1).translate(0,.5,0);
  // Upward normals keep the sunlit tips bright regardless of card orientation.
  const normals = geometry.attributes.normal;
  for (let i=0; i<normals.count; i++) normals.setXYZ(i, 0, 1, 0);
  const tiles = new Map<number,T.InstancedMesh>();
  const pool: T.InstancedMesh[] = [];
  const edge = 32;
  const dummy = new T.Object3D();

  let prevX = Infinity, prevZ = Infinity;
  return (p: T.Vector3) => {
    const cx = Math.floor(p.x/edge), cz = Math.floor(p.z/edge);
    if (cx === prevX && cz === prevZ) return;
    prevX = cx;
    prevZ = cz;
    const wanted = new Map<number, [number, number]>();
    for (let x=cx-6; x<=cx+6; x++) for (let z=cz-6; z<=cz+6; z++) {
      if ((x-cx)**2 + (z-cz)**2 <= 43) wanted.set(x*1024+z,[x,z]);
    }
    for (const [key, mesh] of tiles) if (!wanted.has(key)) {
      tiles.delete(key);
      mesh.visible = false;
      pool.push(mesh);
    }
    for (const [key,[tx,tz]] of wanted) {
      if (tiles.has(key)) continue;
      const rng = new SeededRandom(key + 12429);
      let mesh = pool.pop();
      if (!mesh) {
        mesh = new T.InstancedMesh(geometry, material, 680);
        mesh.receiveShadow = true;
        scene.add(mesh);
      }
      mesh.visible = true;
      tiles.set(key,mesh);
      let count = 0;
      for (let i=0; i<mesh.instanceMatrix.count; i++) {
        const x = (tx+rng.next())*edge, z = (tz+rng.next())*edge;
        if (Math.abs(x)>=size/2 || Math.abs(z)>=size/2) continue;
        if (pathMask[Math.floor(z+size/2)*size+Math.floor(x+size/2)]) continue;
        const wave = Math.sin(x*.31+z*.1) * Math.cos(z*.46-x*.12);
        dummy.position.set(x,height(x,z)-.13,z);
        dummy.rotation.y = rng.range(0,Math.PI*2);
        dummy.scale.set(rng.range(1.2,2.65),rng.range(.56,.97)+wave*.16,1);
        dummy.updateMatrix();
        mesh.setMatrixAt(count,dummy.matrix);
        const maturity = rng.next()**2*.75 + .12*(1+wave);
        mesh.setColorAt(count++,leaf(maturity));
      }
      mesh.count = count;
      mesh.computeBoundingSphere();
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  };
}
