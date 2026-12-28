import * as T from 'three';
import { SeededRandom } from '../utils/prng';
import { leaf } from './goldenHour';
import { grassGeometry, plantMaterial } from './plantGeometry';

export function addMeadow(scene:T.Scene, size:number, mask:Uint8Array,
  height:(x:number,z:number)=>number, edgePoints:T.Vector3[]) {
  const shapes=[0,1,2].map(grassGeometry);
  const edge=12;
  const keyOf=(x:number,z:number)=>x*1024+z;
  const shoulders=new Map<number,T.Vector3[]>();
  for(const q of edgePoints){
    const key=keyOf(Math.floor(q.x/edge),Math.floor(q.z/edge));
    if(!shoulders.has(key)) shoulders.set(key,[]);
    shoulders.get(key)!.push(q);
  }
  const capacity=440+Math.max(0,...Array.from(shoulders.values(),v=>v.length));
  const tiles=new Map<number,T.InstancedMesh>();
  const pool:T.InstancedMesh[]=[];
  const transform=new T.Object3D();
  const counts=[440,212,86];
  return (p:T.Vector3)=>{
    const cx=Math.floor(p.x/edge), cz=Math.floor(p.z/edge);
    const wanted=new Map<number,[number,number,number]>();
    for(let x=cx-10;x<=cx+10;x++) for(let z=cz-10;z<=cz+10;z++){
      const d=Math.hypot((x+.5)*edge-p.x,(z+.5)*edge-p.z);
      if(d<117) wanted.set(keyOf(x,z),[x,z,d<15?0:d<42?1:2]);
    }
    for(const [key,mesh] of tiles) if(!wanted.has(key)){
      tiles.delete(key);
      mesh.visible=false;
      pool.push(mesh);
    }
    for(const [key,[tx,tz,level]] of wanted){
      let mesh=tiles.get(key);
      if(mesh?.geometry===shapes[level])continue;
      if(!mesh){
        mesh=pool.pop() ?? new T.InstancedMesh(shapes[level],plantMaterial,capacity);
        if(!mesh.parent)scene.add(mesh);
        tiles.set(key,mesh);
      }
      mesh.geometry=shapes[level];
      mesh.visible=true;
      const rng=new SeededRandom(key+12429);
      let count=0;
      const plant=(x:number,z:number,scale:number)=>{
        const wave=Math.sin(x*.31+z*.1)*Math.cos(z*.46-x*.12);
        transform.position.set(x,height(x,z)-.035,z);
        transform.rotation.y=rng.range(0,Math.PI*2);
        transform.scale.set(scale,rng.range(.44,1.03)+wave*.17,scale);
        transform.updateMatrix();
        mesh.setMatrixAt(count,transform.matrix);
        mesh.setColorAt(count++,leaf(rng.next()**2*.78+.1*(1+wave)));
      };
      const verge=shoulders.get(key)??[];
      const stride=[1,2,5][level];
      for(let i=0;i<verge.length;i+=stride)plant(verge[i].x,verge[i].z,.79+level*.4);
      for(let i=0;i<counts[level];i++){
        const x=(tx+rng.next())*edge,z=(tz+rng.next())*edge;
        if(Math.abs(x)>=size/2||Math.abs(z)>=size/2)continue;
        if(mask[Math.floor(z+size/2)*size+Math.floor(x+size/2)])continue;
        plant(x,z,rng.range(.86,1.44)+level*.52);
      }
      mesh.count=count;
      mesh.computeBoundingSphere();
      mesh.instanceMatrix.needsUpdate=true;
      if(mesh.instanceColor)mesh.instanceColor.needsUpdate=true;
    }
  };
}
