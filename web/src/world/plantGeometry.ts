import * as T from 'three';
import { SeededRandom } from '../utils/prng';
import { leaf } from './goldenHour';

const V = T.Vector3;
const up = new V(0,1,0);
const tau = 2*Math.PI;
const radial = (angle:number, radius:number, y:number) =>
  new V(Math.cos(angle)*radius, y, Math.sin(angle)*radius);

// Combine the parts of a plant into a single indexed mesh. Vertex colors
// darken sheltered growth and let the tips catch the low sun.
export class Plant {
  positions:number[] = [];
  colors:number[] = [];
  indices:number[] = [];

  vertex(p:T.Vector3, color:T.Color, value=1) {
    this.positions.push(p.x,p.y,p.z);
    this.colors.push(color.r*value,color.g*value,color.b*value);
    return this.positions.length/3-1;
  }

  stem(a:T.Vector3,b:T.Vector3,r:number,end:number,sides:number,bark=leaf(.94).multiplyScalar(.19)) {
    const direction=b.clone().sub(a).normalize();
    const u=direction.clone().cross(Math.abs(direction.y)>.9 ? new V(1,0,0) : up).normalize();
    const v=direction.clone().cross(u);

    const start=this.positions.length/3;
    for(let i=0;i<sides;i++) {
      const angle=tau*i/sides;
      const normal=u.clone().multiplyScalar(Math.cos(angle)).addScaledVector(v,Math.sin(angle));
      this.vertex(a.clone().addScaledVector(normal,r),bark,.65);
      this.vertex(b.clone().addScaledVector(normal,end),bark);
      const k=start+i*2, n=start+((i+1)%sides)*2;
      this.indices.push(k,n,k+1,n,n+1,k+1);
    }
  }

  // Irregular closed whorls form the inner foliage mass, also used as
  // simplified crowns when individual leaves are below pixel size.
  whorl(center:T.Vector3,r:number,h:number,count:number,color:T.Color,rng:SeededRandom) {
    // Stagger two rings on larger crowns so the silhouette stays rounded.
    if (count>=6) {
      const top=this.vertex(center.clone().addScaledVector(up,h),color,1.24);
      const bottom=this.vertex(center.clone().addScaledVector(up,-h),color,.34);
      for(let i=0;i<count;i++){
        const a=tau*i/count;
        const u=this.vertex(center.clone().add(radial(a,r*rng.range(.68,1.12),h*rng.range(.24,.69))),color,rng.range(.85,1.16));
        const l=this.vertex(center.clone().add(radial(a+.33,r*rng.range(.67,1.09),-h*rng.range(.23,.64))),color,rng.range(.48,.81));
        const next=bottom+1+2*((i+1)%count);
        this.indices.push(top,next,u,u,next,l,l,next,next+1,bottom,l,next+1);
      }
      return;
    }
    const top=this.vertex(center.clone().addScaledVector(up,h),color,1.24);
    const base=this.vertex(center.clone().addScaledVector(up,-h),color,.38);
    for(let i=0;i<count;i++) {
      const point=radial(tau*i/count,r*rng.range(.72,1.2),rng.range(-.32,.32)*h);
      const k=this.vertex(center.clone().add(point),color,rng.range(.62,1.08));
      const n=base+1+(i+1)%count;
      this.indices.push(top,n,k,base,k,n);
    }
  }

  // A leaf folds along its midrib. Its tip bends away from its attachment.
  blade(root:T.Vector3,angle:number,reach:number,rise:number,width:number,color:T.Color) {
    const mid=root.clone().add(radial(angle,reach*.32,rise*.68));
    const side=radial(angle+Math.PI/2,width,0);
    const a=this.vertex(root,color,.36);
    const b=this.vertex(mid.clone().add(side),color,.82);
    const c=this.vertex(mid.clone().sub(side),color,.82);
    const d=this.vertex(mid.clone().add(radial(angle,-width*.56,width*.4)),color);
    const tip=this.vertex(root.clone().add(radial(angle,reach,rise)),color,1.35);
    this.indices.push(a,b,d,a,d,c,b,tip,d,d,tip,c);
  }

  // Alternate simple leaves. Roll the blade around its own midrib so
  // neighbouring leaves catch different parts of the sky.
  oakLeaf(base:T.Vector3,a:number,slope:number,size:number,tint:T.Color,blue:boolean){
    const axis=radial(a,1,slope).setLength(size);
    const side=radial(a+Math.PI/2,1,0).applyAxisAngle(axis.clone().normalize(),.84*Math.sin(5*a));
    const normal=side.clone().cross(axis).normalize();
    // Q. douglasii has shallow rounded lobes; Q. agrifolia has
    // convex, leathery, usually entire upper-canopy leaves.
    const widths=blue?[.18,.28,.21,.31,.24,.275,.17]:[.21,.31,.29,.19];
    const root=this.vertex(base,tint,.59);
    for(let i=0;i<widths.length;i++){
      const t=(i+1)/(widths.length+1);
      const p=base.clone().addScaledVector(axis,t).addScaledVector(normal,size*t*(1-t)*.31);
      const w=size*widths[i];
      const j=this.vertex(p.clone().addScaledVector(side,w),tint,.82);
      this.vertex(p.clone().addScaledVector(normal,w*(blue?.15:.34)),tint,1.21);
      this.vertex(p.clone().addScaledVector(side,-w),tint,.94);
      if(!i)this.indices.push(root,j,j+1,root,j+1,j+2);
      else for(const u of [j,j+1])this.indices.push(u-3,u,u-2,u-2,u,u+1);
    }
    const end=this.vertex(base.clone().add(axis),tint,1.14);
    this.indices.push(end-3,end,end-2,end-2,end,end-1);
  }

