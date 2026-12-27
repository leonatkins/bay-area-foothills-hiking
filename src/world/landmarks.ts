import * as THREE from 'three';
import { ResolvedLandmark } from '../types';
import { TrailTerrain } from './terrain';
import { CollisionWorld } from './colliders';
import { materialLibrary } from './materialLibrary';

export interface InteractableBulletin {
  id: string;
  landmarkName: string;
  position: THREE.Vector3;
  paperStackMesh: THREE.Mesh;
}

export interface InteractableBench {
  id: string;
  landmarkName: string;
  seatPosition: THREE.Vector3;
  lookDirX: number;
  lookDirZ: number;
}

export interface LandmarksBuildResult {
  group: THREE.Group;
  bulletins: InteractableBulletin[];
  benches: InteractableBench[];
  beacons: THREE.Mesh[];
}

function pbrWood(tint = 0x9c7b5c): THREE.MeshStandardMaterial {
  const tex = materialLibrary.getCedarWood();
  return new THREE.MeshStandardMaterial({
    color: tint,
    map: tex.map,
    normalMap: tex.normalMap,
    normalScale: new THREE.Vector2(1.0, 1.0),
    roughnessMap: tex.roughnessMap,
    roughness: 0.85,
    metalness: 0.02,
  });
}

function pbrStone(tint = 0xb8b2a8): THREE.MeshStandardMaterial {
  const tex = materialLibrary.getStone();
  return new THREE.MeshStandardMaterial({
    color: tint,
    map: tex.map,
    normalMap: tex.normalMap,
    normalScale: new THREE.Vector2(1.15, 1.15),
    roughnessMap: tex.roughnessMap,
    roughness: 0.9,
    metalness: 0.02,
  });
}

function pbrShingle(tint = 0x928a7f): THREE.MeshStandardMaterial {
  const tex = materialLibrary.getShingleRoof();
  return new THREE.MeshStandardMaterial({
    color: tint,
    map: tex.map,
    normalMap: tex.normalMap,
    normalScale: new THREE.Vector2(1.2, 1.2),
    roughnessMap: tex.roughnessMap,
    roughness: 0.9,
  });
}

function pbrBrick(tint = 0xc9bcb2): THREE.MeshStandardMaterial {
  const tex = materialLibrary.getBrickWall();
  return new THREE.MeshStandardMaterial({
    color: tint,
    map: tex.map,
    normalMap: tex.normalMap,
    normalScale: new THREE.Vector2(1.3, 1.3),
    roughnessMap: tex.roughnessMap,
    roughness: 0.88,
  });
}

function pbrCorrugated(tint = 0xdce2e6): THREE.MeshStandardMaterial {
  const tex = materialLibrary.getCorrugatedMetal();
  return new THREE.MeshStandardMaterial({
    color: tint,
    map: tex.map,
    normalMap: tex.normalMap,
    normalScale: new THREE.Vector2(1.2, 1.2),
    roughnessMap: tex.roughnessMap,
    roughness: 0.48,
    metalness: 0.65,
  });
}

function metalMat(color: number, roughness = 0.34, metalness = 0.72): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness, metalness });
}

function glassMat(): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color: 0x263844,
    roughness: 0.12,
    metalness: 0.7,
  });
}

