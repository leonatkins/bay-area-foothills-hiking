import * as THREE from 'three';

export const SPEED_OF_SOUND_MPS = 343;
export const MAX_VISIBLE_AIRCRAFT = 2;

export interface Vec3Like {
  x: number;
  y: number;
  z: number;
}

export interface AircraftAcousticTarget {
  delayedPos: Vec3Like;
  dopplerRatio: number;
  distanceM: number;
  gain: number;
  isJet: boolean;
}

interface RawLiveAircraft {
  hex?: string;
  flight?: string;
  lat: number;
  lon: number;
  altM: number;
  gsMps?: number;
  trackDeg?: number;
  category?: string;
}

/**
 * Converts geodetic (lat, lon, altM MSL) to canonical Three.js ENU coordinates:
 *   +X = East, +Y = Up (relative to trail midElevM), -Z = North (+Z = South).
 */
export function gpsToLocalENU(
  lat: number,
  lon: number,
  altM: number,
  originLat: number,
  originLon: number,
  midElevM: number
): Vec3Like {
  const latRad = (originLat * Math.PI) / 180;
  const mPerDegLat = 111132.95 - 559.82 * Math.cos(2 * latRad);
  const mPerDegLon = 111412.84 * Math.cos(latRad);
  const east = (lon - originLon) * mPerDegLon;
  const north = (lat - originLat) * mPerDegLat;
  return {
    x: east,
    y: altM - midElevM,
    z: -north,
  };
}

/**
 * Exact 343 m/s acoustic propagation delay & classical Doppler shift.
 * Sound heard NOW at listenerPos was emitted at delayedPos = aircraftPos - aircraftVel * (d / c).
 */
export function computeAcousticDelayAndDoppler(
  aircraftPos: Vec3Like,
  aircraftVel: Vec3Like,
  listenerPos: Vec3Like,
  speedOfSound = SPEED_OF_SOUND_MPS
): { delaySec: number; delayedPos: Vec3Like; dopplerRatio: number; distanceM: number; gain: number } {
  const rx = aircraftPos.x - listenerPos.x;
  const ry = aircraftPos.y - listenerPos.y;
  const rz = aircraftPos.z - listenerPos.z;
  const distanceM = Math.hypot(rx, ry, rz);
  const delaySec = distanceM / speedOfSound;
  const delayedPos: Vec3Like = {
    x: aircraftPos.x - aircraftVel.x * delaySec,
    y: aircraftPos.y - aircraftVel.y * delaySec,
    z: aircraftPos.z - aircraftVel.z * delaySec,
  };
  const lx = listenerPos.x - delayedPos.x;
  const ly = listenerPos.y - delayedPos.y;
  const lz = listenerPos.z - delayedPos.z;
  const lLen = Math.max(1e-3, Math.hypot(lx, ly, lz));
  const vRadial = (aircraftVel.x * lx + aircraftVel.y * ly + aircraftVel.z * lz) / lLen;
  const rawRatio = speedOfSound / Math.max(40, speedOfSound - vRadial);
  const dopplerRatio = Math.max(0.72, Math.min(1.38, rawRatio));
  const gain = Math.max(0, Math.min(1, 1 / (1 + Math.pow(distanceM / 420, 1.65))));
  return { delaySec, delayedPos, dopplerRatio, distanceM, gain };
}

interface ActiveFlight {
  group: THREE.Group;
  navStrobe: THREE.Mesh;
  contrail?: THREE.Mesh;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  isJet: boolean;
  isFallback: boolean;
  orbitPhase: number;
}

