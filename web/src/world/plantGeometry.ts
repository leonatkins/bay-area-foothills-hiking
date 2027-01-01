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
      mesh.oakLeaf(petiole,a,rng.range(-.95,.76),blue?rng.range(.062,.096):rng.range(.056,.086),tone,blue);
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

  if (level < 2)
    for (let i = 0; i < 8; i++) {
      const a = (i * tau) / 8;
      mesh.stem(elbow.clone().multiplyScalar(0.85), radial(a, thick * 2.9, -0.35), thick * 0.62, 0.05, 5);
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
      [wood*1.15,wood*.81,wood*.64,wood*.4,wood*.17],sides);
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
        vec3 bWorld = vec3(bN.x * 0.44, bN.y * 0.20, bN.x * 0.28) * isBarkN;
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
        float wrap = max(0.0, dot(normal, sView) * 0.5 + 0.5);
        reflectedLight.directDiffuse += uSunCol * diffuseColor.rgb * (back * 1.45 + wrap * 0.42) * leafW;
        reflectedLight.indirectDiffuse += diffuseColor.rgb * vec3(0.18, 0.22, 0.16) * leafW;
      } else {
        reflectedLight.indirectDiffuse += diffuseColor.rgb * vec3(0.11, 0.10, 0.09);
      }
      `
    );
  };
  plantMaterial.needsUpdate = true;
}