/** Detailed 150-ft Stanford Radio Telescope Dish + SRI equipment control building + perimeter fence */
function buildStanfordDish(
  lm: ResolvedLandmark,
  terrain: TrailTerrain,
  beacons: THREE.Mesh[]
): THREE.Group {
  const root = new THREE.Group();

  // Deep concrete pedestal pad anchored into hillside
  const pad = new THREE.Mesh(new THREE.CylinderGeometry(8.6, 11.2, 8.6, 16), pbrStone(0xc2beb6));
  pad.position.y = -3.2;
  pad.receiveShadow = true;
  root.add(pad);

  // Steel octagonal pedestal & cross-braced truss legs
  const tower = new THREE.Mesh(
    new THREE.CylinderGeometry(2.7, 4.3, 9.6, 14),
    metalMat(0x646e78, 0.45, 0.58)
  );
  tower.position.y = 5.4;
  tower.castShadow = true;
  tower.receiveShadow = true;
  root.add(tower);

  const legMat = metalMat(0x757f8a, 0.42, 0.62);
  for (let i = 0; i < 4; i++) {
    const angle = (i / 4) * Math.PI * 2 + Math.PI / 4;
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.46, 9.4, 8), legMat);
    leg.position.set(Math.cos(angle) * 3.45, 4.6, Math.sin(angle) * 3.45);
    leg.rotation.z = Math.cos(angle) * 0.25;
    leg.rotation.x = -Math.sin(angle) * 0.25;
    leg.castShadow = true;
    root.add(leg);
  }

  // Elevation yoke + counterweight drum + ribbed parabolic dish facing trail hiker
  const toTrailX = lm.teleportPos.x - lm.propPos.x;
  const toTrailZ = lm.teleportPos.z - lm.propPos.z;
  const worldYawToTrail = Math.atan2(toTrailX, toTrailZ);
  const trailAngle = Math.atan2(lm.tangent.x, lm.tangent.z);

  const dishPivot = new THREE.Group();
  dishPivot.position.y = 10.8;
  dishPivot.rotation.order = 'YXZ';
  dishPivot.rotation.y = worldYawToTrail - trailAngle;
  dishPivot.rotation.x = 0.88;
  root.add(dishPivot);

  const dishProfile: THREE.Vector2[] = [];
  const dishRadius = 15.0;
  for (let i = 0; i <= 16; i++) {
    const r = (i / 16) * dishRadius;
    const y = (r * r) / (dishRadius * 3.0);
    dishProfile.push(new THREE.Vector2(r, y));
  }
  const dishGeo = new THREE.LatheGeometry(dishProfile, 40);
  const dishMat = new THREE.MeshStandardMaterial({
    color: 0xf4f7fa,
    roughness: 0.42,
    metalness: 0.3,
    side: THREE.DoubleSide,
  });
  const dishBowl = new THREE.Mesh(dishGeo, dishMat);
  dishBowl.castShadow = true;
  dishBowl.receiveShadow = true;
  dishPivot.add(dishBowl);

  // Structural radial ribs across the concave dish surface
  const ribMat = metalMat(0xcfd6de, 0.45, 0.5);
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const rib = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.16, dishRadius * 0.96), ribMat);
    rib.position.set(Math.sin(a) * dishRadius * 0.48, 2.2, Math.cos(a) * dishRadius * 0.48);
    rib.rotation.y = a;
    rib.rotation.x = -0.3;
    dishPivot.add(rib);
  }

  const rim = new THREE.Mesh(
    new THREE.TorusGeometry(dishRadius, 0.26, 8, 40),
    metalMat(0xdbe2ea, 0.35, 0.55)
  );
  rim.rotation.x = Math.PI / 2;
  rim.position.y = (dishRadius * dishRadius) / (dishRadius * 3.0);
  dishPivot.add(rim);

  // Rear structural hub & steel counterweight drum
  const rearHub = new THREE.Mesh(
    new THREE.CylinderGeometry(4.4, 3.2, 2.0, 16),
    metalMat(0x7c8692, 0.45, 0.55)
  );
  rearHub.position.y = -0.9;
  dishPivot.add(rearHub);

  const counterWeight = new THREE.Mesh(
    new THREE.CylinderGeometry(2.2, 2.2, 2.4, 14),
    metalMat(0x4b535c, 0.55, 0.5)
  );
  counterWeight.position.y = -2.8;
  dishPivot.add(counterWeight);

  // Tripod feed-horn struts & Stanford-cardinal focal receiver
  const strutMat = metalMat(0xdce3eb, 0.38, 0.55);
  const focusY = 10.2;
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2;
    const bx = Math.cos(a) * 9.5;
    const bz = Math.sin(a) * 9.5;
    const by = (9.5 * 9.5) / (dishRadius * 3.0);
    const start = new THREE.Vector3(bx, by, bz);
    const end = new THREE.Vector3(0, focusY, 0);
    const dir = new THREE.Vector3().subVectors(end, start);
    const strut = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.24, dir.length(), 8), strutMat);
    strut.position.copy(start).addScaledVector(dir, 0.5);
    strut.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
    dishPivot.add(strut);
  }

  const receiver = new THREE.Mesh(
    new THREE.CylinderGeometry(0.95, 1.35, 2.2, 12),
    new THREE.MeshStandardMaterial({ color: 0xb83a2d, roughness: 0.48, metalness: 0.28 })
  );
  receiver.position.y = focusY;
  dishPivot.add(receiver);

  const beacon = new THREE.Mesh(
    new THREE.SphereGeometry(0.28, 10, 10),
    new THREE.MeshBasicMaterial({ color: 0xff3b2f })
  );
  beacon.position.y = focusY + 1.25;
  dishPivot.add(beacon);
  beacons.push(beacon);

  // SRI Radar Control Shack beside the pedestal (real building detail!)
  const cosR = Math.cos(trailAngle);
  const sinR = Math.sin(trailAngle);
  const hutLx = 9.5;
  const hutLz = 5.5;
  const hutWx = lm.propPos.x + hutLx * cosR + hutLz * sinR;
  const hutWz = lm.propPos.z - hutLx * sinR + hutLz * cosR;
  const hutY = terrain.getHeight(hutWx, hutWz) - (lm.propPos.y - 0.15);

  const shack = new THREE.Group();
  shack.position.set(hutLx, hutY, hutLz);
  const shackBase = new THREE.Mesh(new THREE.BoxGeometry(5.2, 3.2, 4.0), pbrStone(0xa8a49c));
  shackBase.position.y = -1.4;
  shack.add(shackBase);
  const shackBody = new THREE.Mesh(new THREE.BoxGeometry(4.8, 2.8, 3.6), pbrCorrugated(0xe4e6e2));
  shackBody.position.y = 1.4;
  shackBody.castShadow = true;
  shack.add(shackBody);
  const shackRoof = new THREE.Mesh(new THREE.BoxGeometry(5.3, 0.22, 4.1), metalMat(0x5b646d, 0.5, 0.6));
  shackRoof.position.y = 2.9;
  shackRoof.rotation.x = 0.06;
  shack.add(shackRoof);
  const shackDoor = new THREE.Mesh(new THREE.BoxGeometry(0.95, 2.05, 0.1), metalMat(0x4e5861, 0.55, 0.5));
  shackDoor.position.set(-1.1, 1.05, 1.82);
  shack.add(shackDoor);
  const shackWin = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.78, 0.1), glassMat());
  shackWin.position.set(1.0, 1.65, 1.82);
  shack.add(shackWin);
  root.add(shack);

  // Terrain-grounded chain-link perimeter fence posts + horizontal top rail
  const postMat = metalMat(0x5a626b, 0.55, 0.5);
  const fenceR = 14.2;
  const postTops: THREE.Vector3[] = [];
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    const lx = Math.cos(a) * fenceR;
    const lz = Math.sin(a) * fenceR;
    const wx = lm.propPos.x + lx * cosR + lz * sinR;
    const wz = lm.propPos.z - lx * sinR + lz * cosR;
    const localGroundY = terrain.getHeight(wx, wz) - (lm.propPos.y - 0.15);
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.07, 2.2, 6), postMat);
    post.position.set(lx, localGroundY + 0.9, lz);
    root.add(post);
    postTops.push(new THREE.Vector3(lx, localGroundY + 1.85, lz));
  }
  for (let i = 0; i < postTops.length; i++) {
    const a = postTops[i];
    const b = postTops[(i + 1) % postTops.length];
    const dir = new THREE.Vector3().subVectors(b, a);
    const rail = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, dir.length(), 6), postMat);
    rail.position.copy(a).addScaledVector(dir, 0.5);
    rail.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
    root.add(rail);
  }

  return root;
}

function buildMissionPeakPole(): THREE.Group {
  const g = new THREE.Group();
  const base = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 2.2, 3.2, 12), pbrStone(0xb2aca3));
  base.position.y = -0.8;
  base.receiveShadow = true;
  g.add(base);

  const cap = new THREE.Mesh(new THREE.IcosahedronGeometry(1.32, 1), pbrStone(0xa6a096));
  cap.scale.set(1.35, 0.45, 1.35);
  cap.position.y = 0.72;
  g.add(cap);

  const poleMat = metalMat(0xcbd5df, 0.34, 0.72);
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.22, 4.1, 14), poleMat);
  pole.position.y = 2.65;
  pole.castShadow = true;
  g.add(pole);

  const tubeMat = metalMat(0xdce5ee, 0.3, 0.78);
  const angles = [0.2, 1.45, 2.75, 4.1];
  angles.forEach((ang, idx) => {
    const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.85, 10), tubeMat);
    tube.rotation.z = Math.PI / 2;
    tube.rotation.y = ang;
    tube.position.set(0, 3.15 + idx * 0.32, 0);
    g.add(tube);
  });

  return g;
}

