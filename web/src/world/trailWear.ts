import * as T from 'three';
import { SeededRandom } from '../utils/prng';
import { Plant } from './plantGeometry';
import { leaf, noiseGLSL } from './goldenHour';
import { featherShadow } from './vision';

type Site={x:number,z:number,scale:number};
type Ground=(x:number,z:number)=>number;

// Keep the drainage low points on mesh columns so they have silhouette
// and a physical surface for stones, leaf litter and root exposure.
export function trailSection(m:number,column:number,grade:number,jitter:number){
  const lane=column-5;
  const bank=Math.abs(lane)===4;
  const rill=1.69+.14*Math.sin(m*.86)+.064*Math.sin(m*2.6);
  const w=bank?Math.sign(lane)*rill:lane*.44+jitter;
  const flow=Math.min(1,Math.abs(grade)*5);
  const scour=bank?(.019+flow*.022)*(.81+.19*Math.sin(m*2.04+lane)):0;
  const compact=Math.max(0,1-(w/1.53)**2);
  const shoulder=Math.abs(lane)===5?.032:0;
  return {w,lift:.078-scour-compact*.024-shoulder+.005*Math.sin(w*7.7+m*1.53)};
}

// Interpolate the actual two triangles of each PlaneGeometry quad.
export function roadPoint(road:T.BufferAttribute|T.InterleavedBufferAttribute,row:number,
  column:number,u:number,v:number){
  const i=row*11+column;
  const a=u+v<=1?i:i+12;
  const at=(j:number)=>new T.Vector3().fromBufferAttribute(road,j);
  return at(a).multiplyScalar(Math.abs(1-u-v))
    .addScaledVector(at(i+1),u+v<=1?u:1-v).addScaledVector(at(i+11),u+v<=1?v:1-u);
}

function gravelShape(seed:number){
  const rng=new SeededRandom(seed);
  const g=new T.IcosahedronGeometry(1,1);
  const p=g.attributes.position;
  const color=new T.BufferAttribute(new Float32Array(3*p.count),3);
  // Displace coincident face vertices identically to avoid cracks.
  const phase=rng.next()*6.28;
  for(let i=0;i<p.count;i++){
    const x=p.getX(i),y=p.getY(i),z=p.getZ(i);
    const r=.94+.11*Math.sin(7*x+4.3*y-5*z+phase)+.065*Math.cos(11*z+phase);
    p.setXYZ(i,r*x,r*y,r*z);
    const v=(.59+.43*y)*r;
    color.setXYZ(i,v,v,v);
  }
  g.setAttribute('color',color);
  g.computeVertexNormals();
  return g;
}

