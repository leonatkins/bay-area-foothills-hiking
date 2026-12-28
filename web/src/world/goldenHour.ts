import { clouds, cloudGLSL } from './clouds';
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
  const cloudCover = clouds[0][6];
  const ambient = scattered.clone().lerp(haze,cloudCover*.8);
  const sun = new T.DirectionalLight(sunlight, 8.5*Math.exp(-.024*airMass));
  const fill = new T.HemisphereLight(ambient, haze.clone().lerp(normalize(leaf(.62).multiply(ambient)),.13), 1.62);
  const fog = new T.FogExp2(haze.clone().multiplyScalar(.68), .00135);
  const sky = new T.Mesh(new T.SphereGeometry(16000,48,24),new T.ShaderMaterial({
    side:T.BackSide, depthWrite:false,
    uniforms:{
      sunDirection:{value:direction}, sunlight:{value:sunlight},
      scattered:{value:scattered}, haze:{value:haze}, layer:{value:new T.Vector4()}, form:{value:new T.Vector3()}, grazing:{value:grazing}
    },
    vertexShader:`varying vec3 dir;void main(){dir=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader: `
      varying vec3 dir;
      uniform vec3 sunDirection, sunlight, scattered, haze, grazing;

      ${noiseGLSL}
      ${cloudGLSL}
      void main(){
        vec3 v=normalize(dir);
        float mu=max(0.,dot(v,sunDirection));
        float glow=pow(mu,6.);
        float altitude=max(v.y,0.);
        float trans=exp(-altitude*5.);
        vec3 sky=mix(scattered*.31,mix(haze,grazing,.25+.41*glow)*.69,trans);
        sky+=sunlight*(.27*glow+1.35*pow(mu,95.));
        sky+=sunlight*smoothstep(.99993,.99997,mu)*3.;
        gl_FragColor=vec4(volume(v,sky,glow),1.);
        #include <colorspace_fragment>
      }`
  }));
  // Draw after opaque ground and plants, so hidden sky pixels can fail depth early.
  sky.renderOrder=100;
  function setCloud(index:number) {
    const [,family,base,thickness,scale,stretch,cover,extinction]=clouds[index];
    sky.material.uniforms.layer.value.set(base,thickness,scale,stretch);
    sky.material.uniforms.form.value.set(family,cover,extinction);
    const shade=cover*(1-Math.exp(-extinction*.52));
    sun.intensity=8.5*Math.exp(-.024*airMass)*(1-.86*shade*shade);
    fill.color.copy(scattered).lerp(haze,.26+.56*shade);
    fill.intensity=1.76-.54*shade;
    fog.density=.00118+shade*shade*.0014;
  }
  setCloud(0);
  return {sky,direction,sun,fill,fog,setCloud};
}
