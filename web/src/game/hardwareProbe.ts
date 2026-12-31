import * as THREE from 'three';
import { GraphicsQuality, HardwareProbeResult, PresetRecommendation } from '../types';

export const QUALITY_ORDER: readonly GraphicsQuality[] = [
  'battery',
  'low',
  'medium',
  'high',
  'ultra',
  'photorealistic',
];

function cleanGpuLabel(raw: string): string {
  const angleMatch = raw.match(/ANGLE\s*\([^,]+,\s*([^,(]+)/i);
  const label = (angleMatch ? angleMatch[1] : raw)
    .replace(/\bDirect3D\d+\s*vs_\d+_\d+\s*ps_\d+_\d+/gi, '')
    .replace(/\bOpenGL.*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  return label.length > 34 ? `${label.slice(0, 31)}…` : label || 'Unknown GPU';
}

function classifyMaxPreset(
  rawRenderer: string,
  maxTextureSize: number,
  supportsFloatHDR: boolean,
  deviceMemoryGb: number | null,
  isMobile: boolean
): GraphicsQuality {
  const r = rawRenderer.toLowerCase();

  // Software rasterizers (headless Chrome / SwiftShader / llvmpipe)
  if (
    r.includes('swiftshader') ||
    r.includes('llvmpipe') ||
    r.includes('software') ||
    r.includes('microsoft basic render')
  ) {
    return 'low';
  }

  // Flagship desktop & pro-flagship Apple Silicon (target >= 60 FPS @ 4K/DPR2 on F6)
  if (
    /\b(rtx\s*(4080|4090|5070\s*ti|5080|5090)|rx\s*(7900|9070)|apple\s+m[34]\s*(max|ultra))\b/i.test(r) &&
    supportsFloatHDR &&
    maxTextureSize >= 8192
  ) {
    return 'photorealistic';
  }

  // Mid-to-high discrete GPUs & Apple Silicon Pro/Max
  if (
    /\b(rtx\s*(20|30|40|50)|gtx\s*(1070|1080|1660)|rx\s*(5700|6[6-9]00|7[6-8]00)|arc\s*a7|apple\s+m[1-4]\s*(pro|max|ultra))\b/i.test(r) &&
    supportsFloatHDR
  ) {
    return 'ultra';
  }

  // Mobile phones / tablets or low-memory devices
  if (isMobile || (deviceMemoryGb !== null && deviceMemoryGb <= 4)) {
    return maxTextureSize >= 4096 ? 'medium' : 'low';
  }

  // Modern integrated GPUs (Apple M-series base, Intel Iris/Arc, AMD Radeon Graphics)
  if (
    /\b(apple\s+m[1-4]|iris|uhd|radeon|vega|arc)\b/i.test(r) ||
    (deviceMemoryGb !== null && deviceMemoryGb >= 8)
  ) {
    return supportsFloatHDR ? 'high' : 'medium';
  }

  return supportsFloatHDR ? 'medium' : 'low';
}

/**
 * Probes WebGL2 capabilities, WebGPU availability, renderer string, and device memory
 * to mark F1-F6 presets green (recommended >= 60 FPS) vs red (unrecommended).
 */
export function probeGraphicsHardware(renderer: THREE.WebGLRenderer): HardwareProbeResult {
  const gl = renderer.getContext();
  let rawRenderer = 'WebGL2 Renderer';
  try {
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    if (ext) {
      rawRenderer = String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || rawRenderer);
    } else {
      rawRenderer = String(gl.getParameter(gl.RENDERER) || rawRenderer);
    }
  } catch {
    // Keep fallback string
  }

  const maxTextureSize = Number(gl.getParameter(gl.MAX_TEXTURE_SIZE) || 4096);
  const maxAnisotropy = renderer.capabilities.getMaxAnisotropy();
  const supportsFloatHDR = renderer.extensions.has('EXT_color_buffer_float');
  const hasWebGPU = typeof navigator !== 'undefined' && 'gpu' in navigator;

  const nav = navigator as Navigator & { deviceMemory?: number };
  const deviceMemoryGb = typeof nav.deviceMemory === 'number' ? nav.deviceMemory : null;
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const isMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(ua);

  const recommendedMaxQuality = classifyMaxPreset(
    rawRenderer,
    maxTextureSize,
    supportsFloatHDR,
    deviceMemoryGb,
    isMobile
  );
  const maxIdx = QUALITY_ORDER.indexOf(recommendedMaxQuality);

  const recommendations = {} as Record<GraphicsQuality, PresetRecommendation>;
  QUALITY_ORDER.forEach((q, idx) => {
    recommendations[q] = idx <= maxIdx ? 'recommended' : 'unrecommended';
  });

  return {
    gpuLabel: cleanGpuLabel(rawRenderer),
    backendLabel: 'WebGL2',
    maxTextureSize,
    maxAnisotropy,
    supportsFloatHDR,
    hasWebGPU,
    recommendedMaxQuality,
    recommendations,
  };
}
