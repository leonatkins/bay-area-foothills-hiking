import * as THREE from 'three';
import { BAY_AREA_TRAILS } from '../trails/trailData';
import { GraphicsQuality, HardwareProbeResult, JournalData, WildlifeSpecies } from '../types';
import { materialLibrary } from '../world/materialLibrary';

export interface JournalPrefAction {
  id: string;
  label: string;
  apply: () => void;
}

export interface MountedInstantPrint {
  id: string;
  trailId: string;
  trailName: string;
  caption: string;
  dataUrl: string;
  timestampIso: string;
}

const MOUNTED_PRINTS_STORAGE_KEY = 'baf-mounted-prints-v1';
const MAX_MOUNTED_PRINTS = 8;

interface PrefHitRegion {
  uMin: number;
  uMax: number;
  vMin: number;
  vMax: number;
  id: string;
  label: string;
  apply: () => void;
}

const HAND_FONT = '"Caveat", "Segoe Print", cursive';
const PRINT_FONT = '"EB Garamond", Georgia, serif';

/**
 * Physical 3D Pebbled-Leather Field Journal with real fibrous rag paper,
 * authentic handwritten fountain-pen script (`Caveat`), hand-drawn wildlife ink sketches,
 * mounted instant-camera Polaroid prints, and inside-back-cover ink preference checkboxes.
 */
export class Journal3D {
  public readonly group = new THREE.Group();
  private readonly leftPageMesh: THREE.Mesh;
  private readonly rightPageMesh: THREE.Mesh;
  private readonly leftMat: THREE.MeshStandardMaterial;
  private readonly rightMat: THREE.MeshStandardMaterial;
  private readonly raycaster = new THREE.Raycaster();

  private readonly totalSpreads = 9;
  private currentSpread = 0;
  private isOpen = false;
  private openAnim = 0;
  private resetConfirmArmed = false;

  private prefRegions: PrefHitRegion[] = [];
  private hardwareProbe: HardwareProbeResult | null = null;
  private lastData: JournalData | null = null;
  private onPreferenceChange: ((patch: Partial<JournalData['preferences']>) => void) | null = null;
  private onResetProgress: (() => void) | null = null;
  private mountedPrints: MountedInstantPrint[] = [];
  private readonly printImageCache = new Map<string, HTMLImageElement>();

  public setHardwareProbe(probe: HardwareProbeResult): void {
    this.hardwareProbe = probe;
    if (this.isOpen && this.lastData && this.currentSpread === this.totalSpreads - 1) {
      this.renderSpread(this.lastData);
    }
  }

  public getInstantPrints(): MountedInstantPrint[] {
    return this.mountedPrints.slice();
  }

