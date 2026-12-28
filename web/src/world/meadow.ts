import * as T from 'three';
import { SeededRandom } from '../utils/prng';

// A tuft of wild oats with individual tapered stalks and nodding seed heads.
// Rasterize once, then reuse across the middle distance.
function oats(palette: T.Color[]) {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  const rng = new SeededRandom(640);
  const tint = ctx.createLinearGradient(0, 126, 0, 14);
  for (const step of [0, .45, 1]) {
    const sample = palette[Math.floor((.28 + step*.69) * palette.length)];
    tint.addColorStop(step, sample.getStyle());
  }
  ctx.fillStyle = tint;
  for (let i = 0; i < 240; i++) {
    const x = rng.range(25,231), y = rng.range(107,128);
    const h = rng.range(29,109) * (1 - Math.abs(x - 128) / 295);
    const dx = rng.range(-25,29), w = rng.range(.5,2.2);
    ctx.globalAlpha = rng.range(.72,1);
    ctx.beginPath();
    ctx.moveTo(x-w,y);
    ctx.quadraticCurveTo(x,y-h*.72,x+dx,y-h);
    ctx.quadraticCurveTo(x+w,y-h*.68,x+w,y);
    ctx.fill();
    if(h > 65) {
      ctx.beginPath();
      ctx.ellipse(x+dx, y-h, 1.35, 7, dx*.04, 0, Math.PI*2);
      ctx.fill();
    }
  }
  const texture = new T.CanvasTexture(canvas);
  texture.colorSpace = T.SRGBColorSpace;
  return texture;
}

export function addMeadow(scene: T.Scene, size: number, pathMask: Uint8Array,
  height: (x: number, z: number) => number, palette: T.Color[]) {
  const material = new T.MeshLambertMaterial({
    map: oats(palette), alphaTest: .42, alphaToCoverage: true, side: T.DoubleSide
  });
  material.onBeforeCompile = shader => {
    // Both sides of a thin grass blade transmit sunlight.
    shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_begin>', `
      #include <normal_fragment_begin>
      normal *= faceDirection;
    `);
    // Lower the outermost tufts into the field before recycling the tile.
    shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>', `
      #include <begin_vertex>
      float d = distance(cameraPosition.xz, instanceMatrix[3].xz);
      transformed.y -= smoothstep(115., 165., d) * 1.2;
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
  const color = new T.Color();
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
        dummy.scale.set(rng.range(1.2,2.65),rng.range(.49,.84)+wave*.16,1);
        dummy.updateMatrix();
        mesh.setMatrixAt(count,dummy.matrix);
        const warmth = rng.range(.66,1.04)+wave*.13;
        mesh.setColorAt(count++,color.setScalar(warmth*1.8));
      }
      mesh.count = count;
      mesh.computeBoundingSphere();
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  };
}
