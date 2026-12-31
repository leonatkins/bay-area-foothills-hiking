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
    float gap=clamp((shadowCoord.z-front)*199.9,0.,23.);
    vec2 radiusUV=(.054+.00465*gap)/vec2(86.,48.);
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
    case 'high':
      return 2048;
    case 'ultra':
    case 'photorealistic':
      return 4096;
  }
}

function shadowSpanForQuality(q: GraphicsQuality): [number, number] {
  return q === 'ultra' || q === 'photorealistic' ? [108, 60] : [86, 48];
}

function msaaForQuality(q: GraphicsQuality, supported: number[]): number {
  if (q === 'battery' || q === 'low') return 0;
  if (q === 'medium') return supported.includes(2) ? 2 : 0;
  return supported.includes(4) ? 4 : supported.includes(2) ? 2 : 0;
}

function fxFlagsForQuality(q: GraphicsQuality, out: T.Vector4): T.Vector4 {
  // (enableAO, enableShafts, enableBloom, enableCloudShadow)
  switch (q) {
    case 'battery':
      return out.set(0, 0, 0, 1);
    case 'low':
      return out.set(0, 0, 1, 1);
    case 'medium':
    case 'high':
    case 'ultra':
    case 'photorealistic':
      return out.set(1, 1, 1, 1);
  }
}

function qualityParamsForQuality(q: GraphicsQuality, out: T.Vector4): T.Vector4 {
  // (aoPairs, shaftSteps, binoRim, 0)
  const binoRim = out.z;
  switch (q) {
    case 'battery':
    case 'low':
      return out.set(0, 0, binoRim, 0);
    case 'medium':
      return out.set(4, 6, binoRim, 0);
    case 'high':
    case 'ultra':
      return out.set(6, 10, binoRim, 0);
    case 'photorealistic':
      return out.set(8, 14, binoRim, 0);
  }
}