function buildGate(terrain: TrailTerrain): THREE.Group {
  const g = new THREE.Group();
  const wood = pbrWood(0x9a7757);
  const metal = metalMat(0x5a656e, 0.45, 0.65);

  const p1 = new THREE.Mesh(new THREE.BoxGeometry(0.28, 3.2, 0.28), wood);
  p1.position.set(-1.7, 0.7, 0);
  p1.castShadow = true;
  g.add(p1);

  const p2 = new THREE.Mesh(new THREE.BoxGeometry(0.28, 3.2, 0.28), wood);
  p2.position.set(1.7, 0.7, 0);
  p2.castShadow = true;
  g.add(p2);

  const rail1 = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.14, 0.12), metal);
  rail1.position.set(0, 1.15, 0);
  g.add(rail1);

  const rail2 = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.14, 0.12), metal);
  rail2.position.set(0, 0.65, 0);
  g.add(rail2);

  const signPost = new THREE.Mesh(new THREE.BoxGeometry(0.2, 3.1, 0.2), wood);
  signPost.position.set(2.5, 0.65, 0.2);
  g.add(signPost);

  const signTex = materialLibrary.createTrailheadSignTexture(terrain.trail);
  const signPanel = new THREE.Mesh(
    new THREE.BoxGeometry(1.75, 1.1, 0.12),
    [
      wood,
      wood,
      wood,
      wood,
      new THREE.MeshStandardMaterial({ map: signTex, roughness: 0.7 }),
      new THREE.MeshStandardMaterial({ map: signTex, roughness: 0.7 }),
    ]
  );
  signPanel.position.set(2.5, 1.75, 0.28);
  signPanel.castShadow = true;
  g.add(signPanel);

  return g;
}

/** Detailed Timber & Shingle Park Kiosk with exposed knee braces and glass display case */
function buildKiosk(terrain: TrailTerrain): THREE.Group {
  const g = new THREE.Group();
  const wood = pbrWood(0x8e6b4c);
  const darkWood = pbrWood(0x634832);
  const shingle = pbrShingle(0x80796d);
  const signTex = materialLibrary.createTrailheadSignTexture(terrain.trail);

  // Stone base plinths
  for (const x of [-1.3, 1.3]) {
    const plinth = new THREE.Mesh(new THREE.BoxGeometry(0.55, 1.8, 0.55), pbrStone(0xa6a096));
    plinth.position.set(x, -0.45, 0);
    g.add(plinth);

    const post = new THREE.Mesh(new THREE.BoxGeometry(0.24, 2.75, 0.24), wood);
    post.position.set(x, 1.48, 0);
    post.castShadow = true;
    g.add(post);

    // Diagonal timber knee braces supporting the gable roof
    const brace = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.75, 0.14), darkWood);
    brace.position.set(x * 0.78, 2.45, 0);
    brace.rotation.z = x > 0 ? 0.78 : -0.78;
    g.add(brace);
  }

  // Heavy horizontal tie beam
  const beam = new THREE.Mesh(new THREE.BoxGeometry(3.1, 0.2, 0.26), darkWood);
  beam.position.set(0, 2.68, 0);
  g.add(beam);

  // Framed glass display case housing the readable trailhead sign
  const frame = new THREE.Mesh(new THREE.BoxGeometry(2.44, 1.56, 0.2), darkWood);
  frame.position.set(0, 1.58, 0);
  frame.castShadow = true;
  g.add(frame);

  const panel = new THREE.Mesh(
    new THREE.BoxGeometry(2.26, 1.4, 0.22),
    [
      wood,
      wood,
      wood,
      wood,
      new THREE.MeshStandardMaterial({ map: signTex, roughness: 0.45 }),
      new THREE.MeshStandardMaterial({ map: signTex, roughness: 0.45 }),
    ]
  );
  panel.position.set(0, 1.58, 0);
  g.add(panel);

  // Shingled gable roof slopes + ridge cap
  const roofL = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.14, 1.45), shingle);
  roofL.position.set(0, 3.05, 0.55);
  roofL.rotation.x = 0.46;
  roofL.castShadow = true;
  g.add(roofL);

  const roofR = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.14, 1.45), shingle);
  roofR.position.set(0, 3.05, -0.55);
  roofR.rotation.x = -0.46;
  roofR.castShadow = true;
  g.add(roofR);

  const ridge = new THREE.Mesh(new THREE.BoxGeometry(3.46, 0.16, 0.22), darkWood);
  ridge.position.set(0, 3.38, 0);
  g.add(ridge);

  return g;
}

function buildBench(): THREE.Group {
  const g = new THREE.Group();
  const wood = pbrWood(0xa8825e);
  const darkWood = pbrWood(0x6e5138);

  // Multi-slat cedar seat & backrest
  for (const sz of [-0.14, 0.0, 0.14]) {
    const slat = new THREE.Mesh(new THREE.BoxGeometry(2.25, 0.065, 0.11), wood);
    slat.position.set(0, 0.54, sz);
    slat.castShadow = true;
    slat.receiveShadow = true;
    g.add(slat);
  }
  for (const sy of [0.8, 0.98]) {
    const backSlat = new THREE.Mesh(new THREE.BoxGeometry(2.25, 0.13, 0.06), wood);
    backSlat.position.set(0, sy, -0.24 - (sy - 0.8) * 0.18);
    backSlat.rotation.x = -0.18;
    backSlat.castShadow = true;
    g.add(backSlat);
  }

  for (const x of [-0.85, 0.85]) {
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.14, 1.25, 0.48), darkWood);
    leg.position.set(x, -0.05, 0);
    g.add(leg);
    const backPost = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.65, 0.1), darkWood);
    backPost.position.set(x, 0.8, -0.23);
    backPost.rotation.x = -0.16;
    g.add(backPost);
  }
  return g;
}