  public addInstantPrint(entry: Omit<MountedInstantPrint, 'id'>): MountedInstantPrint {
    const id = `print-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const print: MountedInstantPrint = { id, ...entry };
    this.mountedPrints = [print, ...this.mountedPrints].slice(0, MAX_MOUNTED_PRINTS);
    this.saveMountedPrints();
    this.preloadPrintImage(print);
    if (this.isOpen && this.lastData) {
      this.renderSpread(this.lastData);
    }
    return print;
  }

  private loadMountedPrints(): void {
    try {
      if (typeof localStorage === 'undefined') return;
      const raw = localStorage.getItem(MOUNTED_PRINTS_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return;
      this.mountedPrints = parsed
        .filter(
          (p): p is MountedInstantPrint =>
            Boolean(p) &&
            typeof p.id === 'string' &&
            typeof p.trailId === 'string' &&
            typeof p.trailName === 'string' &&
            typeof p.caption === 'string' &&
            typeof p.dataUrl === 'string' &&
            typeof p.timestampIso === 'string'
        )
        .slice(0, MAX_MOUNTED_PRINTS);
      for (const p of this.mountedPrints) {
        this.preloadPrintImage(p);
      }
    } catch {
      this.mountedPrints = [];
    }
  }

  private saveMountedPrints(): void {
    try {
      if (typeof localStorage === 'undefined') return;
      localStorage.setItem(MOUNTED_PRINTS_STORAGE_KEY, JSON.stringify(this.mountedPrints));
    } catch {
      // Ignore quota / private-mode storage errors cleanly
    }
  }

  private preloadPrintImage(print: MountedInstantPrint): void {
    if (typeof Image === 'undefined' || !print.dataUrl) return;
    if (this.printImageCache.has(print.id)) return;
    const img = new Image();
    img.onload = () => {
      if (this.isOpen && this.lastData && this.currentSpread === this.totalSpreads - 1) {
        this.renderSpread(this.lastData);
      }
    };
    img.src = print.dataUrl;
    this.printImageCache.set(print.id, img);
  }

  constructor(
    onPreferenceChange: (patch: Partial<JournalData['preferences']>) => void,
    onResetProgress: () => void
  ) {
    this.group.name = 'Journal3D';
    this.group.visible = false;
    this.onPreferenceChange = onPreferenceChange;
    this.onResetProgress = onResetProgress;
    this.loadMountedPrints();

    const leatherPBR = materialLibrary.getLeather();
    const leatherMat = new THREE.MeshStandardMaterial({
      color: 0x613b22,
      map: leatherPBR.map,
      normalMap: leatherPBR.normalMap,
      roughness: 0.75,
    });
    const paperPBR = materialLibrary.getPaper();

    const backCover = new THREE.Mesh(new THREE.BoxGeometry(0.63, 0.45, 0.015), leatherMat);
    backCover.position.set(0, 0, -0.014);
    this.group.add(backCover);

    // Stacked paper block edges visible underneath open pages
    const pageBlock = new THREE.Mesh(
      new THREE.BoxGeometry(0.59, 0.415, 0.012),
      new THREE.MeshStandardMaterial({ color: 0xe2d5b8, roughness: 0.94 })
    );
    pageBlock.position.set(0, 0, -0.005);
    this.group.add(pageBlock);

    const spine = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.45, 10), leatherMat);
    spine.position.set(0, 0, -0.006);
    this.group.add(spine);

    // Burgundy silk bookmark ribbon draping cleanly out bottom of spine
    const ribbon = new THREE.Mesh(
      new THREE.BoxGeometry(0.012, 0.075, 0.002),
      new THREE.MeshStandardMaterial({ color: 0x8f281f, roughness: 0.78 })
    );
    ribbon.position.set(0.01, -0.235, 0.005);
    ribbon.rotation.z = 0.08;
    this.group.add(ribbon);

    const pageGeoL = this.makeCurvedPageGeo(-1);
    const pageGeoR = this.makeCurvedPageGeo(1);

    this.leftMat = new THREE.MeshStandardMaterial({
      color: 0xe6dfd0,
      normalMap: paperPBR.normalMap,
      normalScale: new THREE.Vector2(0.42, 0.42),
      roughnessMap: paperPBR.roughnessMap,
      roughness: 0.97,
      metalness: 0.0,
    });
    this.rightMat = new THREE.MeshStandardMaterial({
      color: 0xe6dfd0,
      normalMap: paperPBR.normalMap,
      normalScale: new THREE.Vector2(0.42, 0.42),
      roughnessMap: paperPBR.roughnessMap,
      roughness: 0.97,
      metalness: 0.0,
    });

    this.leftPageMesh = new THREE.Mesh(pageGeoL, this.leftMat);
    this.leftPageMesh.position.set(-0.148, 0, 0.003);
    this.rightPageMesh = new THREE.Mesh(pageGeoR, this.rightMat);
    this.rightPageMesh.position.set(0.148, 0, 0.003);
    this.group.add(this.leftPageMesh, this.rightPageMesh);

    this.group.position.set(0, -0.58, -0.52);
  }

  private makeCurvedPageGeo(side: -1 | 1): THREE.PlaneGeometry {
    const geo = new THREE.PlaneGeometry(0.286, 0.406, 12, 8);
    const pos = geo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const distFromSpine = side === -1 ? 0.143 - x : x + 0.143;
      const arch = Math.sin(Math.min(1, distFromSpine / 0.286) * Math.PI) * 0.014;
      pos.setZ(i, arch);
    }
    geo.computeVertexNormals();
    return geo;
  }

  public setOpen(open: boolean, data: JournalData, jumpToSpread?: number): void {
    this.isOpen = open;
    this.resetConfirmArmed = false;
    if (jumpToSpread !== undefined) {
      this.currentSpread = Math.max(0, Math.min(this.totalSpreads - 1, jumpToSpread));
    }
    if (open) {
      this.group.visible = true;
      this.renderSpread(data);
    }
  }

  public nextPage(data: JournalData): boolean {
    if (this.currentSpread < this.totalSpreads - 1) {
      this.currentSpread++;
      this.resetConfirmArmed = false;
      this.renderSpread(data);
      return true;
    }
    return false;
  }

  public prevPage(data: JournalData): boolean {
    if (this.currentSpread > 0) {
      this.currentSpread--;
      this.resetConfirmArmed = false;
      this.renderSpread(data);
      return true;
    }
    return false;
  }

  public getSpreadInfo(): { current: number; total: number; isPreferencesPage: boolean } {
    return {
      current: this.currentSpread + 1,
      total: this.totalSpreads,
      isPreferencesPage: this.currentSpread === this.totalSpreads - 1,
    };
  }

  public samplePointer(
    ndc: THREE.Vector2,
    camera: THREE.PerspectiveCamera
  ): { fingerLocalPos: THREE.Vector3 | null; prefAction: JournalPrefAction | null } {
    if (!this.isOpen) return { fingerLocalPos: null, prefAction: null };
    this.group.updateMatrixWorld(true);
    this.raycaster.setFromCamera(ndc, camera);

    const targets =
      this.currentSpread === this.totalSpreads - 1
        ? [this.rightPageMesh, this.leftPageMesh]
        : [this.leftPageMesh, this.rightPageMesh];
    const hits = this.raycaster.intersectObjects(targets, false);
    if (hits.length === 0 || !hits[0].uv) {
      return { fingerLocalPos: null, prefAction: null };
    }

    const hit = hits[0];
    const localPt = camera.worldToLocal(hit.point.clone());
    localPt.z += 0.018;

    if (this.currentSpread === this.totalSpreads - 1 && hit.object === this.rightPageMesh) {
      const uv = hit.uv!;
      for (const r of this.prefRegions) {
        if (uv.x >= r.uMin && uv.x <= r.uMax && uv.y >= r.vMin && uv.y <= r.vMax) {
          return {
            fingerLocalPos: localPt,
            prefAction: { id: r.id, label: r.label, apply: r.apply },
          };
        }
      }
    }

    return { fingerLocalPos: localPt, prefAction: null };
  }

  public renderSpread(data: JournalData): void {
    this.lastData = data;
    this.prefRegions = [];
    const leftCanvas = this.createPaperCanvas('left');
    const rightCanvas = this.createPaperCanvas('right');
    const lCtx = leftCanvas.getContext('2d')!;
    const rCtx = rightCanvas.getContext('2d')!;

    if (this.currentSpread === 0) {
      this.drawCoverSummaryLeft(lCtx, data);
      this.drawTableOfContentsRight(rCtx, data);
    } else if (this.currentSpread >= 1 && this.currentSpread <= 6) {
      const idxA = (this.currentSpread - 1) * 2;
      const idxB = idxA + 1;
      if (BAY_AREA_TRAILS[idxA]) this.drawTrailPage(lCtx, BAY_AREA_TRAILS[idxA], data, idxA + 1);
      if (BAY_AREA_TRAILS[idxB]) this.drawTrailPage(rCtx, BAY_AREA_TRAILS[idxB], data, idxB + 1);
    } else if (this.currentSpread === 7) {
      this.drawWildlifePage(
        lCtx,
        data,
        ['red-tailed-hawk', 'turkey-vulture', 'california-scrub-jay', 'california-quail'],
        'Wildlife Field Notes (I)'
      );
      this.drawWildlifePage(
        rCtx,
        data,
        ['western-meadowlark', 'mule-deer', 'wild-turkey', 'monarch-butterfly'],
        'Wildlife Field Notes (II)'
      );
    } else {
      this.drawFieldNotesGuideLeft(lCtx);
      this.drawInsideBackCoverPrefsRight(rCtx, data);
    }

    this.drawPageNum(lCtx, this.currentSpread * 2 + 1, 'left');
    this.drawPageNum(rCtx, this.currentSpread * 2 + 2, 'right');

    this.leftMat.map?.dispose();
    this.rightMat.map?.dispose();
    const lt = new THREE.CanvasTexture(leftCanvas);
    lt.colorSpace = THREE.SRGBColorSpace;
    lt.anisotropy = 8;
    const rt = new THREE.CanvasTexture(rightCanvas);
    rt.colorSpace = THREE.SRGBColorSpace;
    rt.anisotropy = 8;

    this.leftMat.map = lt;
    this.rightMat.map = rt;
    this.leftMat.needsUpdate = true;
    this.rightMat.needsUpdate = true;
  }

  /** Fibrous cream notebook rag paper with subtle spine shading, warm foxing & ruled lines */
  private createPaperCanvas(side: 'left' | 'right'): HTMLCanvasElement {
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 720;
    const ctx = c.getContext('2d')!;

    // Warm archival cream rag base
    ctx.fillStyle = '#efe4ca';
    ctx.fillRect(0, 0, 512, 720);

    // Subtle organic paper grain & age speckles
    for (let i = 0; i < 420; i++) {
      const px = (i * 97) % 512;
      const py = (i * 193) % 720;
      ctx.fillStyle = i % 3 === 0 ? 'rgba(130, 102, 66, 0.045)' : 'rgba(255, 250, 236, 0.08)';
      ctx.fillRect(px, py, 3, 2);
    }

    // Soft spine gutter shadow so two pages look bound in 3D!
    const grad =
      side === 'left'
        ? ctx.createLinearGradient(456, 0, 512, 0)
        : ctx.createLinearGradient(0, 0, 56, 0);
    grad.addColorStop(0, side === 'left' ? 'rgba(60, 42, 24, 0)' : 'rgba(54, 38, 22, 0.24)');
    grad.addColorStop(1, side === 'left' ? 'rgba(54, 38, 22, 0.24)' : 'rgba(60, 42, 24, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(side === 'left' ? 456 : 0, 0, 56, 720);

    // Faint blue-sepia fountain notebook rules
    ctx.strokeStyle = 'rgba(118, 104, 82, 0.2)';
    ctx.lineWidth = 1;
    for (let y = 114; y < 676; y += 30) {
      ctx.beginPath();
      ctx.moveTo(34, y);
      ctx.lineTo(478, y);
      ctx.stroke();
    }

    ctx.strokeStyle = 'rgba(155, 76, 62, 0.16)';
    ctx.beginPath();
    ctx.moveTo(50, 36);
    ctx.lineTo(50, 690);
    ctx.stroke();
    return c;
  }

  private drawPageNum(ctx: CanvasRenderingContext2D, num: number, side: 'left' | 'right'): void {
    ctx.fillStyle = '#6c5a44';
    ctx.font = `600 22px ${HAND_FONT}`;
    ctx.textAlign = side === 'left' ? 'left' : 'right';
    ctx.fillText(String(num), side === 'left' ? 42 : 470, 704);
    ctx.textAlign = 'left';
  }

  private drawCoverSummaryLeft(ctx: CanvasRenderingContext2D, data: JournalData): void {
    ctx.strokeStyle = '#4a3825';
    ctx.lineWidth = 2;
    ctx.strokeRect(32, 42, 448, 622);
    ctx.lineWidth = 1;
    ctx.strokeRect(38, 48, 436, 610);

    ctx.fillStyle = '#261c13';
    ctx.font = `700 30px ${PRINT_FONT}`;
    ctx.textAlign = 'center';
    ctx.fillText('BAY AREA FOOTHILLS', 256, 122);

    ctx.font = `600 34px ${HAND_FONT}`;
    ctx.fillStyle = '#5a3d24';
    ctx.fillText("Hiker's Field Journal", 256, 166);

    // Small hand-inked mountain ridge doodle
    ctx.strokeStyle = '#5c4630';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(116, 206);
    ctx.lineTo(175, 182);
    ctx.lineTo(222, 198);
    ctx.lineTo(286, 174);
    ctx.lineTo(346, 196);
    ctx.lineTo(396, 206);
    ctx.stroke();

    const entries = Object.values(data.entries);
    const hikedCount = entries.filter((e) => e.tier === 'hiked').length;
    const completedTrails = BAY_AREA_TRAILS.filter((t) =>
      t.landmarks.every((l) => data.entries[l.id]?.tier === 'hiked')
    ).length;
    const wildlifeCount = Object.keys(data.wildlife).length;

    ctx.textAlign = 'left';
    const stats: [string, string][] = [
      ['Trails Completed', `${completedTrails} / ${BAY_AREA_TRAILS.length}`],
      ['Landmarks Recorded', `${entries.length} / 72`],
      ['Hiked on Foot', `${hikedCount} / 72`],
      ['Wildlife Spotted', `${wildlifeCount} / 8`],
      ['Distance Walked', `${data.totalMilesHiked.toFixed(2)} mi`],
      ['Elevation Climbed', `${Math.round(data.totalElevationClimbedFt).toLocaleString()} ft`],
    ];

    let y = 266;
    for (const [label, val] of stats) {
      ctx.fillStyle = '#473626';
      ctx.font = `500 26px ${HAND_FONT}`;
      ctx.fillText(label, 68, y);
      ctx.fillStyle = '#1e1610';
      ctx.font = `700 28px ${HAND_FONT}`;
      ctx.textAlign = 'right';
      ctx.fillText(val, 444, y);
      ctx.textAlign = 'left';
      y += 52;
    }

    ctx.fillStyle = '#6b553d';
    ctx.font = `500 22px ${HAND_FONT}`;
    ctx.textAlign = 'center';
    ctx.fillText('Flip pages (A / D) for trail logs, wildlife sketches,', 256, 610);
    ctx.fillText('& field preferences on the inside back cover.', 256, 636);
    ctx.textAlign = 'left';
  }

  private drawTableOfContentsRight(ctx: CanvasRenderingContext2D, data: JournalData): void {
    ctx.fillStyle = '#261c13';
    ctx.font = `700 22px ${PRINT_FONT}`;
    ctx.fillText('FOOTHILL TRAILS INDEX', 58, 84);

    let y = 136;
    BAY_AREA_TRAILS.forEach((trail, idx) => {
      const visited = trail.landmarks.filter((l) => Boolean(data.entries[l.id])).length;
      const hiked = trail.landmarks.filter((l) => data.entries[l.id]?.tier === 'hiked').length;
      const done = hiked === trail.landmarks.length;

      ctx.fillStyle = done ? '#245230' : '#2a2016';
      ctx.font = `${done ? '700' : '600'} 24px ${HAND_FONT}`;
      ctx.fillText(`${idx + 1}. ${trail.shortName}`, 58, y);

      ctx.textAlign = 'right';
      ctx.fillStyle = done ? '#245230' : '#65513c';
      ctx.font = `600 20px ${HAND_FONT}`;
      ctx.fillText(done ? 'Completed!' : `${hiked} hiked • ${visited}/6`, 464, y);
      ctx.textAlign = 'left';
      y += 44;
    });
  }

  private drawTrailPage(
    ctx: CanvasRenderingContext2D,
    trail: (typeof BAY_AREA_TRAILS)[number],
    data: JournalData,
    num: number
  ): void {
    ctx.fillStyle = '#5c4935';
    ctx.font = `700 13px ${PRINT_FONT}`;
    ctx.fillText(`TRAIL ${num}  •  ${trail.region.toUpperCase()}`, 58, 66);

    ctx.fillStyle = '#241b12';
    ctx.font = `700 32px ${HAND_FONT}`;
    ctx.fillText(trail.name, 58, 102);

    ctx.fillStyle = '#5a4936';
    ctx.font = `italic 15px ${PRINT_FONT}`;
    ctx.fillText(
      `${trail.distanceMiles.toFixed(1)} mi ${trail.isLoop ? 'loop' : 'out & back'}  •  +${trail.elevationGainFt} ft  •  ${trail.biome.label}`,
      58,
      128
    );

    const allHiked = trail.landmarks.every((l) => data.entries[l.id]?.tier === 'hiked');
    if (allHiked) {
      ctx.save();
      ctx.translate(392, 94);
      ctx.rotate(-0.18);
      ctx.strokeStyle = '#8e2d20';
      ctx.lineWidth = 2.6;
      ctx.strokeRect(-62, -20, 124, 40);
      ctx.fillStyle = '#8e2d20';
      ctx.font = `700 16px ${PRINT_FONT}`;
      ctx.textAlign = 'center';
      ctx.fillText('COMPLETED', 0, 6);
      ctx.restore();
      ctx.textAlign = 'left';
    }

    let y = 186;
    for (const lm of trail.landmarks) {
      const rec = data.entries[lm.id];

      // Hand-drawn ink box (slightly organic!)
      ctx.strokeStyle = '#3d2f21';
      ctx.lineWidth = 1.6;
      ctx.strokeRect(58, y - 16, 18, 18);
      if (rec) {
        ctx.fillStyle = rec.tier === 'hiked' ? '#235430' : '#6c4d2e';
        ctx.font = `700 22px ${HAND_FONT}`;
        ctx.fillText(rec.tier === 'hiked' ? '★' : '✓', 60, y);
      }

      ctx.fillStyle = rec ? '#1f1710' : '#6c5c49';
      ctx.font = `${rec ? '700' : '500'} 24px ${HAND_FONT}`;
      ctx.fillText(lm.name, 88, y);

      const statusText = rec
        ? `${rec.tier === 'hiked' ? 'Hiked on foot' : 'Visited'} — ${rec.recordedAtLabel}`
        : 'not yet recorded...';
      ctx.fillStyle = rec?.tier === 'hiked' ? '#235430' : '#7b6852';
      ctx.font = `500 19px ${HAND_FONT}`;
      ctx.fillText(statusText, 88, y + 22);

      y += 82;
    }
  }

  private drawWildlifePage(
    ctx: CanvasRenderingContext2D,
    data: JournalData,
    speciesList: WildlifeSpecies[],
    title: string
  ): void {
    ctx.fillStyle = '#292016';
    ctx.font = `700 30px ${HAND_FONT}`;
    ctx.fillText(title, 58, 82);

    const meta: Record<WildlifeSpecies, { name: string; latin: string; note: string }> = {
      'red-tailed-hawk': {
        name: 'Red-Tailed Hawk',
        latin: 'Buteo jamaicensis',
        note: 'Soars on foothill thermals above open golden ridges.',
      },
      'turkey-vulture': {
        name: 'Turkey Vulture',
        latin: 'Cathartes aura',
        note: 'Rocks slowly in a high V-dihedral along ridge updrafts.',
      },
      'california-scrub-jay': {
        name: 'California Scrub-Jay',
        latin: 'Aphelocoma californica',
        note: 'Cobalt-blue sentinel bounding between live oaks & chaparral.',
      },
      'california-quail': {
        name: 'California Quail',
        latin: 'Callipepla californica',
        note: 'Curved topknot plume; flushes in sudden whirring coveys.',
      },
      'western-meadowlark': {
        name: 'Western Meadowlark',
        latin: 'Sturnella neglecta',
        note: 'Flutters above open grassland with bright flute-like song.',
      },
      'mule-deer': {
        name: 'California Mule Deer',
        latin: 'Odocoileus hemionus',
        note: 'Grazes quietly in oak meadows; bounds off when approached.',
      },
      'wild-turkey': {
        name: 'Wild Turkey',
        latin: 'Meleagris gallopavo',
        note: 'Forages in small flocks along oak canyons & pastures.',
      },
      'monarch-butterfly': {
        name: 'Monarch Butterfly',
        latin: 'Danaus plexippus',
        note: 'Flutters above serpentine poppies and coastal ridges.',
      },
    };

    let y = 108;
    for (const sp of speciesList) {
      const m = meta[sp];
      const rec = data.wildlife[sp];

      ctx.strokeStyle = 'rgba(72, 54, 36, 0.55)';
      ctx.lineWidth = 1.4;
      ctx.strokeRect(56, y, 408, 128);

      ctx.fillStyle = rec ? '#221910' : '#786752';
      ctx.font = `700 23px ${HAND_FONT}`;
      ctx.fillText(m.name, 70, y + 26);

      ctx.fillStyle = '#6c5a44';
      ctx.font = `italic 13px ${PRINT_FONT}`;
      ctx.fillText(m.latin, 70, y + 44);

      // Hand-drawn ink illustration scaled cleanly at the right side of the card
      this.drawWildlifeInkSketch(ctx, sp, 402, y + 62, Boolean(rec), 0.58);

      ctx.fillStyle = rec ? '#35281c' : '#8e7d67';
      ctx.font = `500 17px ${HAND_FONT}`;
      const line = rec ? m.note : 'Spot through Binoculars to sketch & record.';
      this.wrapText(ctx, line, 70, y + 66, 250, 19);

      ctx.fillStyle = rec ? '#245432' : '#85745f';
      ctx.font = `700 16px ${HAND_FONT}`;
      ctx.fillText(
        rec
          ? `Spotted ${rec.sightings}×  •  ${rec.firstSpottedTrail} (${rec.firstSpottedDate})`
          : 'Not yet spotted',
        70,
        y + 114
      );

      y += 140;
    }
  }

  /** Draws hand-sketched fountain pen wildlife illustrations in the Field Journal */
  private drawWildlifeInkSketch(
    ctx: CanvasRenderingContext2D,
    species: WildlifeSpecies,
    cx: number,
    cy: number,
    discovered: boolean,
    scale = 1
  ): void {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(scale, scale);
    ctx.strokeStyle = discovered ? '#2d2117' : 'rgba(110, 94, 72, 0.28)';
    ctx.lineWidth = 2.0 / Math.sqrt(scale);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    if (species === 'red-tailed-hawk') {
      // Soaring raptor wings + fanned tail feathers
      ctx.beginPath();
      ctx.moveTo(-62, -16);
      ctx.quadraticCurveTo(-28, -32, 0, -6);
      ctx.quadraticCurveTo(28, -32, 62, -16);
      ctx.quadraticCurveTo(32, 6, 8, 8);
      ctx.lineTo(14, 34);
      ctx.quadraticCurveTo(0, 42, -14, 34);
      ctx.lineTo(-8, 8);
      ctx.quadraticCurveTo(-32, 6, -62, -16);
      ctx.stroke();
    } else if (species === 'turkey-vulture') {
      // Signature high V-dihedral soaring wings + splayed finger primaries + small head
      ctx.beginPath();
      ctx.moveTo(-64, -30);
      ctx.quadraticCurveTo(-34, -8, -8, 4);
      ctx.lineTo(0, -4);
      ctx.lineTo(8, 4);
      ctx.quadraticCurveTo(34, -8, 64, -30);
      ctx.lineTo(54, -8);
      ctx.quadraticCurveTo(28, 12, 8, 16);
      ctx.lineTo(10, 34);
      ctx.lineTo(-10, 34);
      ctx.lineTo(-8, 16);
      ctx.quadraticCurveTo(-28, 12, -54, -8);
      ctx.closePath();
      ctx.stroke();
      // Small crimson-headed profile & splayed primary tips
      ctx.beginPath();
      ctx.arc(0, -10, 6, 0, Math.PI * 2);
      ctx.moveTo(-58, -24);
      ctx.lineTo(-68, -20);
      ctx.moveTo(-55, -16);
      ctx.lineTo(-65, -10);
      ctx.moveTo(58, -24);
      ctx.lineTo(68, -20);
      ctx.moveTo(55, -16);
      ctx.lineTo(65, -10);
      ctx.stroke();
    } else if (species === 'california-scrub-jay') {
      // Perched long-tailed oak sentinel on a twig
      ctx.beginPath();
      ctx.moveTo(-48, 30);
      ctx.lineTo(44, 18);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-46, 36);
      ctx.lineTo(-10, 10);
      ctx.quadraticCurveTo(-2, -12, 14, -22);
      ctx.quadraticCurveTo(26, -32, 34, -20);
      ctx.lineTo(48, -18);
      ctx.lineTo(35, -11);
      ctx.quadraticCurveTo(28, 6, 6, 16);
      ctx.lineTo(-34, 42);
      ctx.closePath();
      ctx.stroke();
      // Folded wing line & perched toes
      ctx.beginPath();
      ctx.moveTo(-6, 4);
      ctx.quadraticCurveTo(10, -6, 22, -2);
      ctx.moveTo(2, 16);
      ctx.lineTo(4, 24);
      ctx.moveTo(10, 14);
      ctx.lineTo(12, 22);
      ctx.stroke();
    } else if (species === 'california-quail') {
      // Plump ground-foraging state bird with iconic forward-curving topknot plume
      ctx.beginPath();
      ctx.ellipse(-4, 8, 28, 20, -0.18, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(20, -14, 11, 0, Math.PI * 2);
      ctx.moveTo(31, -15);
      ctx.lineTo(41, -12);
      ctx.lineTo(30, -9);
      ctx.stroke();
      // Curved teardrop topknot plume
      ctx.beginPath();
      ctx.moveTo(21, -24);
      ctx.quadraticCurveTo(26, -42, 36, -35);
      ctx.quadraticCurveTo(38, -29, 32, -30);
      ctx.stroke();
      // Short tail + legs
      ctx.beginPath();
      ctx.moveTo(-30, 10);
      ctx.lineTo(-46, 20);
      ctx.lineTo(-26, 18);
      ctx.moveTo(-6, 28);
      ctx.lineTo(-10, 42);
      ctx.moveTo(6, 27);
      ctx.lineTo(8, 42);
      ctx.stroke();
    } else if (species === 'western-meadowlark') {
      // Singing grassland songbird with long pointed bill & dark V breast chevron
      ctx.beginPath();
      ctx.moveTo(-36, 28);
      ctx.quadraticCurveTo(-8, 18, 42, 30);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-40, 12);
      ctx.lineTo(-18, 2);
      ctx.quadraticCurveTo(-4, -18, 16, -24);
      ctx.lineTo(36, -32);
      ctx.lineTo(24, -16);
      ctx.lineTo(35, -18);
      ctx.lineTo(22, -10);
      ctx.quadraticCurveTo(26, 10, 4, 20);
      ctx.quadraticCurveTo(-18, 24, -40, 12);
      ctx.stroke();
      // Signature chest V-band + grass-stem grip
      ctx.beginPath();
      ctx.moveTo(8, -6);
      ctx.lineTo(15, 5);
      ctx.lineTo(21, -4);
      ctx.moveTo(-2, 20);
      ctx.lineTo(-4, 26);
      ctx.moveTo(6, 19);
      ctx.lineTo(8, 25);
      ctx.stroke();
    } else if (species === 'mule-deer') {
      // Antlered mule deer head & large ears
      ctx.beginPath();
      ctx.moveTo(-12, 34);
      ctx.lineTo(-16, 4);
      ctx.lineTo(-34, -12);
      ctx.lineTo(-14, -14);
      ctx.lineTo(0, -18);
      ctx.lineTo(14, -14);
      ctx.lineTo(34, -12);
      ctx.lineTo(16, 4);
      ctx.lineTo(12, 34);
      ctx.quadraticCurveTo(0, 42, -12, 34);
      ctx.stroke();
      // Forked antlers
      ctx.beginPath();
      ctx.moveTo(-8, -16);
      ctx.quadraticCurveTo(-22, -38, -32, -46);
      ctx.moveTo(-20, -32);
      ctx.lineTo(-12, -46);
      ctx.moveTo(8, -16);
      ctx.quadraticCurveTo(22, -38, 32, -46);
      ctx.moveTo(20, -32);
      ctx.lineTo(12, -46);
      ctx.stroke();
    } else if (species === 'wild-turkey') {
      // Strutting turkey with fanned tail feathers
      ctx.beginPath();
      ctx.arc(-8, 4, 28, Math.PI * 0.9, Math.PI * 1.9);
      ctx.stroke();
      ctx.beginPath();
      ctx.ellipse(6, 16, 20, 14, -0.1, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(22, 10);
      ctx.quadraticCurveTo(34, -8, 28, -20);
      ctx.arc(28, -22, 5, 0, Math.PI * 2);
      ctx.stroke();
    } else {
      // Monarch butterfly symmetrical wings
      ctx.beginPath();
      ctx.moveTo(0, -18);
      ctx.lineTo(0, 22);
      ctx.moveTo(0, -8);
      ctx.bezierCurveTo(-34, -36, -52, -4, -16, 6);
      ctx.bezierCurveTo(-40, 14, -30, 38, 0, 16);
      ctx.moveTo(0, -8);
      ctx.bezierCurveTo(34, -36, 52, -4, 16, 6);
      ctx.bezierCurveTo(40, 14, 30, 38, 0, 16);
      ctx.stroke();
    }
    ctx.restore();
  }

  private wrapText(
    ctx: CanvasRenderingContext2D,
    text: string,
    x: number,
    y: number,
    maxW: number,
    lineH: number
  ): void {
    const words = text.split(' ');
    let line = '';
    let curY = y;
    for (const w of words) {
      const test = line ? `${line} ${w}` : w;
      if (ctx.measureText(test).width > maxW && line) {
        ctx.fillText(line, x, curY);
        line = w;
        curY += lineH;
      } else {
        line = test;
      }
    }
    if (line) ctx.fillText(line, x, curY);
  }

  private drawFieldNotesGuideLeft(ctx: CanvasRenderingContext2D): void {
    ctx.fillStyle = '#292016';
    ctx.font = `700 22px ${PRINT_FONT}`;
    ctx.fillText('TRAIL CRAFT & GEAR', 58, 80);

    const lines: [string, string][] = [
      ['G / M', 'Backpack  •  Trail & Regional Maps (R flip)'],
      ['T / F', 'Analog Watch  •  Carried Weather Forecast'],
      ['B / C', 'Binoculars  •  Instant Camera ([ ] EV, , . Focus)'],
      ['K / L', 'Brass Compass  •  Toggle Headlamp'],
      ['E', 'Record Landmark / Take Forecast / Sit on Bench'],
      ['WASD', 'Walk  •  Shift Jog  •  F1–F6 Quality'],
    ];

    let y = 122;
    for (const [k, desc] of lines) {
      ctx.fillStyle = '#7c2e1c';
      ctx.font = `700 20px ${HAND_FONT}`;
      ctx.fillText(k, 58, y);
      ctx.fillStyle = '#2a2016';
      ctx.font = `600 19px ${HAND_FONT}`;
      ctx.fillText(desc, 124, y);
      y += 38;
    }

    ctx.fillStyle = '#5f4d39';
    ctx.font = `500 18px ${HAND_FONT}`;
    ctx.fillText('Paper forecasts stay static once printed; refresh at Trail Bulletins.', 58, 368);

    // Mounted Instant Prints gallery (up to 3 most recent taped Polaroid prints)
    ctx.fillStyle = '#4e3d2b';
    ctx.font = `700 14px ${PRINT_FONT}`;
    ctx.fillText(
      `MOUNTED INSTANT PRINTS (${this.mountedPrints.length}/${MAX_MOUNTED_PRINTS})`,
      58,
      416
    );

    const recent = this.mountedPrints.slice(0, 3);
    if (recent.length === 0) {
      ctx.strokeStyle = 'rgba(108, 90, 68, 0.35)';
      ctx.setLineDash([5, 5]);
      ctx.lineWidth = 1.2;
      ctx.strokeRect(58, 434, 404, 178);
      ctx.setLineDash([]);
      ctx.fillStyle = '#7b6852';
      ctx.font = `500 20px ${HAND_FONT}`;
      ctx.textAlign = 'center';
      ctx.fillText('Raise Camera (C) & snap instant prints', 260, 514);
      ctx.fillText('to tape developing Polaroids here.', 260, 542);
      ctx.textAlign = 'left';
      return;
    }

    const cardW = 122;
    const cardH = 148;
    const startX = 62;
    const stepX = 138;
    const baseY = 446;
    const tilts = [-0.045, 0.032, -0.028];

    recent.forEach((print, idx) => {
      const cx = startX + idx * stepX + cardW * 0.5;
      const cy = baseY + cardH * 0.5 + (idx === 1 ? -6 : 4);
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(tilts[idx % tilts.length]);

      // Subtle paper drop shadow
      ctx.fillStyle = 'rgba(42, 30, 18, 0.22)';
      ctx.fillRect(-cardW * 0.5 + 3, -cardH * 0.5 + 4, cardW, cardH);

      const cached = this.printImageCache.get(print.id);
      if (cached && cached.complete && cached.naturalWidth > 0) {
        try {
          ctx.drawImage(cached, -cardW * 0.5, -cardH * 0.5, cardW, cardH);
        } catch {
          ctx.fillStyle = '#f8f3e8';
          ctx.fillRect(-cardW * 0.5, -cardH * 0.5, cardW, cardH);
        }
        ctx.strokeStyle = 'rgba(92, 74, 54, 0.42)';
        ctx.lineWidth = 1;
        ctx.strokeRect(-cardW * 0.5, -cardH * 0.5, cardW, cardH);
      } else {
        if (!cached) this.preloadPrintImage(print);
        // Warm cream Polaroid border stock fallback while image decodes
        ctx.fillStyle = '#f8f3e8';
        ctx.fillRect(-cardW * 0.5, -cardH * 0.5, cardW, cardH);
        ctx.strokeStyle = 'rgba(92, 74, 54, 0.42)';
        ctx.lineWidth = 1;
        ctx.strokeRect(-cardW * 0.5, -cardH * 0.5, cardW, cardH);

        const pad = 8;
        ctx.fillStyle = '#dfd5c0';
        ctx.fillRect(-cardW * 0.5 + pad, -cardH * 0.5 + pad, cardW - pad * 2, 100);

        ctx.fillStyle = '#33251a';
        ctx.font = `600 14px ${HAND_FONT}`;
        ctx.textAlign = 'center';
        const label =
          print.caption.length > 20 ? `${print.caption.slice(0, 19)}…` : print.caption || print.trailName;
        ctx.fillText(label, 0, cardH * 0.5 - 14);
        ctx.textAlign = 'left';
      }

      // Translucent archival masking-tape strip holding top edge
      ctx.save();
      ctx.rotate(idx % 2 === 0 ? 0.08 : -0.07);
      ctx.fillStyle = 'rgba(232, 218, 178, 0.72)';
      ctx.fillRect(-20, -cardH * 0.5 - 7, 40, 14);
      ctx.strokeStyle = 'rgba(160, 140, 102, 0.35)';
      ctx.lineWidth = 0.8;
      ctx.strokeRect(-20, -cardH * 0.5 - 7, 40, 14);
      ctx.restore();

      ctx.restore();
    });
  }

  private drawInsideBackCoverPrefsRight(ctx: CanvasRenderingContext2D, data: JournalData): void {
    const p = data.preferences;
    ctx.fillStyle = '#292016';
    ctx.font = `700 22px ${PRINT_FONT}`;
    ctx.fillText('FIELD PREFERENCES', 58, 80);
    ctx.fillStyle = '#65533e';
    ctx.font = `500 21px ${HAND_FONT}`;
    ctx.fillText('Point finger & click an ink box to adjust.', 58, 108);

    const addBox = (
      x: number,
      y: number,
      w: number,
      h: number,
      checked: boolean,
      text: string,
      id: string,
      actionLabel: string,
      apply: () => void,
      statusColor?: string
    ) => {
      ctx.strokeStyle = statusColor ?? '#3d2f21';
      ctx.lineWidth = statusColor ? 2.2 : 1.8;
      ctx.strokeRect(x, y, 20, 20);
      if (checked) {
        ctx.fillStyle = statusColor ?? '#7c2e1c';
        ctx.font = `700 24px ${HAND_FONT}`;
        ctx.fillText('✓', x + 2, y + 18);
      }
      if (statusColor) {
        ctx.fillStyle = statusColor;
        ctx.beginPath();
        ctx.arc(x + 28, y + 11, 3.5, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = statusColor ?? '#241b12';
      ctx.font = `600 24px ${HAND_FONT}`;
      ctx.fillText(text, x + (statusColor ? 36 : 28), y + 18);

      this.prefRegions.push({
        uMin: (x - 8) / 512,
        uMax: (x + w) / 512,
        vMin: 1 - (y + h + 8) / 720,
        vMax: 1 - (y - 8) / 720,
        id,
        label: actionLabel,
        apply,
      });
    };

    ctx.fillStyle = '#4e3d2b';
    ctx.font = `700 14px ${PRINT_FONT}`;
    ctx.fillText('QUALITY PRESET (F1–F6)', 58, 144);
    const quals: [GraphicsQuality, string][] = [
      ['battery', 'Battery'],
      ['low', 'Low'],
      ['medium', 'Med'],
      ['high', 'High'],
      ['ultra', 'Ultra'],
      ['photorealistic', 'Max'],
    ];
    quals.forEach(([q, label], idx) => {
      const col = idx % 3;
      const row = Math.floor(idx / 3);
      const rec = this.hardwareProbe?.recommended[q];
      const ink = rec === undefined ? undefined : rec ? '#1f6b36' : '#a32920';
      addBox(
        58 + col * 134,
        154 + row * 32,
        120,
        24,
        p.quality === q,
        label,
        `qual-${q}`,
        `Set Quality Preset: ${label}`,
        () => this.onPreferenceChange?.({ quality: q }),
        ink
      );
    });
    if (this.hardwareProbe) {
      ctx.fillStyle = '#5f4d39';
      ctx.font = `500 15px ${HAND_FONT}`;
      ctx.fillText('Green: ≥60 FPS recommended • Red: heavy for this GPU', 58, 228);
    }

    ctx.fillStyle = '#4e3d2b';
    ctx.font = `700 14px ${PRINT_FONT}`;
    ctx.fillText('LOOK SENSITIVITY', 58, 256);
    const sensList: [string, number][] = [
      ['Slow', 0.65],
      ['Normal', 1.0],
      ['Fast', 1.5],
    ];
    sensList.forEach(([lbl, val], idx) => {
      addBox(
        58 + idx * 134,
        268,
        120,
        24,
        Math.abs(p.mouseSensitivity - val) < 0.12,
        lbl,
        `sens-${lbl}`,
        `Set Look Sensitivity: ${lbl}`,
        () => this.onPreferenceChange?.({ mouseSensitivity: val })
      );
    });

    ctx.fillStyle = '#4e3d2b';
    ctx.font = `700 14px ${PRINT_FONT}`;
    ctx.fillText('INVERT VERTICAL LOOK', 58, 334);
    addBox(58, 348, 120, 24, !p.invertY, 'Standard', 'inv-no', 'Use Standard Vertical Look', () =>
      this.onPreferenceChange?.({ invertY: false })
    );
    addBox(212, 348, 120, 24, p.invertY, 'Inverted', 'inv-yes', 'Use Inverted Vertical Look', () =>
      this.onPreferenceChange?.({ invertY: true })
    );

    ctx.fillStyle = '#4e3d2b';
    ctx.font = `700 14px ${PRINT_FONT}`;
    ctx.fillText('SOUNDSCAPE AUDIO', 58, 424);
    addBox(58, 438, 115, 24, p.muted, 'Muted', 'aud-mute', 'Mute All Audio', () =>
      this.onPreferenceChange?.({ muted: true })
    );
    addBox(
      190,
      438,
      115,
      24,
      !p.muted && p.masterVolume < 0.55,
      'Soft',
      'aud-soft',
      'Set Audio: Soft',
      () => this.onPreferenceChange?.({ muted: false, masterVolume: 0.35 })
    );
    addBox(
      322,
      438,
      125,
      24,
      !p.muted && p.masterVolume >= 0.55,
      'Full',
      'aud-full',
      'Set Audio: Full',
      () => this.onPreferenceChange?.({ muted: false, masterVolume: 0.75 })
    );

    ctx.fillStyle = '#7c2e1c';
    ctx.font = `700 14px ${PRINT_FONT}`;
    ctx.fillText('JOURNAL ARCHIVE', 58, 534);
    addBox(
      58,
      548,
      360,
      28,
      this.resetConfirmArmed,
      this.resetConfirmArmed ? 'Click again to erase all entries' : 'Erase recorded trail & wildlife entries',
      'reset-journal',
      this.resetConfirmArmed ? 'Confirm Erase All Entries' : 'Erase Journal Entries',
      () => {
        if (!this.resetConfirmArmed) {
          this.resetConfirmArmed = true;
          this.renderSpread(data);
        } else {
          this.resetConfirmArmed = false;
          this.onResetProgress?.();
        }
      }
    );
  }

  public update(dt: number): void {
    const target = this.isOpen ? 1 : 0;
    this.openAnim += (target - this.openAnim) * Math.min(1, dt * 11);
    if (!this.isOpen && this.openAnim < 0.01) {
      this.group.visible = false;
      return;
    }
    const s = this.openAnim * this.openAnim * (3 - 2 * this.openAnim);
    this.group.position.set(0, THREE.MathUtils.lerp(-0.56, -0.02, s), THREE.MathUtils.lerp(-0.42, -0.5, s));
    this.group.rotation.x = THREE.MathUtils.lerp(-0.72, -0.08, s);
  }
}
