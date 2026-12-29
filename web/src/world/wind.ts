import * as T from 'three';
import { groundWind, windRatio } from './marine';
import { SeededRandom } from '../utils/prng';
import { leaf, type goldenHour } from './goldenHour';
import { featherShadow } from './vision';

// The path sits slightly above the terrain. Index the road strips by metre
// block and test their actual triangles so litter rests on either surface.
function surface(road:T.PlaneGeometry,height:(x:number,z:number)=>number){
  const a=road.attributes.position;
  const cells=new Map<number,number[]>();
  const key=(x:number,z:number)=>Math.floor(x/4)*4096+Math.floor(z/4);
  for(let i=5;i<a.count-11;i+=11){
    const k=key(a.getX(i),a.getZ(i));
    for(let u=-1;u<=1;u++)for(let v=-1;v<=1;v++){
      const id=k+4096*u+v;
      if(!cells.has(id))cells.set(id,[]);
      cells.get(id)!.push(i);
    }
  }
  function sample(x:number,z:number,i:number,j:number,k:number){
    const dx=x-a.getX(i),dz=z-a.getZ(i);
    const ux=a.getX(j)-a.getX(i),uz=a.getZ(j)-a.getZ(i);
    const vx=a.getX(k)-a.getX(i),vz=a.getZ(k)-a.getZ(i);
    const det=ux*vz-uz*vx;
    if(Math.abs(det)<1e-7)return -Infinity;
    const u=(dx*vz-dz*vx)/det,v=(dz*ux-dx*uz)/det;
    return u>=0&&v>=0&&u+v<=1?a.getY(i)*(1-u-v)+a.getY(j)*u+a.getY(k)*v:-Infinity;
  }
  return (x:number,z:number)=>{
    let y=height(x,z);
    const rows=cells.get(key(x,z));
    if(rows)for(const i of rows){
      if((x-a.getX(i))**2+(z-a.getZ(i))**2>9)continue;
      for(let j=i-5;j<i+5;j++)
        y=Math.max(y,sample(x,z,j,j+11,j+1),sample(x,z,j+11,j+12,j+1));
    }
    return y;
  };
}