  finish() {
    const geo=new T.BufferGeometry();
    geo.setAttribute('position',new T.Float32BufferAttribute(this.positions,3));
    geo.setAttribute('color',new T.Float32BufferAttribute(this.colors,3));
    geo.setIndex(this.indices);
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
    return geo;
  }
}

// Reusable terminal shoot, instanced once at each outer twig socket.
// All dimensions in metres. Orientations and internodes vary by shoot.
export function oakSpray(blue:boolean){
  const mesh=new Plant(), rng=new SeededRandom(blue?781:291);
  for(let i=0;i<8;i++){
    const az=i*2.4, rise=rng.range(-.17,.25);
    const branch=radial(az,rng.range(.15,.34),rise);
    mesh.stem(new V(),branch,.004,.0012,3);
    for(let j=0;j<7;j++){
      const node=branch.clone().multiplyScalar(1-j*.135);
      const a=az+j*2.4+rng.range(-.24,.24);
      const petiole=node.clone().add(radial(a,blue?.011:.007,.003));
      mesh.stem(node,petiole,.0009,.00055,3);
      const tone=new T.Color().setScalar(rng.range(.74,1.22)*(1-.04*j));
      mesh.oakLeaf(petiole,a,rng.range(-.95,.76),blue?rng.range(.054,.086):rng.range(.049,.075),tone,blue);
    }
  }
  // Short lateral shoots fill the interior of the crown. Folded
  // blades here cost four triangles each, keeping the fine outer margins
  // affordable. Each side shoot branches off the terminal socket.
  for(let i=0;i<16;i++){
    const az=i*2.4,branch=radial(az,rng.range(.11,.34),rng.range(-.27,.28));
    mesh.stem(new V(),branch,.003,.001,3);
    for(let j=0;j<8;j++){
      const base=branch.clone().multiplyScalar(1-j*.115);
      const a=az+2.4*j;
      const length=rng.range(.053,.079)*(blue?1.12:1);
      mesh.blade(base,a,length*.87,length*rng.range(-.61,.61),length*.30,new T.Color().setScalar(rng.range(.55,1.02)));
    }
  }
  return mesh.finish();
}

