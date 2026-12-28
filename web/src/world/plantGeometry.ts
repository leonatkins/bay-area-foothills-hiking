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
class Plant {
  positions:number[] = [];
  colors:number[] = [];
  indices:number[] = [];

  vertex(p:T.Vector3, color:T.Color, value=1) {
    this.positions.push(p.x,p.y,p.z);
    this.colors.push(color.r*value,color.g*value,color.b*value);
    return this.positions.length/3-1;
  }

  stem(a:T.Vector3,b:T.Vector3,r:number,end:number,sides:number) {
    const direction=b.clone().sub(a).normalize();
    const u=direction.clone().cross(Math.abs(direction.y)>.9 ? new V(1,0,0) : up).normalize();
    const v=direction.clone().cross(u);
    const bark=leaf(.94).multiplyScalar(.19);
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

  oakLeaf(base:T.Vector3,a:number,slope:number,size:number,tint:T.Color){
    // Fold each serrated blade along a raised midrib, taper to both ends.
    const side=radial(a+Math.PI/2,size*.24,0);
    const axis=radial(a,size,slope*size);
    let last=this.vertex(base,tint,.58);
    for(let i=1;i<=3;i++){
      const p=base.clone().addScaledVector(axis,i*.25);
      const width=i===2?.81:1;
      const l=this.vertex(p.clone().addScaledVector(side,width),tint,.85);
      this.vertex(p.clone().addScaledVector(up,size*.08),tint,1.2);
      this.vertex(p.clone().addScaledVector(side,-width),tint,.96);
      if(i===1)this.indices.push(last,l,l+1,last,l+1,l+2);
      else for(const j of [last,last+1])this.indices.push(j,j+3,j+1,j+1,j+3,j+4);
      last=l;
    }
    const end=this.vertex(base.clone().add(axis),tint,1.1);
    this.indices.push(last,end,last+1,last+1,end,last+2);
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

export function grassGeometry(level:number) {
  const rng=new SeededRandom(811);
  const mesh=new Plant();
  const count=[26,13,7][level];
  const white=new T.Color();
  for(let i=0;i<count;i++) {
    const a=i*2.4+rng.range(-.38,.38);
    const r=rng.range(.01,.32);
    const foot=radial(a,r,0);
    const h=rng.range(.35,.82)*(1.08-r);
    const lean=rng.range(.04,.24)+r*.47;
    const width=rng.range(.012,.026)*(1+level*.85);
    if(level===0) {
      mesh.blade(foot,a,lean,h,width,white);
      if(i%8===0) {
        const head=foot.clone().add(radial(a,lean,h));
        mesh.whorl(head,width*1.1,.063,3,white,rng);
      }
    } else {
      const side=radial(a+Math.PI/2,width,0);
      const first=mesh.vertex(foot.clone().sub(side),white,.38);
      mesh.vertex(foot.clone().add(side),white,.38);
      mesh.vertex(foot.clone().add(radial(a,lean,h)),white,1.36);
      mesh.indices.push(first,first+1,first+2);
    }
  }
  // Short, spreading basal blades close the gaps between tall oat stems.
  const basal=[19,10,4][level];
  for(let i=0;i<basal;i++){
    const a=i*2.4;
    const foot=radial(a,rng.range(.03,.21),-.04);
    const side=radial(a+Math.PI/2,rng.range(.034,.068)*(1+level*.6),0);
    const first=mesh.vertex(foot.clone().sub(side),white,.21);
    mesh.vertex(foot.clone().add(side),white,.21);
    mesh.vertex(foot.add(radial(a,rng.range(.12,.31),rng.range(.19,.43))),white,.81);
    mesh.indices.push(first,first+1,first+2);
  }
  return mesh.finish();
}

export function woodyGeometry(oak:boolean, level:number, variant:number, sockets?:T.Vector3[]) {
  const rng=new SeededRandom(1342+variant*321+(oak?700:0));
  const mesh=new Plant();
  const base=new V(0,-.25,0);
  const fork=new V(.17,oak?2.48:.16,.04);
  const radius=oak?4.65:1.04;
  const height=oak?6.3:1.1;
  if(oak) mesh.stem(base,fork,.53,.37,level===0?8:4);
  if(!oak && level===2) {
    mesh.whorl(new V(0,.65,0),1.28,.87,5,leaf(.16),rng);
    return mesh.finish();
  }
  const limbs=oak? (level===2?6:10) : (level===0?9:5);
  for(let i=0;i<limbs;i++) {
    const angle=2.4*i+rng.range(-.34,.34);
    const spread=Math.sqrt(i/limbs);
    const end=radial(angle,radius*spread,height*(1.24-.42*spread+rng.range(-.13,.13)));
    const bend=fork.clone().lerp(end,.52).add(radial(angle+.95,radius*.17,.07));
    const wood=oak ? .19 : .036;
    if(level===0 || (oak && level===1)) {
      mesh.stem(fork,bend,wood,wood*.67,5);
      mesh.stem(bend,end,wood*.74,wood*.23,4);
    } else if(oak) mesh.stem(fork,end,wood,wood*.2,3);
    // Separate seeds keep the primary structure stable as detail changes.
    const detail=new SeededRandom(778+i*81+variant);
    const spreadRadius=radius*(oak ? .46 : .56);
    const tint=leaf(rng.range(.02,.32)).multiplyScalar(rng.range(.6,.98));
    mesh.whorl(end,spreadRadius,spreadRadius*.84,level===0?9:oak||level===1?6:5,tint,detail);
    const tips=level===2?0:level===1?(oak?3:0):(oak?10:4);
    for(let j=0;j<tips;j++) {
      const a=j*2.4+angle;
      const tip=end.clone().add(radial(a,spreadRadius*detail.range(.54,1.1),spreadRadius*detail.range(-.47,.81)));
      if(level===0) mesh.stem(end,tip,wood*.24,wood*.08,3);
      const size=spreadRadius*detail.range(.34,.67);
      mesh.whorl(tip,size,size*.88,oak?6:5,tint,detail);
      if(level===0 && oak){
        const buds=new SeededRandom(401+variant*97+i*107+j);
        for(let k=0;k<15;k++){
          const b=k*2.4+a;
          const slope=buds.range(-.82,.93);
          const twig=radial(b,size*buds.range(.92,1.23),size*slope);
          const bud=tip.clone().add(twig);
          mesh.stem(tip,bud,.014,.004,3);
          if(k%3===0)sockets?.push(bud);
          for(let n=0;n<6;n++){
            const start=bud.clone().addScaledVector(twig,-n*.058);
            const color=leaf(buds.range(.04,.46)).multiplyScalar(buds.range(.72,1.28));
            mesh.oakLeaf(start,b+n*2.4,buds.range(-.72,.77),buds.range(.105,.225),color);
          }
        }
      } else if(level===0) for(let k=0;k<9;k++) {
        const b=k*2.4+a;
        const root=tip.clone().add(radial(b,size*.68,size*detail.range(-.6,.62)));
        mesh.blade(root,b,size*detail.range(.24,.73),size*detail.range(-.31,.55),size*.13,tint);
      }
    }
  }
  return mesh.finish();
}

export const plantMaterial = new T.MeshLambertMaterial({vertexColors:true,side:T.DoubleSide});
