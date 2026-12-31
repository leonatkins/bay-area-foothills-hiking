import * as THREE from 'three';

const SPEED_OF_SOUND = 343;
const AUDIBLE_RADIUS_M = 4500;
const DISH_LAT = 37.4085;
const DISH_LON = -122.1795;
const DISH_ELEV_FT = 420;
const METERS_PER_DEG_LAT = 110540;
const METERS_PER_DEG_LON = 111320 * Math.cos((DISH_LAT * Math.PI) / 180);
const KNOTS_TO_MS = 0.514444;
const FEET_TO_M = 0.3048;
const FPM_TO_MS = 0.00508;
const ADSB_URL = `https://api.airplanes.live/v2/point/${DISH_LAT}/${DISH_LON}/18`;
const ADSB_POLL_INTERVAL_MS = 25000;
const ADSB_TIMEOUT_MS = 3500;
const ADSB_STALE_MS = 60000;
const ADSB_MAX_RANGE_M = 14000;
const CONTRAIL_POINTS = 28;
const CONTRAIL_SAMPLE_DIST_M = 85;

export interface AudibleAircraftInfo {
  pos: THREE.Vector3;
  dopplerRatio: number;
  distanceM: number;
  isJet: boolean;
}

interface CorridorConfig {
  isJet: boolean;
  headingDeg: number;
  altitudeM: number;
  speedMs: number;
  lateralOffsetM: number;
  halfLenM: number;
  startS: number;
  beaconPhase: number;
  verticalRateMs: number;
}

interface AdsbAircraftEntry {
  lat?: number;
  lon?: number;
  alt_baro?: number | 'ground';
  alt_geom?: number;
  gs?: number;
  track?: number;
  baro_rate?: number;
  category?: string;
}

interface AdsbResponse {
  ac?: AdsbAircraftEntry[];
}

interface AircraftTrack {
  isJet: boolean;
  mesh: THREE.Group;
  propGroup: THREE.Group | null;
  bellyBeacon: THREE.Mesh;
  tailStrobe: THREE.Mesh;
  portNav: THREE.Mesh;
  stbdNav: THREE.Mesh;
  bellyMat: THREE.MeshBasicMaterial;
  strobeMat: THREE.MeshBasicMaterial;
  portMat: THREE.MeshBasicMaterial;
  stbdMat: THREE.MeshBasicMaterial;
  corridor: CorridorConfig;
  sAlong: number;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  liveActive: boolean;
  liveTargetPos: THREE.Vector3;
  liveVel: THREE.Vector3;
  liveUpdatedMs: number;
  beaconPhase: number;
  contrailMesh: THREE.Mesh | null;
  contrailGeo: THREE.BufferGeometry | null;
  contrailPos: Float32Array | null;
  contrailHistory: Float32Array | null;
  lastSampleX: number;
  lastSampleY: number;
  lastSampleZ: number;
  contrailUniforms: {
    uNightFactor: { value: number };
    uOpacity: { value: number };
  } | null;
}

// 4 SFO/SJC commercial twin-jets (900-2200 m alt, 115-175 m/s, NW-SE & E-W corridors)
// + 2 Palo Alto Airport (PAO) light Cessna props (350-650 m alt, 52-65 m/s).
const SCHEDULED_CORRIDORS: readonly CorridorConfig[] = [
  {
    isJet: true,
    headingDeg: 128,
    altitudeM: 1180,
    speedMs: 132,
    lateralOffsetM: 760,
    halfLenM: 9500,
    startS: -2100,
    beaconPhase: 0.0,
    verticalRateMs: -2.2,
  },
  {
    isJet: true,
    headingDeg: 306,
    altitudeM: 1860,
    speedMs: 168,
    lateralOffsetM: -1350,
    halfLenM: 10500,
    startS: 1400,
    beaconPhase: 0.37,
    verticalRateMs: 1.8,
  },
  {
    isJet: true,
    headingDeg: 92,
    altitudeM: 1480,
    speedMs: 146,
    lateralOffsetM: 1620,
    halfLenM: 10200,
    startS: -3400,
    beaconPhase: 0.63,
    verticalRateMs: 0.0,
  },
  {
    isJet: true,
    headingDeg: 268,
    altitudeM: 2140,
    speedMs: 172,
    lateralOffsetM: -2150,
    halfLenM: 11000,
    startS: 2700,
    beaconPhase: 0.81,
    verticalRateMs: -0.8,
  },
  {
    isJet: false,
    headingDeg: 144,
    altitudeM: 430,
    speedMs: 57,
    lateralOffsetM: 520,
    halfLenM: 6800,
    startS: -950,
    beaconPhase: 0.19,
    verticalRateMs: 0.0,
  },
  {
    isJet: false,
    headingDeg: 318,
    altitudeM: 590,
    speedMs: 63,
    lateralOffsetM: -1080,
    halfLenM: 7200,
    startS: 2050,
    beaconPhase: 0.54,
    verticalRateMs: 0.4,
  },
];

