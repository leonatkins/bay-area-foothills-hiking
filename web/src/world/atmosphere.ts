import * as THREE from 'three';
import { attachCloudLayer } from './cloudLayer';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import { GraphicsQuality, LiveWeatherSnapshot, TrailDefinition } from '../types';
import { PacificTimeParts } from '../weather/liveWeather';

/**
 * Physical atmospheric scattering sky (Three.js Sky), real solar/lunar arc from Pacific Time
 * at Bay Area latitude (~37.4°N), starry night dome, PMREM environment reflections,
 * coastal fog wisps, and live rain particles driven by real-time Open-Meteo weather.
 */
export class AtmosphereSystem {
  public readonly group = new THREE.Group();
  public readonly sunLight: THREE.DirectionalLight;
  public readonly hemiLight: THREE.HemisphereLight;
  public readonly fog: THREE.FogExp2;

  private readonly scene: THREE.Scene;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly trail: TrailDefinition;
  private readonly sky: Sky;
  private readonly pmremGenerator: THREE.PMREMGenerator;
  private envRT: THREE.WebGLRenderTarget | null = null;
  private lastEnvUpdateHours = -99;

  private readonly stars: THREE.Points;
  private readonly starMat: THREE.PointsMaterial;
  private readonly moon: THREE.Mesh;
  private readonly cloudLayer?: ReturnType<typeof attachCloudLayer>;
  private readonly clouds?: THREE.Group;
  private readonly cloudMat?: THREE.MeshStandardMaterial;
  private readonly fogWisps: THREE.Group;
  private readonly fogWispMat: THREE.MeshBasicMaterial;
  private readonly rainLines: THREE.LineSegments;
  private readonly rainMat: THREE.LineBasicMaterial;
  private readonly rainPositions: Float32Array;
  private readonly rainCount = 900;

  private readonly sunDir = new THREE.Vector3(0, 1, 0);
  public isNightFactor = 0; // 0 = full day, 1 = full night

