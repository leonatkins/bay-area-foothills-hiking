import { trailWear, trailSection } from './world/trailWear';
import { marine } from './world/marine';
import { wind } from './world/wind';
import { vision, featherShadow } from './world/vision';
import { plantMaterial } from './world/plantGeometry';
import { goldenHour } from './world/goldenHour';
import { soilMaterials, terrainTiles } from './world/soil';
import { addMeadow } from './world/meadow';
import { hillsideBrush } from './world/hillsideBrush';
import * as T from 'three';
import { loadDishBundle, loadSharedModel } from './world/sharedAssets';
import { RealHeightmapTerrain } from './world/realTerrain';
import { BAY_AREA_TRAILS } from './trails/trailData';
import { Noise2D, SeededRandom } from './utils/prng';

const canvas = document.querySelector('canvas')!;
const menu = document.querySelector('main')!;
const start = document.querySelector<HTMLButtonElement>('#start')!;
const pause = document.querySelector<HTMLButtonElement>('#pause')!;
const audio = document.querySelector('audio')!;

async function hike() {
  const renderer = new T.WebGLRenderer({canvas, antialias:true, powerPreference:"high-performance"});
  const scene = new T.Scene();
  const camera = new T.PerspectiveCamera(65,1,.16,22000);
  const [bundle,soil] = await Promise.all([loadDishBundle(),soilMaterials()]);
  const lighting = goldenHour(bundle.manifest.midElevM);
  const terrain = new RealHeightmapTerrain(BAY_AREA_TRAILS[0],bundle);
  const route = new T.CatmullRomCurve3(bundle.manifest.loopWaypointsEN.map(([x,n])=>new T.Vector3(x,0,-n)).reverse(),true);
  route.arcLengthDivisions = 3000;
  const length = route.getLength();
  const point = (m:number)=>route.getPointAt(T.MathUtils.euclideanModulo(m,length)/length);
  const random = new SeededRandom(106);
  const grid = bundle.manifest.heightGridSize-1;
  const size = bundle.manifest.worldSizeM;
  const ground = new T.PlaneGeometry(size,size,grid,grid).rotateX(-Math.PI/2);
  const pos = ground.attributes.position;
  for(let i=0;i<pos.count;i++)pos.setY(i,terrain.getHeight(pos.getX(i),pos.getZ(i)));
  ground.computeVertexNormals();
  // Vary the canopy normals at metre scale without moving the surveyed path.
  const undulations = new Noise2D(719);
  const normals = ground.attributes.normal;
  const normal = new T.Vector3();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    normal.fromBufferAttribute(normals, i);
    normal.x += .23 * undulations.sample(x / 16, z / 12);
    normal.z += .17 * undulations.sample(z / 11, x / 9);
    normal.normalize();
    normals.setXYZ(i, normal.x, normal.y, normal.z);
  }
  const terrainVisibility=terrainTiles(scene,ground,soil.field,size,grid);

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
    const grade=height(p.x+d.x,p.z+d.z)-height(p.x,p.z);
    for(let j=0;j<=10;j++){
      const {w,lift}=trailSection(m,j,grade,j===5?0:random.range(-.045,.045));
      const q=p.clone().addScaledVector(side,w);
      road.attributes.position.setXYZ(i*11+j,q.x,height(q.x,q.z)+lift,q.z);
      road.attributes.uv.setXY(i*11+j,w,m);
    }
    if(i%2===0)for(const sign of [-1,1])for(let k=0;k<31;k++){
      const fringe=.108*Math.sin(m*1.8+sign)+.056*Math.cos(m*.63+sign*2.);
      const q=p.clone().addScaledVector(side,sign*(2.12+fringe+((k+random.next())/31)**1.35*4.9)).addScaledVector(d,random.next());
      q.y=height(q.x,q.z)-.04;
      edgePoints.push(q);
    }
  }
  road.computeVertexNormals();
  const pavement = soil.path;
  const path=new T.Mesh(road,pavement);
  path.receiveShadow=true;
  scene.add(path);

  // The direction stays fixed when the camera moves.
  const { sky, sun: light, fill, fog } = lighting;
  scene.add(light, light.target, fill, sky);
  scene.fog = fog;
  const view=vision(renderer,camera,lighting,marine(size,height,bundle.manifest.midElevM));
  for(const mat of [plantMaterial,soil.path,soil.field])featherShadow(mat);

  // Refill nearby instance buffers only after moving several metres.
  const {mask,trees,shrubs,sources,oakSites,shrubSites} = hillsideBrush(scene, bundle, road.attributes.position, height);
  const breeze=wind(scene,lighting,road,height,point,sources);
  const wear=trailWear(scene,road,breeze.ground,oakSites,shrubSites);
  const batches=[terrainVisibility,trees,shrubs,wear, addMeadow(scene,size,mask,height,edgePoints,breeze.grass)];
  const landmarks=bundle.instances.filter(o=>bundle.manifest.assetTypes[o.typeId].startsWith('landmark_'));
  await Promise.all(landmarks.map(async inst=>{
    const name=bundle.manifest.assetTypes[inst.typeId];
    const template=await loadSharedModel('common/models/'+name+'.glb');
    const landmark=template.clone();
    landmark.position.set(inst.east,height(inst.east,-inst.north),-inst.north);
    landmark.rotation.y=-inst.yawRad;
    landmark.traverse(obj=>{
      if(obj instanceof T.Mesh)obj.castShadow=obj.receiveShadow=true;
    });
    scene.add(landmark);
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
      view.anchor(p);
    }
    camera.position.copy(p);
    const slope=Math.atan((height(ahead.x,ahead.z)-p.y+1.69)/8)-.09;
    camera.rotation.set(T.MathUtils.clamp(pitch+slope,-1.56,1.56),yaw+Math.atan2(p.x-ahead.x,p.z-ahead.z),0,'YXZ');
    if(shot && !menu.hidden){
      camera.position.set(shot.east,shot.z,-shot.north);
      camera.lookAt(shot.lookEast,shot.lookZ,-shot.lookNorth);
      camera.fov=shot.fovDeg;
      camera.updateProjectionMatrix();
      for(const update of batches)update(camera.position);
      view.anchor(camera.position);
      anchor.set(Infinity,0,0);
    }
    lighting.update(camera);
    sky.position.copy(camera.position);
    breeze.update(menu.hidden?0:dt,meters,camera);
    view.render(scene,dt);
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
  lighting.connect(()=>{if(!menu.hidden)draw(performance.now())});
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
  // Keep vertical drags inside the view, including iOS rubber-band scrolling.
  canvas.addEventListener('touchmove',event=>{
    if(event.cancelable)event.preventDefault();
  },{passive:false});
  let previewFrame=0;
  function previewLook(){
    if(!menu.hidden&&!previewFrame)previewFrame=requestAnimationFrame(now=>{
      previewFrame=0;
      if(!menu.hidden)draw(now);
    });
  }
  canvas.onpointerdown=e=>{
    if(!e.isPrimary)return;
    e.preventDefault();
    canvas.setPointerCapture(e.pointerId);
    drag={x:e.clientX,y:e.clientY,yaw,pitch,id:e.pointerId};
  };
  canvas.onpointermove=e=>{
    if(drag?.id!==e.pointerId)return;
    yaw=drag.yaw+(e.clientX-drag.x)*.005;
    const sensitivity=Math.max(.004,2.45/canvas.clientHeight);
    pitch=T.MathUtils.clamp(drag.pitch+(e.clientY-drag.y)*sensitivity,-1.9,1.9);
    previewLook();
  };
  canvas.onpointerup=e=>{
    if(drag?.id!==e.pointerId)return;
    if(Math.hypot(e.clientX-drag.x,e.clientY-drag.y)<6)yaw=pitch=0;
    drag=undefined;
    previewLook();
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