function createSweptWingGeometry(
  rootChord: number,
  tipChord: number,
  span: number,
  sweepBack: number,
  thickness: number,
  side: 1 | -1
): THREE.ExtrudeGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(0, rootChord * 0.45);
  shape.lineTo(side * span, -sweepBack + tipChord * 0.45);
  shape.lineTo(side * span, -sweepBack - tipChord * 0.55);
  shape.lineTo(0, -rootChord * 0.55);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: false,
    steps: 1,
  });
  // Extrude builds in XY with thickness along +Z; rotate so airfoil lies in XZ with leading edge toward +Z and sweep back toward -Z.
  geo.rotateX(Math.PI / 2);
  geo.translate(0, thickness * 0.5, 0);
  geo.computeVertexNormals();
  return geo;
}

function createTailFinGeometry(
  rootChord: number,
  tipChord: number,
  height: number,
  sweepBack: number,
  thickness: number
): THREE.ExtrudeGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(0, 0);
  shape.lineTo(rootChord, 0);
  shape.lineTo(rootChord - sweepBack, height);
  shape.lineTo(rootChord - sweepBack - tipChord, height);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: false,
    steps: 1,
  });
  // Rotate so chord runs along Z (leading edge at +Z) and height runs along +Y.
  geo.rotateY(-Math.PI / 2);
  geo.translate(thickness * 0.5, 0, -rootChord * 0.5);
  geo.computeVertexNormals();
  return geo;
}

