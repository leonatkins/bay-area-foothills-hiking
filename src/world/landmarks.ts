import * as THREE from 'three';
import { ResolvedLandmark } from '../types';
import { TrailTerrain } from './terrain';

function stdMat(color: number, roughness = 0.82, metalness = 0.05): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color,
    roughness,
    metalness,
    flatShading: true,
  });
}

/** Iconic 150-ft Stanford Radio Telescope Dish! */
function buildStanfordDish(lm: ResolvedLandmark, terrain: TrailTerrain): THREE.Group {
  const root = new THREE.Group();

  // Deep concrete & gravel foundation pad anchored cleanly into any hillside slope
  const pad = new THREE.Mesh(new THREE.CylinderGeometry(8.2, 10.6, 8.2, 10), stdMat(0x9a9892, 0.95));
  pad.position.y = -3.0;
  pad.receiveShadow = true;
  root.add(pad);

  // Steel pedestal tower
  const tower = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 4.2, 9.5, 8), stdMat(0x525a64, 0.65, 0.35));
  tower.position.y = 5.4;
  tower.castShadow = true;
  tower.receiveShadow = true;
  root.add(tower);

  // Diagonal truss legs around pedestal
  const legMat = stdMat(0x636c77, 0.6, 0.4);
  for (let i = 0; i < 4; i++) {
    const angle = (i / 4) * Math.PI * 2 + Math.PI / 4;
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.45, 9.2, 6), legMat);
    leg.position.set(Math.cos(angle) * 3.4, 4.6, Math.sin(angle) * 3.4);
    leg.rotation.z = Math.cos(angle) * 0.25;
    leg.rotation.x = -Math.sin(angle) * 0.25;
    leg.castShadow = true;
    root.add(leg);
  }

  // Elevation yoke + parabolic dish assembly tilted toward the trail hiker & sky!
  // Compute world direction from dish back toward the trail teleport viewpoint
  const toTrailX = lm.teleportPos.x - lm.propPos.x;
  const toTrailZ = lm.teleportPos.z - lm.propPos.z;
  const worldYawToTrail = Math.atan2(toTrailX, toTrailZ);
  const trailAngle = Math.atan2(lm.tangent.x, lm.tangent.z);

  const dishPivot = new THREE.Group();
  dishPivot.position.y = 10.8;
  // Rotate dish yaw to face the trail viewpoint, then tilt +0.85 rad around X so the open concave bowl faces +Z (the hiker) & sky!
  dishPivot.rotation.order = 'YXZ';
  dishPivot.rotation.y = worldYawToTrail - trailAngle;
  dishPivot.rotation.x = 0.88;
  root.add(dishPivot);

  // Parabolic reflector dish using LatheGeometry (concave interior opens toward +Y in local space)
  const dishProfile: THREE.Vector2[] = [];
  const dishRadius = 15.0;
  const steps = 12;
  for (let i = 0; i <= steps; i++) {
    const r = (i / steps) * dishRadius;
    const y = (r * r) / (dishRadius * 3.0);
    dishProfile.push(new THREE.Vector2(r, y));
  }
  const dishGeo = new THREE.LatheGeometry(dishProfile, 24);
  const dishMat = new THREE.MeshStandardMaterial({
    color: 0xf4f7fa,
    roughness: 0.48,
    metalness: 0.16,
    side: THREE.DoubleSide,
    flatShading: true,
  });
  const dishBowl = new THREE.Mesh(dishGeo, dishMat);
  dishBowl.castShadow = true;
  dishBowl.receiveShadow = true;
  dishPivot.add(dishBowl);

  // Subtle metallic rim ring around the parabolic bowl
  const rim = new THREE.Mesh(
    new THREE.TorusGeometry(dishRadius, 0.26, 6, 28),
    stdMat(0xd5dde6, 0.45, 0.35)
  );
  rim.rotation.x = Math.PI / 2;
  rim.position.y = (dishRadius * dishRadius) / (dishRadius * 3.0);
  dishPivot.add(rim);

  // Structural rear hub ring
  const rearHub = new THREE.Mesh(new THREE.CylinderGeometry(4.2, 3.0, 1.8, 12), stdMat(0x7c8591, 0.6, 0.35));
  rearHub.position.y = -0.8;
  dishPivot.add(rearHub);

  // Tripod feed-horn struts rising to focal point
  const strutMat = stdMat(0xd5dce4, 0.5, 0.35);
  const focusY = 10.2;
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2;
    const bx = Math.cos(a) * 9.5;
    const bz = Math.sin(a) * 9.5;
    const by = (9.5 * 9.5) / (dishRadius * 3.0);
    const start = new THREE.Vector3(bx, by, bz);
    const end = new THREE.Vector3(0, focusY, 0);
    const dir = new THREE.Vector3().subVectors(end, start);
    const len = dir.length();
    const strut = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.24, len, 6), strutMat);
    strut.position.copy(start).addScaledVector(dir, 0.5);
    strut.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
    dishPivot.add(strut);
  }

  // Focal receiver pod (Stanford cardinal accent!)
  const receiver = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 1.35, 2.2, 8), stdMat(0xb83a2d, 0.5, 0.28));
  receiver.position.y = focusY;
  dishPivot.add(receiver);

  // Terrain-following perimeter safety fence posts around the Dish (never float!)
  const postMat = stdMat(0x525a62, 0.75, 0.3);
  const fenceR = 13.5;
  const cosR = Math.cos(trailAngle);
  const sinR = Math.sin(trailAngle);
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    const lx = Math.cos(a) * fenceR;
    const lz = Math.sin(a) * fenceR;
    // Transform local (lx, lz) to world XZ to sample exact hillside ground height
    const wx = lm.propPos.x + lx * cosR + lz * sinR;
    const wz = lm.propPos.z - lx * sinR + lz * cosR;
    const localGroundY = terrain.getHeight(wx, wz) - (lm.propPos.y - 0.15);

    const post = new THREE.Mesh(new THREE.BoxGeometry(0.18, 2.1, 0.18), postMat);
    post.position.set(lx, localGroundY + 0.85, lz);
    root.add(post);
  }

  return root;
}

