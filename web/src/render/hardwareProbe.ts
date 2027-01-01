import { GraphicsQuality, HardwareProbeResult, QUALITY_ORDER } from '../types';

export interface HardwareCaps {
  webgpuAvailable: boolean;
  adapterName: string;
  maxTextureSize: number;
  deviceMemoryGB?: number;
  hardwareConcurrency?: number;
  isMobile: boolean;
  supportsFloat16: boolean;
  supportsCompressedTex: boolean;
}

const SOFTWARE_RE = /swiftshader|llvmpipe|software|microsoft basic render/i;
const FLAGSHIP_RE = /rtx\s*(5090|5080|5070\s*ti|4090|4080|4070\s*ti)|rx\s*(7900|9070)|apple\s*m[34]\s*max|apple\s*m[234]\s*ultra/i;
const HIGH_END_RE = /rtx\s*(5070|5060|4070|4060|3080|3070)|rx\s*(7800|7700)|apple\s*m[234]\s*pro|apple\s*m1\s*max/i;
const MID_RE = /rtx\s*(3060|3050|2080|2070|2060)|gtx\s*1660|rx\s*(6700|6600)|apple\s*m[1-4]|arc\s*a/i;
const IGPU_RE = /iris|radeon|vega|uhd|adreno\s*7|apple\s*gpu/i;

function estimateVramGB(name: string, deviceMemoryGB?: number, isMobile = false): number {
  if (SOFTWARE_RE.test(name)) return 0.5;
  if (FLAGSHIP_RE.test(name)) return 16;
  if (HIGH_END_RE.test(name)) return 8;
  if (MID_RE.test(name)) return 6;
  if (deviceMemoryGB && deviceMemoryGB > 0) {
    return isMobile ? Math.min(3, deviceMemoryGB * 0.35) : Math.min(8, deviceMemoryGB * 0.4);
  }
  return isMobile ? 2 : 4;
}

export function classifyHardware(caps: HardwareCaps): HardwareProbeResult {
  const name = caps.adapterName || 'Unknown GPU';
  const estimatedVramGB = estimateVramGB(name, caps.deviceMemoryGB, caps.isMobile);

  let maxIdx = 0; // battery
  if (SOFTWARE_RE.test(name)) {
    maxIdx = 0;
  } else if (FLAGSHIP_RE.test(name) || (!caps.isMobile && estimatedVramGB >= 12)) {
    maxIdx = 5; // photorealistic
  } else if (HIGH_END_RE.test(name) || (!caps.isMobile && estimatedVramGB >= 6 && !IGPU_RE.test(name))) {
    maxIdx = 4; // ultra
  } else if (MID_RE.test(name) || (!caps.isMobile && estimatedVramGB >= 4 && caps.maxTextureSize >= 8192)) {
    maxIdx = 3; // high
  } else if (!caps.isMobile && IGPU_RE.test(name) && caps.maxTextureSize >= 8192) {
    maxIdx = 2; // medium
  } else if (caps.maxTextureSize < 8192 || (caps.isMobile && (caps.deviceMemoryGB ?? 4) <= 3)) {
    maxIdx = 0; // battery
  } else {
    maxIdx = 1; // low
  }

  const recommended = {} as Record<GraphicsQuality, boolean>;
  QUALITY_ORDER.forEach((q, i) => {
    recommended[q] = i <= maxIdx;
  });

  return {
    activeBackend: 'webgl2',
    webgpuAvailable: caps.webgpuAvailable,
    adapterName: name,
    maxTextureSize: caps.maxTextureSize,
    estimatedVramGB,
    supportsFloat16: caps.supportsFloat16,
    supportsCompressedTex: caps.supportsCompressedTex,
    recommended,
    highestRecommended: QUALITY_ORDER[maxIdx],
  };
}

export async function probeHardware(
  gl?: WebGL2RenderingContext | WebGLRenderingContext | null
): Promise<HardwareProbeResult> {
  const nav = navigator as Navigator & {
    deviceMemory?: number;
    gpu?: {
      requestAdapter(opts?: { powerPreference?: string }): Promise<{
        info?: { description?: string; vendor?: string; architecture?: string };
        limits?: { maxTextureDimension2D?: number };
        features?: { has(name: string): boolean };
      } | null>;
    };
  };

  let webgpuAvailable = false;
  let adapterName = '';
  let maxTextureSize = 4096;
  let supportsFloat16 = false;
  let supportsCompressedTex = false;

  if (nav.gpu) {
    try {
      const adapter = await nav.gpu.requestAdapter({ powerPreference: 'high-performance' });
      if (adapter) {
        webgpuAvailable = true;
        const info = adapter.info;
        adapterName = [info?.description, info?.vendor, info?.architecture].filter(Boolean).join(' ').trim();
        maxTextureSize = adapter.limits?.maxTextureDimension2D ?? maxTextureSize;
        supportsFloat16 = Boolean(adapter.features?.has('shader-f16'));
        supportsCompressedTex = Boolean(
          adapter.features?.has('texture-compression-bc') || adapter.features?.has('texture-compression-astc')
        );
      }
    } catch {
      // Ignore unavailable/denied WebGPU adapters
    }
  }

  if (gl) {
    try {
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      const glRenderer = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) ?? '') : '';
      if (!adapterName && glRenderer) adapterName = glRenderer;
      const glMax = Number(gl.getParameter(gl.MAX_TEXTURE_SIZE) || 0);
      if (glMax > 0) maxTextureSize = Math.max(maxTextureSize, glMax);
      if (!supportsFloat16) supportsFloat16 = Boolean(gl.getExtension('EXT_color_buffer_float'));
      if (!supportsCompressedTex) {
        supportsCompressedTex = Boolean(
          gl.getExtension('WEBGL_compressed_texture_s3tc') || gl.getExtension('WEBGL_compressed_texture_astc')
        );
      }
    } catch {
      // Ignore WebGL query failures
    }
  }

  const isMobile = /android|iphone|ipad|ipod|mobile/i.test(navigator.userAgent);
  return classifyHardware({
    webgpuAvailable,
    adapterName: adapterName || 'WebGL2 Renderer',
    maxTextureSize,
    deviceMemoryGB: nav.deviceMemory,
    hardwareConcurrency: navigator.hardwareConcurrency,
    isMobile,
    supportsFloat16,
    supportsCompressedTex,
  });
}
