import { cloudShadowGLSL } from './clouds';
import { marineGLSL, type marine } from './marine';
import * as T from 'three';
import { noiseGLSL, type goldenHour } from './goldenHour';

type LightRig = ReturnType<typeof goldenHour>;

// Fixed disk in light space. A foreground blocker casts a wider
// penumbra as it separates from the receiver (0.266 degree solar radius).
const disk=Array.from({length:12},(_,i)=>{
  const r=Math.sqrt((i+.5)/12),a=2.39996*i;
  const x=(r*Math.cos(a)).toFixed(5),y=(r*Math.sin(a)).toFixed(5);
  return `shadow+=texture2DCompare(shadowMap,shadowCoord.xy+vec2(${x},${y})*radiusUV,shadowCoord.z);`;
}).join('\n');
const softShadow=T.ShaderChunk.shadowmap_pars_fragment.replace(
  /#elif defined\( SHADOWMAP_TYPE_PCF_SOFT \)[\s\S]*?#elif defined\( SHADOWMAP_TYPE_VSM \)/,`
  #elif defined( SHADOWMAP_TYPE_PCF_SOFT )
    float front=unpackRGBAToDepth(texture2D(shadowMap,shadowCoord.xy));
    float gap=clamp((shadowCoord.z-front)*199.9,0.,23.);
    vec2 radiusUV=(.054+.00465*gap)/vec2(86.,48.);
    shadow=0.;
    ${disk}
    shadow/=12.;
  #elif defined( SHADOWMAP_TYPE_VSM )`);

// Fade the local sun shadow before crossing the edge of its projection.
export function featherShadow(material:T.Material) {
  const compile=material.onBeforeCompile;
  const key=material.customProgramCacheKey();
  material.customProgramCacheKey=()=>key+'-feather';
  material.onBeforeCompile=function(shader,renderer){
    compile.call(this,shader,renderer);
    shader.fragmentShader=shader.fragmentShader.replace('#include <shadowmap_pars_fragment>',
      softShadow.replace('return mix( 1.0, shadow, shadowIntensity );',`
        vec3 edge=abs(shadowCoord.xyz*2.-1.);
        float fade=smoothstep(.68,.98,max(max(edge.x,edge.y),edge.z));
        return mix(1.,shadow,shadowIntensity*(1.-fade));
      `));
  };
}

export function vision(renderer:T.WebGLRenderer, camera:T.PerspectiveCamera, rig:LightRig, mist:ReturnType<typeof marine>) {
  const {sun,fill,direction}=rig;
  const shadow=sun.shadow;
  renderer.shadowMap.enabled=true;
  renderer.shadowMap.type=T.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate=false;
  sun.castShadow=true;
  shadow.intensity=.84;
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
  // Meter the linear HDR image on GPU. Store the adapted exposure in stops
  // between frames. Two channels keep sub-frame increments even on RGBA8.
  let previous=new T.WebGLRenderTarget(1,1,{depthBuffer:false});
  let next=previous.clone();
  const adaptation={value:new T.Vector2()};
  let initialized=false;
  const readStops=`
    float stops(sampler2D meter){
      vec2 packedEV=texture2D(meter,vec2(.5)).rg;
      return dot(packedEV,vec2(1.,1./255.))-.5;
    }`;
  const meter=pass(`
    uniform sampler2D source,history;
    uniform vec2 response;
    ${readStops}
    void main(){
      float sum=0., weights=0.;
      for(int y=0;y<8;y++)for(int x=0;x<8;x++){
        vec2 uv=(vec2(float(x),float(y))+.5)/8.;
        vec2 d=uv-.5;
        float weight=exp(-6.*dot(d,d));
        float lum=dot(texture2D(source,uv).rgb,vec3(.2126,.7152,.0722));
        sum+=weight*log2(clamp(lum,.012,2.));
        weights+=weight;
      }
      float target=clamp(.36*(log2(.18)-sum/weights),-.46,.42);
      float last=stops(history);
      float v=mix(last,target,target<last?response.x:response.y)+.5;
      gl_FragColor=vec4(floor(v*255.)/255.,fract(v*255.),0.,1.);
    }`,{source:{value:frame.texture},history:{value:previous.texture},response:adaptation});
  const exposure={value:next.texture};
  const shadowTex={value:null as T.Texture|null};
  const direct={value:new T.Color()};
  const compose=pass(`
    #include <packing>
    uniform sampler2D source,depthMap,bloom,occluders;
    uniform mat4 world,invProjection,lightMatrix;
    uniform vec3 sunDir,direct,ambient,haze;
    uniform vec4 air;
    uniform sampler2D exposure;
    ${readStops}
    ${noiseGLSL}
    ${cloudShadowGLSL}
    ${marineGLSL}

    // Paired depth differences cancel on a planar slope. Only nearby
    // concavities darken, so sky and distant gaps between leaves stay clear.
    uniform vec2 viewport;
    float localDepth(vec2 uv){
      float d=texture2D(depthMap,uv).r;
      vec4 e=invProjection*vec4(0.,0.,d*2.-1.,1.);
      return -e.z/e.w;
    }
    float contact(vec2 delta,float z){
      float a=z-localDepth(st+delta),b=z-localDepth(st-delta);
      float gate=1.-smoothstep(.08,.31,max(abs(a),abs(b)));
      return gate*smoothstep(.002,.052,a+b);
    }
    float ambientContact(float z){
      float r=clamp(.038*viewport.y/(z*invProjection[1][1]),1.25,13.);
      vec2 s=r/viewport;
      return (contact(vec2(.49,0.)*s,z)+contact(vec2(0.,.49)*s,z)
        +contact(vec2(.75,.75)*s,z)+contact(vec2(.75,-.75)*s,z))*.25;
    }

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
      // Short wavelengths scatter out faster than long ones. Droplets
      // in the marine layer attenuate all three channels nearly equally.
      float fogDepth=marineDepth(world[3].xyz,ray,distanceM);
      vec3 extinction=pow(vec3(550./650.,1.,550./450.),vec3(1.3));
      vec3 transmission=exp(-air.y*airColumn(distanceM,ray.y)*extinction-fogDepth);
      float nearDepth=air.y*airColumn(nearM,ray.y)+fogDepth*nearM/max(distanceM,.001);
      float nearLoss=1.-exp(-nearDepth);
      float blocked=0.;
      if(air.x>.025){
        vec3 start=(lightMatrix*world[3]).xyz;
        vec3 segment=mat3(lightMatrix)*ray*nearM;
        float jitter=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711,.00584))));
        // Preserve shafts in the filtered shadow region. Beyond it only
        // the analytically integrated atmosphere contributes.
        for(int i=0;i<10;i++){
          float t=(float(i)+jitter)*.1;
          vec3 q=start+segment*t;
          vec3 border=abs(q*2.-1.);
          float outside=smoothstep(.72,1.,max(border.x,max(border.y,border.z)));
          float shadow=step(unpackRGBAToDepth(texture2D(occluders,q.xy)),q.z-.0002);
          // Weight shaft occlusion by scattering and transmission to the eye.
          blocked+=shadow*(1.-outside)*exp(-t*nearDepth)*nearDepth*.1;
        }
      }
      float mu=dot(ray,sunDir);
      float g=air.w;
      float phase=(1.-g*g)/pow(1.+g*g-2.*g*mu,1.5);
      vec3 diffuse=mix(ambient,haze,.7)*(.34+.11*air.x);
      vec3 beam=direct*(.12+.084*phase);
      vec3 sourceColor=texture2D(source,st).rgb;
      if(depth<1. && distanceM<26.){
        float occlusion=ambientContact(-eye.z/eye.w);
        sourceColor*=1.-.38*occlusion*(1.-smoothstep(12.,26.,distanceM));
      }
      float cloudLight=1.;
      if(depth<1. && air.x>.01){
        cloudLight=cloudTransmission(world[3].xyz+offset,sunDir);
        sourceColor*=mix(1.,cloudLight,.48*air.x);
      }
      vec3 c=sourceColor*transmission+diffuse*(1.-transmission);
      c+=beam*mix(1.,cloudLight,.65)*max(vec3(0.),1.-transmission-min(nearLoss,blocked));
      c+=(.048+.043*air.x)*texture2D(bloom,st).rgb;
      c*=exp2(stops(exposure));
      // Smooth shoulder for bright clouds, preserving the darker foliage.
      vec3 excess=max(c-.62,0.);
      c=min(c,vec3(.62))+.38*(1.-exp(-excess/.38));
      gl_FragColor=vec4(c,1.);
      #include <colorspace_fragment>
    }`,{
    source:{value:frame.texture},depthMap:{value:frame.depthTexture},bloom:{value:blurred.texture},
    exposure,viewport:{value:resolution},...rig.cloudUniforms,...mist.uniforms,
    occluders:shadowTex,world:{value:camera.matrixWorld},invProjection:{value:camera.projectionMatrixInverse},
    lightMatrix:{value:shadow.matrix},sunDir:{value:direction},direct,ambient:{value:fill.color},
    air:{value:rig.air},haze:{value:rig.haze}
  });
  function render(scene:T.Scene,dt:number){
    mist.update();
    renderer.getDrawingBufferSize(resolution);
    frame.setSize(resolution.x,resolution.y);
    small.setSize(Math.ceil(resolution.x/4),Math.ceil(resolution.y/4));
    blurred.setSize(small.width,small.height);
    renderer.setRenderTarget(frame);
    renderer.render(scene,camera);
    shadowTex.value=shadow.map!.texture;
    direct.value.copy(sun.color).multiplyScalar(sun.intensity*.114);
    // Constrict quickly in bright light, recover more slowly in shade.
    if(initialized)adaptation.value.set(-Math.expm1(-dt/.36),-Math.expm1(-dt/1.65));
    else adaptation.value.set(1,1);
    initialized=true;
    meter.material.uniforms.history.value=previous.texture;
    renderer.setRenderTarget(next);
    renderer.render(meter,screen);
    exposure.value=next.texture;
    [previous,next]=[next,previous];
    renderer.setRenderTarget(small);
    renderer.render(horizontal,screen);
    renderer.setRenderTarget(blurred);
    renderer.render(verticalBlur,screen);
    renderer.setRenderTarget(null);
    renderer.render(compose,screen);
  }
  return {anchor,render};
}
