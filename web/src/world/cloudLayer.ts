import * as THREE from 'three';
import { SeededRandom } from '../utils/prng';
import type { GraphicsQuality, LiveWeatherSnapshot } from '../types';

// Intersect the view ray with an elevated layer. Sample the same moving volume
// for every direction, including through Binoculars. Heights are inferred.
const functions = /* glsl */ `
uniform highp sampler3D cloudNoise;
uniform vec2 cloudOffset;
uniform float cloudCover;
uniform int cloudSteps;

float field(vec3 p, float footprint) {
  vec3 uv = p / 64.0;
  float lod = log2(footprint);
  return textureLod(cloudNoise, uv, lod).r * 0.55 +
         textureLod(cloudNoise, uv * 2.13, lod + 1.09).r * 0.26 +
         textureLod(cloudNoise, uv * 4.37, lod + 2.13).r * 0.13 +
         textureLod(cloudNoise, uv * 9.01, lod + 3.17).r * 0.06;
}

vec3 throughClouds(vec3 ray, vec3 sky) {
  if (ray.y < 0.012 || cloudCover < 0.005) return sky;
  float day = smoothstep(-0.055, 0.18, vSunDirection.y);
  vec3 sun = mix(vec3(1.0, 0.43, 0.16), vec3(1.0, 0.97, 0.92),
                 smoothstep(0.0, 0.44, vSunDirection.y));
  float threshold = mix(0.755, 0.23, cloudCover);
  float rim = pow(max(dot(ray, vSunDirection), 0.0), 10.0);
  float stepY = 1.0 / float(cloudSteps);
  // Filter octaves smaller than a ray step, particularly near the horizon.
  float footprint = 480.0 * stepY * 0.0013 / ray.y;
  float transmission = 1.0;
  vec3 scattered = vec3(0.0);
  for (int i = 0; i < 16; ++i) {
    if (i >= cloudSteps || transmission < 0.015) break;
    float h = (float(i) + 0.5) * stepY;
    float t = (1250.0 + h * 480.0 - cameraPosition.y) / ray.y;
    vec3 pos = cameraPosition + ray * t;
    pos.xz -= cloudOffset;
    vec3 p = pos * vec3(0.0013, 0.0022, 0.0013);
    float edge = smoothstep(0.0, 0.25, h) * (1.0 - smoothstep(0.58, 1.0, h));
    float density = max(0.0, field(p, footprint) - threshold - (1.0 - edge) * 0.22);
    if (density <= 0.0) continue;
    float lit = exp(-5.0 * max(0.0, field(p + 0.32 * vSunDirection, footprint) - threshold));
    vec3 bounce = mix(vec3(0.18, 0.23, 0.32), vec3(0.58, 0.65, 0.75), h);
    vec3 light = bounce + sun * lit * (1.25 + rim * 1.9);
    float opacity = 1.0 - exp(-density * stepY * 16.0 / max(ray.y, 0.21));
    scattered += light * mix(0.004, 1.0, day) * opacity * transmission;
    transmission *= 1.0 - opacity;
  }
  return mix(sky, sky * transmission + scattered, smoothstep(0.012, 0.17, ray.y));
}
`;

const steps = { battery: 3, low: 5, medium: 7, high: 10, ultra: 14 };

export function attachCloudLayer(sky: THREE.ShaderMaterial, seed: number, quality: GraphicsQuality) {
  const random = new SeededRandom(seed);
  const samples = Uint8Array.from({ length: 64 ** 3 }, () => random.int(0, 255));
  const noise = new THREE.Data3DTexture(samples, 64, 64, 64);
  noise.format = THREE.RedFormat;
  noise.generateMipmaps = true;
  noise.minFilter = THREE.LinearMipmapLinearFilter;
  noise.magFilter = THREE.LinearFilter;
  noise.wrapS = noise.wrapT = noise.wrapR = THREE.RepeatWrapping;
  noise.needsUpdate = true;
  const offset = new THREE.Vector2();
  const uniforms = sky.uniforms;
  uniforms.cloudNoise = { value: noise };
  uniforms.cloudOffset = { value: offset };
  uniforms.cloudCover = { value: 0 };
  uniforms.cloudSteps = { value: steps[quality] };
  // The stock sky's dynamic range is set up for a standalone sky demo.
  // Scale its radiance before ACES to preserve the blue sky and bright rims.
  sky.fragmentShader = sky.fragmentShader
    .replace('void main() {', functions + '\nvoid main() {')
    .replace('vec4( retColor, 1.0 )', 'vec4( throughClouds(direction, retColor * 0.32), 1.0 )');
  sky.addEventListener('dispose', () => noise.dispose());
  return {
    update(dt: number, weather: LiveWeatherSnapshot) {
      const angle = THREE.MathUtils.degToRad(weather.windDirectionDeg);
      const travel = dt * weather.windMph * 0.44704;
      offset.x -= Math.sin(angle) * travel;
      offset.y += Math.cos(angle) * travel;
      uniforms.cloudCover.value = THREE.MathUtils.clamp(weather.cloudCoverPct * 0.01, 0, 1);
    },
    setQuality(q: GraphicsQuality) {
      uniforms.cloudSteps.value = steps[q];
    },
  };
}
