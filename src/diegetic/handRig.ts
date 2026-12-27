import * as THREE from 'three';
import { materialLibrary } from '../world/materialLibrary';

/**
 * Anatomically sculpted multi-jointed 3D pointing hand with realistic human skin PBR
 * (pores, warm undertones, knuckle joints, glossy fingernails, tapered wrist, canvas cuff).
 * Local origin (0, 0, 0) sits right at the pad of the pointing index fingertip.
 */
export class PointerHand3D {
  public readonly group = new THREE.Group();
  private readonly targetPos = new THREE.Vector3(0.15, -0.18, -0.45);

  constructor() {
    this.group.name = 'PointerHand3D';

    const skinPBR = materialLibrary.getSkin();
    const skinMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: skinPBR.map,
      normalMap: skinPBR.normalMap,
      normalScale: new THREE.Vector2(0.85, 0.85),
      roughnessMap: skinPBR.roughnessMap,
      roughness: 0.62,
      metalness: 0.0,
    });
    const nailMat = new THREE.MeshStandardMaterial({
      color: 0xe8cab8,
      roughness: 0.24,
      metalness: 0.05,
    });
    const sleevePBR = materialLibrary.getCanvasFabric();
    const sleeveMat = new THREE.MeshStandardMaterial({
      color: 0x4b5e4c,
      map: sleevePBR.map,
      normalMap: sleevePBR.normalMap,
      roughness: 0.92,
    });

    // Helper: creates a smooth capsule-like bone segment between two exact 3D points (zero gaps!)
    const addSegment = (
      parent: THREE.Group,
      a: THREE.Vector3,
      b: THREE.Vector3,
      rStart: number,
      rEnd: number,
      mat: THREE.Material
    ) => {
      const dir = new THREE.Vector3().subVectors(b, a);
      const len = dir.length();
      const cyl = new THREE.Mesh(new THREE.CylinderGeometry(rEnd, rStart, len, 14), mat);
      cyl.position.copy(a).addScaledVector(dir, 0.5);
      cyl.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
      parent.add(cyl);

      const jA = new THREE.Mesh(new THREE.SphereGeometry(rStart * 0.99, 12, 10), mat);
      jA.position.copy(a);
      parent.add(jA);

      const jB = new THREE.Mesh(new THREE.SphereGeometry(rEnd * 0.99, 12, 10), mat);
      jB.position.copy(b);
      parent.add(jB);
    };

    const hand = new THREE.Group();
    // Tilt the whole hand naturally toward the lower-right while keeping fingertip exact at (0,0,0)
    hand.rotation.order = 'YXZ';
    hand.rotation.z = -0.44;
    hand.rotation.x = 0.26;
    hand.rotation.y = -0.14;
    this.group.add(hand);

    // 1. Index finger (3 anatomical phalanges cleanly connected from tip (0,0,0) down to knuckle)
    const pTip = new THREE.Vector3(0, 0, 0);
    const pDip = new THREE.Vector3(0, -0.022, 0.004);
    const pPip = new THREE.Vector3(0.001, -0.048, 0.01);
    const pMcp = new THREE.Vector3(0.002, -0.082, 0.013);
    addSegment(hand, pDip, pTip, 0.0082, 0.0072, skinMat);
    addSegment(hand, pPip, pDip, 0.009, 0.0082, skinMat);
    addSegment(hand, pMcp, pPip, 0.0102, 0.009, skinMat);

    // Sculpted glossy fingernail on the back (+Z) of the distal index tip
    const nail = new THREE.Mesh(new THREE.SphereGeometry(0.0068, 10, 8), nailMat);
    nail.scale.set(0.88, 1.32, 0.35);
    nail.position.set(0, -0.006, 0.0065);
    hand.add(nail);

    // 2. Anatomically rounded Palm (metacarpal body + knuckle ridge + thenar thumb mound)
    const palmCore = new THREE.Mesh(new THREE.SphereGeometry(0.044, 18, 14), skinMat);
    palmCore.scale.set(0.95, 1.15, 0.42);
    palmCore.position.set(0.024, -0.125, 0.018);
    hand.add(palmCore);

    const knuckleBridge = new THREE.Mesh(new THREE.CapsuleGeometry(0.013, 0.056, 8, 12), skinMat);
    knuckleBridge.rotation.z = Math.PI / 2 - 0.14;
    knuckleBridge.position.set(0.026, -0.088, 0.016);
    hand.add(knuckleBridge);

    // Thenar muscle mound at base of thumb
    const thumbMound = new THREE.Mesh(new THREE.SphereGeometry(0.024, 14, 12), skinMat);
    thumbMound.scale.set(0.85, 1.25, 0.72);
    thumbMound.position.set(-0.006, -0.132, 0.02);
    hand.add(thumbMound);

    // 3. Curled Middle, Ring, and Pinky fingers (each with knuckle + proximal + curled distal segment)
    const curledSpecs = [
      { x: 0.022, y: -0.086, r: 0.0096, len: 0.028 },
      { x: 0.042, y: -0.092, r: 0.009, len: 0.025 },
      { x: 0.059, y: -0.102, r: 0.0078, len: 0.02 },
    ];
    for (const f of curledSpecs) {
      const k = new THREE.Vector3(f.x, f.y, 0.018);
      const mid = new THREE.Vector3(f.x + 0.002, f.y + 0.012, 0.036);
      const end = new THREE.Vector3(f.x, f.y - f.len * 0.5, 0.042);
      addSegment(hand, k, mid, f.r, f.r * 0.9, skinMat);
      addSegment(hand, mid, end, f.r * 0.9, f.r * 0.78, skinMat);
    }

    // 4. Articulated Thumb curving naturally along inner side of hand
    const tBase = new THREE.Vector3(-0.014, -0.124, 0.024);
    const tMid = new THREE.Vector3(-0.028, -0.095, 0.032);
    const tTip = new THREE.Vector3(-0.022, -0.068, 0.034);
    addSegment(hand, tBase, tMid, 0.0115, 0.01, skinMat);
    addSegment(hand, tMid, tTip, 0.01, 0.0086, skinMat);

    // 5. Seamless Wrist + Overlapping Hiking Jacket Cuff (zero gaps or floating triangles!)
    const wristMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.031, 0.035, 0.13, 16), skinMat);
    wristMesh.scale.set(1.06, 1.0, 0.68);
    wristMesh.position.set(0.026, -0.195, 0.02);
    hand.add(wristMesh);

    const cuffCollar = new THREE.Mesh(new THREE.TorusGeometry(0.039, 0.008, 10, 20), sleeveMat);
    cuffCollar.rotation.x = Math.PI / 2;
    cuffCollar.scale.set(1.05, 0.78, 1.0);
    cuffCollar.position.set(0.028, -0.232, 0.021);
    hand.add(cuffCollar);

    const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.048, 0.22, 18), sleeveMat);
    cuff.scale.set(1.05, 1.0, 0.78);
    cuff.position.set(0.031, -0.34, 0.022);
    hand.add(cuff);

    this.group.visible = false;
  }

  public setTargetLocal(pos: THREE.Vector3, visible = true): void {
    this.targetPos.copy(pos);
    this.group.visible = visible;
  }

  public hide(): void {
    this.group.visible = false;
  }

  public update(dt: number): void {
    if (!this.group.visible) return;
    const t = Math.min(1, dt * 16);
    this.group.position.lerp(this.targetPos, t);
  }
}

