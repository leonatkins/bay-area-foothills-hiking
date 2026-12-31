import { daylight, skyIrradiance } from './daylight';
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

function cloudStepsForQuality(q: GraphicsQuality): number {
  switch (q) {
    case 'battery':
      return 4;
    case 'low':
      return 6;
    case 'medium':
      return 8;
    case 'high':
      return 10;
    case 'ultra':
      return 12;
    case 'photorealistic':
      return 14;
  }
}

/** Real synodic lunar phase fraction (0 = new, 0.5 = full, 1.0 = new) from current UTC date. */
function currentLunarPhase(): number {
  const knownNewMoonMs = Date.UTC(2000, 0, 6, 18, 14, 0);
  const synodicMs = 29.530588853 * 86400 * 1000;
  const elapsed = Date.now() - knownNewMoonMs;
  return (((elapsed % synodicMs) + synodicMs) % synodicMs) / synodicMs;
}

/**
 * Physical wavelength-dependent Rayleigh/Mie sky atmosphere with live GOES-West clouds,
 * real day-of-year ~37.4°N Bay Area solar arc, Milky Way night band, twinkling B-V starfield,
 * real synodic-phase Moon disc, and live rain streaks.
 */
export function physicalSky(elevationM: number, trailSeed = 1337) {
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
  const nightSunCol = new T.Color(0x9ab6e6);
  const nightFillCol = new T.Color(0x284066);
  const nightGroundCol = new T.Color(0x152030);
  const goldenAmber = new T.Color(0xffbe73);
  const goldenHorizon = new T.Color(0xffa968);
  const goldenCloud = new T.Color(0xffd09b);

  const air = new T.Vector4(1, 0.000105, 1 / 230, 0.72);
  const nightUniform = { value: 0 };
  const skyGainUniform = { value: 1 };
  const cloudStepsUniform = { value: 10 };
  const timeUniform = { value: 0 };
  let isNightFactor = 0;

  // Radius 26 km encloses the entire 40 km Bay Area Distant Vista cleanly inside camera.far (28 km).
  const sky = new T.Mesh(
    new T.SphereGeometry(26000, 48, 24),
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
        uCloudSteps: cloudStepsUniform,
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
        float glow=pow(mu,6.);
        float altitude=max(v.y,0.);
        float horizon=exp(-altitude*5.);
        float molecular=.75*(1.+cosine*cosine);
        float g=air.w;
        float aerosol=(1.-g*g)/pow(1.+g*g-2.*g*cosine,1.5);
        float mass=inversesqrt(.001+.999*altitude*altitude);
        vec3 loss=(1.-exp(-column*mass))/(1.+.15*(mass-1.));
        vec3 sky=3.1*loss*(rayleighSource*molecular+mieSource*aerosol*air.x);
        sky=mix(sky,scattered*(.29+.24*horizon),.74*(1.-air.x));
        sky=mix(sky,mix(haze,grazing,.15+.55*glow)*.69,horizon*.87);
        // Solar disc (~0.53 deg) with single-pixel edge feather
        float angle=length(v-sunDirection);
        float aa=max(fwidth(angle)*.5,.0001);
        float daySunVis=smoothstep(-.05,.04,sunDirection.y);
        sky+=sunlight*air.x*daySunVis*(1.-smoothstep(.00465-aa,.00465+aa,angle))*4.;
        sky*=skyGain;
        vec3 nightSkyBase=mix(vec3(.006,.010,.024),vec3(.020,.032,.058),horizon*.75);
        // Tilted Northern Hemisphere Milky Way arching diagonally across clear night skies
        vec3 galNormal=normalize(vec3(-.72,.52,-.46));
        float galPlane=exp(-pow(dot(v,galNormal)*4.1,2.))*smoothstep(.05,.32,v.y);
        float mwCloud=layers(v.xz*3.8+vec2(v.y*2.6,1.2));
        float mwDust=smoothstep(.38,.70,layers(v.xy*6.8-vec2(2.3,v.z*3.1)));
        float mwVis=smoothstep(.62,.94,nightFactor);
        vec3 milkyWay=vec3(.032,.046,.082)*galPlane*(.52+1.05*mwCloud)*(1.-.62*mwDust)*mix(.28,1.,air.x)*mwVis;
        nightSkyBase+=milkyWay;
        // Blend to night sky BEFORE raymarching clouds so night decks stay cool dark slate
        // (zero sunset salmon-pink bleed) and naturally occlude the Milky Way behind them.
        float cloudDayLight=smoothstep(-.10,.08,sunDirection.y)*(1.-smoothstep(.45,.85,nightFactor));
        vec3 baseSky=mix(sky,nightSkyBase,nightFactor);
        vec3 cloudSky=volume(v,baseSky,glow*daySunVis*cloudDayLight,cloudDayLight);
        gl_FragColor=vec4(cloudSky,1.);
        #include <colorspace_fragment>
      }`,
    })
  );
  sky.renderOrder = 100;
  sky.frustumCulled = false;

  // Starfield (B-V spectral temperatures, magnitude sizes, scintillation, horizon extinction) & phased Moon
  const celestialGroup = new T.Group();
  celestialGroup.name = 'CelestialGroup';

  const starCount = 1650;
  const starPos = new Float32Array(starCount * 3);
  const starColors = new Float32Array(starCount * 3);
  const starMeta = new Float32Array(starCount * 2); // (size, twinklePhase)
  let s = (trailSeed ^ 0x45d9f3b) >>> 0;
  const rnd = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
  for (let i = 0; i < starCount; i++) {
    const u = rnd();
    const v = rnd();
    const theta = u * Math.PI * 2;
    const phi = Math.acos(0.06 + v * 0.94);
    const r = 24000;
    starPos[i * 3] = r * Math.sin(phi) * Math.cos(theta);
    starPos[i * 3 + 1] = r * Math.cos(phi);
    starPos[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);

    // Realistic stellar magnitude distribution (mostly dim pinpoint stars, few bright 1st-mag beacons)
    const mag = Math.pow(rnd(), 3.6);
    const size = 1.15 + mag * 3.1;
    starMeta[i * 2] = size;
    starMeta[i * 2 + 1] = rnd() * 62.8;

    // Realistic B-V spectral color (O/B blue-white -> A/F white -> G/K amber)
    const temp = rnd();
    const bright = 0.55 + mag * 0.55;
    if (temp < 0.22) {
      starColors[i * 3] = 0.78 * bright;
      starColors[i * 3 + 1] = 0.88 * bright;
      starColors[i * 3 + 2] = 1.0 * bright;
    } else if (temp > 0.78) {
      starColors[i * 3] = 1.0 * bright;
      starColors[i * 3 + 1] = 0.86 * bright;
      starColors[i * 3 + 2] = 0.68 * bright;
    } else {
      starColors[i * 3] = 0.97 * bright;
      starColors[i * 3 + 1] = 0.96 * bright;
      starColors[i * 3 + 2] = 0.93 * bright;
    }
  }
  const starGeo = new T.BufferGeometry();
  starGeo.setAttribute('position', new T.BufferAttribute(starPos, 3));
  starGeo.setAttribute('color', new T.BufferAttribute(starColors, 3));
  starGeo.setAttribute('aMeta', new T.BufferAttribute(starMeta, 2));
  const starOpacityUniform = { value: 0 };
  const starMat = new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: T.AdditiveBlending,
    uniforms: {
      uOpacity: starOpacityUniform,
      uTime: timeUniform,
    },
    vertexShader: `
      attribute vec3 color;
      attribute vec2 aMeta;
      uniform float uTime;
      varying vec3 vColor;
      varying float vAltFade;
      void main(){
        float twinkle=0.78+0.22*sin(uTime*(1.4+fract(aMeta.y)*1.8)+aMeta.y);
        vColor=color*twinkle;
        vAltFade=smoothstep(0.05,0.28,normalize(position).y);
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
        gl_PointSize=aMeta.x;
      }`,
    fragmentShader: `
      uniform float uOpacity;
      varying vec3 vColor;
      varying float vAltFade;
      void main(){
        vec2 d=gl_PointCoord-.5;
        float r2=dot(d,d);
        if(r2>.25)discard;
        float glow=exp(-r2*18.0);
        gl_FragColor=vec4(vColor*glow,uOpacity*vAltFade*glow);
      }`,
  });
  const stars = new T.Points(starGeo, starMat);
  stars.renderOrder = 101;
  stars.frustumCulled = false;
  celestialGroup.add(stars);

  // Real synodic-phase Moon disc with subtle lunar maria shading & sunlit limb terminator
  const moonPhase = currentLunarPhase();
  const moonOpacityUniform = { value: 0 };
  const moonMat = new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uOpacity: moonOpacityUniform,
      uPhase: { value: moonPhase },
      uSunDir: { value: direction },
    },
    vertexShader: `
      varying vec3 vNormalLocal;
      varying vec3 vViewPos;
      void main(){
        vNormalLocal=normalize(position);
        vec4 mv=modelViewMatrix*vec4(position,1.);
        vViewPos=-mv.xyz;
        gl_Position=projectionMatrix*mv;
      }`,
    fragmentShader: `
      uniform float uOpacity;
      uniform float uPhase;
      varying vec3 vNormalLocal;
      varying vec3 vViewPos;
      ${noiseGLSL}
      void main(){
        vec3 n=normalize(vNormalLocal);
        // Orient phase terminator across lunar face from real synodic angle
        float ang=uPhase*6.283185;
        vec3 lightLocal=normalize(vec3(sin(ang),0.12,-cos(ang)));
        float lit=smoothstep(-0.08,0.14,dot(n,lightLocal));
        float maria=layers(n.xy*4.2+vec2(1.7,-0.9));
        vec3 albedo=mix(vec3(0.62,0.65,0.7),vec3(0.92,0.94,0.98),smoothstep(0.32,0.72,maria));
        vec3 earthshine=vec3(0.06,0.08,0.13);
        vec3 col=mix(earthshine,albedo,lit);
        gl_FragColor=vec4(col,uOpacity*(0.28+0.72*lit));
      }`,
  });
  const moon = new T.Mesh(new T.SphereGeometry(360, 24, 24), moonMat);
  moon.renderOrder = 101;
  moon.frustumCulled = false;
  celestialGroup.add(moon);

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

  // Approximate day-of-year solar declination for ~37.4°N Bay Area seasonal arc height
  const nowDate = new Date();
  const startOfYear = new Date(nowDate.getFullYear(), 0, 0);
  const dayOfYear = Math.floor((nowDate.getTime() - startOfYear.getTime()) / 86400000);
  const declinationRad = T.MathUtils.degToRad(23.44 * Math.sin(((2 * Math.PI) / 365) * (dayOfYear - 81)));
  const latRad = T.MathUtils.degToRad(37.41);

  let lastHeight = -Infinity;
  let lastHumidity = -1;
  let lastBeam = -1;
  let lastG = -1;
  let lastElevDeg = -999;
  let beamPower = 0;
  let skyPower = 0;
  let rainScale = 1;

  function setQuality(q: GraphicsQuality) {
    cloudStepsUniform.value = cloudStepsForQuality(q);
    rainScale = q === 'battery' ? 0.35 : q === 'low' ? 0.6 : 1;
    rainGeo.setDrawRange(0, Math.floor(rainCount * rainScale) * 2);
  }

  function update(
    camera: T.Camera,
    dt = 0.016,
    elapsedSeconds = 0,
    pacificTime?: PacificTimeParts,
    liveWeather?: LiveWeatherSnapshot
  ) {
    if (liveWeather) {
      weather.syncFallbackWeather(liveWeather);
    }
    timeUniform.value = elapsedSeconds;

    // Physically grounded solar elevation from hour angle + seasonal declination at ~37.4°N
    const h = pacificTime?.decimalHours ?? 17.25;
    const hourAngle = ((h - 12.2) / 12.0) * Math.PI;
    const sinElev =
      Math.sin(latRad) * Math.sin(declinationRad) +
      Math.cos(latRad) * Math.cos(declinationRad) * Math.cos(hourAngle);
    // Keep midday golden-bright and sunset nicely calibrated around 17:15 PT across seasons
    const seasonalElev = Math.asin(T.MathUtils.clamp(sinElev, -1, 1));
    const fallbackArc = Math.sin(((h - 6.5) / 12.0) * Math.PI) * 0.92;
    const sunElevation = T.MathUtils.lerp(fallbackArc, seasonalElev, 0.45);
    const sunAzimuth = Math.PI * 0.55 + ((h - 6.5) / 12.0) * Math.PI * 0.95;

    const cosElev = Math.cos(sunElevation);
    direction
      .set(cosElev * Math.sin(sunAzimuth), Math.sin(sunElevation), cosElev * Math.cos(sunAzimuth))
      .normalize();

    const dayAmount = T.MathUtils.smoothstep(sunElevation, -0.14, 0.22);
    isNightFactor = 1 - dayAmount;
    nightUniform.value = isNightFactor;

    const daylightVis = T.MathUtils.smoothstep(sunElevation, -0.1, 0.08);
    const elevDeg = Math.max(0.5, T.MathUtils.radToDeg(sunElevation));
    const airMass =
      1 /
      (Math.max(0.0087, Math.sin(T.MathUtils.degToRad(elevDeg))) +
        0.50572 * (6.07995 + elevDeg) ** -1.6364);

    // Moon opposite the sun
    moonDir.copy(direction).negate();
    moonDir.y = Math.max(0.22, moonDir.y);
    moonDir.normalize();
    moon.position.copy(moonDir).multiplyScalar(23000);
    moon.lookAt(camera.position);
    const cloudFrac = liveWeather ? liveWeather.cloudCoverPct / 100 : weather.optics.cover;
    moonOpacityUniform.value =
      T.MathUtils.smoothstep(isNightFactor, 0.35, 0.95) * (1 - cloudFrac * 0.55);

    starOpacityUniform.value =
      T.MathUtils.smoothstep(isNightFactor, 0.28, 0.92) * (1 - cloudFrac * 0.78);
    stars.rotation.y = elapsedSeconds * 0.0008;

    lightDirection.copy(isNightFactor > 0.72 ? moonDir : direction);
    lightDirection.y = Math.max(0.14, lightDirection.y);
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

    const extinction =
      (0.000105 + 0.00014 * blocked + 0.00038 * wet) * Math.exp((100 - altitudeM) * invHeight);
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

    const goldenWarmth =
      (1 - T.MathUtils.smoothstep(elevDeg, 12, 26)) *
      T.MathUtils.smoothstep(sunElevation, -0.06, 0.06) *
      (1 - isNightFactor);

    scattered.copy(irradiance).lerp(broadband, blocked * (0.63 - 0.12 * ice));
    haze
      .copy(irradiance)
      .lerp(sunlight, 0.46 + 0.24 * goldenWarmth)
      .lerp(broadband, 0.78 * blocked * (1 - 0.48 * goldenWarmth));
    grazing.copy(sunlight).lerp(haze, 0.84 * blocked * (1 - 0.45 * goldenWarmth));
    if (goldenWarmth > 0.001) {
      scattered.lerp(goldenCloud, goldenWarmth * 0.24);
      haze.lerp(goldenHorizon, goldenWarmth * 0.36);
      grazing.lerp(goldenAmber, goldenWarmth * 0.42);
    }

    const sinE = Math.max(0.105, Math.sin(T.MathUtils.degToRad(elevDeg)));
    const lightExposure = 2.65 / Math.max(2.45, beamPower * sinE + skyPower);
    skyGainUniform.value = T.MathUtils.lerp(1.0, 0.65, T.MathUtils.smoothstep(elevDeg, 8, 48));

    sun.color.copy(sunlight).lerp(goldenAmber, goldenWarmth * 0.42).lerp(nightSunCol, isNightFactor);
    sun.intensity = T.MathUtils.lerp(
      beamPower * lightExposure * transmission * daylightVis,
      0.28,
      isNightFactor
    );

    fill.color.copy(scattered).lerp(haze, 0.12 + 0.38 * blocked).lerp(nightFillCol, isNightFactor);
    fill.groundColor
      .copy(fill.color)
      .multiply(ground)
      .lerp(haze, 0.78 * (1 - isNightFactor))
      .multiplyScalar(0.72)
      .lerp(nightGroundCol, isNightFactor);
    const dayFill = Math.max(
      0.68 * daylightVis,
      (skyPower * lightExposure + 0.42 * blocked - 0.35 * opaque) * Math.max(0.18, daylightVis)
    );
    fill.intensity = T.MathUtils.lerp(dayFill, 0.52, isNightFactor);

    haze.lerp(nightSkyCol, isNightFactor * 0.94);

    sky.position.copy(camera.position);
    celestialGroup.position.copy(camera.position);

    const isRaining =
      liveWeather !== undefined &&
      (liveWeather.condition === 'rain' ||
        liveWeather.condition === 'drizzle' ||
        liveWeather.precipMm > 0.1);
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