function buildOverlook(): THREE.Group {
  const g = new THREE.Group();
  const wood = pbrWood(0x9a7554);
  const plaque = new THREE.MeshStandardMaterial({ color: 0x35463a, roughness: 0.65 });

  for (const x of [-2.2, 0, 2.2]) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.18, 2.1, 0.18), wood);
    post.position.set(x, 0.2, 0);
    post.castShadow = true;
    g.add(post);
  }
  const topRail = new THREE.Mesh(new THREE.BoxGeometry(4.7, 0.12, 0.16), wood);
  topRail.position.set(0, 1.18, 0);
  g.add(topRail);

  const midRail = new THREE.Mesh(new THREE.BoxGeometry(4.7, 0.1, 0.12), wood);
  midRail.position.set(0, 0.68, 0);
  g.add(midRail);

  const stand = new THREE.Mesh(new THREE.BoxGeometry(0.14, 1.6, 0.14), metalMat(0x525a62, 0.5, 0.6));
  stand.position.set(1.2, 0.2, 0.6);
  g.add(stand);

  const board = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.62, 0.08), plaque);
  board.position.set(1.2, 1.02, 0.6);
  board.rotation.x = -0.65;
  g.add(board);

  return g;
}

function buildBridge(): THREE.Group {
  const g = new THREE.Group();
  const plankMat = pbrWood(0xa57f5c);
  const railMat = pbrWood(0x7c5d41);

  // Individual cross-laid bridge planks & stringers
  for (const sx of [-1.45, 0, 1.45]) {
    const stringer = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.28, 6.6), railMat);
    stringer.position.set(sx, 0.04, 0);
    g.add(stringer);
  }
  for (let i = 0; i < 16; i++) {
    const z = -3.0 + (i / 15) * 6.0;
    const plank = new THREE.Mesh(new THREE.BoxGeometry(3.85, 0.09, 0.34), plankMat);
    plank.position.set(0, 0.21, z);
    plank.receiveShadow = true;
    plank.castShadow = true;
    g.add(plank);
  }

  for (const side of [-1.82, 1.82]) {
    for (const z of [-2.7, -0.9, 0.9, 2.7]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.16, 1.8, 0.16), railMat);
      post.position.set(side, 0.5, z);
      post.castShadow = true;
      g.add(post);
    }
    const topRail = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.1, 6.0), railMat);
    topRail.position.set(side, 1.35, 0);
    g.add(topRail);
    const midRail = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.09, 5.8), railMat);
    midRail.position.set(side, 0.84, 0);
    g.add(midRail);
  }
  return g;
}

function buildLakeDock(): THREE.Group {
  const g = new THREE.Group();
  const wood = pbrWood(0x9a7755);
  const dock = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.24, 5.4), wood);
  dock.position.y = 0.55;
  dock.castShadow = true;
  g.add(dock);

  for (const x of [-1.2, 1.2]) {
    for (const z of [-2.2, 0, 2.2]) {
      const piling = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.14, 2.2, 8), pbrWood(0x634a33));
      piling.position.set(x, -0.2, z);
      g.add(piling);
    }
  }
  return g;
}

function buildSignpost(lm: ResolvedLandmark, terrain: TrailTerrain): THREE.Group {
  const g = new THREE.Group();
  const wood = pbrWood(0x8a6749);
  const post = new THREE.Mesh(new THREE.BoxGeometry(0.22, 3.3, 0.22), wood);
  post.position.y = 0.85;
  post.castShadow = true;
  g.add(post);

  const lms = terrain.landmarks;
  const idx = lms.findIndex((x) => x.def.id === lm.def.id);
  const nextLm = lms[(idx + 1) % lms.length];
  const prevLm = lms[(idx - 1 + lms.length) % lms.length];
  const nextDist = Math.max(0.2, Math.abs(nextLm.mileMarker - lm.mileMarker));
  const prevDist = Math.max(0.2, Math.abs(lm.mileMarker - prevLm.mileMarker));

  const tex1 = materialLibrary.createSignBladeTexture(nextLm.def.name, nextDist);
  const blade1 = new THREE.Mesh(
    new THREE.BoxGeometry(1.45, 0.28, 0.08),
    [
      wood,
      wood,
      wood,
      wood,
      new THREE.MeshStandardMaterial({ map: tex1, roughness: 0.75 }),
      new THREE.MeshStandardMaterial({ map: tex1, roughness: 0.75 }),
    ]
  );
  blade1.position.set(0.55, 2.18, 0.1);
  blade1.rotation.y = 0.22;
  g.add(blade1);

  const tex2 = materialLibrary.createSignBladeTexture(prevLm.def.name, prevDist);
  const blade2 = new THREE.Mesh(
    new THREE.BoxGeometry(1.35, 0.28, 0.08),
    [
      wood,
      wood,
      wood,
      wood,
      new THREE.MeshStandardMaterial({ map: tex2, roughness: 0.75 }),
      new THREE.MeshStandardMaterial({ map: tex2, roughness: 0.75 }),
    ]
  );
  blade2.position.set(-0.5, 1.82, -0.08);
  blade2.rotation.y = -0.32;
  g.add(blade2);

  return g;
}

function buildSummitMarker(): THREE.Group {
  const g = new THREE.Group();
  const rock = pbrStone(0xa8a298);
  const bronze = metalMat(0xb68d4c, 0.35, 0.75);

  const c1 = new THREE.Mesh(new THREE.IcosahedronGeometry(1.2, 1), rock);
  c1.scale.set(1.35, 0.7, 1.25);
  c1.position.y = 0.3;
  c1.castShadow = true;
  g.add(c1);

  const c2 = new THREE.Mesh(new THREE.IcosahedronGeometry(0.75, 1), rock);
  c2.scale.set(1.1, 0.7, 1.1);
  c2.position.y = 1.05;
  g.add(c2);

  const post = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.11, 2.6, 8), pbrWood(0x7c5f43));
  post.position.set(0.95, 0.9, 0.3);
  post.castShadow = true;
  g.add(post);

  const disk = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.08, 16), bronze);
  disk.position.set(0, 1.56, 0);
  g.add(disk);
  return g;
}

