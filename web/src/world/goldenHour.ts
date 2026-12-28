import * as T from 'three';

// Representative wavelengths in nanometres. Lighting and pigment response
// are evaluated in linear light, with no image or color lookup tables.
function spectrum(response: (nm: number) => number) {
  return new T.Color(response(650), response(550), response(450));
}

function normalize(c: T.Color) {
  return c.multiplyScalar(1 / (.2126*c.r + .7152*c.g + .0722*c.b));
}

// Approximate leaf reflectance from chlorophyll and carotenoid absorption.
export function leaf(dryness: number) {
  return spectrum(nm => {
    const absorption = Math.exp(-(((nm-665)/64)**2)) + 1.6*Math.exp(-(((nm-445)/72)**2));
    const carotenoids = Math.exp(-(((nm-465)/77)**2));
    return (.28 + .22*dryness) * Math.exp(-1.75*(1-dryness)*absorption - (1+dryness)*carotenoids);
  });
}

export const noiseGLSL = `
  float hash21(vec2 p) {
    vec3 a=fract(p.xyx*vec3(.1031,.1030,.0973));
    a+=dot(a,a.yzx+33.33);
    return fract((a.x+a.y)*a.z);
  }
  float grain(vec2 p) {
    vec2 i=floor(p), f=fract(p);
    f=f*f*(3.-2.*f);
    return mix(mix(hash21(i),hash21(i+vec2(1,0)),f.x),
      mix(hash21(i+vec2(0,1)),hash21(i+1.),f.x),f.y);
  }
  float layers(vec2 p) {
    float sum=0., a=.51;
    for(int i=0;i<6;i++){
      sum+=a*grain(p);
      p=mat2(1.64,1.23,-1.23,1.64)*p+7.15;
      a*=.5;
    }
    return sum;
  }
`;

export function goldenHour() {
  const elevation = T.MathUtils.degToRad(6);
  const direction = new T.Vector3(-.86, 0, .51).normalize();
  direction.y = Math.tan(elevation);
  direction.normalize();
  const airMass = 1 / Math.max(.04,direction.y);
  const depth = (nm: number) => .085*(550/nm)**4;
  const sunlight = normalize(spectrum(nm => Math.exp(-depth(nm)*airMass)));
  const scattered = normalize(spectrum(nm => 1-Math.exp(-depth(nm)*2.6)));
  const grazing = normalize(spectrum(nm => Math.exp(-depth(nm)*airMass*2.6)));
  const haze = scattered.clone().lerp(grazing,.58);
  const cloudCover = .51;
  const ambient = scattered.clone().lerp(haze,cloudCover*.8);
  const sun = new T.DirectionalLight(sunlight, 8.5*Math.exp(-.024*airMass));
  const fill = new T.HemisphereLight(ambient, haze.clone().lerp(normalize(leaf(.62).multiply(ambient)),.13), 1.62);
  const fog = new T.FogExp2(haze.clone().multiplyScalar(.68), .00135);
  const sky = new T.Mesh(new T.SphereGeometry(16000,48,24),new T.ShaderMaterial({
    side:T.BackSide, depthWrite:false,
    uniforms:{
      sunDirection:{value:direction}, sunlight:{value:sunlight},
      scattered:{value:scattered}, haze:{value:haze}, cover:{value:cloudCover}, grazing:{value:grazing}
    },
    vertexShader:`varying vec3 dir;void main(){dir=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader: `
      varying vec3 dir;
      uniform vec3 sunDirection, sunlight, scattered, haze, grazing;
      uniform float cover;
      ${noiseGLSL}
      void main(){
        vec3 v=normalize(dir);
        float mu=max(0.,dot(v,sunDirection));
        float glow=pow(mu,6.);
        float altitude=max(v.y,0.);
        float trans=exp(-altitude*5.);
        vec3 sky=mix(scattered*.31,mix(haze,grazing,.25+.41*glow)*.69,trans);
        sky+=sunlight*(.27*glow+1.35*pow(mu,95.));
        vec2 p=v.xz*vec2(2.3,3.1)/(.24+altitude);
        p+=.09*grain(p*3.7);
        float cloud=.84*layers(p)+.16*layers(p*6.3);
        float thickness=smoothstep(1.-cover-.09,1.-cover+.17,cloud);
        float lit=layers(p+.09*sunDirection.xz);
        float rim=clamp((cloud-lit)*5.+.35,0.,1.);
        vec3 shade=mix(scattered,haze,.6)*(.19+.27*(1.-thickness));
        vec3 vapor=shade+mix(sunlight,grazing,.35+.4*glow)*(.44+.8*glow)*rim;
        sky=mix(sky,vapor,thickness*smoothstep(.01,.13,altitude));
        sky+=sunlight*smoothstep(.99993,.99997,mu)*3.;
        gl_FragColor=vec4(sky,1.);
        #include <colorspace_fragment>
      }`
  }));
  return {sky,direction,sun,fill,fog};
}

// Soil and vegetation vary in world coordinates, so nothing swims as the
// camera moves. Shadows and highlights follow the same analytical sky.
export function surface(trail: boolean) {
  const mat = new T.MeshLambertMaterial({side:T.DoubleSide});
  mat.customProgramCacheKey = () => trail ? 'trail' : 'meadow';
  mat.onBeforeCompile = shader => {
    shader.uniforms.fresh = {value:leaf(0)};
    shader.uniforms.dry = {value:leaf(1)};
    shader.vertexShader='varying vec3 site;\n'+shader.vertexShader.replace('#include <begin_vertex>',`
      #include <begin_vertex>
      site=vec3(position.xz,uv.x);
    `);
    shader.fragmentShader=noiseGLSL+'\nvarying vec3 site; uniform vec3 fresh, dry;\n'+shader.fragmentShader.replace('#include <map_fragment>', trail ? `
      float grit=grain(site.xy*105.);
      float edge=smoothstep(.34,.51,abs(site.z-.5)+.12*(grain(site.xy*5.)-.5));
      float wear=grain(site.xy*.7)*.05+grit*.047;
      diffuseColor.rgb=mix(vec3(.085+wear),dry*(.38+wear),edge);
    ` : `
      float drift=layers(site.xy*vec2(.105,.18));
      float tuft=grain(site.xy*3.8);
      float blade=grain(site.xy*27.);
      float maturity=smoothstep(.32,.88,drift+.24*(tuft-.5)+.23*(blade-.5));
      diffuseColor.rgb=mix(fresh,dry,maturity)*(.47+.45*tuft+.48*blade);
    `);
    if (!trail) shader.fragmentShader=shader.fragmentShader.replace('#include <normal_fragment_begin>',`
      #include <normal_fragment_begin>
      normal=normalize(normal+mat3(viewMatrix)*vec3(tuft-.5,0.,blade-.5)*.36);
    `);
  };
  return mat;
}
