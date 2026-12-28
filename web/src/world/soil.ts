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
      shader.vertexShader='varying vec3 site;\n'+shader.vertexShader.replace('#include <uv_vertex>',`
        #include <uv_vertex>
        site=vec3(position.xz,uv.x);
        vMapUv=position.xz*.34;
        vNormalMapUv=vMapUv;
        vRoughnessMapUv=vMapUv;
      `);
      shader.fragmentShader=noiseGLSL+'\nvarying vec3 site; uniform sampler2D relief; uniform vec3 green,dry;\n'+shader.fragmentShader
        .replace('#include <map_fragment>',`
          vec2 soilUV=vMapUv;
          float range=length(vViewPosition);
          vec2 uvX=dFdx(soilUV),uvY=dFdy(soilUV);
          if(range<14.){
            vec3 eye=normalize((vec4(vViewPosition,0.)*viewMatrix).xyz);
            vec2 offset=eye.xz/max(.27,abs(eye.y))*.007*(1.-smoothstep(6.,14.,range));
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
          dirt*=.68+.42*drift;
          ${path?`
            float edge=smoothstep(.32,.5,abs(site.z-.5)+.09*(grain(site.xy*4.)-.5));
            diffuseColor.rgb=dirt*(1.-.34*edge);
          `:`
            // Only blend in average foliage reflectance beyond the close blades.
            float growth=grain(site.xy*3.6);
            float cover=smoothstep(18.,80.,range);
            vec3 understory=mix(green,dry,smoothstep(.28,.88,drift*.6+growth*.4));
            diffuseColor.rgb=mix(dirt*.55,understory*(.55+growth*.63),cover);
          `}
        `)
        .replace('#include <normal_fragment_maps>',T.ShaderChunk.normal_fragment_maps.replace('texture2D( normalMap, vNormalMapUv )','textureGrad(normalMap,soilUV,uvX,uvY)'))
        .replace('#include <roughnessmap_fragment>',T.ShaderChunk.roughnessmap_fragment.replace('texture2D( roughnessMap, vRoughnessMapUv )','textureGrad(roughnessMap,soilUV,uvX,uvY)')+'\nroughnessFactor = .78 + .22*roughnessFactor;');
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