/** Iconic Mission Peak steel sighting pole */
function buildMissionPeakPole(): THREE.Group {
  const g = new THREE.Group();
  // Deep concrete & rock foundation anchored into summit
  const base = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 2.2, 3.2, 8), stdMat(0x9a958d, 0.92));
  base.position.y = -0.8;
  base.receiveShadow = true;
  g.add(base);

  const cap = new THREE.Mesh(new THREE.DodecahedronGeometry(1.35, 0), stdMat(0x8e8980, 0.92));
  cap.scale.set(1.35, 0.45, 1.35);
  cap.position.y = 0.72;
  g.add(cap);

  // Brighter galvanized steel sighting pole & viewing tubes (low metalness so it stays sunlit without an envMap)
  const poleMat = stdMat(0xc8d2dc, 0.48, 0.12);
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.22, 4.1, 10), poleMat);
  pole.position.y = 2.65;
  pole.castShadow = true;
  g.add(pole);

  const tubeMat = stdMat(0xdbe3ec, 0.42, 0.14);
  const angles = [0.2, 1.45, 2.75, 4.1];
  angles.forEach((ang, idx) => {
    const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.85, 8), tubeMat);
    tube.rotation.z = Math.PI / 2;
    tube.rotation.y = ang;
    tube.position.set(0, 3.15 + idx * 0.32, 0);
    g.add(tube);
  });

  return g;
}

function buildGate(): THREE.Group {
  const g = new THREE.Group();
  const wood = stdMat(0x6e4e34);
  const metal = stdMat(0x4c5861, 0.55, 0.45);
  const board = stdMat(0xe7dec8, 0.9);

  // Two gate posts + crossbar
  const p1 = new THREE.Mesh(new THREE.BoxGeometry(0.28, 2.3, 0.28), wood);
  p1.position.set(-1.7, 1.15, 0);
  p1.castShadow = true;
  g.add(p1);

  const p2 = new THREE.Mesh(new THREE.BoxGeometry(0.28, 2.3, 0.28), wood);
  p2.position.set(1.7, 1.15, 0);
  p2.castShadow = true;
  g.add(p2);

  const rail1 = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.14, 0.12), metal);
  rail1.position.set(0, 1.15, 0);
  g.add(rail1);

  const rail2 = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.14, 0.12), metal);
  rail2.position.set(0, 0.65, 0);
  g.add(rail2);

  // Trailhead info sign beside the gate
  const signPost = new THREE.Mesh(new THREE.BoxGeometry(0.18, 2.2, 0.18), wood);
  signPost.position.set(2.4, 1.1, 0.2);
  g.add(signPost);

  const signPanel = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.95, 0.12), board);
  signPanel.position.set(2.4, 1.75, 0.28);
  signPanel.castShadow = true;
  g.add(signPanel);

  const headerStripe = new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.22, 0.14), stdMat(0x2f5e3a));
  headerStripe.position.set(2.4, 2.12, 0.28);
  g.add(headerStripe);

  return g;
}