/**
 * Camera-attached 3D viewmodel root holding all diegetic physical gear, paper maps,
 * journal, watch, backpack, and the player's headlamp spotlight.
 */
export class HandRig {
  public readonly root = new THREE.Group();
  public readonly pointerHand: PointerHand3D;
  public readonly headlampSpot: THREE.SpotLight;
  public readonly headlampTarget: THREE.Object3D;
  public readonly paperReadFill: THREE.PointLight;

  private headlampOn = false;

  constructor(camera: THREE.PerspectiveCamera) {
    this.root.name = 'DiegeticHandRig';
    camera.add(this.root);

    this.pointerHand = new PointerHand3D();
    this.root.add(this.pointerHand.group);

    this.headlampSpot = new THREE.SpotLight(0xfff0d4, 0, 58, Math.PI * 0.26, 0.55, 1.35);
    this.headlampSpot.position.set(0, 0.08, 0.02);
    this.headlampSpot.castShadow = false;
    this.headlampTarget = new THREE.Object3D();
    this.headlampTarget.position.set(0, -0.25, -8);
    this.root.add(this.headlampSpot);
    this.root.add(this.headlampTarget);
    this.headlampSpot.target = this.headlampTarget;

    this.paperReadFill = new THREE.PointLight(0xffe9c2, 0, 2.4, 1.4);
    this.paperReadFill.position.set(0, 0.14, -0.08);
    this.root.add(this.paperReadFill);
  }

  public isHeadlampOn(): boolean {
    return this.headlampOn;
  }

  public setHeadlamp(on: boolean): void {
    this.headlampOn = on;
    this.headlampSpot.intensity = on ? 7.2 : 0;
    this.paperReadFill.intensity = on ? 1.25 : 0;
  }

  public toggleHeadlamp(): boolean {
    this.setHeadlamp(!this.headlampOn);
    return this.headlampOn;
  }

  public update(dt: number, elapsed: number, isWalking: boolean): void {
    this.pointerHand.update(dt);
    const amp = isWalking ? 0.006 : 0.0018;
    const freq = isWalking ? 7.2 : 1.4;
    this.root.position.y = Math.sin(elapsed * freq) * amp;
    this.root.position.x = Math.cos(elapsed * freq * 0.5) * amp * 0.5;
  }
}