function fallenLeaf(){
  const geo=new T.BufferGeometry();
  const points:number[]=[],indices:number[]=[],colors:number[]=[];
  for(let i=0;i<=10;i++){
    const t=i/10;
    const w=.034*Math.sin(t*Math.PI)**.68*(i%2?.77:1);
    const curl=.012*(t-.5)**2;
    for(const side of [-1,0,1]){
      points.push(w*side,curl+Math.abs(side)*.009,(t-.5)*.146);
      colors.push(...Array(3).fill(side===0?1.12:.76+.11*side));
    }
    if(i)for(const j of [i*3-3,i*3-2])indices.push(j,j+3,j+1,j+1,j+3,j+4);
  }
  geo.setAttribute('position',new T.Float32BufferAttribute(points,3));
  geo.setAttribute('color',new T.Float32BufferAttribute(colors,3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

export function wind(scene:T.Scene,rig:ReturnType<typeof goldenHour>,road:T.PlaneGeometry,
  height:(x:number,z:number)=>number,point:(m:number)=>T.Vector3,sources:T.Vector3[]){
  const ground=surface(road,height);
  const rng=new SeededRandom(701);
  const sway={value:0},flow=new T.Vector2(),grassWind=new T.Vector2();
  const grass=new T.MeshLambertMaterial({side:T.DoubleSide,vertexColors:true});
  grass.onBeforeCompile=shader=>{
    shader.uniforms.windTime=sway;
    shader.uniforms.grassWind={value:grassWind};
    shader.vertexShader='uniform vec2 grassWind; uniform float windTime;\n'+shader.vertexShader.replace('#include <project_vertex>',`
      vec4 blade=instanceMatrix*vec4(transformed,1.);
      vec2 root=instanceMatrix[3].xz;
      float wind=1.+.38*sin(windTime*1.7)+.22*sin(windTime*.68);
      float ripple=sin(dot(root,grassWind)/max(.01,length(grassWind))-windTime*2.1);
      float flex=max(0.,blade.y-instanceMatrix[3].y);
      blade.xz+=grassWind*flex*flex*(wind+.65*ripple);
      vec4 mvPosition=modelViewMatrix*blade;
      gl_Position=projectionMatrix*mvPosition;
    `);
  };
  featherShadow(grass);
  let leafCapacity=64,dustCapacity=1024;
  const mat=new T.MeshLambertMaterial({side:T.DoubleSide,vertexColors:true});
  featherShadow(mat);
  let leaves=new T.InstancedMesh(fallenLeaf(),mat,leafCapacity);
  leaves.receiveShadow=true;
  // Moving leaf contacts update between the less frequent sun map renders.
  let contact=new T.InstancedMesh(new T.PlaneGeometry(1,1).rotateX(-Math.PI/2),new T.ShaderMaterial({
    transparent:true,depthWrite:false,
    vertexShader:`varying vec2 st; varying float strength;
      void main(){
        st=uv-.5; strength=instanceColor.r;
        gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.);
      }`,
    fragmentShader:`varying vec2 st; varying float strength;
      void main(){gl_FragColor=vec4(0.,0.,0.,strength*exp(-16.*dot(st,st)));}`
  }),leafCapacity);
  // The verification camera can start with an empty leaf batch. Three binds
  // instanceColor only after the first setColorAt, even for a zero-count draw.
  contact.setColorAt(0,new T.Color(0));
  let dustGeo=new T.BufferGeometry();
  let coords=new T.BufferAttribute(new Float32Array(dustCapacity*3),3);
  let sizes=new T.BufferAttribute(new Float32Array(dustCapacity*2),2);
  dustGeo.setAttribute('position',coords);
  dustGeo.setAttribute('mote',sizes);
  const uniforms={
    direct:{value:new T.Color()},ambient:{value:new T.Color()},pixels:{value:1},
    depthSun:{value:null as T.Texture|null},lightMatrix:{value:rig.sun.shadow.matrix}
  };
  const dust=new T.Points(dustGeo,new T.ShaderMaterial({
    uniforms,transparent:true,depthWrite:false,
    vertexShader:`
      #include <packing>
      attribute vec2 mote;
      uniform float pixels;
      uniform vec3 direct,ambient;
      uniform mat4 lightMatrix;
      uniform sampler2D depthSun;
      varying vec4 tint;
      void main(){
        vec4 p=modelViewMatrix*vec4(position,1.);
        vec3 q=(lightMatrix*vec4(position,1.)).xyz;
        float lit=step(q.z-.0002,unpackRGBAToDepth(texture2D(depthSun,q.xy)));
        gl_Position=projectionMatrix*p;
        gl_PointSize=clamp(mote.x*pixels/max(.4,-p.z),1.,8.);
        tint=vec4(ambient+lit*direct,mote.y*smoothstep(.32,1.,-p.z));
      }`,
    fragmentShader:`varying vec4 tint;
      void main(){
        vec2 d=gl_PointCoord-.5;
        gl_FragColor=vec4(tint.rgb,tint.a*(1.-smoothstep(.01,.25,dot(d,d))));
      }`
  }));
  dust.onBeforeRender=renderer=>{
    uniforms.depthSun.value=rig.sun.shadow.map!.texture;
    uniforms.pixels.value=renderer.domElement.height;
  };
  for(const obj of [leaves,contact,dust]){
    obj.frustumCulled=false;
    scene.add(obj);
  }
  function particle(large:boolean){
    return {large,p:new T.Vector3(),size:rng.range(.76,1.32),phase:rng.range(0,6.28),
      color:leaf(rng.range(.73,1)).multiplyScalar(rng.range(.74,1.54)),
      agl:0,rest:false,age:0,wait:0,hidden:0,normal:new T.Quaternion()};
  }
  const particles:ReturnType<typeof particle>[]=[];
  const frustum=new T.Frustum(),vp=new T.Matrix4(),bounds=new T.Sphere(new T.Vector3(),.3);
  let leafCredit=0,dustCredit=0;
  function reserve(n:number,m:number){
    if(n>leafCapacity){
      while(n>leafCapacity)leafCapacity*=2;
      scene.remove(leaves,contact);
      leaves.dispose();contact.dispose();
      leaves=new T.InstancedMesh(leaves.geometry,mat,leafCapacity);
      contact=new T.InstancedMesh(contact.geometry,contact.material,leafCapacity);
      leaves.receiveShadow=true;
      leaves.frustumCulled=contact.frustumCulled=false;
      scene.add(leaves,contact);
    }
    if(m>dustCapacity){
      while(m>dustCapacity)dustCapacity*=2;
      dustGeo.dispose();
      dust.geometry=dustGeo=new T.BufferGeometry();
      coords=new T.BufferAttribute(new Float32Array(dustCapacity*3),3);
      sizes=new T.BufferAttribute(new Float32Array(dustCapacity*2),2);
      dustGeo.setAttribute('position',coords);
      dustGeo.setAttribute('mote',sizes);
    }
  }
  const up=new T.Vector3(0,1,0),normal=new T.Vector3(),transform=new T.Object3D();
  const shade=new T.Color();
  let time=0,initial=true;
  function update(dt:number,meters:number,camera:T.Camera){
    groundWind(flow);
    grassWind.copy(flow).multiplyScalar(windRatio(.35)*.14).clampLength(0,.27);
    time+=dt*Math.min(2,.55+.26*flow.length());
    sway.value=time;
    const origin=point(meters);
    const gust=1+.38*Math.sin(time*1.7)+.22*Math.sin(time*.68);
    uniforms.direct.value.copy(rig.sun.color).multiplyScalar(rig.sun.intensity*.21);
    uniforms.ambient.value.copy(rig.fill.groundColor).multiply(leaf(.96)).multiplyScalar(.69);
    camera.updateMatrixWorld();
    frustum.setFromProjectionMatrix(vp.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
    leafCredit=sources.length?leafCredit+(initial?12:dt*gust*2.4*Math.sqrt(sources.length/500)):0;
    dustCredit+=initial?700:dt*gust*72;
    while(leafCredit>=1){
      const item=particle(true);
      item.p.copy(rng.pick(sources));
      item.wait=rng.range(.25,6);
      particles.push(item);
      leafCredit--;
    }
    while(dustCredit>=1){
      const item=particle(false);
      const p=item.p;
        const m=meters+(initial?rng.range(-3,14):rng.range(3,16));
        p.copy(point(m));
        const forward=point(m+.45).sub(p).normalize();
        const side=rng.range(-1,1)*4.5;
        p.x+=side*forward.z;
        p.z-=side*forward.x;

        item.age=initial?2:0;
        item.rest=false;
        const raised=!initial||rng.next()<.8;
        p.y=ground(p.x,p.z)+(raised?rng.range(.12,2.3):0);
      particles.push(item);
      dustCredit--;
    }
    const count=particles.reduce((n,item)=>n+Number(item.large),0);
    reserve(count,particles.length-count);
    let retained=0,leafIndex=0,dustIndex=0;
    for(const item of particles){
      const {p,size,phase,large}=item;
      const d2=(origin.x-p.x)**2+(origin.z-p.z)**2;
      if(!large&&(d2>19**2||item.age>=18))continue;
      // Never retire or shrink a visible leaf, even when the camera returns
      // in the middle of an off-screen fade.
      if(large&&item.rest&&item.age>45){
        bounds.center.copy(p);
        item.hidden=frustum.intersectsSphere(bounds)?0:item.hidden+dt;
        if(item.hidden>=4)continue;
      }
      particles[retained++]=item;
      item.age+=dt;
      const flutter=time*(large?4:2)+phase;
      item.wait=Math.max(0,item.wait-dt);
      if(!item.rest && !item.wait){
        const speed=gust*windRatio(item.agl)*(large?.76:1);
        const turbulence=(large?.38:.17)*Math.min(1,flow.length());
        p.x+=dt*(speed*flow.x+turbulence*Math.sin(flutter));
        p.z+=dt*(speed*flow.y+turbulence*Math.cos(flutter));
        p.y+=dt*((large?-.69:-.23)*size+(large?.5:.28)*Math.sin(flutter*1.41));
      }
      const floor=item.rest?p.y-.004:ground(p.x,p.z);
      const gap=Math.max(0,p.y-floor);
      item.agl=gap;
      if(!item.rest&&gap<=.005){
        p.y=floor+.004;
        item.rest=true;
        if(large)item.age=0;
        if(large){
          normal.set(ground(p.x-.05,p.z)-ground(p.x+.05,p.z),.1,
            ground(p.x,p.z-.05)-ground(p.x,p.z+.05)).normalize();
          item.normal.setFromUnitVectors(up,normal);
        }
      }
      const fade=large?1-item.hidden/4:Math.min(1,item.age)*(1-T.MathUtils.smoothstep(d2,16**2,19**2))*(1-T.MathUtils.smoothstep(item.age,16,18));
      if(!large){
        coords.setXYZ(dustIndex,p.x,p.y,p.z);
        sizes.setXY(dustIndex++,size*(item.rest?.007:.013),fade*(item.rest?.44:.42));
        continue;
      }
      const i=leafIndex++;
      leaves.setColorAt(i,item.color);
      transform.position.copy(p);
      transform.scale.setScalar(size*fade);
      transform.quaternion.copy(item.normal);
      transform.rotateY(phase);
      if(!item.rest){
        const tilt=item.wait?.24:Math.min(1,gap*4);
        transform.rotateX(tilt*Math.sin(flutter)*1.05);
        transform.rotateZ(tilt*Math.cos(flutter*.72));
      }
      // Geometry is centred on its midrib, with its petiole at z = -.073.
      if(item.wait)transform.translateZ(.073*size*fade);
      transform.updateMatrix();
      leaves.setMatrixAt(i,transform.matrix);
      const radius=size*(1+gap*6);
      transform.position.y=floor+.002;
      transform.scale.set(.18*radius,1,.27*radius);
      transform.quaternion.copy(item.normal);
      transform.rotateY(phase);
      transform.updateMatrix();
      contact.setMatrixAt(i,transform.matrix);
      contact.setColorAt(i,shade.setScalar(.55*fade*Math.exp(-gap*14)));
    }
    particles.length=retained;
    leaves.count=contact.count=leafIndex;
    dustGeo.setDrawRange(0,dustIndex);
    initial=false;
    contact.instanceMatrix.needsUpdate=leaves.instanceMatrix.needsUpdate=true;
    if(contact.instanceColor && leaves.instanceColor)contact.instanceColor.needsUpdate=leaves.instanceColor.needsUpdate=true;
    coords.needsUpdate=sizes.needsUpdate=true;
  }
  return {grass,update,ground};
}