function buildKiosk(): THREE.Group {
  const g = new THREE.Group();
  const wood = stdMat(0x6b492e);
  const roofMat = stdMat(0x4a5b48);
  const mapBoard = stdMat(0xeae2cd);

  for (const x of [-1.2, 1.2]) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.22, 2.7, 0.22), wood);
    post.position.set(x, 1.35, 0);
    post.castShadow = true;
    g.add(post);
  }

  const panel = new THREE.Mesh(new THREE.BoxGeometry(2.2, 1.3, 0.16), mapBoard);
  panel.position.set(0, 1.55, 0);
  panel.castShadow = true;
  g.add(panel);

  // Slanted gable roof
  const roofL = new THREE.Mesh(new THREE.BoxGeometry(2.9, 0.14, 1.2), roofMat);
  roofL.position.set(0, 2.85, 0.45);
  roofL.rotation.x = 0.42;
  roofL.castShadow = true;
  g.add(roofL);

  const roofR = new THREE.Mesh(new THREE.BoxGeometry(2.9, 0.14, 1.2), roofMat);
  roofR.position.set(0, 2.85, -0.45);
  roofR.rotation.x = -0.42;
  roofR.castShadow = true;
  g.add(roofR);

  return g;
}

function buildBench(): THREE.Group {
  const g = new THREE.Group();
  const wood = stdMat(0x825b3a);
  const darkWood = stdMat(0x5c3f28);

  const seat = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.12, 0.56), wood);
  seat.position.set(0, 0.55, 0);
  seat.castShadow = true;
  g.add(seat);

  const back = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.46, 0.1), wood);
  back.position.set(0, 0.92, -0.24);
  back.rotation.x = -0.15;
  back.castShadow = true;
  g.add(back);

  for (const x of [-0.85, 0.85]) {
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.55, 0.48), darkWood);
    leg.position.set(x, 0.275, 0);
    g.add(leg);
  }

  return g;
}

function buildOverlook(): THREE.Group {
  const g = new THREE.Group();
  const wood = stdMat(0x7a5638);
  const plaque = stdMat(0x3a493e);

  for (const x of [-2.2, 0, 2.2]) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.18, 1.25, 0.18), wood);
    post.position.set(x, 0.62, 0);
    post.castShadow = true;
    g.add(post);
  }
  const topRail = new THREE.Mesh(new THREE.BoxGeometry(4.7, 0.12, 0.16), wood);
  topRail.position.set(0, 1.18, 0);
  g.add(topRail);

  const midRail = new THREE.Mesh(new THREE.BoxGeometry(4.7, 0.1, 0.12), wood);
  midRail.position.set(0, 0.68, 0);
  g.add(midRail);

  // Angled interpretive sign
  const stand = new THREE.Mesh(new THREE.BoxGeometry(0.14, 1.0, 0.14), stdMat(0x4d545c));
  stand.position.set(1.2, 0.5, 0.6);
  g.add(stand);

  const board = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.62, 0.08), plaque);
  board.position.set(1.2, 1.02, 0.6);
  board.rotation.x = -0.65;
  g.add(board);

  return g;
}

function buildBridge(): THREE.Group {
  const g = new THREE.Group();
  const plankMat = stdMat(0x7d5a3b);
  const railMat = stdMat(0x61442c);

  const deck = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.22, 6.2), plankMat);
  deck.position.y = 0.18;
  deck.receiveShadow = true;
  deck.castShadow = true;
  g.add(deck);

  for (const side of [-1.8, 1.8]) {
    for (const z of [-2.6, 0, 2.6]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.18, 1.25, 0.18), railMat);
      post.position.set(side, 0.8, z);
      post.castShadow = true;
      g.add(post);
    }
    const rail = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.12, 5.8), railMat);
    rail.position.set(side, 1.32, 0);
    g.add(rail);
  }

  return g;
}

function buildLakeDock(): THREE.Group {
  const g = new THREE.Group();
  const wood = stdMat(0x7d5d3f);
  const dock = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.24, 5.4), wood);
  dock.position.y = 0.55;
  dock.castShadow = true;
  g.add(dock);

  for (const x of [-1.2, 1.2]) {
    for (const z of [-2.2, 0, 2.2]) {
      const piling = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.14, 1.6, 6), stdMat(0x523c28));
      piling.position.set(x, 0.1, z);
      g.add(piling);
    }
  }
  return g;
}