export function trailWear(scene:T.Scene,road:T.PlaneGeometry,ground:Ground,
  trees:Site[],shrubs:Site[]){
  const rock=new T.MeshStandardMaterial({vertexColors:true,roughness:.83});
  const bark=new T.MeshStandardMaterial({vertexColors:true,roughness:.95});
  rock.onBeforeCompile=shader=>{
    shader.vertexShader='varying vec3 chip;\n'+shader.vertexShader.replace('#include <begin_vertex>',`
      #include <begin_vertex>
      chip=(instanceMatrix*vec4(position,1.)).xyz;
    `);
    shader.fragmentShader=noiseGLSL+'\nvarying vec3 chip;\n'+shader.fragmentShader.replace('#include <color_fragment>',`
      #include <color_fragment>
      vec2 mineral=chip.xz+chip.y*vec2(.34,.93);
      float fleck=.63*grain(mineral*113.)+.37*grain(mineral*31.);
      diffuseColor.rgb*=.43+fleck;
    `);
  };
  featherShadow(rock);
  featherShadow(bark);
  const stones=[391,872,51].map(seed=>{
    const mesh=new T.InstancedMesh(gravelShape(seed),rock,1024);
    mesh.castShadow=mesh.receiveShadow=true;
    scene.add(mesh);
    return mesh;
  });
  const roots=new T.Mesh(new T.BufferGeometry(),bark);
  roots.castShadow=roots.receiveShadow=true;
  scene.add(roots);
  const pos=road.attributes.position;
  const transform=new T.Object3D(), tint=new T.Color();
  const nearby=(a:Site,b:T.Vector3,r:number)=>(a.x-b.x)**2+(a.z-b.z)**2<r*r;
  return (camera:T.Vector3)=>{
    for(const mesh of stones)mesh.count=0;
    const wood=new Plant();
    function root(origin:T.Vector3,angle:number,length:number,width:number,rng:SeededRandom,fork=true){
      const n=Math.ceil(length/.105);
      let last=origin, radius=width, heading=angle;
      const tone=leaf(.96).multiplyScalar(rng.range(.27,.46));
      const phase=rng.next()*6.28;
      for(let j=1;j<=n;j++){
        const t=j/n;
        heading+=rng.range(-.33,.33)+.14*(angle-heading);
        const x=last.x+Math.cos(heading)*length/n,z=last.z+Math.sin(heading)*length/n;
        const r=width*(1-.91*t);
        const y=ground(x,z)+r*(.68*Math.sin(phase+t*12)-.09)-.035*t**6;
        const next=new T.Vector3(x,y,z);
        wood.stem(last.clone().lerp(next,-.08),next,radius,r,7,tone);
        if(fork&&(j===Math.ceil(n*.36)||j===Math.ceil(n*.64)))
          root(next,heading+(j%2?1:-1)*.7,length*.39,r*.48,rng,false);
        last=next;
        radius=r;
      }
    }
    for(const tree of trees){
      if(!nearby(tree,camera,36))continue;
      const rng=new SeededRandom(Math.floor(tree.x*313+tree.z*171));
      const origin=new T.Vector3(tree.x,ground(tree.x,tree.z),tree.z);
      for(let j=0;j<7;j++)
        root(origin,j*.898+rng.range(-.3,.3),rng.range(2.5,5.7)*tree.scale,.142*tree.scale,rng);
    }

    // Deterministic row seeds keep detail fixed during buffer refills.
    for(let row=0;row<road.parameters.heightSegments;row++){
      const mid=row*11+5;
      const dx=pos.getX(mid)-camera.x,dz=pos.getZ(mid)-camera.z;
      if(dx*dx+dz*dz>32**2)continue;
      const rng=new SeededRandom(50231+row*997);
      const count=rng.int(9,21);
      for(let i=0;i<count;i++){
        const col=i%3===0?rng.int(0,9):rng.pick([0,1,8,9]);
        const p=roadPoint(pos,row,col,rng.next(),rng.next());
        const mesh=stones[rng.int(0,2)];
        if(mesh.count>=mesh.instanceMatrix.count)continue;
        const radius=.012+rng.next()**2.7*((col<2||col>7)?.068:.028);
        const h=radius*rng.range(.38,.8);
        transform.position.copy(p);
        transform.position.y-=h*rng.range(.08,.56);
        transform.rotation.set(rng.range(-.32,.32),rng.next()*6.28,rng.range(-.28,.28));
        transform.scale.set(radius,h,radius*rng.range(.53,1.19));
        transform.updateMatrix();
        const value=rng.range(.10,.39);
        const warmth=rng.range(.08,.37);
        tint.setRGB(value*(1+warmth),value,value*(1-warmth));
        mesh.setMatrixAt(mesh.count,transform.matrix);
        mesh.setColorAt(mesh.count++,tint);
      }
      // Fibrous roots at a few scoured verge sections. Emerge from the
      // grass edge and taper under the eroded shoulder, clear of the track.
      if(rng.next()<.12){
        const sign=rng.next()<.5?-1:1;
        const base=new T.Vector3().fromBufferAttribute(pos,mid+5*sign);
        const aim=new T.Vector3().fromBufferAttribute(pos,mid).sub(base);
        base.y-=.009;
        root(base,Math.atan2(aim.z,aim.x)+rng.range(-.92,.92),rng.range(.61,1.19),.032,rng);
      }
    }
    for(const shrub of shrubs){
      if(!nearby(shrub,camera,20)||shrub.scale<.73)continue;
      const rng=new SeededRandom(Math.floor(shrub.x*711+shrub.z*317));
      const origin=new T.Vector3(shrub.x,ground(shrub.x,shrub.z),shrub.z);
      for(let i=0;i<3;i++)root(origin,rng.next()*6.28,shrub.scale*1.36,.029,rng);
    }
    roots.visible=wood.indices.length>0;
    roots.geometry.dispose();
    if(roots.visible)roots.geometry=wood.finish();
    for(const mesh of stones){
      mesh.visible=mesh.count>0;
      if(!mesh.visible)continue;
      mesh.computeBoundingSphere();
      mesh.instanceMatrix.needsUpdate=true;
      mesh.instanceColor!.needsUpdate=true;
    }
  };
}