// Compact AgX Filmic tone mapping (Troy Sobotka / Blender AgX inset -> log2 sigmoid -> outset)
// preserving deep oak foliage shadows and rolling bright clouds/highlights softly without clipping.
const agxGLSL = `
  vec3 bafAgxContrastApprox(vec3 x) {
    vec3 x2 = x * x;
    vec3 x4 = x2 * x2;
    return + 15.5 * x4 * x2
           - 40.14 * x4 * x
           + 31.96 * x4
           - 6.868 * x2 * x
           + 0.4298 * x2
           + 0.1191 * x
           - 0.00232;
  }
  vec3 bafAgxToneMap(vec3 color) {
    const mat3 agxInset = mat3(
      0.842479062253094, 0.0423282422610123, 0.0423756549057051,
      0.0784335999999992, 0.878468636469772, 0.0784336,
      0.0792237451477643, 0.0791661274605434, 0.879142973793104
    );
    const mat3 agxOutset = mat3(
      1.19687900512017, -0.0528968517574562, -0.0529716355144438,
      -0.0980208811401368, 1.15190312990417, -0.0980434501171241,
      -0.0990297440797205, -0.0989611768448433, 1.15107367264116
    );
    color = agxInset * max(color, vec3(0.0));
    color = clamp(log2(max(color, vec3(1e-6))), -12.47393, 4.026069);
    color = (color + 12.47393) / 16.5;
    color = bafAgxContrastApprox(color);
    color = agxOutset * max(color, vec3(0.0));
    return clamp(pow(max(color, vec3(0.0)), vec3(2.2)), 0.0, 1.0);
  }
`;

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
  shadow.intensity = 0.84;
  shadow.bias = -0.00017;
  shadow.normalBias = 0.024;

  let activeSpan = shadowSpanForQuality(initialQuality);
  const initSize = shadowSizeForQuality(initialQuality);
  shadow.mapSize.set(initSize, initSize);
  Object.assign(shadow.camera, {
    left: -activeSpan[0] / 2,
    right: activeSpan[0] / 2,
    bottom: -activeSpan[1] / 2,
    top: activeSpan[1] / 2,
    near: 0.1,
    far: 200,
  });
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
      [across, activeSpan[0]],
      [vertical, activeSpan[1]],
    ] as const) {
      const step = span / shadow.mapSize.x;
      const d = center.dot(axis);
      center.addScaledVector(axis, Math.round(d / step) * step - d);
    }
    sun.position.copy(center).addScaledVector(lightDirection, 100);
    sun.target.updateMatrixWorld();
    renderer.shadowMap.needsUpdate = true;
  }

  function forceAnchor(p: T.Vector3) {
    anchor(p, true);
  }

  const gl = renderer.getContext() as WebGL2RenderingContext;
  const hdr = renderer.extensions.has('EXT_color_buffer_float');
  const rawSamples = gl.getInternalformatParameter(
    gl.RENDERBUFFER,
    hdr ? gl.RGBA16F : gl.RGBA8,
    gl.SAMPLES
  ) as Int32Array | null;
  const supportedSamples = rawSamples ? Array.from(rawSamples) : [];
  const type = hdr ? T.HalfFloatType : T.UnsignedByteType;
  let currentSamples = msaaForQuality(initialQuality, supportedSamples);

  let frame = new T.WebGLRenderTarget(1, 1, {
    type,
    samples: currentSamples,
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
      toneMapped: false,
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
        c*=farMask*smoothstep(.92,2.2,dot(c,vec3(.2126,.7152,.0722)));`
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
  const qualityParams = qualityParamsForQuality(initialQuality, new T.Vector4());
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
      float rawTarget=clamp(.36*(log2(.18)-sum/weights),-.46,.42);
      // Keep starry night dark so Headlamp beam stands out dramatically.
      float target=mix(rawTarget,min(rawTarget,-.08),nightFactor);
      float last=stops(history);
      float v=mix(last,target,target<last?response.x:response.y)+.5;
      gl_FragColor=vec4(floor(v*255.)/255.,fract(v*255.),0.,1.);
    }`,
    {
      source: { value: frame.texture },
      history: { value: previous.texture },
      response: adaptation,
      nightFactor: nightUniform,
    }
  );

  const exposure = { value: next.texture };
  const shadowTex = { value: fallbackDepthTex as T.Texture };
  const hasShadow = { value: 0 };
  const direct = { value: new T.Color() };

  const compose = pass(
    `
    #include <packing>
    uniform sampler2D source,depthMap,bloom,occluders;
    uniform mat4 world,invProjection,lightMatrix;
    uniform vec3 sunDir,direct,ambient,haze;
    uniform vec4 air,fxFlags,uQualityParams;
    uniform float nightFactor,hasShadow;
    uniform sampler2D exposure;
    ${readStops}
    ${noiseGLSL}
    ${cloudShadowGLSL}
    ${marineGLSL}
    ${agxGLSL}

    uniform vec2 viewport;
    float localDepth(vec2 uv){
      float d=texture2D(depthMap,uv).r;
      vec4 e=invProjection*vec4(0.,0.,d*2.-1.,1.);
      return -e.z/e.w;
    }
    float contact(vec2 delta,float z){
      float a=z-localDepth(st+delta),b=z-localDepth(st-delta);
      float gate=1.-smoothstep(.08,.34,max(abs(a),abs(b)));
      return gate*smoothstep(.002,.056,a+b);
    }
    float ambientContact(float z){
      float r=clamp(.046*viewport.y/(z*invProjection[1][1]),1.3,16.);
      vec2 s=r/viewport;
      float jitter=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711,.00584))))*6.283185;
      float pairs=uQualityParams.x;
      float occ=0., wSum=0.;
      for(int i=0;i<8;i++){
        if(float(i)>=pairs)break;
        float fi=float(i);
        float ang=jitter+fi*2.39996;
        float radScale=mod(fi,2.)<.5?.48:1.;
        vec2 dir=vec2(cos(ang),sin(ang))*s*radScale;
        occ+=contact(dir,z);
        wSum+=1.;
      }
      return wSum>0.?occ/wSum:0.;
    }

    float airColumn(float distanceM,float vertical){
      float h=vertical*distanceM*air.z;
      return distanceM*(abs(h)<.001?1.-.5*h:(1.-exp(-h))/h);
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
      float shaftSteps=uQualityParams.y;
      if(fxFlags.y>.5 && shaftSteps>.5 && hasShadow>.5 && air.x>.025 && nightFactor<.75){
        vec3 start=(lightMatrix*world[3]).xyz;
        vec3 segment=mat3(lightMatrix)*ray*nearM;
        float jitter=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711,.00584))));
        float invSteps=1./shaftSteps;
        for(int i=0;i<14;i++){
          if(float(i)>=shaftSteps)break;
          float t=(float(i)+jitter)*invSteps;
          vec3 q=start+segment*t;
          vec3 border=abs(q*2.-1.);
          float outside=smoothstep(.72,1.,max(border.x,max(border.y,border.z)));
          float shadow=step(unpackRGBAToDepth(texture2D(occluders,q.xy)),q.z-.0002);
          blocked+=shadow*(1.-outside)*exp(-t*nearDepth)*nearDepth*invSteps;
        }
      }
      float mu=dot(ray,sunDir);
      float g=air.w;
      float phase=(1.-g*g)/pow(1.+g*g-2.*g*mu,1.5);
      vec3 diffuse=mix(ambient,haze,.7)*(.34+.11*air.x);
      vec3 beam=direct*(.12+.084*phase)*(1.-nightFactor);

      vec3 sourceColor=texture2D(source,st).rgb;
      // Subtle binocular ED glass chromatic edge dispersion only when raised against eyes.
      if(uQualityParams.z>.02){
        vec2 cOff=st-.5;
        float edge=dot(cOff,cOff)*uQualityParams.z;
        float ca=edge*0.0042;
        sourceColor.r=texture2D(source,st+cOff*ca).r;
        sourceColor.b=texture2D(source,st-cOff*ca).b;
      }

      // Exclude held diegetic 3D gear & pointer hand (< 0.9 m) from contact AO halos.
      if(fxFlags.x>.5 && uQualityParams.x>.5 && !isSky && distanceM>0.9 && distanceM<30.){
        float occlusion=ambientContact(-eye.z/eye.w);
        sourceColor*=1.-.42*occlusion*(1.-smoothstep(14.,30.,distanceM));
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
        c+=(.026+.022*air.x)*texture2D(bloom,st).rgb;
      }
      // Exposure gain calibrated for AgX mid-grey (preserves crisp daylight & dark starry night).
      c*=exp2(stops(exposure))*1.22;
      c=bafAgxToneMap(c);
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
      uQualityParams: { value: qualityParams },
      nightFactor: nightUniform,
    }
  );

  function rebuildFrameTarget(samples: number, w: number, h: number) {
    frame.depthTexture?.dispose();
    frame.dispose();
    currentSamples = samples;
    frame = new T.WebGLRenderTarget(w, h, {
      type,
      samples: currentSamples,
      depthTexture: new T.DepthTexture(w, h),
    });
    horizontal.material.uniforms.source.value = frame.texture;
    horizontal.material.uniforms.depthMap.value = frame.depthTexture;
    meter.material.uniforms.source.value = frame.texture;
    compose.material.uniforms.source.value = frame.texture;
    compose.material.uniforms.depthMap.value = frame.depthTexture;
  }

  function setQuality(q: GraphicsQuality) {
    fxFlagsForQuality(q, fxFlags);
    qualityParamsForQuality(q, qualityParams);

    const newSpan = shadowSpanForQuality(q);
    if (newSpan[0] !== activeSpan[0] || newSpan[1] !== activeSpan[1]) {
      activeSpan = newSpan;
      Object.assign(shadow.camera, {
        left: -activeSpan[0] / 2,
        right: activeSpan[0] / 2,
        bottom: -activeSpan[1] / 2,
        top: activeSpan[1] / 2,
      });
      shadow.camera.updateProjectionMatrix();
      lastLightDir.set(0, 0, 0);
      renderer.shadowMap.needsUpdate = true;
    }

    const sz = shadowSizeForQuality(q);
    if (shadow.mapSize.width !== sz) {
      shadow.mapSize.set(sz, sz);
      shadow.map?.dispose();
      shadow.map = null;
      lastLightDir.set(0, 0, 0);
      renderer.shadowMap.needsUpdate = true;
    }

    const targetSamples = msaaForQuality(q, supportedSamples);
    if (targetSamples !== currentSamples) {
      rebuildFrameTarget(targetSamples, Math.max(1, frame.width), Math.max(1, frame.height));
    }
  }

  function setBinocularOptics(strength: number) {
    qualityParams.z = T.MathUtils.clamp(strength, 0, 1);
  }

  function render(scene: T.Scene, dt: number) {
    mist.update();
    anchor(camera.position);
    nightUniform.value = rig.isNightFactor;
    renderer.getDrawingBufferSize(resolution);
    const w = Math.max(1, resolution.x);
    const h = Math.max(1, resolution.y);
    if (frame.width !== w || frame.height !== h) {
      frame.setSize(w, h);
      const sw = Math.ceil(w / 4);
      const sh = Math.ceil(h / 4);
      small.setSize(sw, sh);
      blurred.setSize(sw, sh);
    }

    renderer.setRenderTarget(frame);
    renderer.render(scene, camera);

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

  return { anchor, forceAnchor, setQuality, setBinocularOptics, render, dispose };
}
