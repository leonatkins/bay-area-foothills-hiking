import { cloudShadowGLSL } from './clouds';
import { marineGLSL, type marine } from './marine';
import * as T from 'three';
import { GraphicsQuality } from '../types';
import { noiseGLSL, type PhysicalSkyRig } from './goldenHour';

// Fixed disk in light space. A foreground blocker casts a wider
// penumbra as it separates from the receiver (0.266 degree solar radius).
const disk = Array.from({ length: 12 }, (_, i) => {
  const r = Math.sqrt((i + 0.5) / 12);
  const a = 2.39996 * i;
  const x = (r * Math.cos(a)).toFixed(5);
  const y = (r * Math.sin(a)).toFixed(5);
  return `shadow+=texture2DCompare(shadowMap,shadowCoord.xy+vec2(${x},${y})*radiusUV,shadowCoord.z);`;
}).join('\n');

const softShadow = T.ShaderChunk.shadowmap_pars_fragment.replace(
  /#elif defined\( SHADOWMAP_TYPE_PCF_SOFT \)[\s\S]*?#elif defined\( SHADOWMAP_TYPE_VSM \)/,
  `
  #elif defined( SHADOWMAP_TYPE_PCF_SOFT )
    float front=unpackRGBAToDepth(texture2D(shadowMap,shadowCoord.xy));
    float gap=clamp((shadowCoord.z-front)*239.9,0.,23.);
    vec2 radiusUV=(.054+.00465*gap)/vec2(116.,72.);
    shadow=0.;
    ${disk}
    shadow/=12.;
  #elif defined( SHADOWMAP_TYPE_VSM )`
);

const featheredMaterials = new WeakSet<T.Material>();

// Fade the local sun shadow before crossing the edge of its projection.
// Guarded with a WeakSet so reloading a Trail never double-wraps shared materials.
export function featherShadow(material: T.Material) {
  if (featheredMaterials.has(material)) return;
  featheredMaterials.add(material);

  const compile = material.onBeforeCompile;
  const key = material.customProgramCacheKey ? material.customProgramCacheKey() : '';
  material.customProgramCacheKey = () => key + '-feather';
  material.onBeforeCompile = function (shader, renderer) {
    compile.call(this, shader, renderer);
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <shadowmap_pars_fragment>',
      softShadow.replace(
        'return mix( 1.0, shadow, shadowIntensity );',
        `
        vec3 edge=abs(shadowCoord.xyz*2.-1.);
        float fade=smoothstep(.68,.98,max(max(edge.x,edge.y),edge.z));
        return mix(1.,shadow,shadowIntensity*(1.-fade));
      `
      )
    );
  };
  material.needsUpdate = true;
}

function shadowSizeForQuality(q: GraphicsQuality): number {
  switch (q) {
    case 'battery':
      return 512;
    case 'low':
      return 1024;
    case 'medium':
      return 2048;
    case 'high':
      return 2048;
    case 'ultra':
    case 'photorealistic':
      return 4096;
  }
}

function fxFlagsForQuality(q: GraphicsQuality, out: T.Vector4): T.Vector4 {
  // (aoMode: 0=off 1=contact 2=dual-radius GTAO, enableShafts, enableBloom, enableCloudShadow)
  switch (q) {
    case 'battery':
      return out.set(0, 0, 0, 1);
    case 'low':
      return out.set(0, 0, 1, 1);
    case 'medium':
    case 'high':
      return out.set(1, 1, 1, 1);
    case 'ultra':
    case 'photorealistic':
      return out.set(2, 1, 1, 1);
  }
}

