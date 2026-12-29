import * as T from 'three';
import { SeededRandom } from '../utils/prng';
import { leaf } from './goldenHour';
import { grassGeometry, seedHead, wildflower } from './grassland';

export function addMeadow(scene:T.Scene, size:number, mask:Uint8Array,
  height:(x:number,z:number)=>number, edgePoints:T.Vector3[],grass:T.Material) {
  const species=[0,1,2];
  const shapes=[...species.map(i=>grassGeometry(0,i)),grassGeometry(1,0),grassGeometry(2,0),
    ...species.map(seedHead),wildflower(true),wildflower(false)];
  const edge=12;
  const keyOf=(x:number,z:number)=>x*1024+z;
  const shoulders=new Map<number,T.Vector3[]>();
  for(const q of edgePoints){
    const key=keyOf(Math.floor(q.x/edge),Math.floor(q.z/edge));
    if(!shoulders.has(key)) shoulders.set(key,[]);
    shoulders.get(key)!.push(q);
  }
  // Jittered cells prevent bare patches. Allocate for each tile's actual
  // level, so distant grass doesn't reserve a near tile's instance budget.
  const rows=[32,21,11];
  const tiles=new Map<number,{level:number,meshes:T.InstancedMesh[]}>();
  const pools:T.InstancedMesh[][]=shapes.map(()=>[]);
  const colors=new T.Color();
  const transform=new T.Object3D();
  return (p:T.Vector3)=>{
    const cx=Math.floor(p.x/edge), cz=Math.floor(p.z/edge);
    const wanted=new Map<number,[number,number,number]>();
    for(let x=cx-10;x<=cx+10;x++) for(let z=cz-10;z<=cz+10;z++){
      const d=Math.hypot((x+.5)*edge-p.x,(z+.5)*edge-p.z);
      if(d<117) wanted.set(keyOf(x,z),[x,z,d<20?0:d<42?1:2]);
    }
    for(const [key,tile] of tiles)if(wanted.get(key)?.[2]!==tile.level){
      tiles.delete(key);
      for(const mesh of tile.meshes){
        mesh.visible=false;
        pools[shapes.indexOf(mesh.geometry)].push(mesh);
      }
    }
    for(const [key,[tx,tz,level]] of wanted){
      if(tiles.has(key))continue;
      const n=rows[level];
      const batches=shapes.map(()=>[] as number[]);
      const rng=new SeededRandom(key+12429);
      const detail=new SeededRandom(key+822);
      const plant=(x:number,z:number,scale:number)=>{
        const wave=Math.sin(x*.31+z*.1)*Math.cos(z*.46-x*.12);
        const y=height(x,z);
        // North-facing slopes (rising southward) retain more moisture.
        const moisture=wave+.51*Math.sin(z*.76+x*.47)+
          (level===0?T.MathUtils.clamp(height(x,z+1)-y,-.45,.45):0);
        const species=moisture>.64?2:moisture>.04?1:0;
        const angle=rng.range(0,Math.PI*2);
        const h=rng.range(.66,1.03)+wave*.12;
        const bloom=Math.sin(x*1.39+z*.8)+Math.cos(z*1.93-x*.62);
        const flowering=bloom>.53;
        const dry=rng.next()**2*.58+.18-.11*moisture;
        batches[level===0?species:level+2].push(x,y-.024,z,angle,scale,h*(flowering?.63:1),dry);
        if(level!==0)return;
        if(flowering&&detail.next()<.32){
          batches[moisture>.21?9:8].push(x,y-.005,z,angle,detail.range(.84,1.14),detail.range(.79,1.23),-1);
        }else if(!flowering&&detail.next()<.16){
          batches[5+species].push(x,y-.01,z,angle,1,h,-1);
        }
      };
      const verge=shoulders.get(key)??[];
      const stride=[1,2,5][level];
      for(let i=0;i<verge.length;i+=stride)plant(verge[i].x,verge[i].z,.79+level*.4);
      for(let i=0;i<n*n;i++){
        const x=(tx+(i%n+rng.next())/n)*edge;
        const z=(tz+(Math.floor(i/n)+rng.next())/n)*edge;
        if(Math.abs(x)>=size/2||Math.abs(z)>=size/2)continue;
        if(mask[Math.floor(z+size/2)*size+Math.floor(x+size/2)])continue;
        plant(x,z,rng.range(.86,1.44)+level*.52);
      }
      const meshes:T.InstancedMesh[]=[];
      batches.forEach((data,id)=>{
        if(!data.length)return;
        const count=data.length/7;
        let mesh=pools[id].pop();
        if(mesh&&mesh.instanceMatrix.count<count){
          scene.remove(mesh);
          mesh.dispose();
          mesh=undefined;
        }
        if(!mesh){
          const capacity=2**Math.ceil(Math.log2(count));
          mesh=new T.InstancedMesh(shapes[id],grass,capacity);
          scene.add(mesh);
        }
        mesh.visible=mesh.receiveShadow=true;
        mesh.castShadow=level<2;
        for(let i=0,k=0;i<count;i++,k+=7){
          transform.position.fromArray(data,k);
          transform.rotation.y=data[k+3];
          transform.scale.set(data[k+4],data[k+5],data[k+4]);
          transform.updateMatrix();
          mesh.setMatrixAt(i,transform.matrix);
          const dryness=data[k+6];
          mesh.setColorAt(i,dryness<0?colors.setScalar(1):leaf(dryness));
        }
        mesh.count=count;
        mesh.computeBoundingSphere();
        mesh.instanceMatrix.needsUpdate=true;
        mesh.instanceColor!.needsUpdate=true;
        meshes.push(mesh);
      });
      tiles.set(key,{level,meshes});
    }
  };
}