/** Authentic Historic Deer Hollow Farm Red Barn with pitched cedar shingle gable roof, X-braced doors, windows, loft & corral fence */
function buildBarn(): THREE.Group {
  const g = new THREE.Group();
  const redWood = pbrWood(0x9a3329);
  const trim = new THREE.MeshStandardMaterial({ color: 0xeee8d8, roughness: 0.78 });
  const shingle = pbrShingle(0x766e64);
  const fenceWood = pbrWood(0x886c52);

  // Heavy river-stone foundation wall anchored deep into sloped terrain
  const base = new THREE.Mesh(new THREE.BoxGeometry(9.6, 3.8, 7.6), pbrStone(0x9a948a));
  base.position.y = -1.65;
  base.receiveShadow = true;
  g.add(base);

  // Main barn body
  const body = new THREE.Mesh(new THREE.BoxGeometry(9.2, 4.4, 7.2), redWood);
  body.position.y = 2.4;
  body.castShadow = true;
  body.receiveShadow = true;
  g.add(body);

  // Triangular front & rear gable end walls (custom extruded prism so it looks like a real gable!)
  const gableShape = new THREE.Shape();
  gableShape.moveTo(-4.6, 0);
  gableShape.lineTo(4.6, 0);
  gableShape.lineTo(0, 2.75);
  gableShape.closePath();
  const gableGeo = new THREE.ExtrudeGeometry(gableShape, { depth: 7.2, bevelEnabled: false });
  gableGeo.translate(0, 4.6, -3.6);
  const gableMesh = new THREE.Mesh(gableGeo, redWood);
  gableMesh.castShadow = true;
  g.add(gableMesh);

  // Overhanging pitched shingle roof planes (left & right slopes) + ridge cap
  const slopeLen = Math.hypot(4.95, 2.95);
  const slopeAngle = Math.atan2(2.75, 4.6);
  const roofL = new THREE.Mesh(new THREE.BoxGeometry(slopeLen, 0.18, 8.1), shingle);
  roofL.position.set(-2.45, 5.95, 0);
  roofL.rotation.z = slopeAngle;
  roofL.castShadow = true;
  g.add(roofL);

  const roofR = new THREE.Mesh(new THREE.BoxGeometry(slopeLen, 0.18, 8.1), shingle);
  roofR.position.set(2.45, 5.95, 0);
  roofR.rotation.z = -slopeAngle;
  roofR.castShadow = true;
  g.add(roofR);

  const ridge = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.24, 8.2), trim);
  ridge.position.set(0, 7.42, 0);
  g.add(ridge);

  // Hay hoist beam projecting from front gable peak
  const hoist = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.22, 1.4), fenceWood);
  hoist.position.set(0, 6.8, 4.0);
  g.add(hoist);

  // Corner white trim boards
  for (const cx of [-4.58, 4.58]) {
    for (const cz of [-3.58, 3.58]) {
      const trimPost = new THREE.Mesh(new THREE.BoxGeometry(0.24, 4.45, 0.24), trim);
      trimPost.position.set(cx, 2.42, cz);
      g.add(trimPost);
    }
  }

  // Front double X-braced sliding barn doors
  const doorFrame = new THREE.Mesh(new THREE.BoxGeometry(3.2, 3.15, 0.18), trim);
  doorFrame.position.set(0, 1.75, 3.62);
  g.add(doorFrame);
  for (const side of [-0.74, 0.74]) {
    const panel = new THREE.Mesh(new THREE.BoxGeometry(1.38, 2.9, 0.22), redWood);
    panel.position.set(side, 1.75, 3.63);
    g.add(panel);
    // Crisp white diagonal X-brace per door leaf
    for (const sign of [-1, 1]) {
      const diag = new THREE.Mesh(new THREE.BoxGeometry(0.14, 2.9, 0.26), trim);
      diag.position.set(side, 1.75, 3.64);
      diag.rotation.z = sign * 0.42;
      g.add(diag);
    }
  }

  // Upper hay-loft window with white frame
  const loftFrame = new THREE.Mesh(new THREE.BoxGeometry(1.45, 1.35, 0.16), trim);
  loftFrame.position.set(0, 5.3, 3.62);
  g.add(loftFrame);
  const loftGlass = new THREE.Mesh(new THREE.BoxGeometry(1.18, 1.08, 0.2), glassMat());
  loftGlass.position.set(0, 5.3, 3.63);
  g.add(loftGlass);

  // Side mullioned windows (2 on each side wall)
  for (const side of [-1, 1]) {
    for (const wz of [-1.6, 1.6]) {
      const wf = new THREE.Mesh(new THREE.BoxGeometry(0.16, 1.15, 1.1), trim);
      wf.position.set(side * 4.62, 2.6, wz);
      g.add(wf);
      const wg = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.92, 0.88), glassMat());
      wg.position.set(side * 4.63, 2.6, wz);
      g.add(wg);
      const mullionH = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.08, 0.92), trim);
      mullionH.position.set(side * 4.64, 2.6, wz);
      g.add(mullionH);
    }
  }

  // Rustic wooden split-rail corral fence extending beside barn
  for (let i = 0; i < 4; i++) {
    const fx = 5.4 + i * 2.1;
    const fPost = new THREE.Mesh(new THREE.BoxGeometry(0.18, 1.9, 0.18), fenceWood);
    fPost.position.set(fx, 0.45, 2.6);
    g.add(fPost);
  }
  for (const ry of [0.65, 1.15]) {
    const fRail = new THREE.Mesh(new THREE.BoxGeometry(6.8, 0.1, 0.1), fenceWood);
    fRail.position.set(8.5, ry, 2.6);
    g.add(fRail);
  }

  return g;
}

function buildRockCairn(): THREE.Group {
  const g = new THREE.Group();
  const serp = pbrStone(0x749080);
  const sizes: [number, number, number, number][] = [
    [0, 0.8, 0, 2.15],
    [-1.4, 0.55, 0.9, 1.4],
    [1.3, 0.65, -0.7, 1.55],
    [0.2, 2.1, -0.1, 1.15],
  ];
  for (const [x, y, z, s] of sizes) {
    const r = new THREE.Mesh(new THREE.IcosahedronGeometry(s, 1), serp);
    r.position.set(x, y, z);
    r.scale.set(1.2, 0.8, 1.0);
    r.castShadow = true;
    g.add(r);
  }
  return g;
}

