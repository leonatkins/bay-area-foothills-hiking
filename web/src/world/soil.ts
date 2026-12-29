import * as T from 'three';
import { leaf, noiseGLSL } from './goldenHour';
import { sharedURL } from './sharedAssets';

// Recover local relief from the tangent-space slopes. Periodic boundaries
// keep the height continuous at each repeat of the photogrammetry maps.
function recoverHeight(normal: T.Texture) {
  const n=256;
  const canvas=document.createElement('canvas');
  canvas.width=canvas.height=n;
  const ctx=canvas.getContext('2d')!;
  ctx.drawImage(normal.image,0,0,n,n);
  const pixels=ctx.getImageData(0,0,n,n).data;
  const dx=new Float32Array(n*n),dy=dx.slice(),div=dx.slice();
  let h=dx.slice(),next=dx.slice();
  for(let i=0;i<h.length;i++){
    const z=Math.max(24,pixels[i*4+2]-127.5);
    dx[i]=(127.5-pixels[i*4])/z;
    dy[i]=(pixels[i*4+1]-127.5)/z;
  }
  for(let i=0;i<h.length;i++){
    const left=i%n===0?i+n-1:i-1;
    const above=(i+n*n-n)%(n*n);
    div[i]=dx[i]-dx[left]+dy[i]-dy[above];
  }
  for(let pass=0;pass<36;pass++){
    for(let i=0;i<h.length;i++){
      const left=i%n===0?i+n-1:i-1;
      const right=i%n===n-1?i-n+1:i+1;
      next[i]=(h[left]+h[right]+h[(i+n*n-n)%(n*n)]+h[(i+n)%(n*n)]-div[i])*.25;
    }
    [h,next]=[next,h];
  }
  const rms=Math.sqrt(h.reduce((sum,v)=>sum+v*v,0)/h.length);
  const samples=Uint8Array.from(h,v=>T.MathUtils.clamp(128+v*40/Math.max(.001,rms),0,255));
  const map=new T.DataTexture(samples,n,n,T.RedFormat);
  map.flipY=true;
  map.wrapS=map.wrapT=T.RepeatWrapping;
  map.magFilter=T.LinearFilter;
  map.minFilter=T.LinearMipmapLinearFilter;
  map.generateMipmaps=true;
  map.needsUpdate=true;
  return map;
}

// Trail coordinates are metres across and along the surveyed curve. Each
// stride has one owner, so a tread stays fixed as the camera moves.
const treadGLSL=`
  vec2 boot(vec2 trail, float lane, float strideLength, float direction, float pixel){
    float stepID=floor(trail.y/strideLength);
    vec2 id=vec2(mod(stepID,4096.),lane*17.);
    float side=mod(stepID,2.)*2.-1.;
    float wear=hash21(id);
    vec2 p=vec2(trail.x-lane-.17*sin(trail.y*.43+lane*8.)-.103*side,
                mod(trail.y,strideLength)-.5*strideLength);
    p+=vec2(.065,.12)*(vec2(hash21(id+.31),hash21(id+.97))-.5);
    if(abs(p.x)>.13||abs(p.y)>.2)return vec2(0.);
    p*=vec2(side,direction);
    p.x-=p.y*(.06+wear*.14);
    p*=.89+.24*hash21(id+.58);
    // A round toe box, narrower waist and separate heel. Break up the
    // chevron lugs with local grit and let worn impressions disappear.
    float toe=length((p-vec2(-.005,.059))*vec2(1.,.67))-.053;
    float heel=length((p-vec2(.004,-.087))*vec2(1.,.84))-.043;
    float arch=length((p-vec2(.018,-.028))*vec2(1.,.45))-.024;
    float grit=grain(trail*91.);
    float shear=grain(trail*21.);
    // Partial heel strikes, toe scuffs and patches of uncompacted aggregate.
    float load=mix(.43+.57*hash21(id+.73),.53+.47*hash21(id+.21),smoothstep(-.055,.052,p.y));
    load*=.48+.52*smoothstep(.16,.61,shear);
    float edge=min(min(toe,heel),arch)+.012*(grit-.5)+.012*(shear-.5);
    float mask=1.-smoothstep(-pixel,pixel,edge);
    float treadY=direction>0.?p.y-.53*abs(p.x):p.y+.008*sin(101.*p.x);
    float groove=abs(fract(treadY/(direction>0.?.029:.022))-.5);
    float lug=(1.-smoothstep(.20,.42,groove))*smoothstep(.003,.01,abs(p.x));
    float crisp=(direction>0.?.48:.29)*smoothstep(.08,.72,wear);
    float tread=mix(.73+crisp*(lug-.45),.67,smoothstep(.005,.017,pixel));
    float lip=(1.-smoothstep(.002,.012+pixel,abs(edge-.004)))*(1.-mask);
    return vec2(mask*tread,lip)*smoothstep(.04,.69,wear)*(.78+.22*grit)*(.65+.44*load);
  }
`;