  constructor(
    scene: THREE.Scene,
    renderer: THREE.WebGLRenderer,
    trail: TrailDefinition,
    quality: GraphicsQuality
  ) {
    this.scene = scene;
    this.renderer = renderer;
    this.trail = trail;
    this.group.name = 'AtmosphereGroup';

    // Physical Sky dome (expanded to 26km so 40km Distant Vista mountains sit cleanly inside!)
    this.sky = new Sky();
    this.sky.scale.setScalar(26000);
    this.group.add(this.sky);

    this.pmremGenerator = new THREE.PMREMGenerator(renderer);
    this.pmremGenerator.compileEquirectangularShader();

    this.fog = new THREE.FogExp2(trail.biome.fogColor, trail.id === 'dish-trail' ? 0.00018 : trail.biome.fogDensity);
    scene.fog = this.fog;

    // Hemisphere + Sunlight
    this.hemiLight = new THREE.HemisphereLight(0x9bc4ec, 0x736345, 0.85);
    this.group.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(0xfff4d8, 2.2);
    this.sunLight.castShadow = true;
    const shadowSize = AtmosphereSystem.shadowSizeForQuality(quality);
    this.sunLight.shadow.mapSize.set(shadowSize, shadowSize);
    const d = trail.id === 'dish-trail' ? 180 : 115;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.camera.near = 8;
    this.sunLight.shadow.camera.far = 520;
    this.sunLight.shadow.bias = -0.00085;
    this.sunLight.shadow.normalBias = 0.16;
    this.group.add(this.sunLight);
    this.group.add(this.sunLight.target);

    // Starfield dome for Twilight & Starry Night
    const starCount = 1100;
    const starPos = new Float32Array(starCount * 3);
    const starColors = new Float32Array(starCount * 3);
    let s = (trail.seed ^ 0x45d9f3b) >>> 0;
    const rnd = () => {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 4294967296;
    };
    for (let i = 0; i < starCount; i++) {
      const u = rnd();
      const v = rnd();
      const theta = u * Math.PI * 2;
      const phi = Math.acos(0.08 + v * 0.92); // upper hemisphere
      const r = 740;
      starPos[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      starPos[i * 3 + 1] = r * Math.cos(phi);
      starPos[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);

      const tint = rnd();
      starColors[i * 3] = tint > 0.7 ? 1.0 : 0.85;
      starColors[i * 3 + 1] = tint > 0.4 ? 0.94 : 0.9;
      starColors[i * 3 + 2] = tint < 0.35 ? 1.0 : 0.85;
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
    starGeo.setAttribute('color', new THREE.BufferAttribute(starColors, 3));
    this.starMat = new THREE.PointsMaterial({
      size: 2.6,
      vertexColors: true,
      transparent: true,
      opacity: 0,
      fog: false,
      depthWrite: false,
      sizeAttenuation: true,
    });
    this.stars = new THREE.Points(starGeo, this.starMat);
    this.group.add(this.stars);

    // Subtle Moon disc
    this.moon = new THREE.Mesh(
      new THREE.SphereGeometry(14, 16, 16),
      new THREE.MeshBasicMaterial({ color: 0xeaf0ff, fog: false, transparent: true, opacity: 0 })
    );
    this.group.add(this.moon);

    if (trail.id === 'dish-trail') {
      this.cloudLayer = attachCloudLayer(this.sky.material, trail.seed, quality);
    } else {
      // Keep the earlier cloud meshes only on the procedural Trails.
      this.clouds = new THREE.Group();
      this.cloudMat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 1.0,
        metalness: 0.0,
        transparent: true,
        opacity: 0.55,
        fog: false,
      });
      const puffGeo = new THREE.IcosahedronGeometry(1, 2);
      for (let i = 0; i < 22; i++) {
        const cluster = new THREE.Group();
        const angle = (i / 22) * Math.PI * 2 + rnd() * 0.3;
        const dist = 220 + rnd() * 340;
        const y = 145 + rnd() * 75;
        cluster.position.set(Math.cos(angle) * dist, y, Math.sin(angle) * dist);
        cluster.rotation.y = rnd() * Math.PI * 2;
        const puffs = 3 + Math.floor(rnd() * 4);
        for (let p = 0; p < puffs; p++) {
          const m = new THREE.Mesh(puffGeo, this.cloudMat);
          m.scale.set(16 + rnd() * 18, 4.5 + rnd() * 5, 13 + rnd() * 16);
          m.position.set((p - puffs * 0.5) * 14, (rnd() - 0.5) * 3.5, (rnd() - 0.5) * 10);
          cluster.add(m);
        }
        this.clouds.add(cluster);
      }
      this.group.add(this.clouds);
    }

    // Coastal valley fog wisps ("Karl the Fog")
    this.fogWisps = new THREE.Group();
    const wispTex = this.createSoftWispTexture();
    this.fogWispMat = new THREE.MeshBasicMaterial({
      map: wispTex,
      color: 0xe6eff5,
      transparent: true,
      opacity: 0.16,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const wispGeo = new THREE.PlaneGeometry(140, 28);
    for (let i = 0; i < 14; i++) {
      const wisp = new THREE.Mesh(wispGeo, this.fogWispMat);
      const a = (i / 14) * Math.PI * 2 + rnd() * 0.4;
      const dist = 90 + rnd() * 210;
      wisp.position.set(Math.cos(a) * dist, 10 + rnd() * 26, Math.sin(a) * dist);
      wisp.rotation.y = a + Math.PI / 2;
      this.fogWisps.add(wisp);
    }
    this.group.add(this.fogWisps);

    // Rain streak lines centered around player when live weather is drizzle/rain
    this.rainPositions = new Float32Array(this.rainCount * 6);
    for (let i = 0; i < this.rainCount; i++) {
      const rx = (rnd() - 0.5) * 70;
      const ry = rnd() * 34;
      const rz = (rnd() - 0.5) * 70;
      this.rainPositions[i * 6] = rx;
      this.rainPositions[i * 6 + 1] = ry;
      this.rainPositions[i * 6 + 2] = rz;
      this.rainPositions[i * 6 + 3] = rx + 0.12;
      this.rainPositions[i * 6 + 4] = ry - 0.9;
      this.rainPositions[i * 6 + 5] = rz;
    }
    const rainGeo = new THREE.BufferGeometry();
    rainGeo.setAttribute('position', new THREE.BufferAttribute(this.rainPositions, 3));
    this.rainMat = new THREE.LineBasicMaterial({
      color: 0xc9dce8,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    this.rainLines = new THREE.LineSegments(rainGeo, this.rainMat);
    this.rainLines.frustumCulled = false;
    this.group.add(this.rainLines);
  }

  private createSoftWispTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 64;
    const ctx = c.getContext('2d')!;
    const grad = ctx.createRadialGradient(128, 32, 8, 128, 32, 120);
    grad.addColorStop(0, 'rgba(255,255,255,0.85)');
    grad.addColorStop(0.55, 'rgba(255,255,255,0.32)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 64);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  public static shadowSizeForQuality(quality: GraphicsQuality): number {
    switch (quality) {
      case 'battery':
        return 512;
      case 'low':
        return 1024;
      case 'medium':
        return 2048;
      case 'high':
        return 2048;
      case 'ultra':
        return 4096;
    }
  }

  public setQuality(quality: GraphicsQuality): void {
    const shadowSize = AtmosphereSystem.shadowSizeForQuality(quality);
    this.cloudLayer?.setQuality(quality);
    if (this.sunLight.shadow.mapSize.width !== shadowSize) {
      this.sunLight.shadow.mapSize.set(shadowSize, shadowSize);
      this.sunLight.shadow.map?.dispose();
      this.sunLight.shadow.map = null;
    }
  }

  public update(
    dt: number,
    elapsedSeconds: number,
    playerX: number,
    playerY: number,
    playerZ: number,
    pacificTime: PacificTimeParts,
    weather: LiveWeatherSnapshot
  ): void {
    const h = pacificTime.decimalHours;
    // Solar arc at Bay Area ~37.4°N (sunrise ~6:45 AM, solar noon 12:30 PM, sunset ~6:15 PM average)
    const sunAngle = ((h - 6.5) / 12.0) * Math.PI; // 0 at sunrise, PI/2 at noon, PI at sunset
    const sunElevation = Math.sin(sunAngle) * 0.92; // up to ~53 deg
    const sunAzimuth = Math.PI * 0.55 + ((h - 6.5) / 12.0) * Math.PI * 0.95; // East -> South -> West

    const cosElev = Math.cos(sunElevation);
    this.sunDir.set(
      cosElev * Math.sin(sunAzimuth),
      Math.sin(sunElevation),
      cosElev * Math.cos(sunAzimuth)
    ).normalize();

    // Smooth day/twilight/night factor
    const dayAmount = THREE.MathUtils.smoothstep(sunElevation, -0.14, 0.22);
    const goldenAmount = Math.exp(-Math.pow((sunElevation - 0.08) / 0.14, 2));
    this.isNightFactor = 1 - dayAmount;

    // Physical Sky Shader uniforms
    const uniforms = this.sky.material.uniforms;
    const cloudFrac = weather.cloudCoverPct / 100;
    const isFoggy = weather.condition === 'fog' || weather.condition === 'overcast';
    uniforms['turbidity'].value = THREE.MathUtils.lerp(2.4, 9.5, Math.max(cloudFrac * 0.75, goldenAmount * 0.6));
    uniforms['rayleigh'].value = THREE.MathUtils.lerp(2.2, 0.35, this.isNightFactor * 0.9 + cloudFrac * 0.35);
    uniforms['mieCoefficient'].value = isFoggy ? 0.015 : 0.005 + goldenAmount * 0.008;
    uniforms['mieDirectionalG'].value = 0.82;
    // Clamp sun slightly above horizon for sky shader so dark night cleanly darkens via exposure + scene bg
    const shaderSun = this.sunDir.clone();
    shaderSun.y = Math.max(-0.06, shaderSun.y);
    uniforms['sunPosition'].value.copy(shaderSun.normalize());

    // Moon opposite the sun
    const moonDir = this.sunDir.clone().negate();
    moonDir.y = Math.max(0.18, moonDir.y);
    moonDir.normalize();
    this.moon.position.copy(moonDir).multiplyScalar(680);
    (this.moon.material as THREE.MeshBasicMaterial).opacity = THREE.MathUtils.smoothstep(
      this.isNightFactor,
      0.35,
      0.95
    );

    // Stars fade in during Twilight & Night (attenuated by heavy cloud cover)
    this.starMat.opacity =
      THREE.MathUtils.smoothstep(this.isNightFactor, 0.3, 0.92) * (1 - cloudFrac * 0.75);
    this.stars.rotation.y = elapsedSeconds * 0.0008;

    // Directional Sun/Moon light & Hemisphere light
    const activeLightDir = this.isNightFactor > 0.72 ? moonDir : this.sunDir;
    const clampedLightDir = activeLightDir.clone();
    clampedLightDir.y = Math.max(0.14, clampedLightDir.y);
    clampedLightDir.normalize();

    this.sunLight.target.position.set(playerX, playerY, playerZ);
    this.sunLight.position.set(
      playerX + clampedLightDir.x * 150,
      playerY + clampedLightDir.y * 150,
      playerZ + clampedLightDir.z * 150
    );
    this.sunLight.target.updateMatrixWorld();

    const sunDayCol = new THREE.Color(0xfff5e0);
    const sunGoldCol = new THREE.Color(0xff9b4a);
    const moonCol = new THREE.Color(0x8aa8d9);
    const sunCol = sunDayCol
      .clone()
      .lerp(sunGoldCol, goldenAmount * 0.85)
      .lerp(moonCol, this.isNightFactor);

    const cloudDim = 1 - cloudFrac * 0.42;
    this.sunLight.color.copy(sunCol);
    this.sunLight.intensity = THREE.MathUtils.lerp(2.45 * cloudDim, 0.28, this.isNightFactor);

    const hemiSkyDay = new THREE.Color(0x9ec7ed).lerp(new THREE.Color(0xd99e75), goldenAmount * 0.55);
    const hemiSkyNight = new THREE.Color(0x162238);
    const hemiGroundDay = new THREE.Color(this.trail.biome.hemiGround);
    const hemiGroundNight = new THREE.Color(0x0b1018);

    this.hemiLight.color.copy(hemiSkyDay).lerp(hemiSkyNight, this.isNightFactor);
    this.hemiLight.groundColor.copy(hemiGroundDay).lerp(hemiGroundNight, this.isNightFactor);
    this.hemiLight.intensity = THREE.MathUtils.lerp(0.85, 0.22, this.isNightFactor);

    // Atmospheric fog tuned by time of day & real-time Bay Area weather
    const dayFog = new THREE.Color(this.trail.biome.fogColor)
      .lerp(new THREE.Color(0xe6b58a), goldenAmount * 0.58)
      .lerp(new THREE.Color(0xb8c5cf), cloudFrac * 0.45);
    const nightFog = new THREE.Color(0x09101c);
    this.fog.color.copy(dayFog).lerp(nightFog, this.isNightFactor);

    const weatherFogBoost =
      weather.condition === 'fog'
        ? 0.0046
        : weather.condition === 'rain' || weather.condition === 'drizzle'
        ? 0.003
        : weather.condition === 'overcast'
        ? 0.0014
        : 0;
    this.fog.density = this.trail.biome.fogDensity + weatherFogBoost;
    this.scene.background = this.fog.color;

    // The sky probe also contains the solar disk. Keep it as indirect fill
    // alongside the explicit sun and hemisphere lights to avoid clipping detail.
    this.scene.environmentIntensity = THREE.MathUtils.lerp(0.28, 0.06, this.isNightFactor);

    // Tone mapping exposure (slightly darker at starry night so Headlamp really shines!)
    this.renderer.toneMappingExposure = THREE.MathUtils.lerp(1.02, 0.52, this.isNightFactor);

    // Cloud visibility & drift driven by Open-Meteo cloud cover and wind speed
    if (this.cloudLayer) {
      this.cloudLayer.update(dt, weather);
    } else if (this.clouds && this.cloudMat) {
      const windSpeedFactor = 0.0015 + weather.windMph * 0.00035;
      this.clouds.rotation.y += dt * windSpeedFactor;
      this.cloudMat.opacity = Math.max(0.08, cloudFrac * 0.78) * (1 - this.isNightFactor * 0.65);
      this.cloudMat.color
        .setHex(0xffffff)
        .lerp(new THREE.Color(0xffbfa0), goldenAmount * 0.65)
        .lerp(new THREE.Color(0x283548), this.isNightFactor * 0.9);
    }

    // Coastal valley fog wisps
    const coastalTrail = this.trail.oceanDirectionDeg !== undefined || this.trail.biome.id === 'redwood-canyon';
    const wispStrength =
      (weather.condition === 'fog' ? 0.34 : coastalTrail ? 0.16 : 0.05) * (1 - this.isNightFactor * 0.5);
    this.fogWispMat.opacity = wispStrength;
    this.fogWispMat.color.copy(this.fog.color).lerp(new THREE.Color(0xffffff), 0.25);
    this.fogWisps.rotation.y += dt * (0.003 + weather.windMph * 0.0004);

    // Rain particle streaks if live weather is drizzle or rain
    const isRaining = weather.condition === 'rain' || weather.condition === 'drizzle' || weather.precipMm > 0.1;
    this.rainMat.opacity = isRaining ? (weather.condition === 'rain' ? 0.42 : 0.22) : 0;
    if (isRaining) {
      this.rainLines.position.set(playerX, playerY - 4, playerZ);
      const fallSpeed = weather.condition === 'rain' ? 28 : 19;
      const windDrift = (weather.windMph * 0.18) * dt;
      for (let i = 0; i < this.rainCount; i++) {
        let y = this.rainPositions[i * 6 + 1] - fallSpeed * dt;
        let x = this.rainPositions[i * 6] + windDrift;
        if (y < 0) y += 34;
        if (x > 35) x -= 70;
        this.rainPositions[i * 6] = x;
        this.rainPositions[i * 6 + 1] = y;
        this.rainPositions[i * 6 + 3] = x + 0.15;
        this.rainPositions[i * 6 + 4] = y - 0.95;
      }
      (this.rainLines.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    }

    // Periodically refresh PMREM sky environment reflections when sun angle shifts noticeably
    if (Math.abs(h - this.lastEnvUpdateHours) > 0.25 || this.envRT === null) {
      this.lastEnvUpdateHours = h;
      this.refreshEnvironmentMap();
    }
  }

  private refreshEnvironmentMap(): void {
    const tempScene = new THREE.Scene();
    const envSky = new Sky();
    envSky.scale.setScalar(100);
    const srcU = this.sky.material.uniforms;
    const dstU = envSky.material.uniforms;
    dstU['turbidity'].value = srcU['turbidity'].value;
    dstU['rayleigh'].value = srcU['rayleigh'].value;
    dstU['mieCoefficient'].value = srcU['mieCoefficient'].value;
    dstU['mieDirectionalG'].value = srcU['mieDirectionalG'].value;
    dstU['sunPosition'].value.copy(srcU['sunPosition'].value);
    tempScene.add(envSky);

    const nextRT = this.pmremGenerator.fromScene(tempScene, 0.04);
    this.scene.environment = nextRT.texture;
    this.envRT?.dispose();
    this.envRT = nextRT;
    envSky.geometry.dispose();
    (envSky.material as THREE.Material).dispose();
  }

  public dispose(): void {
    this.envRT?.dispose();
    this.pmremGenerator.dispose();
    this.scene.environment = null;
    this.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.Points || obj instanceof THREE.LineSegments) {
        obj.geometry?.dispose();
        if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
        else obj.material?.dispose();
      }
    });
  }
}