export function vision(
  renderer: T.WebGLRenderer,
  camera: T.PerspectiveCamera,
  rig: PhysicalSkyRig,
  mist: ReturnType<typeof marine>,
  initialQuality: GraphicsQuality = 'high'
) {
  const { sun, fill, lightDirection } = rig;
  const shadow = sun.shadow;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate = false;
  sun.castShadow = true;
  shadow.intensity = 1.0;
  shadow.bias = -0.00022;
  shadow.normalBias = 0.032;
  const lastSceneInfo = { calls: 0, triangles: 0, geometries: 0, textures: 0, programs: 0 };
  const initSize = shadowSizeForQuality(initialQuality);
  shadow.mapSize.set(initSize, initSize);
  Object.assign(shadow.camera, { left: -58, right: 58, bottom: -36, top: 36, near: 0.1, far: 240 });
  shadow.camera.updateProjectionMatrix();

  const across = new T.Vector3();
  const vertical = new T.Vector3();
  const lastLightDir = new T.Vector3(0, 0, 0);
  const lastAnchorPos = new T.Vector3(Infinity, Infinity, Infinity);
  const fallbackUp = new T.Vector3(0, 1, 0);
  const altUp = new T.Vector3(1, 0, 0);

  function anchor(p: T.Vector3, force = false) {
    const moved = lastAnchorPos.distanceTo(p) > 4;
    const sunShifted = lastLightDir.lengthSq() === 0 || lastLightDir.dot(lightDirection) < 0.9999;
    if (!force && !moved && !sunShifted) return;

    lastAnchorPos.copy(p);
    lastLightDir.copy(lightDirection);

    const upRef = Math.abs(lightDirection.y) > 0.95 ? altUp : fallbackUp;
    across.crossVectors(upRef, lightDirection).normalize();
    vertical.crossVectors(lightDirection, across).normalize();

    // Keep stationary shadow texels aligned as the hiker moves or the sun shifts.
    const center = sun.target.position.copy(p);
    for (const [axis, span] of [
      [across, 116],
      [vertical, 72],
    ] as const) {
      const step = span / shadow.mapSize.x;
      const d = center.dot(axis);
      center.addScaledVector(axis, Math.round(d / step) * step - d);
    }
    sun.position.copy(center).addScaledVector(lightDirection, 120);
    sun.target.updateMatrixWorld();
    renderer.shadowMap.needsUpdate = true;
  }

  function forceAnchor(p: T.Vector3) {
    anchor(p, true);
  }

  const gl = renderer.getContext() as WebGL2RenderingContext;
  const hdr = renderer.extensions.has('EXT_color_buffer_float');
  const samples = gl.getInternalformatParameter(gl.RENDERBUFFER, hdr ? gl.RGBA16F : gl.RGBA8, gl.SAMPLES) as Int32Array | null;
  const type = hdr ? T.HalfFloatType : T.UnsignedByteType;
  const sampleCount = samples && samples.includes(4) ? 4 : 0;

  const frame = new T.WebGLRenderTarget(1, 1, {
    type,
    samples: sampleCount,
    depthTexture: new T.DepthTexture(1, 1),
  });
  const small = new T.WebGLRenderTarget(1, 1, { type, depthBuffer: false });
  const blurred = small.clone();
  const resolution = new T.Vector2();
  const screen = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const quad = new T.PlaneGeometry(2, 2);

  // 1x1 white depth fallback before first shadow map render prevents unbound sampler warnings.
  const fallbackDepthTex = new T.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
  fallbackDepthTex.needsUpdate = true;

  const materialsToDispose: T.ShaderMaterial[] = [];
  const pass = (fragment: string, uniforms: Record<string, T.IUniform>) => {
    const mat = new T.ShaderMaterial({
      uniforms,
      depthWrite: false,
      depthTest: false,
      vertexShader: 'varying vec2 st; void main(){ st=uv; gl_Position=vec4(position.xy,0.,1.); }',
      fragmentShader: 'varying vec2 st;\n' + fragment,
    });
    materialsToDispose.push(mat);
    return new T.Mesh(quad, mat);
  };

  const blur = (horizontalPass: boolean) =>
    pass(
      `
    uniform sampler2D source;
    uniform vec2 resolution;
    ${horizontalPass ? 'uniform sampler2D depthMap; uniform mat4 invProjection;' : ''}
    void main(){
      vec2 stepUV=vec2(${horizontalPass ? '3.,0.' : '0.,3.'})/resolution;
      vec3 sum=vec3(0.);
      float weights=0.;
      for(int i=-5;i<=5;i++){
        float weight=exp(-.092*float(i*i));
        vec2 sampleUV=st+stepUV*float(i);
        vec3 c=texture2D(source,sampleUV).rgb;
        ${
          horizontalPass
            ? `float d=texture2D(depthMap,sampleUV).r;
        vec4 e=invProjection*vec4(sampleUV*2.-1.,d*2.-1.,1.);
        float z=-e.z/e.w;
        float farMask=d>=0.99999?1.:step(0.9,z);
        c*=farMask*smoothstep(.47,1.23,dot(c,vec3(.2126,.7152,.0722)));`
            : ''
        }
        sum+=c*weight;
        weights+=weight;
      }
      gl_FragColor=vec4(sum/weights,1.);
    }`,
      horizontalPass
        ? {
            source: { value: frame.texture },
            resolution: { value: resolution },
            depthMap: { value: frame.depthTexture },
            invProjection: { value: camera.projectionMatrixInverse },
          }
        : { source: { value: small.texture }, resolution: { value: resolution } }
    );
  const horizontal = blur(true);
  const verticalBlur = blur(false);

  // Meter the linear HDR image on GPU. Store adapted exposure in stops between frames.
  let previous = new T.WebGLRenderTarget(1, 1, { depthBuffer: false });
  let next = previous.clone();
  const adaptation = { value: new T.Vector2() };
  const nightUniform = { value: 0 };
  const fxFlags = fxFlagsForQuality(initialQuality, new T.Vector4());
  let initialized = false;

  const readStops = `
    float stops(sampler2D meter){
      vec2 packedEV=texture2D(meter,vec2(.5)).rg;
      return dot(packedEV,vec2(1.,1./255.))-.5;
    }`;

  const meter = pass(
    `
    uniform sampler2D source,history;
    uniform vec2 response;
    uniform float nightFactor;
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
      float rawTarget=clamp(.36*(log2(.19)-sum/weights),-.40,.45);
      // Keep starry night dark so Headlamp beam stands out dramatically.
      float target=mix(rawTarget,min(rawTarget,-.08),nightFactor);
      float last=stops(history);
      float v=mix(last,target,target<last?response.x:response.y)+.5;
      gl_FragColor=vec4(floor(v*255.)/255.,fract(v*255.),0.,1.);
    }`,
    { source: { value: frame.texture }, history: { value: previous.texture }, response: adaptation, nightFactor: nightUniform }
  );

  const exposure = { value: next.texture };
  const shadowTex = { value: fallbackDepthTex as T.Texture };
  const hasShadow = { value: 0 };
  const direct = { value: new T.Color() };
  const binoOpticalUniform = { value: 0 };

  // Dynamic sky PMREM environment probe so metallic Dish aluminum, Brass Compass, Watch, and Bay water reflect live sky/sun.
  const pmrem = new T.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const envScene = new T.Scene();
  const envGeo = new T.SphereGeometry(10, 24, 16);
  const envZenith = new T.Color(0x2d5e9e);
  const envHorizon = new T.Color(0xaec6df);
  const envGround = new T.Color(0x4c4a38);
  const envSunCol = new T.Color(1, 0.96, 0.88);
  const envMat = new T.ShaderMaterial({
    side: T.BackSide,
    uniforms: {
      uZenith: { value: envZenith },
      uHorizon: { value: envHorizon },
      uGround: { value: envGround },
      uSunDir: { value: rig.lightDirection },
      uSunCol: { value: envSunCol },
    },
    vertexShader: `varying vec3 vDir; void main(){ vDir=normalize(position); gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
    fragmentShader: `
      uniform vec3 uZenith, uHorizon, uGround, uSunDir, uSunCol;
      varying vec3 vDir;
      void main(){
        vec3 d=normalize(vDir);
        vec3 col=d.y>=0.0
          ? mix(uHorizon, uZenith, smoothstep(0.0, 0.65, d.y))
          : mix(uHorizon*0.85, uGround, smoothstep(0.0, 0.35, -d.y));
        float s=max(0.0, dot(d, normalize(uSunDir)));
        float s2=s*s; float s4=s2*s2; float s16=s4*s4*s4*s4;
        col+=uSunCol*(s16*s16*1.6+s4*0.22);
        gl_FragColor=vec4(col,1.0);
      }`,
  });
  envScene.add(new T.Mesh(envGeo, envMat));
  let envTarget: T.WebGLRenderTarget | null = null;
  let lastEnvElevDeg = -999;

  function updateEnvProbe(scene: T.Scene) {
    const elevDeg = T.MathUtils.radToDeg(Math.asin(T.MathUtils.clamp(rig.direction.y, -1, 1)));
    if (envTarget && Math.abs(elevDeg - lastEnvElevDeg) < 2) return;
    lastEnvElevDeg = elevDeg;
    const night = rig.isNightFactor;
    const goldenWarm = (1 - T.MathUtils.smoothstep(elevDeg, 2, 15)) * (1 - night);
    envZenith.copy(rig.fill.color).multiplyScalar(T.MathUtils.lerp(0.68, 0.14, night));
    envHorizon.copy(rig.haze).multiplyScalar(T.MathUtils.lerp(1.05, 0.22, night));
    if (goldenWarm > 0.01) envHorizon.lerp(new T.Color(1.0, 0.52, 0.20), goldenWarm * 0.65);
    envGround.copy(rig.fill.groundColor).multiplyScalar(T.MathUtils.lerp(0.85, 0.15, night));
    envSunCol.copy(rig.sun.color).multiplyScalar(Math.min(1.8, rig.sun.intensity * 0.45));
    const prevTarget = renderer.getRenderTarget();
    const nextEnv = pmrem.fromScene(envScene, 0.04);
    renderer.setRenderTarget(prevTarget);
    envTarget?.dispose();
    envTarget = nextEnv;
    scene.environment = envTarget.texture;
    (scene as T.Scene & { environmentIntensity?: number }).environmentIntensity = 0.18;
  }

  const compose = pass(
    `
    #include <packing>
    uniform sampler2D source,depthMap,bloom,occluders;
    uniform mat4 world,invProjection,lightMatrix;
    uniform vec3 sunDir,direct,ambient,haze;
    uniform vec4 air,fxFlags;
    uniform float nightFactor,hasShadow,uBinoOptical;
    uniform sampler2D exposure;
    ${readStops}
    ${noiseGLSL}
    ${cloudShadowGLSL}
    ${marineGLSL}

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
    float ambientContact(float z, float mode){
      float r=clamp(.038*viewport.y/(z*invProjection[1][1]),1.25,13.);
      vec2 s=r/viewport;
      float occ=(contact(vec2(.49,0.)*s,z)+contact(vec2(0.,.49)*s,z)
        +contact(vec2(.75,.75)*s,z)+contact(vec2(.75,-.75)*s,z))*.25;
      if(mode>1.5){
        float outer=(contact(vec2(.45,0.)*s,z)+contact(vec2(0.,.45)*s,z)
          +contact(vec2(1.15,1.15)*s,z)+contact(vec2(1.15,-1.15)*s,z))*.25;
        occ=max(occ*0.85,outer*0.95);
      }
      return occ;
    }

    float airColumn(float distanceM,float vertical){
      float h=vertical*distanceM*air.z;
      return distanceM*(abs(h)<.001?1.-.5*h:(1.-exp(-h))/h);
    }
    vec3 agxContrast(vec3 x){
      vec3 x2=x*x,x4=x2*x2;
      return 15.5*x4*x2-40.14*x4*x+31.96*x4-6.868*x2*x+0.4298*x2+0.1191*x-0.00232;
    }
    vec3 agxToneMap(vec3 c){
      const mat3 toRec2020=mat3(vec3(0.6274,0.0691,0.0164),vec3(0.3293,0.9195,0.0880),vec3(0.0433,0.0113,0.8956));
      const mat3 toSRGB=mat3(vec3(1.6605,-0.1246,-0.0182),vec3(-0.5876,1.1329,-0.1006),vec3(-0.0728,-0.0083,1.1187));
      const mat3 inset=mat3(vec3(0.856627153315983,0.137318972929847,0.11189821299995),vec3(0.0951212405381588,0.761241990602591,0.0767994186031903),vec3(0.0482516061458583,0.101439036467562,0.811302368396859));
      const mat3 outset=mat3(vec3(1.1271005818144368,-0.1413297634984383,-0.14132976349843826),vec3(-0.11060664309660323,1.157823702216272,-0.11060664309660294),vec3(-0.016493938717834573,-0.016493938717834257,1.2519364065950405));
      c=clamp(c,vec3(0.0),vec3(64.0));
      c=inset*(toRec2020*c);
      c=clamp((log2(max(c,vec3(1e-10)))+12.47393)/16.5,0.,1.);
      c=outset*agxContrast(c);
      return clamp(toSRGB*pow(max(vec3(1e-5),c),vec3(2.2)),0.,1.);
    }
    void main(){
      float depth=texture2D(depthMap,st).r;
      vec4 eye=invProjection*vec4(st*2.-1.,depth*2.-1.,1.);
      vec3 offset=mat3(world)*(eye.xyz/eye.w);
      vec3 ray=normalize(offset);
      bool isSky=depth>=0.99999;
      float distanceM=isSky?60.+520.*exp(-max(0.,ray.y)*15.):length(offset);
      float nearM=min(58.,distanceM);
      float fogDepth=marineDepth(world[3].xyz,ray,distanceM);
      vec3 extinction=pow(vec3(550./650.,1.,550./450.),vec3(1.3));
      vec3 transmission=exp(-air.y*airColumn(distanceM,ray.y)*extinction-fogDepth);
      float nearDepth=air.y*airColumn(nearM,ray.y)+fogDepth*nearM/max(distanceM,.001);
      float nearLoss=1.-exp(-nearDepth);
      float blocked=0.;
      if(fxFlags.y>.5 && hasShadow>.5 && air.x>.025 && nightFactor<.75){
        vec3 start=(lightMatrix*world[3]).xyz;
        vec3 segment=mat3(lightMatrix)*ray*nearM;
        float jitter=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711,.00584))));
        for(int i=0;i<10;i++){
          float t=(float(i)+jitter)*.1;
          vec3 q=start+segment*t;
          vec3 border=abs(q*2.-1.);
          float outside=smoothstep(.72,1.,max(border.x,max(border.y,border.z)));
          float shadow=step(unpackRGBAToDepth(texture2D(occluders,q.xy)),q.z-.0002);
          blocked+=shadow*(1.-outside)*exp(-t*nearDepth)*nearDepth*.1;
        }
      }
      float mu=dot(ray,sunDir);
      float g=air.w;
      float phase=(1.-g*g)/pow(max(1e-4,1.+g*g-2.*g*mu),1.5);
      vec3 diffuse=mix(ambient,haze,.7)*(.34+.11*air.x);
      vec3 beam=direct*(.12+.084*phase)*(1.-nightFactor);
      vec3 sourceColor=texture2D(source,st).rgb;
      if(!(sourceColor.r>=0.0 && sourceColor.g>=0.0 && sourceColor.b>=0.0)) sourceColor=diffuse;

      // Depth-aware Optical Binoculars foreground DoF 2-ring 16-tap circular bokeh (feathers foreground twigs cleanly over razor-sharp Hoover Tower) + edge CA
      if(uBinoOptical>.01){
        vec2 rad=(st-0.5);
        float edgeR=clamp(length(rad)*2.0,0.0,1.0);
        float ca=edgeR*edgeR*edgeR*0.0032*uBinoOptical;
        vec2 caDir=rad*ca;
        sourceColor.r=texture2D(source,clamp(st+caDir,0.0,1.0)).r;
        sourceColor.b=texture2D(source,clamp(st-caDir,0.0,1.0)).b;
        float fgCenter=isSky?0.0:(1.0-smoothstep(65.0,380.0,distanceM))*uBinoOptical;
        vec2 px=vec2(13.5*uBinoOptical*(viewport.y/450.0))/viewport;
        vec3 fgSum=sourceColor*fgCenter*0.9;
        float fgW=fgCenter*0.9;
        vec3 allSum=sourceColor*0.9;
        float allW=0.9;
        float totalRingW=0.9;
        // Inner ring (6 taps at 0.48x radius)
        for(int i=0;i<6;i++){
          float a=float(i)*1.0471976;
          vec2 uvTap=clamp(st+vec2(cos(a),sin(a))*0.48*px,0.0,1.0);
          vec3 tapCol=texture2D(source,uvTap).rgb;
          float dTap=texture2D(depthMap,uvTap).r;
          float fgTap=dTap>=0.99999?0.0:(1.0-smoothstep(65.0,380.0,localDepth(uvTap)))*uBinoOptical;
          float rw=1.05;
          totalRingW+=rw;
          allSum+=tapCol*rw;
          allW+=rw;
          fgSum+=tapCol*fgTap*rw;
          fgW+=fgTap*rw;
        }
        // Outer ring (10 taps at 1.0x radius)
        for(int j=0;j<10;j++){
          float a=float(j)*0.62831853+0.31415926;
          vec2 uvTap=clamp(st+vec2(cos(a),sin(a))*px,0.0,1.0);
          vec3 tapCol=texture2D(source,uvTap).rgb;
          float dTap=texture2D(depthMap,uvTap).r;
          float fgTap=dTap>=0.99999?0.0:(1.0-smoothstep(65.0,380.0,localDepth(uvTap)))*uBinoOptical;
          float rw=0.95;
          totalRingW+=rw;
          allSum+=tapCol*rw;
          allW+=rw;
          fgSum+=tapCol*fgTap*rw;
          fgW+=fgTap*rw;
        }
        if(fgCenter>0.01){
          // Center lies on foreground oak/hill: smoothly blend gathered circular bokeh
          sourceColor=mix(sourceColor,allSum/allW,clamp(fgCenter*1.02,0.0,0.96));
        } else if(fgW>0.05){
          // Center is sharp distant background adjacent to out-of-focus foreground twig: feather translucent fgScatter
          float fgScatter=clamp((fgW/totalRingW)*1.25,0.0,0.82);
          sourceColor=mix(sourceColor,fgSum/max(fgW,1e-4),fgScatter);
        }
      }

      // Exclude held diegetic 3D gear & pointer hand (< 0.9 m) from contact AO halos.
      if(fxFlags.x>.5 && !isSky && distanceM>0.9 && distanceM<26.){
        float occlusion=ambientContact(-eye.z/eye.w, fxFlags.x);
        sourceColor*=1.-.38*occlusion*(1.-smoothstep(12.,26.,distanceM));
      }
      float cloudLight=1.;
      if(fxFlags.w>.5 && !isSky && air.x>.01 && nightFactor<.85){
        cloudLight=cloudTransmission(world[3].xyz+offset,sunDir);
        sourceColor*=mix(1.,cloudLight,.48*air.x*(1.-nightFactor));
      }
      vec3 c=sourceColor*transmission+diffuse*(1.-transmission);
      if(fxFlags.y>.5){
        c+=beam*mix(1.,cloudLight,.65)*max(vec3(0.),1.-transmission-min(nearLoss,blocked));
      }
      if(fxFlags.z>.5 && (isSky || distanceM>0.9)){
        c+=(.048+.043*air.x)*texture2D(bloom,st).rgb;
      }
      c*=mix(1.18,1.,nightFactor)*exp2(stops(exposure));
      c=agxToneMap(c);
      if(uBinoOptical>.01){
        c=mix(c,clamp((c-0.5)*1.05+0.5,0.0,1.0),uBinoOptical);
      }
      gl_FragColor=vec4(c,1.);
      #include <colorspace_fragment>
    }`,
    {
      source: { value: frame.texture },
      depthMap: { value: frame.depthTexture },
      bloom: { value: blurred.texture },
      exposure,
      viewport: { value: resolution },
      ...rig.cloudUniforms,
      ...mist.uniforms,
      occluders: shadowTex,
      hasShadow,
      world: { value: camera.matrixWorld },
      invProjection: { value: camera.projectionMatrixInverse },
      lightMatrix: { value: shadow.matrix },
      sunDir: { value: lightDirection },
      direct,
      ambient: { value: fill.color },
      air: { value: rig.air },
      haze: { value: rig.haze },
      fxFlags: { value: fxFlags },
      nightFactor: nightUniform,
      uBinoOptical: binoOpticalUniform,
    }
  );

  function setBinocularsOptical(v: number) {
    binoOpticalUniform.value = T.MathUtils.clamp(v, 0, 1);
  }

  function setQuality(q: GraphicsQuality) {
    fxFlagsForQuality(q, fxFlags);
    const sz = shadowSizeForQuality(q);
    if (shadow.mapSize.width !== sz) {
      shadow.mapSize.set(sz, sz);
      shadow.map?.dispose();
      shadow.map = null;
      lastLightDir.set(0, 0, 0);
      renderer.shadowMap.needsUpdate = true;
    }
  }

  function render(scene: T.Scene, dt: number) {
    mist.update();
    anchor(camera.position);
    updateEnvProbe(scene);
    nightUniform.value = rig.isNightFactor;
    renderer.getDrawingBufferSize(resolution);
    const w = Math.max(1, resolution.x);
    const h = Math.max(1, resolution.y);
    frame.setSize(w, h);
    small.setSize(Math.ceil(w / 4), Math.ceil(h / 4));
    blurred.setSize(small.width, small.height);

    renderer.setRenderTarget(frame);
    renderer.render(scene, camera);
    lastSceneInfo.calls = renderer.info.render.calls;
    lastSceneInfo.triangles = renderer.info.render.triangles;
    lastSceneInfo.geometries = renderer.info.memory.geometries;
    lastSceneInfo.textures = renderer.info.memory.textures;
    lastSceneInfo.programs = renderer.info.programs?.length ?? 0;

    if (shadow.map?.texture) {
      shadowTex.value = shadow.map.texture;
      hasShadow.value = 1;
    } else {
      shadowTex.value = fallbackDepthTex;
      hasShadow.value = 0;
    }

    direct.value.copy(sun.color).multiplyScalar(sun.intensity * 0.114);
    const safeDt = Math.max(0.001, dt);
    if (initialized) adaptation.value.set(-Math.expm1(-safeDt / 0.36), -Math.expm1(-safeDt / 1.65));
    else adaptation.value.set(1, 1);
    initialized = true;
    meter.material.uniforms.history.value = previous.texture;
    renderer.setRenderTarget(next);
    renderer.render(meter, screen);
    exposure.value = next.texture;
    [previous, next] = [next, previous];

    if (fxFlags.z > 0.5) {
      renderer.setRenderTarget(small);
      renderer.render(horizontal, screen);
      renderer.setRenderTarget(blurred);
      renderer.render(verticalBlur, screen);
    }

    renderer.setRenderTarget(null);
    renderer.render(compose, screen);
  }

  function dispose() {
    renderer.shadowMap.autoUpdate = true;
    envTarget?.dispose();
    envGeo.dispose();
    envMat.dispose();
    pmrem.dispose();
    frame.depthTexture?.dispose();
    frame.dispose();
    small.dispose();
    blurred.dispose();
    previous.dispose();
    next.dispose();
    fallbackDepthTex.dispose();
    quad.dispose();
    for (const m of materialsToDispose) m.dispose();
  }

  return {
    anchor,
    forceAnchor,
    setQuality,
    setBinocularsOptical,
    getSceneRenderInfo: () => ({ ...lastSceneInfo }),
    render,
    dispose,
  };
}