export async function soilMaterials() {
  const loader = new T.TextureLoader();
  const [map,normalMap,roughnessMap]=await Promise.all(['Albedo','Normal','Rough'].map(async kind=>{
    const tex=await loader.loadAsync(sharedURL('common/textures/T_FoothillDirt_'+kind+'.webp'));
    tex.wrapS=tex.wrapT=T.RepeatWrapping;
    tex.anisotropy=4;
    return tex;
  }));
  map.colorSpace=T.SRGBColorSpace;
  const relief=recoverHeight(normalMap);
  function soil(path:boolean) {
    const material=new T.MeshStandardMaterial({map,normalMap,roughnessMap,side:T.DoubleSide});
    material.customProgramCacheKey=()=>path?'footpath':'soil';
    material.onBeforeCompile = shader=>{
      Object.assign(shader.uniforms,{relief:{value:relief},green:{value:leaf(.07)},dry:{value:leaf(.93)}});
      shader.vertexShader='varying vec4 site;\n'+shader.vertexShader.replace('#include <uv_vertex>',`
        #include <uv_vertex>
        site=vec4(position.xz,uv);
        vMapUv=position.xz*.34;
        vNormalMapUv=vMapUv;
        vRoughnessMapUv=vMapUv;
      `);
      shader.fragmentShader=noiseGLSL+(path?treadGLSL:'')+'\nvarying vec4 site; uniform sampler2D relief; uniform vec3 green,dry;\n'+shader.fragmentShader
        .replace('#include <map_fragment>',`
          vec2 soilUV=vMapUv;
          float range=length(vViewPosition);
          vec2 uvX=dFdx(soilUV),uvY=dFdy(soilUV);
          float grainHeight=textureGrad(relief,soilUV,uvX,uvY).r;
          float pressure=0.,rut=0.,profile=0.;
          ${path?`
            vec2 trail=site.zw;
            float pixel=max(.002,length(fwidth(trail))*.53);
            float margin=abs(trail.x);
            float runoff=1.69+.14*sin(trail.y*.86)+.064*sin(trail.y*2.6);
            float incision=abs(margin-runoff+.07*(grain(site.xy*5.)-.5));
            rut=(1.-smoothstep(.01,.116,incision))*(.28+.72*grain(site.xy*.74));
            float track=1.-smoothstep(.47,1.64,margin+.21*(grain(site.xy*.81)-.5));
            vec2 treadWear=vec2(0.);
            if(range<10.){
              treadWear=max(boot(trail,-.29,.714,1.,pixel),boot(trail,.54,.657,-1.,pixel));
              treadWear*=1.-smoothstep(5.,10.,range);
            }
            // Stones project through the impression and interrupt its edges.
            float loose=grain(site.xy*27.);
            float exposed=smoothstep(.50,.81,.56*grainHeight+.44*loose);
            float prints=treadWear.x*(1.-.72*exposed), rim=treadWear.y*(1.-exposed);
            pressure=clamp(.61*track+prints,0.,1.);
            profile=-.007*prints-.019*rut+.003*rim;
          `:''}
          if(range<14.){
            vec3 eye=normalize((vec4(vViewPosition,0.)*viewMatrix).xyz);
            vec2 offset=eye.xz/max(.27,abs(eye.y))*.009*(1.-.64*pressure)*(1.-smoothstep(6.,14.,range));
            // March from the top of the relief layer, then refine the crossing.
            float layer=0.;
            for(int i=0;i<6;i++){
              float depth=1.-textureGrad(relief,soilUV,uvX,uvY).r;
              if(layer>=depth)break;
              layer+=1./6.;
              soilUV=vMapUv-offset*layer;
            }
            float sampleDepth=1.-textureGrad(relief,soilUV,uvX,uvY).r;
            soilUV=vMapUv-offset*clamp(sampleDepth,layer-1./6.,layer);
          }
          vec3 dirt=textureGrad(map,soilUV,uvX,uvY).rgb;
          float drift=grain(site.xy*.24);
          // Preserve the same substrate on both sides of the path. A
          // second scale breaks up the repeating pebble-sized features.
          vec3 fines=textureGrad(map,soilUV*2.31+.17,uvX*2.31,uvY*2.31).rgb;
          dirt=mix(dirt,fines,.19);
          ${path?`
            // Compaction crushes the loose aggregate into fines. Filter
            // coarse high-contrast grains under the most worn tread.
            vec3 packedSoil=textureGrad(map,soilUV,uvX*4.8,uvY*4.8).rgb;
            dirt=mix(dirt,packedSoil,.84*pressure);
            float sand=grain(site.xy*156.);
            dirt*=1.+.31*(sand-.5)*(1.-smoothstep(2.,5.,range));
          `:''}
          float cavity=smoothstep(.14,.61,grainHeight);
          dirt*=(.74+.40*drift)*mix(.75,1.04,mix(cavity,.8,pressure));
          vec3 dpdx=-dFdx(vViewPosition), dpdy=-dFdy(vViewPosition);
          vec2 profileSlope=vec2(dFdx(profile),dFdy(profile));
          ${path?`
            float edge=smoothstep(1.46,2.2,margin+.37*(grain(site.xy*4.)-.5));
            diffuseColor.rgb=dirt*(1.-.23*edge-.5*rut+.17*track)*(1.-.78*prints+.26*rim);
          `:`
            // Only blend in average foliage reflectance beyond the close blades.
            float growth=grain(site.xy*3.6);
            float cover=smoothstep(18.,80.,range);
            vec3 understory=mix(green,dry,smoothstep(.28,.88,drift*.6+growth*.4));
            diffuseColor.rgb=mix(dirt*.55,understory*(.55+growth*.63),cover);
          `}
        `)
        .replace('#include <normal_fragment_maps>',`
          vec3 mapN=textureGrad(normalMap,soilUV,uvX,uvY).xyz*2.-1.;
          mapN.xy*=1.18-.92*pressure+.36*rut;
          vec3 baseNormal=normal;
          normal=normalize(tbn*mapN);
          // Project the height gradient into the actual trail plane, even
          // at bends where the tread is rotated relative to the soil map.
          vec3 u=cross(dpdy,baseNormal),v=cross(baseNormal,dpdx);
          float det=dot(dpdx,u);
          vec3 grad=(profileSlope.x*u+profileSlope.y*v)*sign(det)/max(abs(det),1.e-9);
          normal=normalize(normal-grad);
        `)
        .replace('#include <roughnessmap_fragment>',`
          float measured=textureGrad(roughnessMap,soilUV,uvX,uvY).g;
          float roughnessFactor=clamp(.51+.37*measured+.09*(1.-cavity)
            +.08*drift-.25*pressure-.09*rut,.48,.98);
        `);
      // Above the soil, blades occlude grazing-angle reflections.
      if (!path) shader.fragmentShader=shader.fragmentShader.replace('#include <aomap_fragment>', `
        #include <aomap_fragment>
        reflectedLight.directSpecular *= .025 * (1. - cover);
      `);
    };
    return material;
  }
  return {field:soil(false),path:soil(true)};
}