function buildAircraftMesh(isJet: boolean): { group: THREE.Group; navStrobe: THREE.Mesh; contrail?: THREE.Mesh } {
  const g = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({
    color: isJet ? 0xe7ebf0 : 0xdfe4e8,
    roughness: 0.42,
    metalness: 0.35,
  });
  const accentMat = new THREE.MeshStandardMaterial({
    color: isJet ? 0x264b75 : 0x8d3528,
    roughness: 0.55,
    metalness: 0.25,
  });

  if (isJet) {
    // Swept-wing airliner (~40m scale for readable silhouette at 3-4 km)
    const fuselage = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 2.0, 38, 10), bodyMat);
    fuselage.rotation.x = Math.PI / 2;
    g.add(fuselage);

    const nose = new THREE.Mesh(new THREE.ConeGeometry(2.2, 6, 10), bodyMat);
    nose.rotation.x = -Math.PI / 2;
    nose.position.z = -22;
    g.add(nose);

    const wingGeo = new THREE.BoxGeometry(36, 0.7, 5.2);
    const wingL = new THREE.Mesh(new THREE.BoxGeometry(19, 0.65, 5.0), bodyMat);
    wingL.position.set(-10, -0.4, 2);
    wingL.rotation.y = 0.42;
    const wingR = new THREE.Mesh(new THREE.BoxGeometry(19, 0.65, 5.0), bodyMat);
    wingR.position.set(10, -0.4, 2);
    wingR.rotation.y = -0.42;
    wingGeo.dispose();
    g.add(wingL, wingR);

    for (const sx of [-7.5, 7.5]) {
      const eng = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 1.0, 4.8, 8), accentMat);
      eng.rotation.x = Math.PI / 2;
      eng.position.set(sx, -1.7, 0.4);
      g.add(eng);
    }

    const tail = new THREE.Mesh(new THREE.BoxGeometry(13, 0.5, 3.2), bodyMat);
    tail.position.set(0, 0.4, 16);
    const fin = new THREE.Mesh(new THREE.BoxGeometry(0.6, 7.2, 5.2), accentMat);
    fin.position.set(0, 4.0, 15.5);
    fin.rotation.x = 0.36;
    g.add(tail, fin);
  } else {
    // High-wing GA Cessna silhouette
    const fuselage = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 0.42, 9.2, 8), bodyMat);
    fuselage.rotation.x = Math.PI / 2;
    g.add(fuselage);
    const wing = new THREE.Mesh(new THREE.BoxGeometry(12.2, 0.25, 1.9), accentMat);
    wing.position.set(0, 0.72, -0.4);
    g.add(wing);
    const tail = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.16, 1.0), bodyMat);
    tail.position.set(0, 0.25, 4.1);
    const fin = new THREE.Mesh(new THREE.BoxGeometry(0.18, 2.0, 1.4), accentMat);
    fin.position.set(0, 1.0, 4.0);
    g.add(tail, fin);
  }

  // Wingtip navigation lights (red port, green starboard) + white belly strobe
  const span = isJet ? 18.2 : 6.2;
  const redNav = new THREE.Mesh(
    new THREE.SphereGeometry(isJet ? 0.85 : 0.38, 6, 6),
    new THREE.MeshBasicMaterial({ color: 0xff2b20 })
  );
  redNav.position.set(-span, 0, isJet ? 5.6 : -0.4);
  const greenNav = new THREE.Mesh(
    new THREE.SphereGeometry(isJet ? 0.85 : 0.38, 6, 6),
    new THREE.MeshBasicMaterial({ color: 0x20e660 })
  );
  greenNav.position.set(span, 0, isJet ? 5.6 : -0.4);
  const navStrobe = new THREE.Mesh(
    new THREE.SphereGeometry(isJet ? 1.1 : 0.45, 6, 6),
    new THREE.MeshBasicMaterial({ color: 0xffffff })
  );
  navStrobe.position.set(0, isJet ? -2.2 : -0.9, 1);
  g.add(redNav, greenNav, navStrobe);

  let contrail: THREE.Mesh | undefined;
  if (isJet) {
    const cGeo = new THREE.PlaneGeometry(5.5, 460);
    cGeo.rotateX(-Math.PI / 2);
    cGeo.translate(0, 0, 248);
    const cMat = new THREE.MeshBasicMaterial({
      color: 0xf4f7fb,
      transparent: true,
      opacity: 0.24,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    contrail = new THREE.Mesh(cGeo, cMat);
    g.add(contrail);
  }

  g.frustumCulled = false;
  return { group: g, navStrobe, contrail };
}

/**
 * Sparse live 3D GPS Airspace overhead (capped at MAX_VISIBLE_AIRCRAFT = 2):
 * polls /api/aircraft every 20s; falls back cleanly to 1 high-altitude SFO jet corridor
 * + 1 distant PAO/SQL general-aviation loop when offline or in QA.
 */
export class AirspaceSystem {
  public readonly group = new THREE.Group();
  private readonly flights: ActiveFlight[] = [];
  private readonly originLat: number;
  private readonly originLon: number;
  private readonly midElevM: number;
  private pollTimer = 0.5;
  private liveActive = false;
  private disposed = false;

  constructor(originLat: number, originLon: number, midElevM: number) {
    this.group.name = 'AirspaceSystem';
    this.originLat = originLat;
    this.originLon = originLon;
    this.midElevM = midElevM;
    this.spawnFallbackCorridors();
  }

  private clearFlights(): void {
    for (const f of this.flights) {
      this.group.remove(f.group);
      f.group.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.geometry?.dispose();
          if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
          else obj.material?.dispose();
        }
      });
    }
    this.flights.length = 0;
  }

  private spawnFallbackCorridors(): void {
    this.clearFlights();
    // 1. One serene high-altitude SFO arrival/overflight jet corridor (~4,100 m MSL)
    const jet = buildAircraftMesh(true);
    this.group.add(jet.group);
    this.flights.push({
      ...jet,
      pos: new THREE.Vector3(-4200, 4100 - this.midElevM, -6200),
      vel: new THREE.Vector3(165, 0, -45),
      isJet: true,
      isFallback: true,
      orbitPhase: 0.35,
    });

    // 2. One distant PAO/SQL general-aviation Cessna (>1.9 km east over the valley, ~1,150 m MSL)
    const ga = buildAircraftMesh(false);
    this.group.add(ga.group);
    this.flights.push({
      ...ga,
      pos: new THREE.Vector3(2400, 1150 - this.midElevM, -1800),
      vel: new THREE.Vector3(0, 0, -56),
      isJet: false,
      isFallback: true,
      orbitPhase: 1.9,
    });
  }

  private async pollLiveAircraft(): Promise<void> {
    if (this.disposed || typeof window === 'undefined' || window.location.protocol === 'file:') return;
    try {
      const res = await fetch(`/api/aircraft?lat=${this.originLat.toFixed(4)}&lon=${this.originLon.toFixed(4)}`);
      if (!res.ok) return;
      const data = (await res.json()) as { aircraft?: RawLiveAircraft[] };
      const list = Array.isArray(data?.aircraft) ? data.aircraft : [];
      if (this.disposed || list.length === 0) return;

      const nearby = list
        .map((ac) => {
          const enu = gpsToLocalENU(ac.lat, ac.lon, ac.altM, this.originLat, this.originLon, this.midElevM);
          return { ac, enu, dist: Math.hypot(enu.x, enu.z) };
        })
        .filter((e) => e.enu.y > 180 && e.dist < 18000)
        .sort((a, b) => a.dist - b.dist)
        .slice(0, MAX_VISIBLE_AIRCRAFT);

      if (nearby.length === 0) return;
      this.liveActive = true;
      this.clearFlights();
      for (const { ac, enu } of nearby) {
        const isJet = (ac.gsMps ?? 0) > 85 || ac.altM > 2200;
        const speed = Math.max(35, ac.gsMps ?? (isJet ? 160 : 56));
        const trk = ((ac.trackDeg ?? 0) * Math.PI) / 180;
        const mesh = buildAircraftMesh(isJet);
        this.group.add(mesh.group);
        this.flights.push({
          ...mesh,
          pos: new THREE.Vector3(enu.x, enu.y, enu.z),
          vel: new THREE.Vector3(Math.sin(trk) * speed, 0, -Math.cos(trk) * speed),
          isJet,
          isFallback: false,
          orbitPhase: 0,
        });
      }
    } catch {
      // Keep fallback corridors silently when offline.
    }
  }

  public update(dt: number, elapsed: number, _listenerPos: Vec3Like, isNightFactor: number): void {
    this.pollTimer -= dt;
    if (this.pollTimer <= 0) {
      this.pollTimer = 20;
      void this.pollLiveAircraft();
    }

    const strobeOn = Math.sin(elapsed * 5.2) > 0.88;
    for (const f of this.flights) {
      if (f.isFallback && !this.liveActive) {
        if (f.isJet) {
          // Long slow diagonal high-altitude SFO corridor pass, wrapping every ~150s
          const u = ((elapsed * 0.0065 + f.orbitPhase) % 1) * 2 - 1;
          const nx = u * 11500;
          const nz = -5200 + u * 2800;
          const ny = 4100 - this.midElevM;
          f.vel.set(152, 0, 37);
          f.pos.set(nx, ny, nz);
        } else {
          // Gentle distant PAO/SQL valley oval >1.9 km east
          const a = elapsed * 0.022 + f.orbitPhase;
          const rx = 1450;
          const rz = 2900;
          const cx = 3450;
          const cz = -1600;
          f.pos.set(cx + Math.cos(a) * rx, 1150 - this.midElevM, cz + Math.sin(a) * rz);
          f.vel.set(-Math.sin(a) * rx * 0.022, 0, Math.cos(a) * rz * 0.022);
        }
      } else {
        f.pos.addScaledVector(f.vel, dt);
      }

      f.group.position.copy(f.pos);
      if (f.vel.lengthSq() > 0.1) {
        f.group.rotation.y = Math.atan2(-f.vel.x, -f.vel.z);
      }
      f.navStrobe.visible = strobeOn || isNightFactor > 0.3;
      if (f.contrail) {
        const mat = f.contrail.material as THREE.MeshBasicMaterial;
        mat.opacity = isNightFactor > 0.55 ? 0.04 : 0.22;
      }
    }
  }

  public getAircraftCount(): number {
    return this.flights.length;
  }

  public getLoudestAcousticTarget(listenerPos: Vec3Like): AircraftAcousticTarget | null {
    let best: AircraftAcousticTarget | null = null;
    for (const f of this.flights) {
      const ac = computeAcousticDelayAndDoppler(f.pos, f.vel, listenerPos);
      if (!best || ac.gain > best.gain) {
        best = {
          delayedPos: ac.delayedPos,
          dopplerRatio: ac.dopplerRatio,
          distanceM: ac.distanceM,
          gain: ac.gain,
          isJet: f.isJet,
        };
      }
    }
    return best;
  }

  public dispose(): void {
    this.disposed = true;
    this.clearFlights();
  }
}