function createContrailMaterial(uniforms: {
  uNightFactor: { value: number };
  uOpacity: { value: number };
}): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uNightFactor;
      uniform float uOpacity;
      varying vec2 vUv;
      void main() {
        float across = sin(clamp(vUv.y, 0.0, 1.0) * 3.14159265);
        float along = smoothstep(0.0, 0.88, vUv.x) * (1.0 - smoothstep(0.96, 1.0, vUv.x));
        float alpha = across * across * along * uOpacity * mix(0.42, 0.09, uNightFactor);
        if (alpha < 0.004) discard;
        vec3 dayCol = vec3(0.95, 0.94, 0.92);
        vec3 nightCol = vec3(0.28, 0.33, 0.42);
        gl_FragColor = vec4(mix(dayCol, nightCol, uNightFactor), alpha);
      }
    `,
  });
}

function computeCorridorPosition(
  corridor: CorridorConfig,
  sAlong: number,
  outPos: THREE.Vector3,
  outVel: THREE.Vector3
): void {
  const rad = THREE.MathUtils.degToRad(corridor.headingDeg);
  const fx = Math.sin(rad);
  const fz = -Math.cos(rad);
  // Right-hand perpendicular in XZ (+X east, -Z north)
  const rx = -fz;
  const rz = fx;
  const alt = corridor.altitudeM + sAlong * (corridor.verticalRateMs / Math.max(1, corridor.speedMs));
  outPos.set(
    fx * sAlong + rx * corridor.lateralOffsetM,
    Math.max(260, alt),
    fz * sAlong + rz * corridor.lateralOffsetM
  );
  outVel.set(fx * corridor.speedMs, corridor.verticalRateMs, fz * corridor.speedMs);
}

/**
 * Overhead Bay Area air traffic system:
 * - 4 SFO/SJC commercial twin-jets with backlit contrails and 2 PAO light Cessna props.
 * - Optional non-blocking ADS-B live feed polling (silent fallback to scheduled corridors).
 * - Acoustic propagation delay & radial Doppler calculation at 343 m/s.
 */
export class AircraftSystem {
  public readonly group = new THREE.Group();

  private readonly tracks: AircraftTrack[] = [];
  private readonly sharedGeos: THREE.BufferGeometry[] = [];
  private readonly sharedMats: THREE.Material[] = [];

  private readonly tmpDelta = new THREE.Vector3();
  private readonly tmpDelayed = new THREE.Vector3();
  private readonly tmpDirToCam = new THREE.Vector3();
  private readonly tmpSide = new THREE.Vector3();
  private readonly tmpTangent = new THREE.Vector3();
  private readonly tmpUp = new THREE.Vector3(0, 1, 0);
  private readonly audibleOut: AudibleAircraftInfo = {
    pos: new THREE.Vector3(),
    dopplerRatio: 1,
    distanceM: 0,
    isJet: true,
  };

  private pollTimer: number | null = null;
  private activeAbort: AbortController | null = null;
  private disposed = false;

  constructor() {
    this.group.name = 'AircraftGroup';
    this.buildFleet();
    this.startAdsbPolling();
  }

  private trackGeo<T extends THREE.BufferGeometry>(geo: T): T {
    this.sharedGeos.push(geo);
    return geo;
  }

  private trackMat<T extends THREE.Material>(mat: T): T {
    this.sharedMats.push(mat);
    return mat;
  }

  private buildFleet(): void {
    // Shared materials
    const jetWhiteMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0xe6e8ec, roughness: 0.42, metalness: 0.12 })
    );
    const jetWingMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0xc2c8d2, roughness: 0.5, metalness: 0.25 })
    );
    const jetTailMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0x264468, roughness: 0.48, metalness: 0.18 })
    );
    const engineDarkMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0x2f343c, roughness: 0.55, metalness: 0.45 })
    );
    const cessnaWhiteMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0xe9e4da, roughness: 0.52, metalness: 0.08 })
    );
    const cessnaStripeMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0x7c3322, roughness: 0.52, metalness: 0.1 })
    );
    const cessnaDarkMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0x25282c, roughness: 0.65, metalness: 0.25 })
    );
    const propDiscMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xd9dde2,
        transparent: true,
        opacity: 0.24,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );

    // Shared Jetliner Geometries (nose along +Z, A320/737 scale ~38 m long, ~35 m span)
    const jetBodyGeo = this.trackGeo(new THREE.CylinderGeometry(1.95, 1.95, 25, 10).rotateX(Math.PI / 2));
    const jetNoseGeo = this.trackGeo(new THREE.ConeGeometry(1.95, 6.2, 10).rotateX(Math.PI / 2));
    const jetTailConeGeo = this.trackGeo(new THREE.ConeGeometry(1.95, 8.2, 10).rotateX(-Math.PI / 2));
    const jetWingLGeo = this.trackGeo(createSweptWingGeometry(6.8, 1.8, 17.2, 6.4, 0.52, 1));
    const jetWingRGeo = this.trackGeo(createSweptWingGeometry(6.8, 1.8, 17.2, 6.4, 0.52, -1));
    const jetHStabLGeo = this.trackGeo(createSweptWingGeometry(3.2, 1.0, 6.2, 2.5, 0.28, 1));
    const jetHStabRGeo = this.trackGeo(createSweptWingGeometry(3.2, 1.0, 6.2, 2.5, 0.28, -1));
    const jetVFinGeo = this.trackGeo(createTailFinGeometry(5.6, 1.9, 6.5, 3.6, 0.42));
    const jetNacelleGeo = this.trackGeo(new THREE.CylinderGeometry(1.12, 0.98, 4.4, 8).rotateX(Math.PI / 2));
    const jetIntakeGeo = this.trackGeo(new THREE.CylinderGeometry(0.92, 0.92, 0.5, 8).rotateX(Math.PI / 2));
    const jetPylonGeo = this.trackGeo(new THREE.BoxGeometry(0.42, 1.25, 2.4));

    // Shared Cessna 172 Geometries (~1.15x visual readability: ~12.6 m span, ~9.5 m length)
    const cCabinGeo = this.trackGeo(new THREE.BoxGeometry(1.55, 1.38, 3.8));
    const cNoseGeo = this.trackGeo(new THREE.BoxGeometry(1.32, 1.08, 1.75));
    const cTailBoomGeo = this.trackGeo(new THREE.ConeGeometry(0.86, 4.6, 6).rotateX(-Math.PI / 2));
    const cWingGeo = this.trackGeo(new THREE.BoxGeometry(12.6, 0.24, 1.75));
    const cStrutGeo = this.trackGeo(new THREE.BoxGeometry(0.11, 2.65, 0.14));
    const cHStabGeo = this.trackGeo(new THREE.BoxGeometry(3.85, 0.16, 1.05));
    const cVFinGeo = this.trackGeo(createTailFinGeometry(1.65, 0.65, 1.9, 0.85, 0.15));
    const cGearGeo = this.trackGeo(new THREE.BoxGeometry(0.12, 1.15, 0.16));
    const cWheelGeo = this.trackGeo(new THREE.CylinderGeometry(0.28, 0.28, 0.22, 8).rotateZ(Math.PI / 2));
    const cBladeGeo = this.trackGeo(new THREE.BoxGeometry(2.15, 0.16, 0.08));
    const cDiscGeo = this.trackGeo(new THREE.CircleGeometry(1.12, 16));

    // Shared Navigation/Beacon Light Geometries
    const jetLightGeo = this.trackGeo(new THREE.SphereGeometry(0.75, 6, 6));
    const jetBeaconGeo = this.trackGeo(new THREE.SphereGeometry(1.05, 6, 6));
    const propLightGeo = this.trackGeo(new THREE.SphereGeometry(0.32, 6, 6));
    const propBeaconGeo = this.trackGeo(new THREE.SphereGeometry(0.42, 6, 6));

    for (let i = 0; i < SCHEDULED_CORRIDORS.length; i++) {
      const corridor = SCHEDULED_CORRIDORS[i];
      const mesh = new THREE.Group();
      mesh.name = corridor.isJet ? `AircraftJet_${i}` : `AircraftProp_${i}`;

      const bellyMat = new THREE.MeshBasicMaterial({
        color: 0xff2820,
        transparent: true,
        opacity: 0.9,
        depthWrite: false,
      });
      const strobeMat = new THREE.MeshBasicMaterial({
        color: 0xf8fbff,
        transparent: true,
        opacity: 0.95,
        depthWrite: false,
      });
      const portMat = new THREE.MeshBasicMaterial({
        color: 0xff2620,
        transparent: true,
        opacity: 0.9,
        depthWrite: false,
      });
      const stbdMat = new THREE.MeshBasicMaterial({
        color: 0x26ff5e,
        transparent: true,
        opacity: 0.9,
        depthWrite: false,
      });

      let propGroup: THREE.Group | null = null;
      let bellyBeacon: THREE.Mesh;
      let tailStrobe: THREE.Mesh;
      let portNav: THREE.Mesh;
      let stbdNav: THREE.Mesh;

      if (corridor.isJet) {
        const body = new THREE.Mesh(jetBodyGeo, jetWhiteMat);
        mesh.add(body);

        const nose = new THREE.Mesh(jetNoseGeo, jetWhiteMat);
        nose.position.set(0, -0.05, 15.6);
        mesh.add(nose);

        const tailCone = new THREE.Mesh(jetTailConeGeo, jetWhiteMat);
        tailCone.position.set(0, 0.25, -16.6);
        mesh.add(tailCone);

        const wingL = new THREE.Mesh(jetWingLGeo, jetWingMat);
        wingL.position.set(1.2, -0.65, 2.2);
        wingL.rotation.z = 0.08;
        mesh.add(wingL);

        const wingR = new THREE.Mesh(jetWingRGeo, jetWingMat);
        wingR.position.set(-1.2, -0.65, 2.2);
        wingR.rotation.z = -0.08;
        mesh.add(wingR);

        const hStabL = new THREE.Mesh(jetHStabLGeo, jetWingMat);
        hStabL.position.set(0.6, 0.6, -15.8);
        hStabL.rotation.z = 0.06;
        mesh.add(hStabL);

        const hStabR = new THREE.Mesh(jetHStabRGeo, jetWingMat);
        hStabR.position.set(-0.6, 0.6, -15.8);
        hStabR.rotation.z = -0.06;
        mesh.add(hStabR);

        const vFin = new THREE.Mesh(jetVFinGeo, jetTailMat);
        vFin.position.set(0, 1.35, -15.0);
        mesh.add(vFin);

        // Twin underwing nacelles + pylons
        for (const side of [1, -1]) {
          const nacelle = new THREE.Mesh(jetNacelleGeo, jetWhiteMat);
          nacelle.position.set(side * 6.2, -1.75, 2.0);
          mesh.add(nacelle);

          const intake = new THREE.Mesh(jetIntakeGeo, engineDarkMat);
          intake.position.set(side * 6.2, -1.75, 4.15);
          mesh.add(intake);

          const pylon = new THREE.Mesh(jetPylonGeo, jetWingMat);
          pylon.position.set(side * 6.2, -0.9, 1.4);
          mesh.add(pylon);
        }

        // Facing +Z (nose), port/left is +X (red), starboard/right is -X (green).
        bellyBeacon = new THREE.Mesh(jetBeaconGeo, bellyMat);
        bellyBeacon.position.set(0, -2.25, 0.5);
        mesh.add(bellyBeacon);

        tailStrobe = new THREE.Mesh(jetBeaconGeo, strobeMat);
        tailStrobe.position.set(0, 0.55, -20.5);
        mesh.add(tailStrobe);

        portNav = new THREE.Mesh(jetLightGeo, portMat);
        portNav.position.set(18.2, 0.72, -4.4);
        mesh.add(portNav);

        stbdNav = new THREE.Mesh(jetLightGeo, stbdMat);
        stbdNav.position.set(-18.2, 0.72, -4.4);
        mesh.add(stbdNav);
      } else {
        const cabin = new THREE.Mesh(cCabinGeo, cessnaWhiteMat);
        mesh.add(cabin);

        const nose = new THREE.Mesh(cNoseGeo, cessnaStripeMat);
        nose.position.set(0, -0.1, 2.7);
        mesh.add(nose);

        const tailBoom = new THREE.Mesh(cTailBoomGeo, cessnaWhiteMat);
        tailBoom.position.set(0, 0.12, -4.1);
        mesh.add(tailBoom);

        const wing = new THREE.Mesh(cWingGeo, cessnaWhiteMat);
        wing.position.set(0, 0.85, 0.45);
        mesh.add(wing);

        for (const side of [1, -1]) {
          const strut = new THREE.Mesh(cStrutGeo, cessnaStripeMat);
          strut.position.set(side * 1.95, 0.05, 0.35);
          strut.rotation.z = side * -1.04;
          mesh.add(strut);

          const gear = new THREE.Mesh(cGearGeo, cessnaDarkMat);
          gear.position.set(side * 0.95, -0.95, 0.25);
          gear.rotation.z = side * 0.45;
          mesh.add(gear);

          const wheel = new THREE.Mesh(cWheelGeo, cessnaDarkMat);
          wheel.position.set(side * 1.25, -1.42, 0.25);
          mesh.add(wheel);
        }

        const noseGear = new THREE.Mesh(cGearGeo, cessnaDarkMat);
        noseGear.scale.set(0.85, 0.72, 0.85);
        noseGear.position.set(0, -0.95, 2.65);
        mesh.add(noseGear);

        const noseWheel = new THREE.Mesh(cWheelGeo, cessnaDarkMat);
        noseWheel.scale.setScalar(0.82);
        noseWheel.position.set(0, -1.36, 2.65);
        mesh.add(noseWheel);

        const hStab = new THREE.Mesh(cHStabGeo, cessnaWhiteMat);
        hStab.position.set(0, 0.28, -5.6);
        mesh.add(hStab);

        const vFin = new THREE.Mesh(cVFinGeo, cessnaStripeMat);
        vFin.position.set(0, 0.22, -5.4);
        mesh.add(vFin);

        propGroup = new THREE.Group();
        propGroup.position.set(0, -0.05, 3.68);
        const blade = new THREE.Mesh(cBladeGeo, cessnaDarkMat);
        const disc = new THREE.Mesh(cDiscGeo, propDiscMat);
        propGroup.add(blade, disc);
        mesh.add(propGroup);

        bellyBeacon = new THREE.Mesh(propBeaconGeo, bellyMat);
        bellyBeacon.position.set(0, 2.15, -5.7);
        mesh.add(bellyBeacon);

        tailStrobe = new THREE.Mesh(propBeaconGeo, strobeMat);
        tailStrobe.position.set(0, 0.28, -6.2);
        mesh.add(tailStrobe);

        portNav = new THREE.Mesh(propLightGeo, portMat);
        portNav.position.set(6.3, 0.85, 0.45);
        mesh.add(portNav);

        stbdNav = new THREE.Mesh(propLightGeo, stbdMat);
        stbdNav.position.set(-6.3, 0.85, 0.45);
        mesh.add(stbdNav);
      }

      const pos = new THREE.Vector3();
      const vel = new THREE.Vector3();
      computeCorridorPosition(corridor, corridor.startS, pos, vel);
      mesh.position.copy(pos);
      mesh.rotation.y = Math.atan2(vel.x, vel.z);
      this.group.add(mesh);

      // Build fading backlit contrail ribbon for jets in world space.
      let contrailMesh: THREE.Mesh | null = null;
      let contrailGeo: THREE.BufferGeometry | null = null;
      let contrailPos: Float32Array | null = null;
      let contrailHistory: Float32Array | null = null;
      let contrailUniforms: { uNightFactor: { value: number }; uOpacity: { value: number } } | null = null;

      if (corridor.isJet) {
        const vertCount = CONTRAIL_POINTS * 2;
        contrailPos = new Float32Array(vertCount * 3);
        contrailHistory = new Float32Array(CONTRAIL_POINTS * 3);
        const uvs = new Float32Array(vertCount * 2);
        const indices: number[] = [];

        for (let k = 0; k < CONTRAIL_POINTS; k++) {
          const u = k / (CONTRAIL_POINTS - 1);
          uvs[k * 4] = u;
          uvs[k * 4 + 1] = 0;
          uvs[k * 4 + 2] = u;
          uvs[k * 4 + 3] = 1;
          if (k < CONTRAIL_POINTS - 1) {
            const b = k * 2;
            indices.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
          }
        }

        contrailGeo = new THREE.BufferGeometry();
        contrailGeo.setAttribute('position', new THREE.BufferAttribute(contrailPos, 3));
        contrailGeo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
        contrailGeo.setIndex(indices);
        contrailUniforms = {
          uNightFactor: { value: 0 },
          uOpacity: { value: 0.78 },
        };
        const cMat = createContrailMaterial(contrailUniforms);
        contrailMesh = new THREE.Mesh(contrailGeo, cMat);
        contrailMesh.name = `Contrail_${i}`;
        contrailMesh.frustumCulled = false;
        this.group.add(contrailMesh);
      }

      const track: AircraftTrack = {
        isJet: corridor.isJet,
        mesh,
        propGroup,
        bellyBeacon,
        tailStrobe,
        portNav,
        stbdNav,
        bellyMat,
        strobeMat,
        portMat,
        stbdMat,
        corridor,
        sAlong: corridor.startS,
        pos,
        vel,
        liveActive: false,
        liveTargetPos: pos.clone(),
        liveVel: vel.clone(),
        liveUpdatedMs: 0,
        beaconPhase: corridor.beaconPhase,
        contrailMesh,
        contrailGeo,
        contrailPos,
        contrailHistory,
        lastSampleX: pos.x,
        lastSampleY: pos.y,
        lastSampleZ: pos.z,
        contrailUniforms,
      };

      this.seedContrail(track);
      this.tracks.push(track);
    }
  }

  private seedContrail(track: AircraftTrack): void {
    if (!track.contrailHistory || !track.contrailPos || !track.contrailGeo) return;
    const speed = Math.max(1, track.vel.length());
    const dx = track.vel.x / speed;
    const dy = track.vel.y / speed;
    const dz = track.vel.z / speed;

    for (let k = 0; k < CONTRAIL_POINTS; k++) {
      const back = (CONTRAIL_POINTS - 1 - k) * CONTRAIL_SAMPLE_DIST_M + 18;
      track.contrailHistory[k * 3] = track.pos.x - dx * back;
      track.contrailHistory[k * 3 + 1] = track.pos.y - dy * back;
      track.contrailHistory[k * 3 + 2] = track.pos.z - dz * back;
    }
    track.lastSampleX = track.pos.x;
    track.lastSampleY = track.pos.y;
    track.lastSampleZ = track.pos.z;
    this.rebuildContrailRibbon(track);
  }

  private updateContrail(track: AircraftTrack, isNightFactor: number): void {
    if (!track.contrailHistory || !track.contrailPos || !track.contrailGeo || !track.contrailUniforms) {
      return;
    }

    const sdx = track.pos.x - track.lastSampleX;
    const sdy = track.pos.y - track.lastSampleY;
    const sdz = track.pos.z - track.lastSampleZ;
    const sampleDistSq = sdx * sdx + sdy * sdy + sdz * sdz;

    if (sampleDistSq > 1600 * 1600) {
      this.seedContrail(track);
    } else if (sampleDistSq >= CONTRAIL_SAMPLE_DIST_M * CONTRAIL_SAMPLE_DIST_M) {
      // Shift history left so newest sample stays at index CONTRAIL_POINTS - 1.
      track.contrailHistory.copyWithin(0, 3);
      const last = (CONTRAIL_POINTS - 1) * 3;
      const speed = Math.max(1, track.vel.length());
      track.contrailHistory[last] = track.pos.x - (track.vel.x / speed) * 18;
      track.contrailHistory[last + 1] = track.pos.y - (track.vel.y / speed) * 18;
      track.contrailHistory[last + 2] = track.pos.z - (track.vel.z / speed) * 18;
      track.lastSampleX = track.pos.x;
      track.lastSampleY = track.pos.y;
      track.lastSampleZ = track.pos.z;
    } else {
      // Keep the head vertex locked cleanly to the jet wake.
      const last = (CONTRAIL_POINTS - 1) * 3;
      const speed = Math.max(1, track.vel.length());
      track.contrailHistory[last] = track.pos.x - (track.vel.x / speed) * 18;
      track.contrailHistory[last + 1] = track.pos.y - (track.vel.y / speed) * 18;
      track.contrailHistory[last + 2] = track.pos.z - (track.vel.z / speed) * 18;
    }

    track.contrailUniforms.uNightFactor.value = isNightFactor;
    this.rebuildContrailRibbon(track);
  }

  private rebuildContrailRibbon(track: AircraftTrack): void {
    if (!track.contrailHistory || !track.contrailPos || !track.contrailGeo) return;
    const h = track.contrailHistory;
    const p = track.contrailPos;

    for (let k = 0; k < CONTRAIL_POINTS; k++) {
      const i0 = Math.max(0, k - 1) * 3;
      const i1 = Math.min(CONTRAIL_POINTS - 1, k + 1) * 3;
      this.tmpTangent.set(h[i1] - h[i0], h[i1 + 1] - h[i0 + 1], h[i1 + 2] - h[i0 + 2]);
      if (this.tmpTangent.lengthSq() < 1e-4) {
        this.tmpTangent.copy(track.vel);
      }
      this.tmpSide.crossVectors(this.tmpTangent, this.tmpUp);
      if (this.tmpSide.lengthSq() < 1e-4) {
        this.tmpSide.set(1, 0, 0);
      } else {
        this.tmpSide.normalize();
      }

      // Fade width gently from wide dispersed tail (u = 0) to tight engine wake (u = 1).
      const u = k / (CONTRAIL_POINTS - 1);
      const halfWidth = THREE.MathUtils.lerp(24, 5.2, u);
      const cx = h[k * 3];
      const cy = h[k * 3 + 1];
      const cz = h[k * 3 + 2];
      const vi = k * 6;
      p[vi] = cx - this.tmpSide.x * halfWidth;
      p[vi + 1] = cy - this.tmpSide.y * halfWidth;
      p[vi + 2] = cz - this.tmpSide.z * halfWidth;
      p[vi + 3] = cx + this.tmpSide.x * halfWidth;
      p[vi + 4] = cy + this.tmpSide.y * halfWidth;
      p[vi + 5] = cz + this.tmpSide.z * halfWidth;
    }

    const posAttr = track.contrailGeo.getAttribute('position') as THREE.BufferAttribute;
    posAttr.needsUpdate = true;
  }

  private startAdsbPolling(): void {
    if (typeof window === 'undefined' || typeof fetch !== 'function') return;
    const scheduleNext = () => {
      if (this.disposed) return;
      this.pollTimer = window.setTimeout(() => {
        void this.pollAdsb().finally(scheduleNext);
      }, ADSB_POLL_INTERVAL_MS);
    };
    // Initial non-blocking attempt shortly after boot.
    this.pollTimer = window.setTimeout(() => {
      void this.pollAdsb().finally(scheduleNext);
    }, 1500);
  }

  private async pollAdsb(): Promise<void> {
    if (this.disposed || typeof window === 'undefined' || typeof fetch !== 'function') return;
    const controller = new AbortController();
    this.activeAbort = controller;
    const timeoutId = window.setTimeout(() => controller.abort(), ADSB_TIMEOUT_MS);

    try {
      const res = await fetch(ADSB_URL, {
        method: 'GET',
        signal: controller.signal,
        headers: { Accept: 'application/json' },
      });
      if (!res.ok || this.disposed) return;
      const data = (await res.json()) as AdsbResponse;
      const list = Array.isArray(data.ac) ? data.ac : [];
      if (!list.length) return;

      const jets: AdsbAircraftEntry[] = [];
      const props: AdsbAircraftEntry[] = [];

      for (const ac of list) {
        if (typeof ac.lat !== 'number' || typeof ac.lon !== 'number') continue;
        if (typeof ac.gs !== 'number' || typeof ac.track !== 'number') continue;
        const altFt =
          typeof ac.alt_baro === 'number'
            ? ac.alt_baro
            : typeof ac.alt_geom === 'number'
              ? ac.alt_geom
              : NaN;
        if (!Number.isFinite(altFt) || altFt < 600) continue;

        const dEast = (ac.lon - DISH_LON) * METERS_PER_DEG_LON;
        const dNorth = (ac.lat - DISH_LAT) * METERS_PER_DEG_LAT;
        if (dEast * dEast + dNorth * dNorth > ADSB_MAX_RANGE_M * ADSB_MAX_RANGE_M) continue;

        if (ac.gs >= 155 || altFt >= 4200) {
          jets.push(ac);
        } else if (ac.gs >= 55) {
          props.push(ac);
        }
      }

      const nowMs = Date.now();
      const jetTracks = this.tracks.filter((t) => t.isJet);
      const propTracks = this.tracks.filter((t) => !t.isJet);

      jetTracks.forEach((track, idx) => {
        const entry = jets[idx];
        if (entry) this.applyLiveEntry(track, entry, nowMs);
      });
      propTracks.forEach((track, idx) => {
        const entry = props[idx];
        if (entry) this.applyLiveEntry(track, entry, nowMs);
      });
    } catch {
      // Silent fallback to scheduled baseline SFO/SJC/PAO traffic on CORS/timeout/offline.
    } finally {
      window.clearTimeout(timeoutId);
      if (this.activeAbort === controller) {
        this.activeAbort = null;
      }
    }
  }

  private applyLiveEntry(track: AircraftTrack, ac: AdsbAircraftEntry, nowMs: number): void {
    const lat = ac.lat!;
    const lon = ac.lon!;
    const gsMs = ac.gs! * KNOTS_TO_MS;
    const trackRad = THREE.MathUtils.degToRad(ac.track!);
    const altFt = typeof ac.alt_baro === 'number' ? ac.alt_baro : ac.alt_geom!;
    const altM = THREE.MathUtils.clamp((altFt - DISH_ELEV_FT) * FEET_TO_M, 260, 3600);
    const vRateMs = typeof ac.baro_rate === 'number' ? THREE.MathUtils.clamp(ac.baro_rate * FPM_TO_MS, -18, 18) : 0;

    const x = (lon - DISH_LON) * METERS_PER_DEG_LON;
    const z = -(lat - DISH_LAT) * METERS_PER_DEG_LAT;
    const vx = Math.sin(trackRad) * gsMs;
    const vz = -Math.cos(trackRad) * gsMs;

    track.liveTargetPos.set(x, altM, z);
    track.liveVel.set(vx, vRateMs, vz);
    if (!track.liveActive) {
      // First lock onto a live track: snap cleanly and re-seed jet contrail.
      track.pos.copy(track.liveTargetPos);
      track.vel.copy(track.liveVel);
      this.seedContrail(track);
    }
    track.liveActive = true;
    track.liveUpdatedMs = nowMs;
  }

  public update(
    dt: number,
    elapsed: number,
    camPos: THREE.Vector3,
    isNightFactor: number
  ): AudibleAircraftInfo | null {
    const night = THREE.MathUtils.clamp(isNightFactor, 0, 1);
    const nowMs = Date.now();
    const safeDt = Math.min(0.25, Math.max(0, dt));

    let bestDistM = Infinity;
    let bestTrack: AircraftTrack | null = null;
    let bestDoppler = 1;
    let bestDelayedX = 0;
    let bestDelayedY = 0;
    let bestDelayedZ = 0;

    for (const track of this.tracks) {
      if (track.liveActive && nowMs - track.liveUpdatedMs > ADSB_STALE_MS) {
        track.liveActive = false;
        computeCorridorPosition(track.corridor, track.sAlong, track.pos, track.vel);
        this.seedContrail(track);
      }

      if (track.liveActive) {
        track.liveTargetPos.addScaledVector(track.liveVel, safeDt);
        track.pos.lerp(track.liveTargetPos, Math.min(1, safeDt * 1.4));
        track.vel.lerp(track.liveVel, Math.min(1, safeDt * 2.0));
      } else {
        track.sAlong += track.corridor.speedMs * safeDt;
        if (track.sAlong > track.corridor.halfLenM) {
          track.sAlong = -track.corridor.halfLenM;
          computeCorridorPosition(track.corridor, track.sAlong, track.pos, track.vel);
          this.seedContrail(track);
        } else {
          computeCorridorPosition(track.corridor, track.sAlong, track.pos, track.vel);
        }
      }

      track.mesh.position.copy(track.pos);
      const horizSpeed = Math.hypot(track.vel.x, track.vel.z);
      if (horizSpeed > 0.1) {
        track.mesh.rotation.y = Math.atan2(track.vel.x, track.vel.z);
        track.mesh.rotation.x = -Math.atan2(track.vel.y, horizSpeed);
      }

      if (track.propGroup) {
        track.propGroup.rotation.z = elapsed * 58 + track.beaconPhase * 6.28;
      }

      // Beacon & strobe pulses (brighter and larger at night for sky realism).
      const beaconCycle = (elapsed * 0.92 + track.beaconPhase) % 1;
      const beaconFlash = beaconCycle < 0.085 ? 1 : 0;
      const strobeCycle = (elapsed * 0.8 + track.beaconPhase * 1.37) % 1;
      const strobeFlash =
        strobeCycle < 0.05 || (strobeCycle > 0.11 && strobeCycle < 0.16) ? 1 : 0;

      const lightScale = THREE.MathUtils.lerp(1.0, 2.25, night);
      track.bellyBeacon.visible = beaconFlash > 0.5;
      track.bellyBeacon.scale.setScalar(beaconFlash ? lightScale * 1.15 : 0.001);
      track.bellyMat.opacity = THREE.MathUtils.lerp(0.75, 1.0, night);

      track.tailStrobe.visible = strobeFlash > 0.5;
      track.tailStrobe.scale.setScalar(strobeFlash ? lightScale * 1.25 : 0.001);
      track.strobeMat.opacity = THREE.MathUtils.lerp(0.8, 1.0, night);

      const navScale = THREE.MathUtils.lerp(0.95, 1.85, night);
      track.portNav.scale.setScalar(navScale);
      track.stbdNav.scale.setScalar(navScale);
      track.portMat.opacity = THREE.MathUtils.lerp(0.45, 0.98, night);
      track.stbdMat.opacity = THREE.MathUtils.lerp(0.45, 0.98, night);

      if (track.isJet) {
        this.updateContrail(track, night);
      }

      // Acoustic propagation delay & radial Doppler at 343 m/s.
      this.tmpDelta.subVectors(camPos, track.pos);
      const distM = this.tmpDelta.length();
      if (distM <= AUDIBLE_RADIUS_M && distM < bestDistM) {
        const delayS = distM / SPEED_OF_SOUND;
        this.tmpDelayed.copy(track.pos).addScaledVector(track.vel, -delayS);
        if (distM > 1e-3) {
          this.tmpDirToCam.copy(this.tmpDelta).divideScalar(distM);
        } else {
          this.tmpDirToCam.set(0, -1, 0);
        }
        const vRadial = track.vel.dot(this.tmpDirToCam);
        const dopplerRatio = THREE.MathUtils.clamp(
          SPEED_OF_SOUND / Math.max(80, SPEED_OF_SOUND - vRadial),
          0.72,
          1.38
        );

        bestDistM = distM;
        bestTrack = track;
        bestDoppler = dopplerRatio;
        bestDelayedX = this.tmpDelayed.x;
        bestDelayedY = this.tmpDelayed.y;
        bestDelayedZ = this.tmpDelayed.z;
      }
    }

    if (!bestTrack) return null;
    this.audibleOut.pos.set(bestDelayedX, bestDelayedY, bestDelayedZ);
    this.audibleOut.dopplerRatio = bestDoppler;
    this.audibleOut.distanceM = bestDistM;
    this.audibleOut.isJet = bestTrack.isJet;
    return this.audibleOut;
  }

  public dispose(): void {
    this.disposed = true;
    if (this.pollTimer !== null && typeof window !== 'undefined') {
      window.clearTimeout(this.pollTimer);
      this.pollTimer = null;
    }
    if (this.activeAbort) {
      this.activeAbort.abort();
      this.activeAbort = null;
    }

    for (const track of this.tracks) {
      this.group.remove(track.mesh);
      track.bellyMat.dispose();
      track.strobeMat.dispose();
      track.portMat.dispose();
      track.stbdMat.dispose();
      if (track.contrailMesh) {
        this.group.remove(track.contrailMesh);
        (track.contrailMesh.material as THREE.Material).dispose();
      }
      if (track.contrailGeo) {
        track.contrailGeo.dispose();
      }
    }
    this.tracks.length = 0;

    for (const geo of this.sharedGeos) {
      geo.dispose();
    }
    this.sharedGeos.length = 0;

    for (const mat of this.sharedMats) {
      mat.dispose();
    }
    this.sharedMats.length = 0;
  }
}