// Prove a whole tile is hidden by checking an intervening grid line.
// Widen the sight corridor to cover camera movement between updates.
export function terrainTiles(scene:T.Scene,ground:T.PlaneGeometry,field:T.Material,size:number,grid:number) {
  const step=size/grid, n=grid+1, span=32;
  const pos=ground.attributes.position;
  const tiles:{mesh:T.Mesh;box:T.Box3}[]=[];
  for(let row=0;row<grid;row+=span)for(let col=0;col<grid;col+=span){
    const indices:number[]=[];
    const box=new T.Box3();
    const vertex=new T.Vector3();
    for(let y=row;y<=row+span;y++)for(let x=col;x<=col+span;x++){
      const i=y*n+x;
      box.expandByPoint(vertex.fromBufferAttribute(pos,i));
      if(x<col+span&&y<row+span)indices.push(i,i+n,i+1,i+n,i+n+1,i+1);
    }
    const tile=new T.BufferGeometry();
    tile.attributes=ground.attributes;
    tile.setIndex(indices);
    tile.boundingSphere=box.getBoundingSphere(new T.Sphere());
    const mesh=new T.Mesh(tile,field);
    mesh.castShadow=mesh.receiveShadow=true;
    scene.add(mesh);
    tiles.push({mesh,box});
  }
  function hidden(p:T.Vector3,box:T.Box3) {
    const alongX=Math.abs(box.min.x+box.max.x-2*p.x)>Math.abs(box.min.z+box.max.z-2*p.z);
    const a=alongX?'x':'z', b=alongX?'z':'x';
    const dir=Math.sign(box.min[a]+box.max[a]-2*p[a]);
    const near=Math.min((box.min[a]-p[a])*dir,(box.max[a]-p[a])*dir);
    if(near<step*4)return false;
    const far=near+span*step;
    const pad=5;
    for(let k=1;k<10;k++){
      const line=Math.round((p[a]+dir*near*k/10+size/2)/step);
      const d=(line*step-size/2-p[a])*dir;
      if(d<=pad||d>=near)continue;
      const t0=(d-pad)/(far+pad),t1=Math.min(1,(d+pad)/(near-pad));
      const low=box.min[b]-p[b],high=box.max[b]-p[b];
      const first=Math.floor((p[b]-pad+Math.min(low*t0,low*t1)+size/2)/step);
      const last=Math.ceil((p[b]+pad+Math.max(high*t0,high*t1)+size/2)/step);
      if(first<0||last>grid)continue;
      const y=p.y+pad;
      const ceiling=y+Math.max((box.max.y-y)*t0,(box.max.y-y)*t1);
      let blocked=true;
      for(let j=first;j<=last;j++)if(pos.getY(alongX?j*n+line:line*n+j)<=ceiling){
        blocked=false; break;
      }
      if(blocked)return true;
    }
    return false;
  }
  return (p:T.Vector3)=>{
    for(const tile of tiles)tile.mesh.visible=!hidden(p,tile.box);
  };
}