/** Realistic Black Mountain Communications Station (corrugated steel hut + lattice microwave tower) */
function buildRadioTower(beacons: THREE.Mesh[]): THREE.Group {
  const g = new THREE.Group();

  // Concrete equipment pad
  const pad = new THREE.Mesh(new THREE.BoxGeometry(10.0, 2.8, 6.2), pbrStone(0xaba69e));
  pad.position.set(-0.6, -1.2, 0);
  pad.receiveShadow = true;
  g.add(pad);

  // Corrugated steel relay building with sloped roof, recessed door, AC vent unit
  const shed = new THREE.Mesh(new THREE.BoxGeometry(4.8, 3.0, 3.8), pbrCorrugated(0xd8dde0));
  shed.position.set(-2.8, 1.65, 0);
  shed.castShadow = true;
  g.add(shed);

  const roof = new THREE.Mesh(new THREE.BoxGeometry(5.2, 0.2, 4.2), metalMat(0x5a626b, 0.5, 0.6));
  roof.position.set(-2.8, 3.22, 0);
  roof.rotation.x = 0.08;
  g.add(roof);

  const door = new THREE.Mesh(new THREE.BoxGeometry(0.98, 2.1, 0.12), metalMat(0x4b535c, 0.5, 0.6));
  door.position.set(-3.6, 1.2, 1.92);
  g.add(door);

  const acUnit = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.9, 0.55), metalMat(0x88929b, 0.55, 0.55));
  acUnit.position.set(-1.4, 1.1, 2.15);
  g.add(acUnit);

  // 4-leg tapered lattice communication tower
  const towerH = 18.5;
  const redM = metalMat(0xc43b2e, 0.45, 0.45);
  const whtM = metalMat(0xe8ecef, 0.42, 0.45);
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    const bx = 2.0 + Math.cos(a) * 1.4;
    const bz = Math.sin(a) * 1.4;
    const tx = 2.0 + Math.cos(a) * 0.4;
    const tz = Math.sin(a) * 0.4;
    const start = new THREE.Vector3(bx, 0.2, bz);
    const end = new THREE.Vector3(tx, towerH, tz);
    const dir = new THREE.Vector3().subVectors(end, start);
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.12, dir.length(), 6), whtM);
    leg.position.copy(start).addScaledVector(dir, 0.5);
    leg.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
    leg.castShadow = true;
    g.add(leg);
  }
  for (let tier = 0; tier < 6; tier++) {
    const ty = 1.5 + tier * 2.9;
    const r = 1.32 - (tier / 6) * 0.82;
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(r, 0.06, 6, 4),
      tier % 2 === 0 ? redM : whtM
    );
    ring.rotation.x = Math.PI / 2;
    ring.rotation.z = Math.PI / 4;
    ring.position.set(2.0, ty, 0);
    g.add(ring);
  }

  // Microwave relay drum antennas near tower crown
  for (const ang of [0.4, 2.8]) {
    const drum = new THREE.Mesh(new THREE.CylinderGeometry(0.72, 0.72, 0.45, 16), whtM);
    drum.rotation.z = Math.PI / 2;
    drum.rotation.y = ang;
    drum.position.set(2.0 + Math.cos(ang) * 0.85, 14.2, Math.sin(ang) * 0.85);
    g.add(drum);
  }

  const beacon = new THREE.Mesh(
    new THREE.SphereGeometry(0.32, 10, 10),
    new THREE.MeshBasicMaterial({ color: 0xff3b2f })
  );
  beacon.position.set(2.0, towerH + 0.4, 0);
  g.add(beacon);
  beacons.push(beacon);
  return g;
}

function buildGiantRedwood(): THREE.Group {
  const g = new THREE.Group();
  const barkPBR = materialLibrary.getRedwoodBark();
  const bark = new THREE.MeshStandardMaterial({
    map: barkPBR.map,
    normalMap: barkPBR.normalMap,
    normalScale: new THREE.Vector2(1.4, 1.4),
    roughness: 0.94,
  });

  const main = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 2.7, 26, 16), bark);
  main.position.y = 12;
  main.castShadow = true;
  g.add(main);

  // Dark fire-scarred hollow at base
  const hollow = new THREE.Mesh(
    new THREE.BoxGeometry(1.15, 3.6, 1.5),
    new THREE.MeshStandardMaterial({ color: 0x16100d, roughness: 1.0 })
  );
  hollow.position.set(0, 1.6, 1.9);
  g.add(hollow);

  // Botanical redwood needle frond boughs crowning the ancient giant
  const frondMat = new THREE.MeshStandardMaterial({
    map: materialLibrary.getRedwoodFrond(),
    alphaTest: 0.38,
    side: THREE.DoubleSide,
    roughness: 0.84,
  });
  for (let tier = 0; tier < 6; tier++) {
    const y = 10.5 + tier * 2.6;
    const rad = 6.2 - tier * 0.72;
    for (let b = 0; b < 7; b++) {
      const a = (b / 7) * Math.PI * 2 + tier * 0.5;
      const frond = new THREE.Mesh(new THREE.PlaneGeometry(rad * 1.15, rad * 1.35), frondMat);
      frond.position.set(Math.sin(a) * rad * 0.55, y, Math.cos(a) * rad * 0.55);
      frond.rotation.order = 'YXZ';
      frond.rotation.y = a;
      frond.rotation.x = 1.18;
      frond.castShadow = true;
      g.add(frond);
    }
  }
  return g;
}

/** Historic New Almaden Quicksilver Brick Furnace Ruins with mortar walls & arched kiln hearth */
function buildMineRuins(): THREE.Group {
  const g = new THREE.Group();
  const brick = pbrBrick(0xd2c4b8);
  const stone = pbrStone(0x9a9186);

  // Stepped stone foundation
  const plinth = new THREE.Mesh(new THREE.BoxGeometry(4.2, 3.4, 4.2), stone);
  plinth.position.set(0, -0.4, 0);
  g.add(plinth);

  // Tapered historic brick smokestack + iron tension bands
  const stack = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 1.75, 9.6, 12), brick);
  stack.position.set(0, 5.2, 0);
  stack.castShadow = true;
  g.add(stack);

  const ironMat = metalMat(0x3a3734, 0.72, 0.6);
  for (const by of [2.6, 5.2, 7.8]) {
    const r = 1.75 - ((by - 0.4) / 9.6) * 0.8 + 0.04;
    const band = new THREE.Mesh(new THREE.TorusGeometry(r, 0.06, 6, 18), ironMat);
    band.rotation.x = Math.PI / 2;
    band.position.y = by;
    g.add(band);
  }

  // Ruined brick & stone furnace walls + soot-darkened kiln arch opening
  const wall1 = new THREE.Mesh(new THREE.BoxGeometry(6.4, 3.1, 0.8), stone);
  wall1.position.set(3.2, 0.9, 2.2);
  wall1.castShadow = true;
  g.add(wall1);

  const wall2 = new THREE.Mesh(new THREE.BoxGeometry(0.8, 2.6, 4.8), brick);
  wall2.position.set(6.0, 0.7, 0.2);
  wall2.castShadow = true;
  g.add(wall2);

  const hearth = new THREE.Mesh(new THREE.BoxGeometry(3.6, 2.8, 2.8), brick);
  hearth.position.set(3.2, 0.8, -0.9);
  hearth.castShadow = true;
  g.add(hearth);

  const kilnHole = new THREE.Mesh(
    new THREE.CylinderGeometry(0.68, 0.68, 0.3, 14, 1, false, 0, Math.PI),
    new THREE.MeshStandardMaterial({ color: 0x181412, roughness: 1.0 })
  );
  kilnHole.rotation.z = Math.PI / 2;
  kilnHole.rotation.y = Math.PI / 2;
  kilnHole.position.set(3.2, 0.9, 0.52);
  g.add(kilnHole);
  return g;
}

