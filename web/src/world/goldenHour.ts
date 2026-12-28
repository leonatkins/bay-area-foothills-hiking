import { daylight, skyIrradiance } from './daylight';
import { weatherSky } from "./weatherSky";
import { cloudGLSL } from './clouds';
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

export function goldenHour(elevationM:number) {
  const elevation = T.MathUtils.degToRad(6);
  const direction = new T.Vector3(-.86, 0, .51).normalize();
  direction.y = Math.tan(elevation);
  direction.normalize();
  // Kasten–Young relative air mass at the fixed solar elevation.
  const airMass=1/(direction.y+.50572*(6.07995+T.MathUtils.radToDeg(elevation))**-1.6364);
  const column=new T.Color(), rayleighSource=new T.Color(), mieSource=new T.Color();
  const sunlight=new T.Color(), irradiance=new T.Color();
  const weather=weatherSky(elevationM);
  const sun=new T.DirectionalLight(sunlight,0);
  const ground=normalize(leaf(.62));
  const fill=new T.HemisphereLight();
  const scattered=new T.Color(), haze=new T.Color(), grazing=new T.Color();
  const broadband=new T.Color();
  // Solar transmission, local extinction per metre, inverse aerosol scale
  // height and scattering asymmetry, shared with the depth composition pass.
  const air=new T.Vector4();
  const sky = new T.Mesh(new T.SphereGeometry(16000,48,24),new T.ShaderMaterial({
    side:T.BackSide, depthWrite:false,
    uniforms:{
      column:{value:column}, rayleighSource:{value:rayleighSource}, mieSource:{value:mieSource},
      sunDirection:{value:direction}, sunlight:{value:sunlight}, air:{value:air},
      scattered:{value:scattered}, haze:{value:haze}, ...weather.uniforms, grazing:{value:grazing}
    },
    vertexShader:`varying vec3 dir;void main(){dir=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader: `
      varying vec3 dir;
      uniform vec3 sunDirection, sunlight, scattered, haze, grazing;
      uniform vec3 column, rayleighSource, mieSource;
      uniform vec4 air;

      ${noiseGLSL}
      ${cloudGLSL}
      void main(){
        vec3 v=normalize(dir);
        float cosine=dot(v,sunDirection);
        float mu=max(0.,cosine);
        float glow=pow(mu,6.);
        float altitude=max(v.y,0.);
        float horizon=exp(-altitude*5.);
        float molecular=.75*(1.+cosine*cosine);
        // Henyey–Greenstein lobe for the solar aureole.
        float g=air.w;
        float aerosol=(1.-g*g)/pow(1.+g*g-2.*g*cosine,1.5);
        // Finite curved path at grazing incidence. Integrate the
        // wavelength-dependent source along the line of sight.
        float mass=inversesqrt(.001+.999*altitude*altitude);
        vec3 loss=(1.-exp(-column*mass))/(1.+.15*(mass-1.));
        vec3 sky=3.1*loss*(rayleighSource*molecular+mieSource*aerosol*air.x);
        sky=mix(sky,scattered*(.29+.24*horizon),.74*(1.-air.x));
        sky=mix(sky,mix(haze,grazing,.15+.55*glow)*.69,horizon*.87);
        // The sun subtends about 0.53 degrees. Soften its edge by a pixel.
        float angle=length(v-sunDirection);
        float aa=max(fwidth(angle)*.5,.0001);
        sky+=sunlight*air.x*(1.-smoothstep(.00465-aa,.00465+aa,angle))*4.;
        gl_FragColor=vec4(volume(v,sky,glow),1.);
        #include <colorspace_fragment>
      }`
  }));
  // Draw after opaque ground and plants, so hidden sky pixels can fail depth early.
  sky.renderOrder=100;
  let lastHeight=-Infinity,lastHumidity=-1,lastBeam=-1,lastG=-1;
  let beamPower=0,skyPower=0;
  function update(camera:T.Camera){
    const shade=weather.update(camera);
    const {cover,depth:tau,ice,low}=weather.optics;
    // Estimate direct beam loss from the covered fraction. The uncovered
    // fraction still receives sunlight even with optically thick patches.
    const through=Math.exp(-Math.max(0,tau)*airMass);
    const blocked=T.MathUtils.clamp(.84*cover*(1-through)+.16*shade,0,1);
    const transmission=1-blocked;
    const opaque=blocked*tau/(tau+8);
    const wet=low*(1-.5*ice);
    const altitudeM=camera.position.y+elevationM;
    const invHeight=1/(230-110*wet);
    const extinction=(.00082+.00042*blocked+.0018*wet)*Math.exp((100-altitudeM)*invHeight);
    air.set(transmission,extinction,invHeight,.72+.055*wet-.04*ice);

    // Reintegrate only when the atmospheric column changes, independent
    // of gaze. This also keeps exposure changes out of the light model.
    const humidity=weather.optics.humidity;
    if(Math.abs(altitudeM-lastHeight)>1 || humidity!==lastHumidity ||
       transmission!==lastBeam || air.w!==lastG){
      lastHeight=altitudeM;lastHumidity=humidity;lastBeam=transmission;lastG=air.w;
      const channels=['r','g','b'] as const;
      channels.forEach((c,i)=>{
        const band=daylight(650-100*i,altitudeM,humidity,airMass);
        column[c]=band.depth;
        rayleighSource[c]=band.rayleigh;
        mieSource[c]=band.mie;
        sunlight[c]=band.direct;
        irradiance[c]=skyIrradiance(band,direction.y,air.w,transmission);
      });
      // Calibrate the two incident fluxes independently in scene units.
      beamPower=21*(.2126*sunlight.r+.7152*sunlight.g+.0722*sunlight.b);
      skyPower=15*(.2126*irradiance.r+.7152*irradiance.g+.0722*irradiance.b);
      normalize(sunlight);
      normalize(irradiance);
      sun.color.copy(sunlight);
    }
    // Cloud cover redistributes direct light into broadband diffuse fill.
    scattered.copy(irradiance).lerp(broadband,blocked*(.63-.12*ice));
    haze.copy(irradiance).lerp(sunlight,.46).lerp(broadband,.78*blocked);
    grazing.copy(sunlight).lerp(haze,.84*blocked);
    sun.intensity=beamPower*transmission;
    fill.color.copy(scattered).lerp(haze,.12+.38*blocked);
    fill.groundColor.copy(fill.color).multiply(ground).lerp(haze,.78).multiplyScalar(.72);
    fill.intensity=skyPower+.58*blocked-.68*opaque;
  }
  // Apply distance and height extinction once, using the scene depth buffer.
  return {cloudUniforms:weather.uniforms,sky,direction,sun,fill,fog:null,air,haze,update,connect:weather.connect};
}
