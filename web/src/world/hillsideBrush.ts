import * as T from 'three';
import { SeededRandom } from '../utils/prng';
import { SharedDishBundleData } from './sharedAssets';
import { woodyGeometry, plantMaterial } from './plantGeometry';

type PlantSite = { x:number; y:number; z:number; scale:number; yaw:number; tone:number; variant:number };

// Each cell holds fixed world positions. Select a mesh by range, keeping the
// same orientation and dimensions at every level and when turning around.
function grove(scene:T.Scene, sites:PlantSite[], oak:boolean, sources?:T.Vector3[]) {
  const cells = new Map<number,PlantSite[]>();
  const edge=oak?128:64;
  for (const plant of sites) {
    const key=Math.floor(plant.x/edge)*1024+Math.floor(plant.z/edge);
    if (!cells.has(key)) cells.set(key,[]);
    cells.get(key)!.push(plant);
  }
  const variants=oak?7:4;
  const sockets=Array.from({length:variants},()=>[] as T.Vector3[]);
  const up=new T.Vector3(0,1,0);
  const transform=new T.Object3D();
  const color=new T.Color();
  const ranges=oak?[43,158,385,1050]:[22,86,640];
  const far=ranges[ranges.length-1];
  // An all-around instance buffer intersects every camera frustum. Batch
  // separately by azimuth so Three can cull entire swaths behind the viewer
  // on every turn, including a distinct culling pass for the sun camera.
  const sectors=6;
  const shapes=ranges.map((_,level)=>Array.from({length:variants},(_,i)=>
    woodyGeometry(oak,level,i,level===0?sockets[i]:undefined)));
  const groups=shapes.flatMap((row,level)=>row.flatMap(geometry=>
    Array.from({length:sectors},()=>({
      geometry,level,list:[] as PlantSite[],mesh:null as T.InstancedMesh|null
    }))));
  return (p:T.Vector3)=>{
    if(sources)sources.length=0;
    for (const g of groups) g.list.length=0;
    for (const cell of cells.values()) {
      if (Math.hypot(cell[0].x-p.x,cell[0].z-p.z)>far+edge*1.42) continue;
      for (const site of cell) {
        const dx=site.x-p.x,dz=site.z-p.z;
        const d=dx*dx+dz*dz;
        if(d>far*far)continue;
        // Approximate angular size. Always retain the exact twigs inside
        // the 38 m wind emitter radius, even on the smallest oak.
        const scale=oak?Math.max(.94,site.scale):Math.max(.58,site.scale);
        const range=d/(scale*scale);
        const level=range<ranges[0]**2?0:range<ranges[1]**2?1:oak&&range>ranges[2]**2?3:2;
        const sector=Math.floor((Math.atan2(dz,dx)+Math.PI)*sectors/(Math.PI*2))%sectors;
        const variant=site.variant;
        if(sources && d<38**2){
          const offset=new T.Vector3(site.x,site.y,site.z);
          for(const bud of sockets[variant]){
            sources.push(bud.clone().multiplyScalar(site.scale).applyAxisAngle(up,site.yaw).add(offset));
          }
        }
        groups[(level*variants+variant)*sectors+sector].list.push(site);
      }
    }
    for (const group of groups) {
      const count=group.list.length;
      if(!count){
        if(group.mesh)group.mesh.visible=false;
        continue;
      }
      if (!group.mesh || group.mesh.instanceMatrix.count<count) {
        if(group.mesh) {
          scene.remove(group.mesh);
          group.mesh.dispose();
        }
        const capacity=2**Math.ceil(Math.log2(Math.max(16,count)));
        group.mesh=new T.InstancedMesh(group.geometry,plantMaterial,capacity);
        group.mesh.castShadow=group.level<2;
        group.mesh.receiveShadow=true;
        scene.add(group.mesh);
      }
      const mesh=group.mesh;
      mesh.count=count;
      mesh.visible=true;
      for(let i=0;i<count;i++){
        const site=group.list[i];
        transform.position.set(site.x,site.y,site.z);
        transform.rotation.y=site.yaw;
        transform.scale.setScalar(site.scale);
        transform.updateMatrix();
        mesh.setMatrixAt(i,transform.matrix);
        mesh.setColorAt(i,color.setScalar(site.tone));
      }
      mesh.instanceMatrix.needsUpdate=true;
      if(mesh.instanceColor) mesh.instanceColor.needsUpdate=true;
      mesh.computeBoundingSphere();
    }
  };
}

export function hillsideBrush(
  scene: T.Scene, bundle: SharedDishBundleData,
  road: T.BufferAttribute | T.InterleavedBufferAttribute,
  height: (x: number, z: number) => number
) {

  const rng = new SeededRandom(483);
  const size = bundle.manifest.worldSizeM;
  const half = size / 2;
  const mask = new Uint8Array(size * size);

  // One cell per metre. Use the actual path centreline, including the loop seam.
  for (let i = 5; i < road.count; i += 11) {
    const u = Math.floor(road.getX(i) + half), v = Math.floor(road.getZ(i) + half);
    for (let j = v - 4; j <= v + 4; j++) mask.fill(1, j * size + u - 4, j * size + u + 5);
  }
  const shrubs:PlantSite[]=[];
  const trees:PlantSite[]=[];

  function plant(x: number, z: number, scale: number) {
    if (Math.abs(x) >= half - 6 || Math.abs(z) >= half - 6) return;
    const u = Math.floor(x + half), v = Math.floor(z + half);
    if (mask[v * size + u] || Math.hypot(x - 10, z - 140) < 29) return;
    const y = height(x, z);
    const yaw=rng.range(0,Math.PI*2);
    const variant=Math.floor(Math.abs(x*17+z*13))%4;
    shrubs.push({x,y:y-.075,z,scale,yaw,tone:rng.range(.51,.92),variant});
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
    const oak=/^oak_(live|blue)_(\d+)$/.exec(bundle.manifest.assetTypes[inst.typeId]);
    if(oak){
      const x=inst.east,z=-inst.north;
      const variant=oak[1]==='live'?Number(oak[2])%4:4+Number(oak[2])%3;
      const tone=.67+.14*Math.sin(x*.13+z*.31);
      trees.push({x,y:height(x,z),z,scale:inst.scale,yaw:-inst.yawRad,tone,variant});
    }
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
  const sources:T.Vector3[]=[];
  return {mask,sources, trees:grove(scene,trees,true,sources), shrubs:grove(scene,shrubs,false)};
}