/** Physical Trail Bulletin Board with removable pinned Daily Weather Forecast paper stack */
function buildTrailBulletinBoard(): { group: THREE.Group; paperStackMesh: THREE.Mesh } {
  const g = new THREE.Group();
  const wood = pbrWood(0x886446);
  const cork = new THREE.MeshStandardMaterial({ color: 0x8a6d4b, roughness: 0.96 });
  const shingle = pbrShingle(0x6d675c);

  for (const x of [-0.74, 0.74]) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.14, 2.85, 0.14), wood);
    post.position.set(x, 0.65, 0);
    post.castShadow = true;
    g.add(post);
  }

  const frame = new THREE.Mesh(new THREE.BoxGeometry(1.6, 1.08, 0.12), wood);
  frame.position.set(0, 1.56, 0);
  frame.castShadow = true;
  g.add(frame);

  const backing = new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.9, 0.14), cork);
  backing.position.set(0, 1.56, 0);
  g.add(backing);

  const canopy = new THREE.Mesh(new THREE.BoxGeometry(1.92, 0.12, 0.72), shingle);
  canopy.position.set(0, 2.2, 0.06);
  canopy.rotation.x = 0.24;
  canopy.castShadow = true;
  g.add(canopy);

  const pocket = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.22, 0.1), wood);
  pocket.position.set(0.32, 1.32, 0.1);
  g.add(pocket);

  const paperCanvas = document.createElement('canvas');
  paperCanvas.width = 160;
  paperCanvas.height = 200;
  const ctx = paperCanvas.getContext('2d')!;
  ctx.fillStyle = '#f2ead6';
  ctx.fillRect(0, 0, 160, 200);
  ctx.fillStyle = '#24452f';
  ctx.fillRect(0, 0, 160, 34);
  ctx.fillStyle = '#f4eedc';
  ctx.font = 'bold 13px "EB Garamond", Georgia, serif';
  ctx.fillText('DAILY FORECAST', 16, 22);
  ctx.fillStyle = '#332d24';
  for (let y = 52; y < 180; y += 16) {
    ctx.fillRect(16, y, 124 - (y % 32), 4);
  }
  const paperTex = new THREE.CanvasTexture(paperCanvas);
  paperTex.colorSpace = THREE.SRGBColorSpace;

  const paperStackMesh = new THREE.Mesh(
    new THREE.BoxGeometry(0.35, 0.45, 0.055),
    new THREE.MeshStandardMaterial({ map: paperTex, roughness: 0.92 })
  );
  paperStackMesh.position.set(0.32, 1.56, 0.11);
  g.add(paperStackMesh);

  const noticeMesh = new THREE.Mesh(
    new THREE.BoxGeometry(0.56, 0.58, 0.02),
    new THREE.MeshStandardMaterial({ color: 0xe6dcc2, roughness: 0.94 })
  );
  noticeMesh.position.set(-0.28, 1.56, 0.09);
  noticeMesh.rotation.z = 0.03;
  g.add(noticeMesh);

  return { group: g, paperStackMesh };
}

function buildLandmarkMesh(
  lm: ResolvedLandmark,
  terrain: TrailTerrain,
  beacons: THREE.Mesh[]
): THREE.Group {
  let obj: THREE.Group;
  switch (lm.def.kind) {
    case 'dish':
      obj = buildStanfordDish(lm, terrain, beacons);
      break;
    case 'mission-pole':
      obj = buildMissionPeakPole();
      break;
    case 'gate':
      obj = buildGate(terrain);
      break;
    case 'kiosk':
      obj = buildKiosk(terrain);
      break;
    case 'bench':
      obj = buildBench();
      break;
    case 'overlook':
      obj = buildOverlook();
      break;
    case 'bridge':
      obj = buildBridge();
      break;
    case 'lake':
      obj = buildLakeDock();
      break;
    case 'signpost':
      obj = buildSignpost(lm, terrain);
      break;
    case 'summit-marker':
      obj = buildSummitMarker();
      break;
    case 'barn':
      obj = buildBarn();
      break;
    case 'rock-cairn':
      obj = buildRockCairn();
      break;
    case 'radio-tower':
      obj = buildRadioTower(beacons);
      break;
    case 'giant-redwood':
      obj = buildGiantRedwood();
      break;
    case 'mine-ruins':
      obj = buildMineRuins();
      break;
  }

  obj.position.set(lm.propPos.x, lm.propPos.y - 0.15, lm.propPos.z);

  if (lm.def.kind === 'bench') {
    // Orient every bench downhill toward the scenic valley vista (never facing an uphill dirt bank!)
    const n = terrain.getNormal(lm.propPos.x, lm.propPos.z);
    const downLen = Math.hypot(n.x, n.z);
    let vx: number;
    let vz: number;
    if (downLen > 0.08) {
      vx = n.x / downLen;
      vz = n.z / downLen;
    } else {
      vx = lm.teleportPos.x - lm.propPos.x;
      vz = lm.teleportPos.z - lm.propPos.z;
      const d = Math.hypot(vx, vz) || 1;
      vx /= d;
      vz /= d;
    }
    // Bench backrest is at -Z, front is +Z -> rotation.y = atan2(vx, vz) faces +Z toward vista!
    obj.rotation.y = Math.atan2(vx, vz);
  } else {
    obj.rotation.y = Math.atan2(lm.tangent.x, lm.tangent.z);
  }

  return obj;
}