// Generate the same permanent skeleton at all distances. Incremental
// detail has independent seeds so switching range never moves a limb.
function oakGeometry(level:number,variant:number,sockets?:T.Vector3[]) {
  const close=level===-1;
  if(close)level=0;
  const mesh=new Plant(),rng=new SeededRandom(12064+variant*893);
  const blue=variant>=4;
  const radius=(blue?4.05:5.15)*rng.range(.9,1.12);
  const height=(blue?7.7:6.35)*rng.range(.9,1.16);
  const thick=rng.range(.35,.52)*(blue?.83:1);
  const lean=rng.range(0,tau);
  const fork=radial(lean,rng.range(.2,.57),height*(blue?.35:.24));
  const root=new V(0,-.42,0);
  const elbow=fork.clone().multiplyScalar(.51).add(radial(lean+.98,.17,0));
  const sides=[10,7,5,4][level];
  mesh.stem(root,elbow,thick*1.43,thick,sides);
  mesh.stem(elbow.clone().multiplyScalar(.88),fork,thick*1.1,thick*.84,sides);
  if(level<2)for(let i=0;i<6;i++){
    const a=i*tau/6;
    mesh.stem(elbow.clone().multiplyScalar(.85),radial(a,thick*2.9,-.3),thick*.51,.04,5);
  }
  const limbs=blue?8:11;
  const seed=5903+variant*181;
  // Pale wax on the deciduous blue oak scatters a broadband fraction
  // of light. The evergreen live oak retains its darker, denser foliage.
  function foliage(dryness:number){
    const tint=leaf(dryness);
    return blue?tint.lerp(new T.Color().setScalar(tint.g),.26):tint.multiplyScalar(.86);
  }
  const palette=Array.from({length:12},(_,j)=>foliage(.03+j*.023));
  for(let i=0;i<limbs;i++){
    const angle=i*2.4+rng.range(-.29,.29);
    const spread=Math.sqrt((i+.2)/limbs);
    const end=radial(angle,radius*spread*rng.range(.86,1.13),
      height*(1.27-(blue?.54:.67)*spread**2+rng.range(-.09,.08)));
    const bend=fork.clone().lerp(end,.54).add(radial(angle+1.4,rng.range(-.95,.87),-.52*spread));
    const start=fork.clone().lerp(elbow,rng.range(.03,.48));
    const wood=thick*rng.range(.36,.68);
    const size=radius*rng.range(.33,.44);
    const tint=palette[rng.int(0,11)];
    mesh.stem(start,bend,wood,wood*.64,sides);
    mesh.stem(bend.clone().lerp(start,.06),end,wood*.71,wood*.17,sides);
    const detail=new SeededRandom(seed+81*i);
    if(level===3){
      mesh.whorl(end,size*1.19,size*.96,6,tint,detail);
      continue;
    }
    // A loose spray of overlapping lobes leaves gaps between branches.
    const shoots=blue?6:8;
    for(let j=0;j<shoots;j++){
      const a=angle+j*2.4;
      const tip=end.clone().add(radial(a,size*detail.range(.28,.93),size*detail.range(-.61,.62)));
      const clump=size*detail.range(.43,.65);
      const tone=palette[detail.int(0,11)];
      const buds=new SeededRandom(seed+i*101+j);
      if(level===2){
        mesh.whorl(tip,clump*1.08,clump*.91,5,tone,buds);
        continue;
      }
      const forkAt=end.clone().lerp(bend,.05+.51*(j%4)/3);
      const kink=forkAt.clone().lerp(tip,.52).add(radial(a+1.8,.19,.07));
      mesh.stem(forkAt,kink,.047,.028,4);
      mesh.stem(kink,tip,.029,.013,4);
      if(!close)mesh.whorl(tip,clump*.87,clump*.72,7,tone,new SeededRandom(seed+i*371+j));
      for(let k=0;k<9;k++){
        const b=k*2.4+a;
        const rise=buds.range(-.72,.82);
        const twig=radial(b,clump*buds.range(.82,1.14)*Math.sqrt(1-rise*rise),clump*rise);
        const bud=tip.clone().add(twig);
        const foliageTint=palette[buds.int(0,11)];
        const local=new SeededRandom(seed+1009*i+j*109+k);
        const tuft=clump*buds.range(.24,.43);
        // Retain individual exterior sprays in the middle distance.
        if(!close)mesh.whorl(tip.clone().addScaledVector(twig,.79),tuft,tuft*.84,4,foliageTint,local);
        if(level===1)continue;
        const branch=tip.clone().lerp(kink,.08+.7*((k*7)%9)/9);
        const joint=branch.clone().lerp(bud,(.39+.29*((k*5)%9)/9)).add(radial(b+1.4,.132,.084));
        mesh.stem(branch,joint,.014,.007,3);
        mesh.stem(joint,bud,.008,.003,3);
        sockets?.push(bud,joint);
        if(close)continue;
        for(let n=0;n<4;n++){
          const petiole=bud.clone().addScaledVector(twig,-n*.056);
          const size=local.range(.038,.071)*(blue?1.16:1);
          mesh.oakLeaf(petiole,b+n*2.4,local.range(-.74,.82),size,foliageTint,blue);
        }
      }
    }
  }
  return mesh.finish();
}

export function woodyGeometry(oak:boolean,level:number,variant:number,sockets?:T.Vector3[]) {
  if(oak)return oakGeometry(level,variant,sockets);
  const rng=new SeededRandom(1342+variant*321);
  const mesh=new Plant();
  // Vary brush habit from prostrate hummocks to taller upright sprays.
  const radius=[1.21,.92,.75,1.03][variant];
  const height=[.72,1.28,1.57,1.06][variant];
  const tint=leaf([.07,.24,.15,.33][variant]);
  if(level===2){
    mesh.whorl(new V(0,height*.63,0),radius*1.16,height*.81,5,tint,rng);
    return mesh.finish();
  }
  const fork=new V(.08,.12,.04);
  const limbs=8;
  for(let i=0;i<limbs;i++){
    const a=2.4*i+rng.range(-.34,.34),spread=Math.sqrt(i/limbs);
    const end=radial(a,radius*spread,height*(1.19-.53*spread+rng.range(-.12,.12)));
    const r=radius*.52;
    const shade=tint.clone().multiplyScalar(rng.range(.63,1.01));
    const detail=new SeededRandom(778+i*81+variant);
    mesh.whorl(end,r,r*.81,level===0?7:5,shade,detail);
    if(level!==0)continue;
    mesh.stem(fork,end,.035,.014,4);
    for(let j=0;j<4;j++){
      const b=j*2.4+a;
      const tip=end.clone().add(radial(b,r*detail.range(.54,1.1),r*detail.range(-.47,.81)));
      const size=r*detail.range(.32,.61);
      mesh.stem(end,tip,.009,.003,3);
      mesh.whorl(tip,size,size*.88,5,shade,detail);
      for(let k=0;k<9;k++){
        const c=k*2.4+b;
        const root=tip.clone().add(radial(c,size*.68,size*detail.range(-.6,.62)));
        mesh.blade(root,c,size*detail.range(.24,.73),size*detail.range(-.31,.55),size*.13,shade);
      }
    }
  }
  return mesh.finish();
}

export const plantMaterial = new T.MeshLambertMaterial({vertexColors:true,side:T.DoubleSide});
