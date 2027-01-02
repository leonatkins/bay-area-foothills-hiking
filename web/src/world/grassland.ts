import * as T from 'three';
import { SeededRandom } from '../utils/prng';
import { Plant } from './plantGeometry';
import { leaf } from './goldenHour';

const polar=(a:number,r:number,h:number)=>new T.Vector3(Math.cos(a)*r,h,Math.sin(a)*r);
const white=new T.Color();
const grasses=[
  // Stipa pulchra, Festuca californica, Elymus glaucus
  {height:.46,spread:.19,width:.003,culm:.81},
  {height:.61,spread:.36,width:.005,culm:1.02},
  {height:.68,spread:.17,width:.009,culm:1.12}
];

export function grassGeometry(level:number,species:number){
  const mesh=new Plant(),rng=new SeededRandom(811+species);
  const habit=grasses[species];
  for(let i=0;i<[42,21,12][level];i++){
    const a=i*2.4+rng.range(-.3,.3),r=rng.range(.01,.24);
    const root=polar(a,r,-.03);
    const outer=i%3===0||i>=36;
    const h=habit.height*rng.range(.65,1.25)*(outer?.54:1);
    const reach=habit.spread*rng.range(.37,1.26)+r*.42;
    // Coalesce blades below pixel size. Keep fine, arching tips nearby.
    const width=(habit.width*.5+(outer?.045:.008))*(1+level*.96);
    if(level===0&&!outer){
      const side=polar(a+1.57,width,0);
      const mid=root.clone().add(polar(a,reach*.28,h*.75));
      const k=mesh.vertex(root.clone().sub(side),white,.42);
      mesh.vertex(root.clone().add(side),white,.46);
      side.multiplyScalar(.63);
      mesh.vertex(mid.clone().sub(side),white,.92);
      mesh.vertex(mid.add(side),white,1.1);
      mesh.vertex(root.add(polar(a,reach,h*(species===1?.82:1))),white,1.04);
      mesh.indices.push(k,k+1,k+2,k+1,k+3,k+2,k+2,k+3,k+4);
    }else{
      const side=polar(a+1.57,width,0);
      const rootLo=level===2?.68:.52;
      const rootHi=level===2?.74:.58;
      const k=mesh.vertex(root.clone().sub(side),white,rootLo);
      mesh.vertex(root.clone().add(side),white,rootHi);
      mesh.vertex(root.add(polar(a,reach,h)),white,outer?.88:1.02);
      mesh.indices.push(k,k+1,k+2);
    }
  }
  return mesh.finish();
}

// Separate reproductive culms allow sparse flowering among vegetative tufts.
export function seedHead(species:number){
  const mesh=new Plant(),h=grasses[species].culm;
  const straw=leaf(.76).multiplyScalar(1.05);
  const stalk=leaf(.41);
  const base=polar(0,.105,h*.75);
  mesh.stem(new T.Vector3(),base,.002,.0013,3,stalk);
  const spike=species===2;
  const axis=polar(0,.068,h*(spike?.15:.25));
  mesh.stem(base,base.clone().add(axis),.0015,.0007,3,stalk);
  for(let i=0;i<10;i++){
    const a=spike?i*Math.PI:i*2.4;
    const joint=base.clone().addScaledVector(axis,i*.1);
    const branch=joint.clone().add(polar(a,spike?0:(species===1?.085:.044)*(1-i*.08),spike?0:.037));
    if(!spike)mesh.stem(joint,branch,.0008,.00045,3,stalk);
    const tip=branch.clone().add(polar(a,.008,.023));
    mesh.stem(branch,tip,.003,.001,3,straw);
    if(species===0){
      // Long, bent awn of purple needlegrass.
      const knee=tip.clone().add(polar(a,.009,.032));
      mesh.stem(tip,knee,.00065,.00046,3,straw);
      mesh.stem(knee,knee.clone().add(polar(a,.044,.015)),.00046,.0001,3,straw);
    }
  }
  return mesh.finish();
}

// Spring bloom. Petals are curved strips with a narrower base and a
// rounded outer margin. Pigment reflectance is shaded by the scene lights.
export function wildflower(poppy:boolean){
  const mesh=new Plant();
  // California poppy has distinctive dark glaucous blue-green feathery stems & finely divided leaves
  const green=poppy?new T.Color(.042,.138,.072):leaf(.065);
  const pollen=new T.Color(poppy?1.0:.96,poppy?.56:.49,poppy?.025:.02);
  const petal=poppy?new T.Color(.96,.28,.015):new T.Color(.32,.22,.88);
  const n=poppy?4:6;
  const stemCount=poppy?4:3;
  for(let j=0;j<stemCount;j++){
    const angle=j*2.39996+(poppy?.18:0);
    const spread=poppy?.056+j*.018:.086+j*.022;
    const h=(poppy?.46:.36)-j*(poppy?.038:.042);
    const head=polar(angle,spread,h);
    const joint=head.clone().multiplyScalar(.52);
    mesh.stem(new T.Vector3(),joint,.0026,.0017,3,green);
    mesh.stem(joint,head,.0017,.0013,3,green);
    const leafPairs=poppy?5:4;
    for(let i=0;i<leafPairs;i++){
      const a=angle+i*1.38;
      if(!poppy)mesh.blade(new T.Vector3(),a,.084,.25-i*.02,.004,green);
      else{
        const start=joint.clone().multiplyScalar(.16+i*.2);
        const end=start.clone().add(polar(a,.076,.056));
        mesh.stem(start,end,.0011,.00055,3,green);
        for(let k=0;k<7;k++)mesh.blade(start.clone().lerp(end,.28+k*.11),a+(k%2?.76:-.76),.042,.024,.0028,green);
      }
    }
    for(let i=0;i<n;i++){
      const a=angle+i*Math.PI*2/n;
      const side=polar(a+Math.PI/2,1,0);
      const root=mesh.vertex(head,pollen);
      for(let k=1;k<=4;k++){
        const t=k*.25;
        const r=poppy?.036:.017;
        // Deep silky cupped silhouette on California poppies
        const mid=head.clone().add(polar(a,t*r,r*t*t*(poppy?1.14+.14*(i%2):.32)));
        const pigment=k===1?pollen:petal;
        const width=r*(poppy?.80:.42)*[.30,.74,1.02,.64][k-1];
        const l=mesh.vertex(mid.clone().addScaledVector(side,width),pigment,.92);
        mesh.vertex(mid.clone().add(polar(a,k===4?.004:0,-width*.28)),pigment,1.18);
        mesh.vertex(mid.addScaledVector(side,-width),pigment);
        if(k===1)mesh.indices.push(root,l,l+1,root,l+1,l+2);
        else for(const u of [l,l+1])mesh.indices.push(u-3,u,u-2,u-2,u,u+1);
      }
    }
    mesh.stem(head,head.clone().add(polar(0,0,poppy?.013:.006)),.0032,.0042,5,pollen);
  }
  return mesh.finish();
}