export function buildLandmarksAndMarkers(
  terrain: TrailTerrain,
  colliders?: CollisionWorld
): LandmarksBuildResult {
  const group = new THREE.Group();
  group.name = 'LandmarksGroup';

  const bulletins: InteractableBulletin[] = [];
  const benches: InteractableBench[] = [];
  const beacons: THREE.Mesh[] = [];

  for (const lm of terrain.landmarks) {
    const mesh = buildLandmarkMesh(lm, terrain, beacons);
    group.add(mesh);

    // Register solid physical colliders for buildings, landmarks, railings, and posts!
    if (colliders) {
      const px = lm.propPos.x;
      const pz = lm.propPos.z;
      const rotY = mesh.rotation.y;
      switch (lm.def.kind) {
        case 'dish':
          colliders.addCircle(px, pz, 14.2); // Entire Dish perimeter fence ring
          colliders.addLocalBox(px, pz, rotY, 9.5, 5.5, 2.7, 2.1); // SRI Control Shack
          break;
        case 'mission-pole':
          colliders.addCircle(px, pz, 1.85);
          break;
        case 'gate':
          colliders.addLocalBox(px, pz, rotY, 0, 0, 1.85, 0.3);
          colliders.addLocalBox(px, pz, rotY, 2.5, 0.25, 0.95, 0.25);
          break;
        case 'kiosk':
          colliders.addLocalBox(px, pz, rotY, 0, 0, 1.55, 0.45);
          break;
        case 'bench':
          colliders.addLocalBox(px, pz, rotY, 0, 0, 1.15, 0.38);
          break;
        case 'overlook':
          colliders.addLocalBox(px, pz, rotY, 0, 0, 2.35, 0.25);
          colliders.addLocalCircle(px, pz, rotY, 1.2, 0.6, 0.4);
          break;
        case 'bridge':
          // Walkable bridge deck, solid left & right wooden railings!
          colliders.addLocalBox(px, pz, rotY, -1.85, 0, 0.22, 3.1);
          colliders.addLocalBox(px, pz, rotY, 1.85, 0, 0.22, 3.1);
          break;
        case 'signpost':
          colliders.addCircle(px, pz, 0.32);
          break;
        case 'summit-marker':
          colliders.addCircle(px, pz, 1.55);
          break;
        case 'barn':
          colliders.addLocalBox(px, pz, rotY, 0, 0, 4.8, 3.8); // Main red barn
          colliders.addLocalBox(px, pz, rotY, 8.5, 2.6, 3.5, 0.28); // Split-rail corral fence
          break;
        case 'rock-cairn':
          colliders.addCircle(px, pz, 2.6);
          break;
        case 'radio-tower':
          colliders.addLocalBox(px, pz, rotY, -2.8, 0, 2.6, 2.1); // Corrugated equipment hut
          colliders.addLocalCircle(px, pz, rotY, 2.0, 0, 1.75); // Lattice tower base
          break;
        case 'giant-redwood':
          colliders.addCircle(px, pz, 2.7);
          break;
        case 'mine-ruins':
          colliders.addLocalCircle(px, pz, rotY, 0, 0, 2.1); // Brick smokestack plinth
          colliders.addLocalBox(px, pz, rotY, 3.2, 2.2, 3.2, 0.5);
          colliders.addLocalBox(px, pz, rotY, 6.0, 0.2, 0.5, 2.4);
          colliders.addLocalBox(px, pz, rotY, 3.2, -0.9, 1.85, 1.45);
          break;
      }
    }

    if (lm.def.kind === 'bench') {
      // Match the exact vista direction the bench faces!
      const lookDirX = Math.sin(mesh.rotation.y);
      const lookDirZ = Math.cos(mesh.rotation.y);
      benches.push({
        id: lm.def.id,
        landmarkName: lm.def.name,
        seatPosition: new THREE.Vector3(lm.propPos.x, lm.propPos.y, lm.propPos.z),
        lookDirX,
        lookDirZ,
      });
    }

    if (lm.def.hasBulletin) {
      const rx = -lm.tangent.z;
      const rz = lm.tangent.x;
      const side = (lm.def.propOffset ?? 5) > 0 ? -1 : 1;
      const bx = lm.teleportPos.x + rx * side * (terrain.trail.biome.trailWidth * 0.5 + 1.8);
      const bz = lm.teleportPos.z + rz * side * (terrain.trail.biome.trailWidth * 0.5 + 1.8);
      const by = terrain.getHeight(bx, bz);

      const { group: bGroup, paperStackMesh } = buildTrailBulletinBoard();
      bGroup.position.set(bx, by - 0.12, bz);
      bGroup.rotation.y = Math.atan2(lm.teleportPos.x - bx, lm.teleportPos.z - bz);
      group.add(bGroup);
      colliders?.addOrientedBox(bx, bz, 0.85, 0.3, bGroup.rotation.y);

      bulletins.push({
        id: `${terrain.trail.id}:${lm.def.id}`,
        landmarkName: lm.def.name,
        position: new THREE.Vector3(bx, by + 1.5, bz),
        paperStackMesh,
      });
    }
  }

  // Grounded weathered cedar trail marker posts (deep-planted, no stray floating blocks)
  const postGeo = new THREE.BoxGeometry(0.14, 1.55, 0.14);
  const postMat = pbrWood(0x7c5b3e);
  const bandGeo = new THREE.BoxGeometry(0.15, 0.11, 0.15);
  const bandMat = new THREE.MeshStandardMaterial({ color: 0xd8b155, roughness: 0.72 });

  const markerCount = 16;
  const sideOffset = terrain.trail.biome.trailWidth * 0.5 + 0.95;
  for (let i = 1; i < markerCount; i++) {
    const t = i / markerCount;
    const p = terrain.curve.getPointAt(t);
    const tan = terrain.curve.getTangentAt(t);
    const len = Math.hypot(tan.x, tan.z) || 1;
    const rx = -tan.z / len;
    const rz = tan.x / len;
    const side = i % 2 === 0 ? 1 : -1;
    const mx = p.x + rx * sideOffset * side;
    const mz = p.z + rz * sideOffset * side;
    const my = terrain.getHeight(mx, mz);

    const post = new THREE.Mesh(postGeo, postMat);
    post.position.set(mx, my + 0.25, mz);
    post.castShadow = true;
    group.add(post);
    colliders?.addCircle(mx, mz, 0.16);

    const band = new THREE.Mesh(bandGeo, bandMat);
    band.position.set(mx, my + 0.82, mz);
    group.add(band);
  }

  return { group, bulletins, benches, beacons };
}
