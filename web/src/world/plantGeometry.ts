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
      const k=this.vertex(root.clone().addScaledVector(axis,-.29),color,.42*power);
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
    const steps=(points.length-1)*(sides>=10?5:sides>=7?3:1);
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

  if(level<2)for(let i=0;i<6;i++){
    const a=i*tau/6;
    mesh.stem(elbow.clone().multiplyScalar(.85),radial(a,thick*2.9,-.3),thick*.51,.04,5);
  }
  const limbs=blue?8:11;
  // Stagger the scaffolds around a short, leaning leader. Upper branches
  // leave the trunk higher than the low spreading limbs.
  const leader=fork.clone().add(radial(lean+.8,.48,height*.235));
  const trunk=mesh.limb([root,elbow,fork,leader],[thick*1.43,thick,thick*.84,thick*.43],sides);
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
    const join=T.MathUtils.clamp(1.24-spread*1.3+rng.range(-.45,.47),-.62,.99);
    const start=trunk.getPoint((2+join)/3);
    bend.y=Math.max(start.y+.08,bend.y+.56*Math.sin(1.75*i));
    bend.add(radial(angle+1.57,.43*Math.sin(i*9.3),.31*Math.cos(i*4.8)));
    const wood=thick*rng.range(.36,.68);
    const size=radius*rng.range(.33,.44);
    const tint=palette[rng.int(0,11)];
    const shoulder=start.clone().lerp(bend,.49).add(radial(angle+1.37,.18*Math.cos(i*4.1),.19*Math.sin(i*3.7)));
    const upper=bend.clone().lerp(end,.51).add(radial(angle-1.21,.23,.29*Math.cos(i*2.1)));
    const limb=mesh.limb([start,shoulder,bend,upper,end],
      [wood,wood*.81,wood*.64,wood*.4,wood*.17],sides);
    const detail=new SeededRandom(seed+81*i);
    if(level===3){
      mesh.spray(end,size*1.37,size*1.13,18,tint,detail);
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
        mesh.spray(tip,clump*1.29,clump*1.1,14,tone,buds);
        continue;
      }
      const forkAt=limb.getPoint(.97-.31*(j%4)/3);
      const kink=forkAt.clone().lerp(tip,.52).add(radial(a+1.8,.19,.07));
      mesh.stem(forkAt,kink,.047,.028,4);
      mesh.stem(kink,tip,.029,.013,4);

      for(let k=0;k<9;k++){
        const b=k*2.4+a;
        const rise=buds.range(-.72,.82);
        const twig=radial(b,clump*buds.range(.82,1.14)*Math.sqrt(1-rise*rise),clump*rise);
        const bud=tip.clone().add(twig);
        const foliageTint=palette[buds.int(0,11)];
        const local=new SeededRandom(seed+1009*i+j*109+k);
        const tuft=clump*buds.range(.24,.43);
        // Retain individual exterior sprays in the middle distance.
        if(level===1){
          mesh.spray(tip.clone().addScaledVector(twig,.74),tuft*1.5,tuft*1.29,8,foliageTint,local);
          continue;
        }
        const branch=tip.clone().lerp(kink,.08+.7*((k*7)%9)/9);
        const joint=branch.clone().lerp(bud,(.39+.29*((k*5)%9)/9)).add(radial(b+1.4,.132,.084));
        mesh.stem(branch,joint,.014,.007,3);
        mesh.stem(joint,bud,.008,.003,3);
        sockets?.push(bud,joint);
        if(close)continue;
        mesh.spray(joint,.34,.31,21,foliageTint,local);
        mesh.spray(bud,.33,.29,22,foliageTint,local);
        for(let n=0;n<4;n++){
          const petiole=bud.clone().lerp(joint,n*.13);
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
    mesh.spray(new V(0,height*.57,0),radius*1.28,height*.92,11,tint,rng);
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
    mesh.spray(end,r*1.28,r,level===0?22:13,shade,detail);
    if(level!==0)continue;
    mesh.stem(fork,end,.035,.014,4);
    for(let j=0;j<4;j++){
      const b=j*2.4+a;
      const tip=end.clone().add(radial(b,r*detail.range(.54,1.1),r*detail.range(-.47,.81)));
      const size=r*detail.range(.32,.61);
      mesh.stem(end,tip,.009,.003,3);
      mesh.spray(tip,size*1.36,size*1.22,19,shade,detail);
      for(let k=0;k<9;k++){
        const c=k*2.4+b;
        const root=tip.clone().lerp(end,k*.067);
        mesh.blade(root,c,size*detail.range(.24,.73),size*detail.range(-.31,.55),size*.13,shade);
      }
    }
  }
  return mesh.finish();
}

