import { daylight, skyIrradiance } from './daylight';
import {
  buildRealStarfieldGeometry,
  computeLocalSiderealRad,
  computeLunarPosition,
  computeSolarPosition,
  dayOfYear,
  daysSinceJ2000,
} from './ephemeris';
import { weatherSky } from './weatherSky';
import { cloudGLSL } from './clouds';
import * as T from 'three';
import { GraphicsQuality, LiveWeatherSnapshot } from '../types';
import { PacificTimeParts } from '../weather/liveWeather';

// Representative wavelengths in nanometres. Lighting and pigment response
// are evaluated in linear light, with no image or color lookup tables.
function spectrum(response: (nm: number) => number) {
  return new T.Color(response(650), response(550), response(450));
}

function normalize(c: T.Color) {
  const lum = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
  return lum > 1e-6 ? c.multiplyScalar(1 / lum) : c;
}

// Approximate leaf reflectance from chlorophyll and carotenoid absorption.
export function leaf(dryness: number) {
  return spectrum((nm) => {
    const absorption = Math.exp(-(((nm - 665) / 64) ** 2)) + 1.6 * Math.exp(-(((nm - 445) / 72) ** 2));
    const carotenoids = Math.exp(-(((nm - 465) / 77) ** 2));
    return (0.28 + 0.22 * dryness) * Math.exp(-1.75 * (1 - dryness) * absorption - (1 + dryness) * carotenoids);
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

export type PhysicalSkyRig = ReturnType<typeof physicalSky>;

/**
 * Physical wavelength-dependent Rayleigh/Mie sky atmosphere with live GOES-West clouds,
 * real Bay Area astronomical ephemeris (~37.4°N solar/lunar arc, phase-lit Moon, real bright-star
 * catalog rotated by Local Sidereal Time), and live rain streaks.
 */
export function physicalSky(
  elevationM: number,
  trailSeed = 1337,
  latDeg = 37.4085,
  lonDeg = -122.1795
) {
  const direction = new T.Vector3(-0.86, 0.1, 0.51).normalize();
  const lightDirection = new T.Vector3(-0.86, 0.25, 0.51).normalize();
  const moonDir = new T.Vector3(0.86, 0.35, -0.51).normalize();

  const column = new T.Color();
  const rayleighSource = new T.Color();
  const mieSource = new T.Color();
  const sunlight = new T.Color();
  const irradiance = new T.Color();
  const weather = weatherSky(elevationM);
  const sun = new T.DirectionalLight(sunlight, 0);
  const ground = normalize(leaf(0.62));
  const fill = new T.HemisphereLight();
  const scattered = new T.Color();
  const haze = new T.Color();
  const grazing = new T.Color();
  const broadband = new T.Color(1, 1, 1);
  const nightSkyCol = new T.Color(0x070d19);
  const nightSunCol = new T.Color(0x8aa8d9);
  const nightFillCol = new T.Color(0x162238);
  const nightGroundCol = new T.Color(0x0b1018);
  const goldenSunTint = new T.Color(1.0, 0.52, 0.14);
  const goldenHazeTint = new T.Color(1.0, 0.42, 0.12);

  // Solar transmission, local extinction per metre, inverse aerosol scale
  // height and scattering asymmetry, shared with the depth composition pass.
  const air = new T.Vector4(1, 0.000046, 1 / 230, 0.72);
  const nightUniform = { value: 0 };
  const skyGainUniform = { value: 1 };
  let isNightFactor = 0;

  // Radius 56 km encloses the entire 46 km Diablo Range Distant Vista ring cleanly inside camera.far (62 km).
  const sky = new T.Mesh(
    new T.SphereGeometry(56000, 48, 24),
    new T.ShaderMaterial({
      side: T.BackSide,
      depthWrite: false,
      uniforms: {
        column: { value: column },
        rayleighSource: { value: rayleighSource },
        mieSource: { value: mieSource },
        sunDirection: { value: direction },
        sunlight: { value: sunlight },
        air: { value: air },
        scattered: { value: scattered },
        haze: { value: haze },
        nightFactor: nightUniform,
        skyGain: skyGainUniform,
        ...weather.uniforms,
        grazing: { value: grazing },
      },
      vertexShader: `varying vec3 dir;void main(){dir=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
      fragmentShader: `
      varying vec3 dir;
      uniform vec3 sunDirection, sunlight, scattered, haze, grazing;
      uniform vec3 column, rayleighSource, mieSource;
      uniform vec4 air;
      uniform float nightFactor, skyGain;

      ${noiseGLSL}
      ${cloudGLSL}
      void main(){
        vec3 v=normalize(dir);
        float cosine=dot(v,sunDirection);
        float mu=max(0.,cosine);
        float glow=pow(max(1e-4,mu),6.);
        float altitude=max(v.y,0.);
        float horizon=exp(-altitude*5.);
        float molecular=.75*(1.+cosine*cosine);
        // Henyey-Greenstein lobe for the solar aureole.
        float g=air.w;
        float aerosol=(1.-g*g)/pow(max(1e-4,1.+g*g-2.*g*cosine),1.5);
        // Finite curved path at grazing incidence.
        float mass=inversesqrt(.001+.999*altitude*altitude);
        vec3 loss=(1.-exp(-column*mass))/(1.+.15*(mass-1.));
        vec3 rayleighTint=rayleighSource*vec3(0.56,0.80,1.38);
        vec3 sky=3.1*loss*(rayleighTint*molecular+0.42*mieSource*min(aerosol,14.0)*air.x);
        sky=mix(sky,scattered*(.29+.24*horizon),.74*(1.-air.x));
        float goldenGlow=(1.-smoothstep(0.02,0.24,sunDirection.y))*(1.-nightFactor);
        vec3 hColor=mix(haze,grazing,0.18+0.62*glow+0.35*goldenGlow)*mix(0.62,0.88,goldenGlow);
        sky=mix(sky,hColor,horizon*mix(0.32,0.68,1.-air.x));
        // Crisp vertical golden-hour gradient: luminous amber-gold horizon -> warm apricot mid-band -> clear cool twilight steel-blue above ~18 deg.
        float sunAz=pow(clamp(cosine*0.5+0.5,0.,1.),1.85);
        float horizonGold=exp(-altitude*5.2);
        float midApricot=exp(-altitude*2.2);
        float twilightBlend=smoothstep(0.20,0.48,altitude);
        vec3 steelTwilight=vec3(0.18,0.34,0.66);
        vec3 warmMid=mix(vec3(1.12,0.68,0.48),vec3(2.0,0.96,0.42),sunAz)*midApricot;
        vec3 warmHoriz=vec3(3.0,1.38,0.28)*horizonGold*(0.35+0.90*sunAz);
        vec3 goldenSky=mix(warmMid+warmHoriz,steelTwilight,twilightBlend*0.88);
        sky=mix(sky,goldenSky,goldenGlow*mix(0.95,0.80,twilightBlend));
        // Soft physical solar disk with realistic Mie corona/halo (no harsh white pinpoint dot).
        float angle=length(v-sunDirection);
        float aa=max(fwidth(angle)*.8,.0005);
        float daySunVis=smoothstep(-.05,.04,sunDirection.y);
        float limb=1.-0.38*clamp(angle/0.011,0.,1.);
        float disk=1.-smoothstep(.0082-aa,.0082+aa,angle);
        float halo=exp(-angle*26.0)*1.35+exp(-angle*7.5)*0.42;
        sky+=sunlight*air.x*daySunVis*(disk*3.2*limb+halo*mix(1.0,1.45,goldenGlow));
        sky*=skyGain;
        vec3 cloudSky=volume(v,sky,glow*daySunVis);
        vec3 nightCol=mix(vec3(.008,.014,.032),vec3(.024,.036,.064),horizon*.75);
        cloudSky=mix(cloudSky,nightCol+cloudSky*.045,nightFactor);
        gl_FragColor=vec4(cloudSky,1.);
        #include <colorspace_fragment>
      }`,
    })
  );
  // Draw after opaque ground and plants, so hidden sky pixels can fail depth early.
  sky.renderOrder = 100;
  sky.frustumCulled = false;

  // Starfield & phase-lit Moon placed outside 46 km Diablo Range and inside 56 km sky dome.
  const celestialGroup = new T.Group();
  celestialGroup.name = 'CelestialGroup';

  const starTilt = new T.Group();
  starTilt.name = 'StarfieldEquatorialTilt';
  starTilt.rotation.x = T.MathUtils.degToRad(latDeg) - Math.PI / 2;

  const starGeo = buildRealStarfieldGeometry(52000);
  const starMat = new T.PointsMaterial({
    size: 2.6,
    vertexColors: true,
    transparent: true,
    opacity: 0,
    fog: false,
    depthWrite: false,
    sizeAttenuation: false,
  });
  const stars = new T.Points(starGeo, starMat);
  stars.renderOrder = 101;
  stars.frustumCulled = false;
  starTilt.add(stars);
  celestialGroup.add(starTilt);

  const moonOpacityUniform = { value: 0 };
  const moonMat = new T.ShaderMaterial({
    uniforms: {
      uSunDir: { value: direction },
      uOpacity: moonOpacityUniform,
    },
    transparent: true,
    depthWrite: false,
    fog: false,
    vertexShader: `varying vec3 vN; void main(){ vN=normalize(mat3(modelMatrix)*normal); gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
    fragmentShader: `
      uniform vec3 uSunDir;
      uniform float uOpacity;
      varying vec3 vN;
      void main(){
        float ndl=dot(normalize(vN),normalize(uSunDir));
        float lit=smoothstep(-0.08,0.18,ndl);
        vec3 col=mix(vec3(0.05,0.06,0.09),vec3(0.92,0.94,0.98),lit);
        gl_FragColor=vec4(col,uOpacity*(0.22+0.78*lit));
      }`,
  });
  const moon = new T.Mesh(new T.SphereGeometry(720, 20, 20), moonMat);
  moon.renderOrder = 101;
  moon.frustumCulled = false;
  celestialGroup.add(moon);

  let s = (trailSeed ^ 0x45d9f3b) >>> 0;
  const rnd = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };

  // Rain streaks centered around the hiker during live rain/drizzle.
  const rainCount = 900;
  const rainPositions = new Float32Array(rainCount * 6);
  for (let i = 0; i < rainCount; i++) {
    const rx = (rnd() - 0.5) * 70;
    const ry = rnd() * 34;
    const rz = (rnd() - 0.5) * 70;
    rainPositions[i * 6] = rx;
    rainPositions[i * 6 + 1] = ry;
    rainPositions[i * 6 + 2] = rz;
    rainPositions[i * 6 + 3] = rx + 0.12;
    rainPositions[i * 6 + 4] = ry - 0.9;
    rainPositions[i * 6 + 5] = rz;
  }
  const rainGeo = new T.BufferGeometry();
  rainGeo.setAttribute('position', new T.BufferAttribute(rainPositions, 3));
  const rainMat = new T.LineBasicMaterial({
    color: 0xc9dce8,
    transparent: true,
    opacity: 0,
    depthWrite: false,
  });
  const rainLines = new T.LineSegments(rainGeo, rainMat);
  rainLines.frustumCulled = false;
  rainLines.visible = false;

  let lastHeight = -Infinity;
  let lastHumidity = -1;
  let lastBeam = -1;
  let lastG = -1;
  let lastElevDeg = -999;
  let beamPower = 0;
  let skyPower = 0;
  let rainScale = 1;

  function setQuality(q: GraphicsQuality) {
    rainScale = q === 'battery' ? 0.35 : q === 'low' ? 0.6 : 1;
    rainGeo.setDrawRange(0, Math.floor(rainCount * rainScale) * 2);
  }

  function update(
    camera: T.Camera,
    dt = 0.016,
    _elapsedSeconds = 0,
    pacificTime?: PacificTimeParts,
    liveWeather?: LiveWeatherSnapshot
  ) {
    if (liveWeather) {
      weather.syncFallbackWeather(liveWeather);
    }

    // Real Bay Area astronomical solar & lunar ephemeris + LST-rotated Northern Hemisphere stars.
    const now = new Date();
    const doy = dayOfYear(now);
    const j2000 = daysSinceJ2000(now);
    const h = pacificTime?.decimalHours ?? 14.5;
    const solar = computeSolarPosition(latDeg, lonDeg, doy, h);
    const sunElevation = solar.elevationRad;
    direction.copy(solar.dir);

    const dayAmount = T.MathUtils.smoothstep(sunElevation, -0.14, 0.08);
    isNightFactor = 1 - dayAmount;
    nightUniform.value = isNightFactor;

    const daylightVis = T.MathUtils.smoothstep(sunElevation, -0.1, 0.06);
    const elevDeg = Math.max(0.5, T.MathUtils.radToDeg(sunElevation));
    const airMass = 1 / (Math.max(0.0087, Math.sin(T.MathUtils.degToRad(elevDeg))) + 0.50572 * (6.07995 + elevDeg) ** -1.6364);

    // Real lunar position & phase
    const lunar = computeLunarPosition(latDeg, lonDeg, doy, h, j2000);
    moonDir.copy(lunar.dir);
    moon.position.copy(moonDir).multiplyScalar(50000);
    moonOpacityUniform.value =
      T.MathUtils.smoothstep(isNightFactor, 0.2, 0.88) * T.MathUtils.smoothstep(lunar.elevationRad, -0.02, 0.08);

    const cloudFrac = liveWeather ? liveWeather.cloudCoverPct / 100 : weather.optics.cover;
    starMat.opacity = T.MathUtils.smoothstep(isNightFactor, 0.3, 0.92) * (1 - cloudFrac * 0.75);
    stars.rotation.y = -computeLocalSiderealRad(lonDeg, j2000) - Math.PI / 2;

    // Active shadow/shaft light vector (clamped slightly above horizon by day; moon by night).
    lightDirection.copy(isNightFactor > 0.72 ? moonDir : direction);
    lightDirection.y = Math.max(0.11, lightDirection.y);
    lightDirection.normalize();

    const shade = weather.update(camera);
    const { cover, depth: tau, ice, low } = weather.optics;
    const through = Math.exp(-Math.max(0, tau) * airMass);
    const blocked = T.MathUtils.clamp(0.84 * cover * (1 - through) + 0.16 * shade, 0, 1);
    const transmission = 1 - blocked;
    const opaque = (blocked * tau) / (tau + 8);
    const wet = low * (1 - 0.5 * ice);
    const altitudeM = camera.position.y + elevationM;
    const invHeight = 1 / (230 - 110 * wet);

    // Clear Bay Area visibility (~55-65 km) so Diablo Range ridges & Palo Alto show crisp blue aerial depth.
    // Local coastal fog banks are handled separately by marineDepth().
    const extinction = (0.000046 + 0.00015 * blocked + 0.00040 * wet) * Math.exp((100 - altitudeM) * invHeight);
    air.set(transmission, extinction, invHeight, 0.72 + 0.055 * wet - 0.04 * ice);

    const humidity = weather.optics.humidity;
    if (
      Math.abs(altitudeM - lastHeight) > 1 ||
      humidity !== lastHumidity ||
      transmission !== lastBeam ||
      air.w !== lastG ||
      Math.abs(elevDeg - lastElevDeg) > 0.25
    ) {
      lastHeight = altitudeM;
      lastHumidity = humidity;
      lastBeam = transmission;
      lastG = air.w;
      lastElevDeg = elevDeg;
      const channels = ['r', 'g', 'b'] as const;
      channels.forEach((c, i) => {
        const band = daylight(650 - 100 * i, altitudeM, humidity, airMass);
        column[c] = band.depth;
        rayleighSource[c] = band.rayleigh;
        mieSource[c] = band.mie;
        sunlight[c] = band.direct;
        irradiance[c] = skyIrradiance(band, Math.max(0.02, direction.y), air.w, transmission);
      });
      beamPower = 21 * (0.2126 * sunlight.r + 0.7152 * sunlight.g + 0.0722 * sunlight.b);
      skyPower = 15 * (0.2126 * irradiance.r + 0.7152 * irradiance.g + 0.0722 * irradiance.b);
      normalize(sunlight);
      normalize(irradiance);
    }

    // Cloud cover redistributes direct light into broadband diffuse fill.
    scattered.copy(irradiance).lerp(broadband, blocked * (0.63 - 0.12 * ice));
    haze.copy(irradiance).lerp(sunlight, 0.46).lerp(broadband, 0.78 * blocked);
    grazing.copy(sunlight).lerp(haze, 0.84 * blocked);

    // Calibrated sunny California exposure & ~5.5:1 sun-to-fill contrast under AgX Filmic tone mapping.
    const sinE = Math.max(0.105, Math.sin(T.MathUtils.degToRad(elevDeg)));
    const lightExposure = 3.25 / Math.max(2.45, beamPower * sinE + skyPower);
    skyGainUniform.value = T.MathUtils.lerp(0.88, 0.52, T.MathUtils.smoothstep(elevDeg, 5, 42));

    // Blend smoothly into twilight/moonlight so Night + Headlamp feel authentic.
    sun.color.copy(sunlight).lerp(nightSunCol, isNightFactor);
    const goldenWarm = (1 - T.MathUtils.smoothstep(elevDeg, 2.0, 16.0)) * (1 - isNightFactor);
    if (goldenWarm > 0.001) {
      sun.color.lerp(goldenSunTint, goldenWarm * 0.92);
      grazing.lerp(goldenHazeTint, goldenWarm * 0.94);
      haze.lerp(new T.Color(1.0, 0.50, 0.18), goldenWarm * 0.72 * Math.max(0.35, transmission));
    }
    const elevScale = T.MathUtils.lerp(0.66, 1.15, T.MathUtils.smoothstep(elevDeg, 6, 42));
    const goldenSunFloor =
      goldenWarm > 0.05 ? 4.2 * Math.max(0.70, transmission) * daylightVis * Math.min(1, goldenWarm * 1.18) : 0;
    const middaySunFloor = 3.8 * transmission * daylightVis * (1 - goldenWarm);
    const daySun = Math.max(
      goldenSunFloor + middaySunFloor,
      beamPower * lightExposure * elevScale * transmission * daylightVis
    );
    sun.intensity = T.MathUtils.lerp(daySun, 0.28, isNightFactor);

    fill.color.copy(scattered).lerp(haze, 0.10 + 0.36 * blocked);
    if (goldenWarm > 0.001) {
      // Deep cool-indigo twilight sky fill so shadowed slopes & oaks contrast crisply against amber grazing sun.
      fill.color.lerp(new T.Color(0.10, 0.19, 0.52), goldenWarm * 0.72);
    }
    fill.color.lerp(nightFillCol, isNightFactor);
    fill.groundColor
      .copy(fill.color)
      .multiply(ground)
      .lerp(haze, 0.56 * (1 - isNightFactor))
      .multiplyScalar(0.54)
      .lerp(nightGroundCol, isNightFactor);
    const goldenFillScale = T.MathUtils.lerp(1.0, 0.42, goldenWarm);
    const dayFill = Math.max(
      0.12 * daylightVis * goldenFillScale,
      (skyPower * lightExposure * 0.26 + 0.26 * blocked - 0.18 * opaque) *
        Math.max(0.18, daylightVis) *
        goldenFillScale
    );
    fill.intensity = T.MathUtils.lerp(dayFill, 0.22, isNightFactor);

    // Keep haze and sky dome darkened at night so distant hills don't glow pale.
    haze.lerp(nightSkyCol, isNightFactor * 0.94);

    // Follow camera position
    sky.position.copy(camera.position);
    celestialGroup.position.copy(camera.position);

    // Rain particle streaks when Open-Meteo reports drizzle/rain
    const isRaining =
      liveWeather !== undefined &&
      (liveWeather.condition === 'rain' || liveWeather.condition === 'drizzle' || liveWeather.precipMm > 0.1);
    rainLines.visible = isRaining;
    rainMat.opacity = isRaining ? (liveWeather!.condition === 'rain' ? 0.42 : 0.22) : 0;
    if (isRaining && liveWeather) {
      rainLines.position.set(camera.position.x, camera.position.y - 4, camera.position.z);
      const fallSpeed = liveWeather.condition === 'rain' ? 28 : 19;
      const windDrift = liveWeather.windMph * 0.18 * dt;
      for (let i = 0; i < rainCount; i++) {
        let y = rainPositions[i * 6 + 1] - fallSpeed * dt;
        let x = rainPositions[i * 6] + windDrift;
        if (y < 0) y += 34;
        if (x > 35) x -= 70;
        rainPositions[i * 6] = x;
        rainPositions[i * 6 + 1] = y;
        rainPositions[i * 6 + 3] = x + 0.15;
        rainPositions[i * 6 + 4] = y - 0.95;
      }
      (rainGeo.attributes.position as T.BufferAttribute).needsUpdate = true;
    }
  }

  function dispose() {
    weather.dispose();
    sky.geometry.dispose();
    (sky.material as T.Material).dispose();
    starGeo.dispose();
    starMat.dispose();
    moon.geometry.dispose();
    moonMat.dispose();
    rainGeo.dispose();
    rainMat.dispose();
  }

  return {
    cloudUniforms: weather.uniforms,
    sky,
    celestialGroup,
    rainLines,
    direction,
    lightDirection,
    sun,
    fill,
    fog: null,
    air,
    haze,
    weather,
    update,
    setQuality,
    connect: weather.connect,
    dispose,
    get isNightFactor() {
      return isNightFactor;
    },
  };
}

/** Alias preserving compatibility with branch module naming. */
export const goldenHour = physicalSky;
