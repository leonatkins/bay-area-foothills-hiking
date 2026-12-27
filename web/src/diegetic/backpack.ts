import * as THREE from 'three';
import { materialLibrary } from '../world/materialLibrary';

export type BackpackItemId =
  | 'trail-map'
  | 'regional-map'
  | 'journal'
  | 'compass'
  | 'binoculars'
  | 'camera'
  | 'forecast'
  | 'headlamp';

export interface BackpackHoverInfo {
  id: BackpackItemId;
  label: string;
  actionLabel: string;
  localPoint: THREE.Vector3;
}

interface PackItemEntry {
  id: BackpackItemId;
  label: string;
  actionLabel: string;
  group: THREE.Group;
  hitMesh: THREE.Mesh;
  basePos: THREE.Vector3;
}

/**
 * Detailed physical 3D Canvas & Leather Hiking Backpack opened wide in front of the hiker (`G`).
 * All 8 physical gear items sit clearly visible in a tiered open layout (no occluded back row!).
 */
export class Backpack3D {
  public readonly group = new THREE.Group();
  private readonly items: PackItemEntry[] = [];
  private readonly raycaster = new THREE.Raycaster();
  private isOpen = false;
  private openAnim = 0;

  constructor() {
    this.group.name = 'Backpack3D';
    this.group.visible = false;

    const canvasPBR = materialLibrary.getCanvasFabric();
    const packMat = new THREE.MeshStandardMaterial({
      color: 0x4e5f46,
      map: canvasPBR.map,
      normalMap: canvasPBR.normalMap,
      roughness: 0.92,
    });
    const leatherPBR = materialLibrary.getLeather();
    const leatherMat = new THREE.MeshStandardMaterial({
      color: 0x6b4528,
      map: leatherPBR.map,
      normalMap: leatherPBR.normalMap,
      roughness: 0.72,
    });
    const liningMat = new THREE.MeshStandardMaterial({
      color: 0x2c3329,
      map: canvasPBR.map,
      roughness: 0.96,
    });
    const brassMat = new THREE.MeshStandardMaterial({
      color: 0xd0a750,
      roughness: 0.26,
      metalness: 0.86,
    });

    // Open flat-lay clamshell canvas hiking pack tray so EVERY item is unmistakably visible!
    const backShell = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.42, 0.04), packMat);
    backShell.position.set(0, 0.0, -0.05);
    this.group.add(backShell);

    const lining = new THREE.Mesh(new THREE.BoxGeometry(0.61, 0.37, 0.02), liningMat);
    lining.position.set(0, 0.0, -0.025);
    this.group.add(lining);

    // Stitched canvas outer rim walls
    const rimTop = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.032, 0.085), packMat);
    rimTop.position.set(0, 0.205, -0.015);
    this.group.add(rimTop);

    const rimBot = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.032, 0.085), packMat);
    rimBot.position.set(0, -0.205, -0.015);
    this.group.add(rimBot);

    for (const sx of [-0.32, 0.32]) {
      const rimSide = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.42, 0.085), packMat);
      rimSide.position.set(sx, 0, -0.015);
      this.group.add(rimSide);
    }

    // Center stitched canvas divider lip (low profile so back row stays 100% visible!)
    const divider = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.014, 0.04), packMat);
    divider.position.set(0, 0.0, 0.0);
    this.group.add(divider);

    // Rolled folded lid flap with twin leather straps & brass buckles at bottom
    const flap = new THREE.Mesh(new THREE.BoxGeometry(0.64, 0.14, 0.025), packMat);
    flap.position.set(0, -0.265, 0.055);
    flap.rotation.x = -0.68;
    this.group.add(flap);

    for (const sx of [-0.18, 0.18]) {
      const strap = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.16, 0.014), leatherMat);
      strap.position.set(sx, -0.26, 0.068);
      strap.rotation.x = -0.68;
      this.group.add(strap);

      const buckle = new THREE.Mesh(new THREE.BoxGeometry(0.038, 0.024, 0.02), brassMat);
      buckle.position.set(sx, -0.225, 0.055);
      this.group.add(buckle);
    }

    // Top row: All 4 paper/book items displayed face-up and fully visible!
    this.addItem(
      'trail-map',
      'Trail Map',
      'Take out Trail Map',
      new THREE.Vector3(-0.22, 0.105, 0.015),
      this.makeFoldedMapMesh('#ede3cb', '#7c2e1c', 'TRAIL MAP')
    );
    this.addItem(
      'regional-map',
      'Bay Area Regional Map',
      'Take out Bay Area Map',
      new THREE.Vector3(-0.075, 0.105, 0.015),
      this.makeFoldedMapMesh('#dfe5d2', '#264d32', 'BAY AREA')
    );
    this.addItem(
      'journal',
      'Field Journal',
      'Open Field Journal',
      new THREE.Vector3(0.075, 0.105, 0.02),
      this.makeJournalMesh(leatherMat)
    );
    this.addItem(
      'forecast',
      'Weather Forecast Sheet',
      'Read Weather Forecast',
      new THREE.Vector3(0.22, 0.105, 0.015),
      this.makeFoldedMapMesh('#f5efe0', '#24452f', 'FORECAST')
    );

    // Bottom row: All 4 physical field gear instruments
    this.addItem(
      'compass',
      'Brass Compass',
      'Hold Brass Compass',
      new THREE.Vector3(-0.21, -0.105, 0.025),
      this.makeCompassMesh(brassMat)
    );
    this.addItem(
      'binoculars',
      'Binoculars',
      'Raise Binoculars',
      new THREE.Vector3(-0.065, -0.105, 0.025),
      this.makeBinocularsMesh()
    );
    this.addItem(
      'camera',
      '35mm Field Camera',
      'Hold Camera',
      new THREE.Vector3(0.085, -0.105, 0.025),
      this.makeCameraMesh()
    );
    this.addItem(
      'headlamp',
      'Headlamp',
      'Toggle Headlamp',
      new THREE.Vector3(0.22, -0.105, 0.025),
      this.makeHeadlampMesh()
    );

    this.group.position.set(0, -0.75, -0.72);
    this.group.rotation.x = -0.32;
  }

  private addItem(
    id: BackpackItemId,
    label: string,
    actionLabel: string,
    pos: THREE.Vector3,
    visual: THREE.Group
  ): void {
    const container = new THREE.Group();
    container.position.copy(pos);
    container.add(visual);

    const hitMesh = new THREE.Mesh(
      new THREE.BoxGeometry(0.13, 0.15, 0.08),
      new THREE.MeshBasicMaterial({ visible: false })
    );
    hitMesh.userData.packItemId = id;
    container.add(hitMesh);

    this.group.add(container);
    this.items.push({
      id,
      label,
      actionLabel,
      group: container,
      hitMesh,
      basePos: pos.clone(),
    });
  }

  private makeFoldedMapMesh(bgHex: string, barHex: string, title: string): THREE.Group {
    const g = new THREE.Group();
    const c = document.createElement('canvas');
    c.width = 160;
    c.height = 220;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = bgHex;
    ctx.fillRect(0, 0, 160, 220);
    ctx.fillStyle = barHex;
    ctx.fillRect(10, 14, 140, 34);
    ctx.fillStyle = '#f5f0e2';
    ctx.font = 'bold 16px "EB Garamond", Georgia, serif';
    ctx.textAlign = 'center';
    ctx.fillText(title, 80, 36);
    // Tiny topo contour lines sketched on folded cover
    ctx.strokeStyle = 'rgba(85, 68, 44, 0.35)';
    ctx.lineWidth = 2;
    for (let r = 22; r <= 60; r += 14) {
      ctx.beginPath();
      ctx.ellipse(80, 130, r * 0.9, r * 0.65, 0.3, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.strokeStyle = '#473928';
    ctx.lineWidth = 4;
    ctx.strokeRect(4, 4, 152, 212);

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const sideMat = new THREE.MeshStandardMaterial({ color: 0xe6dcc4, roughness: 0.92 });
    const faceMat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.9 });
    const sheet = new THREE.Mesh(
      new THREE.BoxGeometry(0.105, 0.142, 0.016),
      [sideMat, sideMat, sideMat, sideMat, faceMat, sideMat]
    );
    g.add(sheet);
    g.rotation.z = (title.length % 2 === 0 ? 1 : -1) * 0.04;
    return g;
  }

  private makeJournalMesh(leatherMat: THREE.Material): THREE.Group {
    const g = new THREE.Group();
    const cover = new THREE.Mesh(new THREE.BoxGeometry(0.112, 0.148, 0.024), leatherMat);
    g.add(cover);

    // Embossed gold title label on leather journal cover
    const plaque = new THREE.Mesh(
      new THREE.BoxGeometry(0.075, 0.028, 0.026),
      new THREE.MeshStandardMaterial({ color: 0x3b2414, roughness: 0.7 })
    );
    plaque.position.y = 0.024;
    g.add(plaque);

    // Cream paper page block along right edge
    const pages = new THREE.Mesh(
      new THREE.BoxGeometry(0.104, 0.14, 0.018),
      new THREE.MeshStandardMaterial({ color: 0xf0e6ce, roughness: 0.94 })
    );
    pages.position.x = 0.006;
    g.add(pages);

    // Elastic band + burgundy silk bookmark ribbon
    const band = new THREE.Mesh(
      new THREE.BoxGeometry(0.009, 0.15, 0.026),
      new THREE.MeshStandardMaterial({ color: 0x26211c, roughness: 0.85 })
    );
    band.position.x = 0.036;
    g.add(band);

    const ribbon = new THREE.Mesh(
      new THREE.BoxGeometry(0.011, 0.038, 0.003),
      new THREE.MeshStandardMaterial({ color: 0x9b2d24, roughness: 0.8 })
    );
    ribbon.position.set(0.015, -0.082, 0.008);
    g.add(ribbon);
    return g;
  }

  private makeCompassMesh(brassMat: THREE.Material): THREE.Group {
    const g = new THREE.Group();
    const ring = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.018, 24), brassMat);
    ring.rotation.x = Math.PI / 2;
    g.add(ring);
    const dial = new THREE.Mesh(
      new THREE.CylinderGeometry(0.038, 0.038, 0.02, 24),
      new THREE.MeshStandardMaterial({ color: 0xf2e9d2, roughness: 0.65 })
    );
    dial.rotation.x = Math.PI / 2;
    g.add(dial);
    const needle = new THREE.Mesh(
      new THREE.BoxGeometry(0.006, 0.058, 0.004),
      new THREE.MeshStandardMaterial({ color: 0xb83024, roughness: 0.45 })
    );
    needle.position.z = 0.012;
    needle.rotation.z = 0.35;
    g.add(needle);
    return g;
  }

  private makeBinocularsMesh(): THREE.Group {
    const g = new THREE.Group();
    const rubber = new THREE.MeshStandardMaterial({ color: 0x252a2d, roughness: 0.68, metalness: 0.2 });
    const lensMat = new THREE.MeshStandardMaterial({ color: 0x2b5e7c, roughness: 0.1, metalness: 0.78 });
    for (const sx of [-0.03, 0.03]) {
      const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.026, 0.105, 14), rubber);
      barrel.position.x = sx;
      g.add(barrel);
      const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.019, 0.019, 0.006, 14), lensMat);
      lens.position.set(sx, 0.054, 0);
      g.add(lens);
    }
    const focusWheel = new THREE.Mesh(
      new THREE.CylinderGeometry(0.011, 0.011, 0.032, 12),
      new THREE.MeshStandardMaterial({ color: 0x454b50, roughness: 0.5, metalness: 0.5 })
    );
    focusWheel.position.set(0, 0.012, 0.008);
    g.add(focusWheel);
    const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.025, 0.024), rubber);
    g.add(bridge);
    g.rotation.z = 0.1;
    return g;
  }

  private makeCameraMesh(): THREE.Group {
    const g = new THREE.Group();
    const body = new THREE.Mesh(
      new THREE.BoxGeometry(0.102, 0.068, 0.038),
      new THREE.MeshStandardMaterial({ color: 0x222528, roughness: 0.6 })
    );
    g.add(body);
    const topPlate = new THREE.Mesh(
      new THREE.BoxGeometry(0.104, 0.02, 0.04),
      new THREE.MeshStandardMaterial({ color: 0xd0d6dc, roughness: 0.25, metalness: 0.85 })
    );
    topPlate.position.y = 0.03;
    g.add(topPlate);
    const lensBarrel = new THREE.Mesh(
      new THREE.CylinderGeometry(0.024, 0.026, 0.034, 16),
      new THREE.MeshStandardMaterial({ color: 0x1a1d20, roughness: 0.4, metalness: 0.55 })
    );
    lensBarrel.rotation.x = Math.PI / 2;
    lensBarrel.position.z = 0.026;
    g.add(lensBarrel);
    const lensGlass = new THREE.Mesh(
      new THREE.CircleGeometry(0.018, 16),
      new THREE.MeshStandardMaterial({ color: 0x244c68, roughness: 0.08, metalness: 0.85 })
    );
    lensGlass.position.z = 0.044;
    g.add(lensGlass);
    return g;
  }

  private makeHeadlampMesh(): THREE.Group {
    const g = new THREE.Group();
    const strap = new THREE.Mesh(
      new THREE.TorusGeometry(0.04, 0.0085, 8, 20),
      new THREE.MeshStandardMaterial({ color: 0x3b4958, roughness: 0.9 })
    );
    g.add(strap);
    const lamp = new THREE.Mesh(
      new THREE.BoxGeometry(0.048, 0.028, 0.026),
      new THREE.MeshStandardMaterial({ color: 0xc2542d, roughness: 0.52 })
    );
    lamp.position.set(0, 0.036, 0.01);
    g.add(lamp);
    const bulb = new THREE.Mesh(
      new THREE.CircleGeometry(0.011, 12),
      new THREE.MeshStandardMaterial({ color: 0xfff5d6, emissive: 0x6b582e })
    );
    bulb.position.set(0, 0.036, 0.024);
    g.add(bulb);
    return g;
  }

  public setOpen(open: boolean): void {
    this.isOpen = open;
    if (open) this.group.visible = true;
  }

  public hoverAtNDC(
    ndc: THREE.Vector2,
    camera: THREE.PerspectiveCamera
  ): BackpackHoverInfo | null {
    if (!this.isOpen) return null;
    this.group.updateMatrixWorld(true);
    this.raycaster.setFromCamera(ndc, camera);
    const hitMeshes = this.items.map((it) => it.hitMesh);
    const hits = this.raycaster.intersectObjects(hitMeshes, false);

    let hovered: PackItemEntry | null = null;
    if (hits.length > 0) {
      const id = hits[0].object.userData.packItemId as BackpackItemId;
      hovered = this.items.find((x) => x.id === id) ?? null;
    }

    for (const item of this.items) {
      const targetZ = item === hovered ? item.basePos.z + 0.024 : item.basePos.z;
      item.group.position.z += (targetZ - item.group.position.z) * 0.25;
    }

    if (!hovered) return null;

    const worldPt = hovered.group.getWorldPosition(new THREE.Vector3());
    const localPt = camera.worldToLocal(worldPt);
    localPt.z += 0.042;
    return {
      id: hovered.id,
      label: hovered.label,
      actionLabel: hovered.actionLabel,
      localPoint: localPt,
    };
  }

  public update(dt: number): void {
    const target = this.isOpen ? 1 : 0;
    this.openAnim += (target - this.openAnim) * Math.min(1, dt * 11);
    if (!this.isOpen && this.openAnim < 0.01) {
      this.group.visible = false;
      return;
    }
    const smooth = this.openAnim * this.openAnim * (3 - 2 * this.openAnim);
    this.group.position.set(0, THREE.MathUtils.lerp(-0.72, -0.02, smooth), -0.66);
    this.group.rotation.x = THREE.MathUtils.lerp(-0.82, -0.14, smooth);
  }
}