export const plantMaterial = new T.MeshLambertMaterial({ vertexColors: true, side: T.DoubleSide });

const plantUniforms = {
  uTime: { value: 0 },
  uWind: { value: 1.0 },
  uSunDir: { value: new T.Vector3(-0.6, 0.35, -0.7).normalize() },
  uSunColor: { value: new T.Color(0xfff1d6) },
};

plantMaterial.customProgramCacheKey = () => 'plant-sss-breeze-v1';
plantMaterial.onBeforeCompile = (shader) => {
  shader.uniforms.uPlantTime = plantUniforms.uTime;
  shader.uniforms.uPlantWind = plantUniforms.uWind;
  shader.uniforms.uPlantSunDir = plantUniforms.uSunDir;
  shader.uniforms.uPlantSunColor = plantUniforms.uSunColor;

  shader.vertexShader =
    `
    uniform float uPlantTime;
    uniform float uPlantWind;
    varying vec3 vPlantWPos;
    varying vec3 vPlantTint;
    ` +
    shader.vertexShader.replace(
      '#include <begin_vertex>',
      `
      #include <begin_vertex>
      float swayMask = clamp((position.y - 1.1) * 0.25, 0.0, 1.0);
      vec4 pInst = vec4(0.0, 0.0, 0.0, 1.0);
      #ifdef USE_INSTANCING
        pInst = instanceMatrix * pInst;
      #endif
      float pPhase = uPlantTime * 1.45 + pInst.x * 0.14 + pInst.z * 0.17 + position.x * 0.35;
      transformed.x += sin(pPhase) * 0.055 * uPlantWind * swayMask;
      transformed.z += cos(pPhase * 0.87 + 0.6) * 0.042 * uPlantWind * swayMask;
      `
    ).replace(
      '#include <project_vertex>',
      `
      #include <project_vertex>
      #ifdef USE_INSTANCING
        vPlantWPos = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
      #else
        vPlantWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
      #endif
      #ifdef USE_COLOR
        vPlantTint = color;
      #else
        vPlantTint = vec3(0.5);
      #endif
      `
    );

  shader.fragmentShader =
    `
    uniform vec3 uPlantSunDir;
    uniform vec3 uPlantSunColor;
    varying vec3 vPlantWPos;
    varying vec3 vPlantTint;
    ` +
    shader.fragmentShader.replace(
      '#include <dithering_fragment>',
      `
      // Warm backlit leaf subsurface scattering (weighted by green chroma so bark stays opaque)
      float leafChroma = clamp((vPlantTint.g - vPlantTint.r * 0.72) * 3.8, 0.0, 1.0);
      vec3 viewToCam = normalize(cameraPosition - vPlantWPos);
      float backLit = pow(clamp(dot(-viewToCam, normalize(uPlantSunDir)), 0.0, 1.0), 3.0);
      gl_FragColor.rgb += vPlantTint * uPlantSunColor * backLit * leafChroma * 0.42;
      #include <dithering_fragment>
      `
    );
};

export function syncPlantAtmosphere(
  sunDir: T.Vector3,
  sunColor: T.Color,
  elapsed: number,
  windStrength: number
): void {
  plantUniforms.uSunDir.value.copy(sunDir);
  plantUniforms.uSunColor.value.copy(sunColor);
  plantUniforms.uTime.value = elapsed;
  plantUniforms.uWind.value = windStrength;
}
