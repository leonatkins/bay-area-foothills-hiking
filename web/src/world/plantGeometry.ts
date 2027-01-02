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

  // Open, folded leaf sprays replace closed polygons at distance. A fold
  // represents more adjacent leaves as they shrink below a pixel. Vary
  // the pitch and roll as well as the outline to leave gaps in silhouette.
  spray(center:T.Vector3,r:number,h:number,count:number,color:T.Color,rng:SeededRandom){
    const spin=rng.next()*tau;
    for(let i=0;i<count;i++){
      const a=spin+2.39996*i+rng.range(-.44,.44);
      const pitch=rng.range(-.95,1);
      const axis=radial(a,r*rng.range(.63,1.18)*Math.sqrt(1-pitch*pitch),h*pitch);
      const width=r*1.11/Math.sqrt(count);
      const side=radial(a+1.57,width,0).applyAxisAngle(axis.clone().normalize(),rng.range(-1.32,1.32));
      const root=center.clone().add(radial(a+2.1,r*rng.range(.04,.35),h*rng.range(-.32,.31)));
      const mid=root.clone().addScaledVector(axis,rng.range(.37,.72));
      const power=rng.range(.68,1.05)+pitch*.2;
      const k=this.vertex(root.clone().addScaledVector(axis,-.29),color,.24*power);
      this.vertex(mid.clone().add(side),color,.87*power);
      this.vertex(mid.sub(side).addScaledVector(up,width*.41),color,.72*power);
      this.vertex(root.add(axis),color,1.3*power);
      this.indices.push(k,k+1,k+2,k+2,k+1,k+3);
    }
  }

  // Transport one continuous cross section from collar to tip.
  // Shared rings avoid open joints and hard shading at branch bends.
  limb(points:T.Vector3[],radii:number[],sides:number){
    const curve=new T.CatmullRomCurve3(points);
    const steps=(points.length-1)*(sides>=10?8:sides>=7?4:2);
    const rings=sides>=10?24:sides;
    const phase=points[0].y*8+points[1].x*15;
    const bark=leaf(.96).multiplyScalar(.36);
    bark.lerp(new T.Color().setScalar(bark.g),.53);
    const axis=curve.getTangent(0);
    const u=axis.clone().cross(Math.abs(axis.y)>.9?new V(1,0,0):up).normalize();
    const v=new V();
    for(let i=0;i<=steps;i++){
      const t=i/steps, station=t*(points.length-1);
      const lower=Math.min(points.length-2,Math.floor(station));
      const width=T.MathUtils.lerp(radii[lower],radii[lower+1],station-lower);
      const p=curve.getPoint(t);
      curve.getTangent(t,axis);
      v.crossVectors(axis,u).normalize();
      u.crossVectors(v,axis).normalize();
      const start=this.positions.length/3;
      for(let j=0;j<rings;j++){
        const a=tau*j/rings;
        const ridge=Math.sin(a*9+phase+1.2*Math.sin(9*t+a))*.55+
          Math.sin(a*5+2.7*phase-4*t)*.45;
        const radius=width*(1+.09*ridge+.22*Math.exp(-21*t));
        const q=p.clone().addScaledVector(u,Math.cos(a)*radius).addScaledVector(v,Math.sin(a)*radius);
        const k=this.vertex(q,bark,.92+.41*ridge+.13*Math.cos(17*station+2*a));
        if(i){
          const next=start+(j+1)%rings;
          this.indices.push(k-rings,next-rings,k,next-rings,next,k);
        }
      }
    }
    return curve;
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
    // broader convex, deeply cupped, leathery evergreen leaves.
    const widths=blue?[.19,.29,.22,.32,.25,.285,.18]:[.24,.36,.34,.22];
    const root=this.vertex(base,tint,.32);
    for(let i=0;i<widths.length;i++){
      const t=(i+1)/(widths.length+1);
      const p=base.clone().addScaledVector(axis,t).addScaledVector(normal,size*t*(1-t)*(blue?.31:.38));
      const w=size*widths[i];
      const j=this.vertex(p.clone().addScaledVector(side,w),tint,.80);
      this.vertex(p.clone().addScaledVector(normal,w*(blue?.16:.42)),tint,1.22);
      this.vertex(p.clone().addScaledVector(side,-w),tint,.92);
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
// Lush, dense, multi-layered cupped evergreen oak clusters with dark interior self-occlusion & sunlit tips.
export function oakSpray(blue:boolean){
  const mesh=new Plant(), rng=new SeededRandom(blue?781:291);
  const outerShoots=blue?11:12;
  for(let i=0;i<outerShoots;i++){
    const az=i*2.39996, rise=rng.range(-.24,.34);
    const branch=radial(az,rng.range(.24,.56),rise);
    mesh.stem(new V(),branch,.0065,.0022,3);
    for(let j=0;j<8;j++){
      const node=branch.clone().multiplyScalar(1-j*.115);
      const a=az+j*2.4+rng.range(-.26,.26);
      const petiole=node.clone().add(radial(a,blue?.011:.008,.003));
      mesh.stem(node,petiole,.0014,.0008,3);
      // Shaded inner crown base -> bright sunlit cupped evergreen leaves along outer margin
      const occ=1-.06*j;
      const tone=new T.Color().setScalar(rng.range(.72,1.24)*occ);
      mesh.oakLeaf(petiole,a,rng.range(-.92,.80),blue?rng.range(.074,.112):rng.range(.070,.106),tone,blue);
    }
  }
  // Dense layered interior leafy shoots create ~2.6x fuller evergreen dome volume w/ zero oversized flat quads
  const innerShoots=blue?20:24;
  for(let i=0;i<innerShoots;i++){
    const az=i*2.39996+.35,branch=radial(az,rng.range(.14,.50),rng.range(-.32,.34));
    mesh.stem(new V(),branch,.0045,.0016,3);
    for(let j=0;j<8;j++){
      const frac=1-j*.115;
      const base=branch.clone().multiplyScalar(frac);
      const a=az+2.4*j;
      const length=rng.range(.066,.098)*(blue?1.08:1.04);
      // Rich interior self-occlusion near socket core (0.34..0.82)
      const shade=rng.range(.34,.78)*(.56+.44*frac);
      mesh.blade(base,a,length*.90,length*rng.range(-.58,.58),length*.36,new T.Color().setScalar(shade));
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
  const radius=(blue?4.4:6.4)*rng.range(.92,1.12);
  const height=(blue?7.8:6.65)*rng.range(.92,1.14);
  const thick=rng.range(.37,.53)*(blue?.84:1);
  const lean=rng.range(0,tau);
  const sides=[10,7,5,4][level];

  // Build a gnarled, smoothly curving main trunk with a broadly flared 1.65x fluted root buttress base!
  const trunkTopH=height*(blue?.74:.65);
  const root=new V(0,-.52,0);
  const groundFlare=radial(lean,.03,0.08);
  const lowerBole=radial(lean,.16+rng.range(0,.12),trunkTopH*.26);
  const midTrunk=lowerBole.clone().add(radial(lean+rng.range(.45,.95),.28+rng.range(0,.14),trunkTopH*.26));
  const upperTrunk=midTrunk.clone().add(radial(lean-rng.range(.35,.85),.30+rng.range(0,.16),trunkTopH*.25));
  const leader=upperTrunk.clone().add(radial(lean+rng.range(.20,.75),.34+rng.range(0,.18),trunkTopH*.23));

  // Broadly flared above-ground fluted root buttresses visibly gripping the oak duff earth
  if (level < 2) {
    for (let i = 0; i < 8; i++) {
      const a = (i * tau) / 8 + rng.range(-.20, .20);
      const collarY = 0.42 + rng.range(0, 0.24);
      const collar = radial(a, thick * 0.56, collarY);
      const midRoot = radial(a + rng.range(-.12, .12), thick * rng.range(1.45, 1.85), 0.10);
      const tipRoot = radial(a + rng.range(-.18, .18), thick * rng.range(2.55, 3.35), -0.36);
      mesh.limb([collar, midRoot, tipRoot], [thick * 0.62, thick * 0.38, 0.08], Math.min(sides, 7));
    }
  }

  const trunk=mesh.limb(
    [root,groundFlare,lowerBole,midTrunk,upperTrunk,leader],
    [thick*1.92,thick*1.65,thick*1.04,thick*.86,thick*.62,thick*.32],
    sides
  );
  const seed=5903+variant*181;

  // Pale wax on deciduous blue oak scatters a broadband fraction of light;
  // evergreen Coast Live Oak retains darker, richer deeply shaded foliage.
  function foliage(dryness:number){
    const tint=leaf(dryness);
    return blue?tint.lerp(new T.Color().setScalar(tint.g),.26):tint.multiplyScalar(.60);
  }
  const palette=Array.from({length:12},(_,j)=>foliage(.028+j*.021));

  // Interior crown self-occlusion helper: sheltered inner/lower clusters sit darker; sunlit upper exterior glows
  const shadeForPos=(pt:T.Vector3,base:T.Color,boost=1)=>{
    const hFrac=T.MathUtils.clamp((pt.y-height*.22)/(height*.88),0,1);
    const rFrac=T.MathUtils.clamp(Math.hypot(pt.x,pt.z)/(radius*1.05),0,1);
    const occ=T.MathUtils.clamp((.42+.38*hFrac+.28*rFrac)*boost,.34,1.18);
    return base.clone().multiplyScalar(occ);
  };

  // Stagger 4..5 heavy primary scaffold boughs along 42%..95% of trunk height (zero single-point broom fork!)
  const primaryCount=blue?4:5;
  let limbIdx=0;
  for(let p=0;p<primaryCount;p++){
    const frac=primaryCount>1?p/(primaryCount-1):0.5;
    const trunkT=T.MathUtils.clamp(.42+frac*.51+rng.range(-.025,.025),.42,.95);
    const start=trunk.getPoint(trunkT);
    const trunkTan=trunk.getTangent(trunkT);

    // Golden-angle azimuth progression keeps primary boughs well-balanced & asymmetric around the bole
    const pAngle=lean+.65+p*2.399963+rng.range(-.24,.24);
    const pReach=radius*(.52+.16*(1-frac))*rng.range(.88,1.12);
    const pRise=height*(.18+.30*frac+rng.range(-.05,.06));
    const pEnd=start.clone().add(radial(pAngle,pReach,pRise));

    // Smooth collar takeoff & gentle natural organic bends (zero sharp low-poly elbow kinks!)
    const pCollar=start.clone()
      .addScaledVector(trunkTan,.52)
      .add(radial(pAngle,pReach*.26,pRise*.14));
    const pElbow=start.clone().lerp(pEnd,.55)
      .add(radial(pAngle+1.4,rng.range(-.38,.38),rng.range(-.24,.22)));
    const pCrook=pElbow.clone().lerp(pEnd,.54)
      .add(radial(pAngle-1.2,rng.range(-.26,.26),rng.range(-.14,.22)));
    pElbow.y=Math.max(start.y-.14,pElbow.y);

    const pWood=thick*(.62-.18*frac)*rng.range(.88,1.12);
    const primaryLimb=mesh.limb(
      [start,pCollar,pElbow,pCrook,pEnd],
      [pWood*1.12,pWood*.86,pWood*.68,pWood*.50,pWood*.34],
      sides
    );

    // Fork each primary bough asymmetrically into 2..3 smoothly curving secondary limbs along its length
    const secCount=blue?2:(p<3?3:2);
    for(let s=0;s<secCount;s++){
      const i=limbIdx++;
      const sFrac=secCount>1?s/(secCount-1):1;
      const forkT=s===secCount-1?0.97:T.MathUtils.clamp(.38+sFrac*.42+rng.range(-.05,.05),.36,.84);
      const sStart=primaryLimb.getPoint(forkT);
      const sTan=primaryLimb.getTangent(forkT);

      // Asymmetric lateral/upward splay from the primary bough
      const yawSwing=s===secCount-1?rng.range(-.30,.30):(s%2===0?1:-1)*rng.range(.45,.88);
      const angle=pAngle+yawSwing;
      const spread=T.MathUtils.clamp(.46+.50*(1-frac*.45)+rng.range(-.12,.14),.35,1.06);
      const outR=radius*spread*rng.range(.44,.64);
      const endY=Math.max(
        sStart.y+(frac>.55?.45:-.32),
        height*(.58+.56*frac+rng.range(-.12,.14))-(blue?.08:.16)*Math.max(0,spread-.65)
      );
      const end=new V(
        sStart.x+Math.cos(angle)*outR,
        endY,
        sStart.z+Math.sin(angle)*outR
      );
      const shoulder=sStart.clone()
        .addScaledVector(sTan,.40)
        .lerp(end,.33)
        .add(radial(angle+1.3,rng.range(-.20,.20),rng.range(-.12,.18)));
      const bend=sStart.clone().lerp(end,.66)
        .add(radial(angle-1.35,rng.range(-.28,.28),rng.range(-.20,.24)));

      const sWood=pWood*(.72-.16*forkT)*rng.range(.84,1.12);
      const limb=mesh.limb(
        [sStart,shoulder,bend,end],
        [sWood*1.04,sWood*.76,sWood*.48,sWood*.20],
        sides
      );

      const size=radius*rng.range(.36,.48);
      const tint=palette[rng.int(0,11)];
      const detail=new SeededRandom(seed+81*i);

      if(level===3){
        mesh.spray(end,size*1.62,size*1.34,22,shadeForPos(end,tint),detail);
        continue;
      }

      // 7 dense leafy tertiary shoots spanning mid-limb to outer canopy dome (eliminates bald sky holes!)
      const shoots=7;
      for(let j=0;j<shoots;j++){
        const alongT=j<2?detail.range(.34,.66):detail.range(.72,.98);
        const forkAt=limb.getPoint(alongT);
        const a=angle+j*2.39996+detail.range(-.28,.28);
        const baseAnchor=j<2?forkAt:end;
        const reachScale=j<2?.52:.90;
        const tip=baseAnchor.clone().add(radial(a,size*detail.range(.24,reachScale),size*detail.range(-.36,.52)));
        const clump=size*detail.range(.36,.54);
        const tone=palette[detail.int(0,11)];
        const buds=new SeededRandom(seed+i*101+j);

        if(level===2){
          mesh.spray(tip,clump*1.62,clump*1.38,17,shadeForPos(tip,tone),buds);
          continue;
        }

        const kink=forkAt.clone().lerp(tip,.50).add(radial(a+1.75,.16,.08));
        mesh.stem(forkAt,kink,.052,.032,4);
        mesh.stem(kink,tip,.032,.018,4);

        const twigs=6;
        for(let k=0;k<twigs;k++){
          const b=k*2.39996+a;
          const rise=buds.range(-.62,.78);
          const twig=radial(b,clump*buds.range(.50,.88)*Math.sqrt(1-rise*rise),clump*rise);
          const bud=tip.clone().add(twig);
          const foliageTint=palette[buds.int(0,11)];
          const local=new SeededRandom(seed+1009*i+j*109+k);
          const tuft=clump*buds.range(.38,.58);

          // Retain lush dense exterior sprays with rich crown self-occlusion in the middle distance
          if(level===1){
            const sPos=tip.clone().addScaledVector(twig,.72);
            mesh.spray(sPos,tuft*1.82,tuft*1.54,10,shadeForPos(sPos,foliageTint),local);
            continue;
          }

          const branch=tip.clone().lerp(kink,.10+.62*((k*5)%twigs)/twigs);
          const joint=branch.clone().lerp(bud,.42+.24*((k*3)%twigs)/twigs).add(radial(b+1.4,.10,.06));
          mesh.stem(branch,joint,.020,.011,4);
          mesh.stem(joint,bud,.011,.0055,3);
          sockets?.push(bud,joint);

          // Close-up oaks rely exclusively on fine instanced oakSpray shoots (zero giant flat leaf quads!)
          if(close)continue;

          mesh.spray(joint,.44,.38,24,shadeForPos(joint,foliageTint,.84),local);
          mesh.spray(bud,.42,.36,26,shadeForPos(bud,foliageTint,1.04),local);
          for(let n=0;n<4;n++){
            const petiole=bud.clone().lerp(joint,n*.14);
            const leafSize=local.range(.050,.088)*(blue?1.14:1.06);
            mesh.oakLeaf(petiole,b+n*2.4,local.range(-.74,.82),leafSize,shadeForPos(petiole,foliageTint),blue);
          }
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
  // Vary Coyote Brush habit from compact low mounds to upright woody scrub.
  const radius=[1.1,.86,.72,.96][variant];
  const height=[.68,1.18,1.42,.98][variant];
  const bark=leaf(.94).multiplyScalar(.22);
  const scrubTone=()=>leaf(rng.range(.08,.30)).multiplyScalar(rng.range(.68,1.04));
  if(level===2){
    for(let i=0;i<6;i++){
      const a=i*2.4+rng.range(-.3,.3);
      mesh.spray(radial(a,radius*.32,height*rng.range(.38,.74)),.28,.24,9,scrubTone(),rng);
    }
    return mesh.finish();
  }
  const fork=new V(.04,.04,.02);
  const limbs=level===0?10:8;
  for(let i=0;i<limbs;i++){
    const a=2.4*i+rng.range(-.32,.32),spread=Math.sqrt((i+.3)/limbs);
    const end=radial(a,radius*spread,height*(1.12-.48*spread+rng.range(-.10,.10)));
    const detail=new SeededRandom(778+i*81+variant);
    const sr=level===0?.12:.22;
    mesh.stem(fork,end,.028,.010,4,bark);
    if(level===1){
      for(let j=0;j<4;j++){
        const b=j*2.4+a;
        const tip=end.clone().add(radial(b,radius*detail.range(.18,.42),detail.range(-.18,.28)));
        mesh.stem(end.clone().multiplyScalar(.72),tip,.012,.004,3,bark);
        mesh.spray(tip,sr,sr*.86,12,scrubTone(),detail);
      }
      continue;
    }
    for(let j=0;j<5;j++){
      const b=j*2.4+a;
      const tip=end.clone().add(radial(b,radius*detail.range(.16,.44),detail.range(-.24,.32)));
      const subBase=fork.clone().lerp(end,.42+j*.11);
      mesh.stem(subBase,tip,.011,.0035,3,bark);
      const tone=scrubTone();
      mesh.spray(tip,Math.min(.135,sr*detail.range(.85,1.12)),.11,10,tone,detail);
      for(let k=0;k<10;k++){
        const c=k*2.4+b;
        const root=subBase.clone().lerp(tip,.35+k*.065);
        mesh.blade(root,c,detail.range(.055,.115),detail.range(-.04,.075),detail.range(.012,.024),tone);
      }
    }
  }
  return mesh.finish();
}

export const plantMaterial = new T.MeshStandardMaterial({
  vertexColors: true,
  side: T.DoubleSide,
  roughness: 0.88,
  metalness: 0.0,
});

const enhancedPlantMats = new WeakSet<T.Material>();
export function enhancePlantMaterial(
  barkAlb: T.Texture,
  barkNrm: T.Texture,
  lightDir: T.Vector3,
  sunCol: T.Color
): void {
  if (enhancedPlantMats.has(plantMaterial)) return;
  enhancedPlantMats.add(plantMaterial);
  const prevCompile = plantMaterial.onBeforeCompile;
  const prevKey = plantMaterial.customProgramCacheKey?.() ?? '';
  plantMaterial.customProgramCacheKey = () => prevKey + '-bark-sss';
  plantMaterial.onBeforeCompile = function (shader, renderer) {
    prevCompile.call(this, shader, renderer);
    shader.uniforms.uBarkAlb = { value: barkAlb };
    shader.uniforms.uBarkNrm = { value: barkNrm };
    shader.uniforms.uSunDir = { value: lightDir };
    shader.uniforms.uSunCol = { value: sunCol };
    shader.vertexShader =
      `varying vec3 vPlantWPos;\nvarying vec3 vPlantWNorm;\n` + shader.vertexShader;
    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      `
      #include <begin_vertex>
      #ifdef USE_INSTANCING
        vec4 pWp = modelMatrix * instanceMatrix * vec4(transformed, 1.0);
        vPlantWNorm = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * objectNormal);
      #else
        vec4 pWp = modelMatrix * vec4(transformed, 1.0);
        vPlantWNorm = normalize(mat3(modelMatrix) * objectNormal);
      #endif
      vPlantWPos = pWp.xyz;
      `
    );
    shader.fragmentShader =
      `
      uniform sampler2D uBarkAlb, uBarkNrm;
      uniform vec3 uSunDir, uSunCol;
      varying vec3 vPlantWPos, vPlantWNorm;
      vec3 plantTri(sampler2D t, vec3 p, vec3 n) {
        vec3 a = abs(n);
        vec3 w = a * a; w *= w;
        w /= max(0.0001, w.x + w.y + w.z);
        vec3 q = p * 0.65;
        return texture2D(t, q.yz).rgb * w.x + texture2D(t, q.xz).rgb * w.y + texture2D(t, q.xy).rgb * w.z;
      }
      ` + shader.fragmentShader;
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <color_fragment>',
      `
      #include <color_fragment>
      float gRatio = diffuseColor.g / max(0.0001, diffuseColor.r);
      float isLeaf = smoothstep(1.06, 1.22, gRatio);
      float isBark = 1.0 - isLeaf;
      if (isBark > 0.01) {
        vec3 bAlb = plantTri(uBarkAlb, vPlantWPos, vPlantWNorm);
        float vShade = clamp(dot(diffuseColor.rgb, vec3(0.333)) * 6.8, 0.58, 1.38);
        diffuseColor.rgb = mix(diffuseColor.rgb, bAlb * vec3(1.28, 1.24, 1.18) * vShade, isBark * 0.88);
      }
      `
    );
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <normal_fragment_maps>',
      `
      #include <normal_fragment_maps>
      float isBarkN = 1.0 - smoothstep(1.06, 1.22, diffuseColor.g / max(0.0001, diffuseColor.r));
      if (isBarkN > 0.05) {
        vec3 bN = plantTri(uBarkNrm, vPlantWPos, vPlantWNorm) * 2.0 - 1.0;
        vec3 bWorld = vec3(bN.x * 0.72, bN.y * 0.28, bN.x * 0.45) * isBarkN;
        normal = normalize(normal + (viewMatrix * vec4(bWorld, 0.0)).xyz);
      }
      `
    );
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <lights_fragment_end>',
      `
      #include <lights_fragment_end>
      float leafW = smoothstep(1.06, 1.22, diffuseColor.g / max(0.0001, diffuseColor.r));
      if (leafW > 0.01) {
        vec3 vDir = normalize(vViewPosition);
        vec3 sView = normalize((viewMatrix * vec4(uSunDir, 0.0)).xyz);
        float back = pow(max(1e-4, clamp(dot(vDir, -sView), 0.0, 1.0)), 2.6);
        reflectedLight.directDiffuse += uSunCol * diffuseColor.rgb * (back * 0.58) * leafW;
        reflectedLight.indirectDiffuse += diffuseColor.rgb * vec3(0.055, 0.068, 0.048) * leafW;
      } else {
        reflectedLight.indirectDiffuse += diffuseColor.rgb * vec3(0.065, 0.060, 0.054);
      }
      `
    );
  };
  plantMaterial.needsUpdate = true;
}