function buildSignpost(): THREE.Group {
  const g = new THREE.Group();
  const wood = stdMat(0x6e4e34);
  const bladeMat = stdMat(0xe5d8b8);

  const post = new THREE.Mesh(new THREE.BoxGeometry(0.2, 2.5, 0.2), wood);
  post.position.y = 1.25;
  post.castShadow = true;
  g.add(post);

  const blade1 = new THREE.Mesh(new THREE.BoxGeometry(1.25, 0.24, 0.08), bladeMat);
  blade1.position.set(0.45, 2.15, 0.1);
  blade1.rotation.y = 0.25;
  g.add(blade1);

  const blade2 = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.24, 0.08), bladeMat);
  blade2.position.set(-0.4, 1.82, -0.08);
  blade2.rotation.y = -0.35;
  g.add(blade2);

  return g;
}

function buildSummitMarker(): THREE.Group {
  const g = new THREE.Group();
  const rock = stdMat(0x868178, 0.95);
  const bronze = stdMat(0x9d7b46, 0.4, 0.7);

  const c1 = new THREE.Mesh(new THREE.DodecahedronGeometry(1.15, 0), rock);
  c1.scale.set(1.3, 0.65, 1.2);
  c1.position.y = 0.45;
  c1.castShadow = true;
  g.add(c1);

  const c2 = new THREE.Mesh(new THREE.DodecahedronGeometry(0.75, 0), rock);
  c2.scale.set(1.1, 0.7, 1.1);
  c2.position.y = 1.1;
  g.add(c2);

  const post = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.11, 2.2, 7), stdMat(0x5c4734));
  post.position.set(0.95, 1.1, 0.3);
  post.castShadow = true;
  g.add(post);

  const disk = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.08, 12), bronze);
  disk.position.set(0, 1.58, 0);
  g.add(disk);

  return g;
}

function buildBarn(): THREE.Group {
  const g = new THREE.Group();
  const red = stdMat(0x9c3228, 0.85);
  const trim = stdMat(0xedeae2, 0.85);
  const roof = stdMat(0x4b4a48, 0.9);
  const foundation = stdMat(0x736d65, 0.95);

  const base = new THREE.Mesh(new THREE.BoxGeometry(8.8, 3.6, 6.5), foundation);
  base.position.y = -1.6;
  g.add(base);

  const body = new THREE.Mesh(new THREE.BoxGeometry(8.5, 4.4, 6.2), red);
  body.position.y = 2.2;
  body.castShadow = true;
  body.receiveShadow = true;
  g.add(body);

  // Gabled roof
  const roofGeo = new THREE.ConeGeometry(6.2, 2.8, 4);
  roofGeo.rotateY(Math.PI / 4);
  roofGeo.scale(1.08, 1, 0.82);
  const roofMesh = new THREE.Mesh(roofGeo, roof);
  roofMesh.position.y = 5.8;
  roofMesh.castShadow = true;
  g.add(roofMesh);

  // White barn door trim
  const door = new THREE.Mesh(new THREE.BoxGeometry(2.4, 2.8, 0.16), trim);
  door.position.set(0, 1.4, 3.12);
  g.add(door);

  const doorInner = new THREE.Mesh(new THREE.BoxGeometry(2.0, 2.4, 0.2), red);
  doorInner.position.set(0, 1.4, 3.13);
  g.add(doorInner);

  return g;
}

function buildRockCairn(): THREE.Group {
  const g = new THREE.Group();
  const serp = stdMat(0x5e7668, 0.85);
  const sizes: [number, number, number, number][] = [
    [0, 0.9, 0, 2.1],
    [-1.4, 0.65, 0.9, 1.35],
    [1.3, 0.75, -0.7, 1.5],
    [0.2, 2.2, -0.1, 1.15],
  ];
  for (const [x, y, z, s] of sizes) {
    const r = new THREE.Mesh(new THREE.DodecahedronGeometry(s, 0), serp);
    r.position.set(x, y, z);
    r.scale.set(1.2, 0.8, 1.0);
    r.castShadow = true;
    g.add(r);
  }
  return g;
}

function buildRadioTower(): THREE.Group {
  const g = new THREE.Group();
  const shed = new THREE.Mesh(new THREE.BoxGeometry(4.2, 2.8, 3.4), stdMat(0xd6d9dc, 0.85));
  shed.position.set(-2.6, 1.4, 0);
  shed.castShadow = true;
  g.add(shed);

  const segments = 5;
  for (let i = 0; i < segments; i++) {
    const col = i % 2 === 0 ? 0xc93b2e : 0xedf0f2;
    const rBottom = 1.6 - i * 0.26;
    const rTop = 1.6 - (i + 1) * 0.26;
    const seg = new THREE.Mesh(
      new THREE.CylinderGeometry(Math.max(0.18, rTop), rBottom, 3.4, 4),
      stdMat(col, 0.6, 0.35)
    );
    seg.position.set(1.8, 1.7 + i * 3.4, 0);
    seg.castShadow = true;
    g.add(seg);
  }

  const beacon = new THREE.Mesh(
    new THREE.SphereGeometry(0.32, 8, 8),
    new THREE.MeshBasicMaterial({ color: 0xff3b2f })
  );
  beacon.position.set(1.8, 1.7 + segments * 3.4 - 1.5, 0);
  g.add(beacon);

  return g;
}

