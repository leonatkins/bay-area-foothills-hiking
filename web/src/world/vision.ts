import * as T from 'three';
import type { goldenHour } from './goldenHour';

type LightRig = ReturnType<typeof goldenHour>;

// Fade the local sun shadow before crossing the edge of its projection.
export function featherShadow(material:T.Material) {
  const compile=material.onBeforeCompile;
  const key=material.customProgramCacheKey();
  material.customProgramCacheKey=()=>key+'-feather';
  material.onBeforeCompile=function(shader,renderer){
    compile.call(this,shader,renderer);
    shader.fragmentShader=shader.fragmentShader.replace('#include <shadowmap_pars_fragment>',
      T.ShaderChunk.shadowmap_pars_fragment.replace('return mix( 1.0, shadow, shadowIntensity );',`
        vec3 edge=abs(shadowCoord.xyz*2.-1.);
        float fade=smoothstep(.68,.98,max(max(edge.x,edge.y),edge.z));
        return mix(1.,shadow,shadowIntensity*(1.-fade));
      `));
  };
}

export function vision(renderer:T.WebGLRenderer, camera:T.PerspectiveCamera, rig:LightRig) {
  const {sun,fill,direction}=rig;
  const shadow=sun.shadow;
  renderer.shadowMap.enabled=true;
  renderer.shadowMap.type=T.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate=false;
  sun.castShadow=true;
  shadow.intensity=.76;
  shadow.bias=-.00017;
  shadow.normalBias=.024;
  shadow.mapSize.set(2048,2048);
  Object.assign(shadow.camera,{left:-43,right:43,bottom:-24,top:24,near:.1,far:200});
  shadow.camera.updateProjectionMatrix();
  const across=new T.Vector3().crossVectors(camera.up,direction).normalize();
  const vertical=new T.Vector3().crossVectors(direction,across);
  function anchor(p:T.Vector3){
    // Keep stationary shadow texels aligned as the hiker moves.
    const center=sun.target.position.copy(p);
    for(const [axis,span] of [[across,86],[vertical,48]] as const){
      const step=span/shadow.mapSize.x;
      const d=center.dot(axis);
      center.addScaledVector(axis,Math.round(d/step)*step-d);
    }
    sun.position.copy(center).addScaledVector(direction,100);
    renderer.shadowMap.needsUpdate=true;
  }

  const gl=renderer.getContext() as WebGL2RenderingContext;
  const hdr=renderer.extensions.has('EXT_color_buffer_float');
  const samples=gl.getInternalformatParameter(gl.RENDERBUFFER,hdr?gl.RGBA16F:gl.RGBA8,gl.SAMPLES) as Int32Array;
  const type=hdr?T.HalfFloatType:T.UnsignedByteType;
  const frame=new T.WebGLRenderTarget(1,1,{
    type,samples:samples.includes(4)?4:0,depthTexture:new T.DepthTexture(1,1)
  });
  const small=new T.WebGLRenderTarget(1,1,{type,depthBuffer:false});
  const blurred=small.clone();
  const resolution=new T.Vector2();
  const screen=new T.OrthographicCamera(-1,1,1,-1,0,1);
  const quad=new T.PlaneGeometry(2,2);
  const pass=(fragment:string,uniforms:Record<string,T.IUniform>)=>new T.Mesh(quad,new T.ShaderMaterial({
    uniforms,depthWrite:false,depthTest:false,
    vertexShader:'varying vec2 st; void main(){ st=uv; gl_Position=vec4(position.xy,0.,1.); }',
    fragmentShader:'varying vec2 st;\n'+fragment
  }));

  // Separate highlights before filtering, so midtones keep their contrast.
  const blur=(horizontal:boolean)=>pass(`
    uniform sampler2D source;
    uniform vec2 resolution;
    void main(){
      vec2 stepUV=vec2(${horizontal?'3.,0.':'0.,3.'})/resolution;
      vec3 sum=vec3(0.);
      float weights=0.;
      for(int i=-5;i<=5;i++){
        float weight=exp(-.092*float(i*i));
        vec3 c=texture2D(source,st+stepUV*float(i)).rgb;
        ${horizontal?'c*=smoothstep(.47,1.23,dot(c,vec3(.2126,.7152,.0722)));':''}
        sum+=c*weight;
        weights+=weight;
      }
      gl_FragColor=vec4(sum/weights,1.);
    }`,{source:{value:horizontal?frame.texture:small.texture},resolution:{value:resolution}});
  const horizontal=blur(true),verticalBlur=blur(false);
  const shadowTex={value:null as T.Texture|null};
  const direct={value:new T.Color()};
  const compose=pass(`
    #include <packing>
    uniform sampler2D source,depthMap,bloom,occluders;
    uniform mat4 world,invProjection,lightMatrix;
    uniform vec3 sunDir,direct,ambient,haze;
    uniform vec4 air;

    // Exact integral of exp(-height / scaleHeight) along a straight ray.
    // A first-order expansion avoids cancellation close to the horizon.
    float airColumn(float distanceM,float vertical){
      float h=vertical*distanceM*air.z;
      return distanceM*(abs(h)<.001?1.-.5*h:(1.-exp(-h))/h);
    }
    void main(){
      float depth=texture2D(depthMap,st).r;
      vec4 eye=invProjection*vec4(st*2.-1.,depth*2.-1.,1.);
      vec3 offset=mat3(world)*(eye.xyz/eye.w);
      vec3 ray=normalize(offset);
      // The sky already integrates the atmosphere aloft. Blend only its
      // near-ground boundary layer, with a longer path along the horizon.
      float distanceM=depth>=1.?60.+520.*exp(-max(0.,ray.y)*15.):length(offset);
      float nearM=min(58.,distanceM);
      float transmission=exp(-air.y*airColumn(distanceM,ray.y));
      float nearLoss=1.-exp(-air.y*airColumn(nearM,ray.y));
      float blocked=0.;
      if(air.x>.025){
        vec3 start=(lightMatrix*world[3]).xyz;
        vec3 segment=mat3(lightMatrix)*ray*nearM;
        float jitter=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711,.00584))));
        // Preserve shafts in the filtered shadow region. Beyond it only
        // the analytically integrated atmosphere contributes.
        for(int i=0;i<10;i++){
          vec3 q=start+segment*((float(i)+jitter)*.1);
          vec3 border=abs(q*2.-1.);
          float outside=smoothstep(.72,1.,max(border.x,max(border.y,border.z)));
          float shadow=step(unpackRGBAToDepth(texture2D(occluders,q.xy)),q.z-.0002);
          blocked+=shadow*(1.-outside)*.1;
        }
      }
      float mu=dot(ray,sunDir);
      float g=air.w;
      float phase=(1.-g*g)/pow(1.+g*g-2.*g*mu,1.5);
      vec3 diffuse=mix(ambient,haze,.7)*(.34+.11*air.x);
      vec3 beam=direct*(.12+.084*phase);
      vec3 sourceColor=texture2D(source,st).rgb;
      vec3 c=sourceColor*transmission+diffuse*(1.-transmission);
      c+=beam*max(0.,1.-transmission-nearLoss*blocked);
      c+=(.048+.043*air.x)*texture2D(bloom,st).rgb;
      // Smooth shoulder for bright clouds, preserving the darker foliage.
      vec3 excess=max(c-.62,0.);
      c=min(c,vec3(.62))+.38*(1.-exp(-excess/.38));
      gl_FragColor=vec4(c,1.);
      #include <colorspace_fragment>
    }`,{
    source:{value:frame.texture},depthMap:{value:frame.depthTexture},bloom:{value:blurred.texture},
    occluders:shadowTex,world:{value:camera.matrixWorld},invProjection:{value:camera.projectionMatrixInverse},
    lightMatrix:{value:shadow.matrix},sunDir:{value:direction},direct,ambient:{value:fill.color},
    air:{value:rig.air},haze:{value:rig.haze}
  });
  function render(scene:T.Scene){
    renderer.getDrawingBufferSize(resolution);
    frame.setSize(resolution.x,resolution.y);
    small.setSize(Math.ceil(resolution.x/4),Math.ceil(resolution.y/4));
    blurred.setSize(small.width,small.height);
    renderer.setRenderTarget(frame);
    renderer.render(scene,camera);
    shadowTex.value=shadow.map!.texture;
    direct.value.copy(sun.color).multiplyScalar(sun.intensity*.114);
    renderer.setRenderTarget(small);
    renderer.render(horizontal,screen);
    renderer.setRenderTarget(blurred);
    renderer.render(verticalBlur,screen);
    renderer.setRenderTarget(null);
    renderer.render(compose,screen);
  }
  return {anchor,render};
}
