import { addMeadow } from './world/meadow';
import { hillsideBrush } from './world/hillsideBrush';
import * as T from 'three';
import { loadDishBundle, loadSharedModel, getSharedTexture } from './world/sharedAssets';
import { RealHeightmapTerrain } from './world/realTerrain';
import { BAY_AREA_TRAILS } from './trails/trailData';
import { SeededRandom } from './utils/prng';

const canvas = document.querySelector('canvas')!;
const menu = document.querySelector('main')!;
const start = document.querySelector<HTMLButtonElement>('#start')!;
const pause = document.querySelector<HTMLButtonElement>('#pause')!;
const audio = document.querySelector('audio')!;

async function hike() {
  const renderer = new T.WebGLRenderer({canvas, antialias:true, powerPreference:"high-performance"});
  const scene = new T.Scene();
  const camera = new T.PerspectiveCamera(65,1,.16,22000);
  const bundle = await loadDishBundle();
  const terrain = new RealHeightmapTerrain(BAY_AREA_TRAILS[0],bundle);
  const route = new T.CatmullRomCurve3(bundle.manifest.loopWaypointsEN.map(([x,n])=>new T.Vector3(x,0,-n)).reverse(),true);
  route.arcLengthDivisions = 3000;
  const length = route.getLength();
  const point = (m:number)=>route.getPointAt(T.MathUtils.euclideanModulo(m,length)/length);
  const random = new SeededRandom(106);
  const texture = (name:string)=>getSharedTexture('common/textures/T_'+name+'.webp',true,4);
  const meadow = texture('GoldenMeadow_Albedo');
  const asphalt = texture('DishAsphalt_Albedo');
  const soil = texture('FoothillDirt_Albedo');
  const grid = bundle.manifest.heightGridSize-1;
  const size = bundle.manifest.worldSizeM;
  const ground = new T.PlaneGeometry(size,size,grid,grid).rotateX(-Math.PI/2);
  const pos = ground.attributes.position;
  for(let i=0;i<pos.count;i++)pos.setY(i,terrain.getHeight(pos.getX(i),pos.getZ(i)));
  ground.computeVertexNormals();
  meadow.repeat.set(350,350);
  const field = new T.MeshLambertMaterial({map:meadow,color:0xffe6ac});
  field.onBeforeCompile = shader=>{
    shader.uniforms.brushShade = { value: brush.shadeMap };
    shader.fragmentShader = 'uniform sampler2D brushShade;\n' + shader.fragmentShader.replace('#include <map_fragment>',`
      #include <map_fragment>
      vec3 patchColor = texture2D(map, vMapUv*.089).rgb;
      diffuseColor.rgb = (diffuseColor.rgb*1.8 + vec3(.22,.135,.04)) * (.72 + patchColor*2.9);
      float swath = texture2D(map, vMapUv*vec2(.032,.074)).r;
      diffuseColor.rgb *= mix(vec3(.52,.73,.46), vec3(1.38,1.29,1.06), smoothstep(.035,.28,swath));
      vec2 uvField = vMapUv / 350.;
      diffuseColor.rgb *= texture2D(brushShade, vec2(uvField.x, 1.-uvField.y)).r;
    `);
  };
  // Keep the full elevation grid underfoot and cull tiles behind the walker.

  for(let row=0;row<grid;row+=64)for(let col=0;col<grid;col+=64){
    const indices:number[]=[];
    for(let y=row;y<row+64;y++)for(let x=col;x<col+64;x++){
      const i=y*(grid+1)+x;
      indices.push(i,i+grid+1,i+1,i+grid+1,i+grid+2,i+1);
    }
    const tile=new T.BufferGeometry();
    tile.attributes=ground.attributes;
    tile.setIndex(indices);
    tile.boundingSphere=new T.Sphere(new T.Vector3(((col+32)/grid-.5)*size,0,((row+32)/grid-.5)*size),195);
    const hills=new T.Mesh(tile,field);
    hills.receiveShadow=true;

    scene.add(hills);
  }

  // Match the two triangles in each elevation cell, including on steep slopes.
  function height(x:number,z:number) {
    const u=(x/size+.5)*grid,v=(z/size+.5)*grid;
    const i=Math.floor(u)+(grid+1)*Math.floor(v);
    const a=u%1,b=v%1;
    return a+b<=1 ? pos.getY(i)*(1-a-b)+pos.getY(i+1)*a+pos.getY(i+grid+1)*b :
      pos.getY(i+grid+2)*(a+b-1)+pos.getY(i+1)*(1-b)+pos.getY(i+grid+1)*(1-a);
  }

  const segments=Math.ceil(length*2);
  const road=new T.PlaneGeometry(1,1,10,segments);
  const edgePoints:T.Vector3[]=[];
  for(let i=0;i<=segments;i++){
    const m=i/segments*length;
    const p=point(m),d=point(m+1).sub(point(m-1)).normalize();
    const side=new T.Vector3(d.z,0,-d.x);
    for(let j=0;j<=10;j++){
      const w=(j-5)*.44 + (j===5?0:random.range(-.045,.045));
      const q=p.clone().addScaledVector(side,w);
      road.attributes.position.setXYZ(i*11+j,q.x,height(q.x,q.z)+.065,q.z);
      road.attributes.uv.setXY(i*11+j,j/10,m/5);
    }
    if(i%2===0)for(const sign of [-1,1])for(let k=0;k<17;k++){
      const q=p.clone().addScaledVector(side,sign*(2.12+random.next()**2*8)).addScaledVector(d,random.next());
      q.y=height(q.x,q.z)-.04;
      edgePoints.push(q);
    }
  }
  road.computeVertexNormals();
  const pavement=new T.MeshLambertMaterial({map:asphalt,side:T.DoubleSide});
  pavement.onBeforeCompile=shader=>{
    shader.uniforms.soil={value:soil};
    shader.fragmentShader='uniform sampler2D soil;\n'+shader.fragmentShader.replace('#include <map_fragment>',`
      vec3 dirt=texture2D(soil,vMapUv*1.6).rgb;
      float edge=smoothstep(.32,.46,abs(vMapUv.x-.5)+.17*(dirt.r-.4));
      diffuseColor.rgb=mix(texture2D(map,vMapUv).rgb*.62,dirt,edge);
    `);
  };
  const path=new T.Mesh(road,pavement);
  path.receiveShadow=true;
  scene.add(path);

  // Fixed late-afternoon direction. Only the shadow coverage follows the hiker.
  const elevation = T.MathUtils.degToRad(6);
  const sunDirection = new T.Vector3(-.86, 0, .51).normalize();
  sunDirection.y = Math.tan(elevation);
  sunDirection.normalize();
  const light=new T.DirectionalLight(0xffc078,5.4);
  light.castShadow=true;
  Object.assign(light.shadow.camera,{left:-29,right:29,bottom:-29,top:29,near:1,far:145});
  light.shadow.mapSize.set(1024,1024);
  light.shadow.normalBias=.035;
  light.shadow.bias=-.00025;
  renderer.shadowMap.enabled=true;
  renderer.shadowMap.type=T.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate=false;
  scene.add(light,light.target,new T.HemisphereLight(0xc2d4ff,0xe2ab74,1.64));
  scene.fog=new T.FogExp2(0xffd7a7,.00132);
  const sky=new T.Mesh(new T.SphereGeometry(16000,32,16),new T.ShaderMaterial({
    side:T.BackSide,depthWrite:false,
    uniforms:{sunDirection:{value:sunDirection}},
    vertexShader:`varying vec3 dir;void main(){dir=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader:`varying vec3 dir;
    uniform vec3 sunDirection;
    float hash(vec2 p){return fract(sin(dot(mod(p,289.),vec2(41.3,37.9)))*13758.5);}
    float noise(vec2 p){
      vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
      return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);
    }
    void main(){
      vec3 v=normalize(dir);
      float sun=max(0.,dot(v,sunDirection));
      vec3 c=mix(vec3(1.,.59,.31),vec3(.077,.21,.43),1.-exp(-max(v.y,0.)*4.7));
      c+=vec3(1.,.56,.19)*(.68*pow(sun,7.)+1.02*pow(sun,130.))+vec3(1.,.88,.65)*smoothstep(.99991,.99996,sun);
      vec2 p=v.xz/max(.04,v.y)*vec2(1.1,2.8);
      float vapor=.5*noise(p)+.27*noise(p*2.2)+.15*noise(p*5.)+.08*noise(p*12.);
      c=mix(c,vec3(1.,.72,.52),smoothstep(.51,.83,vapor)*smoothstep(.04,.27,v.y)*.6);
      gl_FragColor=vec4(c,1.);
      #include <colorspace_fragment>
    }`
  }));
  scene.add(sky);

  // Refill nearby instance buffers only after moving several metres.
  const brush = await hillsideBrush(renderer, scene, bundle, road.attributes.position, height);
  const batches:Array<(p:T.Vector3)=>void>=[brush.update,addMeadow(scene,size,brush.mask,height)];
  const dummy=new T.Object3D();
  const names=['oak_live_0','oak_blue_1','wild_oat_0',...bundle.manifest.assetTypes.filter(n=>n.startsWith('landmark_'))];
  await Promise.all(names.map(async name=>{
    const template=await loadSharedModel('common/models/'+name+'.glb');
    const grass=name==='wild_oat_0';
    const oak=name.startsWith('oak');
    const radius=grass?45:oak?500:2500;
    const points=grass?edgePoints:bundle.instances.filter(o=>{
      const id=bundle.manifest.assetTypes[o.typeId];
      return id===name||(oak&&id.startsWith(name.slice(0,-1)));
    }).map(o=>new T.Vector3(o.east,height(o.east,-o.north),-o.north));
    const matrices=points.map(q=>{
      dummy.position.copy(q);
      dummy.rotation.y=random.range(0,Math.PI*2);
      if(name.startsWith('landmark')){
        const inst=bundle.instances.find(o=>o.east===q.x&&o.north===-q.z);
        dummy.rotation.y=-(inst?.yawRad??0);
      }
      dummy.scale.setScalar(grass?random.range(.33,1.05):name.startsWith('landmark')?1:random.range(.8,1.24));
      dummy.updateMatrix();
      return dummy.matrix.clone();
    });
    template.traverse(obj=>{
      if(!(obj instanceof T.Mesh))return;
      const mesh=new T.InstancedMesh(obj.geometry,obj.material,grass?3500:points.length);
      mesh.frustumCulled=false;
      mesh.castShadow=!grass;
      mesh.receiveShadow=true;
      if(grass){
        obj.material.color.set(0xffffff);
        const blades=obj.geometry.attributes.position;
        const colors=[];
        for(let i=0;i<blades.count;i++){
          const f=.44+Math.max(0,blades.getY(i))*1.5;
          colors.push(f,f,f*.92);
        }
        obj.geometry.setAttribute('color',new T.Float32BufferAttribute(colors,3));
        obj.material.vertexColors=true;
        for(let i=0;i<mesh.instanceMatrix.count;i++)mesh.setColorAt(i,new T.Color().setHSL(random.range(.095,.145),.55,random.range(.23,.58)));
      }
      scene.add(mesh);
      batches.push(p=>{
        let count=0;
        for(let i=0;i<points.length&&count<mesh.instanceMatrix.count;i++){
          if(points[i].distanceToSquared(p)<radius*radius)mesh.setMatrixAt(count++,matrices[i]);
        }
        mesh.count=count;
        mesh.instanceMatrix.needsUpdate=true;
      });
    });
  }));
  let meters=length-46,yaw=-.21,pitch=0,last=0;
  let drag:{x:number,y:number,yaw:number,pitch:number,id:number}|undefined;
  const anchor=new T.Vector3(Infinity,0,0);
  function draw(now:number){
    const dt=Math.min(.1,(now-last)/1000);
    last=now;
    if(menu.hidden)meters+=dt*1.55;
    const p=point(meters),ahead=point(meters+8);
    p.y=height(p.x,p.z)+1.69+.024*Math.sin(meters*8);
    if(anchor.distanceTo(p)>5){
      anchor.copy(p);
      for(const update of batches)update(p);
      light.position.copy(p).addScaledVector(sunDirection, 74);
      light.target.position.copy(p);
      renderer.shadowMap.needsUpdate=true;
    }
    camera.position.copy(p);
    camera.rotation.set(pitch+Math.atan((height(ahead.x,ahead.z)-p.y+1.69)/8)-.09,yaw+Math.atan2(p.x-ahead.x,p.z-ahead.z),0,'YXZ');
    if(shot && !menu.hidden){
      camera.position.set(shot.east,shot.z,-shot.north);
      camera.lookAt(shot.lookEast,shot.lookZ,-shot.lookNorth);
      camera.fov=shot.fovDeg;
      camera.updateProjectionMatrix();
      for(const update of batches)update(camera.position);
      anchor.set(Infinity,0,0);
    }
    sky.position.copy(camera.position);
    renderer.render(scene,camera);
  }
  function resize(){
    camera.aspect=innerWidth/innerHeight;
    camera.fov=camera.aspect<1?78:62;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(Math.min(devicePixelRatio,1.75,Math.sqrt(1100000/(innerWidth*innerHeight))));
    renderer.setSize(innerWidth,innerHeight);
    draw(performance.now());
  }
  window.addEventListener('resize',resize);
  const shot=bundle.manifest.verificationShots.find(s=>s.id===new URLSearchParams(location.search).get('shot'));
  resize();
  let frame=0;
  function tick(now:number){
    draw(now);
    frame=requestAnimationFrame(tick);
  }
  start.disabled=false;
  start.textContent='Begin hike →';
  start.onclick=()=>{
    menu.hidden=true;
    pause.hidden=false;
    if(shot)resize();
    void audio.play().catch(()=>{});
    last=performance.now();
    frame=requestAnimationFrame(tick);
  };
  pause.onclick=()=>{
    cancelAnimationFrame(frame);
    drag=undefined;
    menu.hidden=false;
    pause.hidden=true;
    audio.pause();
    start.textContent='Resume hike →';
  };
  document.addEventListener('visibilitychange',()=>{if(document.hidden&&menu.hidden)pause.click()});
  canvas.onpointerdown=e=>{
    if(!e.isPrimary)return;
    canvas.setPointerCapture(e.pointerId);
    drag={x:e.clientX,y:e.clientY,yaw,pitch,id:e.pointerId};
  };
  canvas.onpointermove=e=>{
    if(drag?.id!==e.pointerId)return;
    yaw=drag.yaw+(e.clientX-drag.x)*.005;
    pitch=T.MathUtils.clamp(drag.pitch+(e.clientY-drag.y)*.004,-1.15,1.15);
  };
  canvas.onpointerup=e=>{
    if(drag?.id!==e.pointerId)return;
    if(Math.hypot(e.clientX-drag.x,e.clientY-drag.y)<6)yaw=pitch=0;
    drag=undefined;
  };
  canvas.onpointercancel=()=>{drag=undefined};
}
hike().catch(error=>{
  console.error(error);
  start.textContent='Retry loading Trail';
  start.disabled=false;
  start.onclick=()=>location.reload();
  document.querySelector('p')!.textContent='Trail unavailable. Check WebGL2 support and reload.';
});