function buildGiantRedwood(): THREE.Group {
  const g = new THREE.Group();
  const bark = stdMat(0x5e3022, 0.95);

  const main = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 2.4, 24, 9), bark);
  main.position.y = 12;
  main.castShadow = true;
  g.add(main);

  // Dark hollow fire scar at base
  const hollow = new THREE.Mesh(new THREE.BoxGeometry(1.1, 3.2, 1.4), stdMat(0x1f1612, 1.0));
  hollow.position.set(0, 1.5, 1.7);
  g.add(hollow);

  const tiers: [number, number, number][] = [
    [11, 5.2, 5.5],
    [15, 4.4, 5.0],
    [19, 3.5, 4.6],
    [22.5, 2.4, 4.0],
  ];
  for (const [y, r, h] of tiers) {
    const cone = new THREE.Mesh(new THREE.ConeGeometry(r, h, 8), stdMat(0x284e2b, 0.9));
    cone.position.y = y;
    cone.castShadow = true;
    g.add(cone);
  }
  return g;
}

function buildMineRuins(): THREE.Group {
  const g = new THREE.Group();
  const brick = stdMat(0x944b39, 0.92);
  const stone = stdMat(0x7c7369, 0.95);

  // Tall historic brick smokestack
  const stack = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 1.65, 8.8, 8), brick);
  stack.position.set(0, 4.4, 0);
  stack.castShadow = true;
  g.add(stack);

  // Low weathered stone furnace walls
  const wall1 = new THREE.Mesh(new THREE.BoxGeometry(6.2, 2.1, 0.75), stone);
  wall1.position.set(2.4, 1.05, 2.2);
  wall1.castShadow = true;
  g.add(wall1);

  const wall2 = new THREE.Mesh(new THREE.BoxGeometry(0.75, 1.7, 4.6), stone);
  wall2.position.set(5.2, 0.85, 0.2);
  wall2.castShadow = true;
  g.add(wall2);

  const hearth = new THREE.Mesh(new THREE.BoxGeometry(3.2, 1.4, 2.6), brick);
  hearth.position.set(2.4, 0.7, -0.8);
  g.add(hearth);

  return g;
}

function buildLandmarkMesh(lm: ResolvedLandmark, terrain: TrailTerrain): THREE.Group {
  let obj: THREE.Group;
  switch (lm.def.kind) {
    case 'dish':
      obj = buildStanfordDish(lm, terrain);
      break;
    case 'mission-pole':
      obj = buildMissionPeakPole();
      break;
    case 'gate':
      obj = buildGate();
      break;
    case 'kiosk':
      obj = buildKiosk();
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
      obj = buildSignpost();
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
      obj = buildRadioTower();
      break;
    case 'giant-redwood':
      obj = buildGiantRedwood();
      break;
    case 'mine-ruins':
      obj = buildMineRuins();
      break;
  }

  obj.position.set(lm.propPos.x, lm.propPos.y - 0.15, lm.propPos.z);
  const trailAngle = Math.atan2(lm.tangent.x, lm.tangent.z);
  obj.rotation.y = trailAngle;
  return obj;
}

/** Builds all landmark 3D models + periodic wooden trail marker posts along the route */
export function buildLandmarksAndMarkers(terrain: TrailTerrain): THREE.Group {
  const group = new THREE.Group();
  group.name = 'LandmarksGroup';

  for (const lm of terrain.landmarks) {
    const mesh = buildLandmarkMesh(lm, terrain);
    group.add(mesh);
  }

  // Periodic subtle wooden trail blazes/mileposts along the trail for easy wayfinding
  const postGeo = new THREE.BoxGeometry(0.14, 1.1, 0.14);
  const postMat = stdMat(0x6d4e34);
  const blazeGeo = new THREE.BoxGeometry(0.16, 0.16, 0.16);
  const blazeMat = stdMat(0xe5b84b, 0.6);

  const markerCount = 18;
  const sideOffset = terrain.trail.biome.trailWidth * 0.5 + 0.9;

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
    post.position.set(mx, my + 0.45, mz);
    post.castShadow = true;
    group.add(post);

    const blaze = new THREE.Mesh(blazeGeo, blazeMat);
    blaze.position.set(mx, my + 0.88, mz);
    group.add(blaze);
  }

  return group;
}
