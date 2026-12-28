import * as T from 'three';
import { sharedURL } from './sharedAssets';

// Work in linear light. Use a small copy for irradiance and a larger one
// for individual blade samples so the rusty tips survive downsampling.
function pixels(texture: T.Texture, width: number, height: number) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(texture.image, 0, 0, width, height);
  const data = ctx.getImageData(0, 0, width, height).data;
  const colors: T.Color[] = [];
  for (let i = 0; i < data.length; i += 4) {
    colors.push(new T.Color().setRGB(data[i]/255, data[i+1]/255, data[i+2]/255, T.SRGBColorSpace));
  }
  return colors;
}

function average(colors: T.Color[]) {
  const sum = new T.Color().setScalar(0);
  for (const color of colors) sum.add(color);
  return sum.multiplyScalar(1 / colors.length);
}

const luminance = (c: T.Color) => .2126*c.r + .7152*c.g + .0722*c.b;

// Partial adaptation to the illuminant keeps local vegetation hues visible.
function adapted(c: T.Color, strength: number) {
  const level = Math.max(.001, luminance(c));
  return new T.Color().setScalar(level).lerp(c, strength).multiplyScalar(1 / level);
}

export async function goldenHour() {
  const loader = new T.TextureLoader();
  const [clouds, meadow] = await Promise.all(['SunsetClouds','SpringMeadow'].map(name =>
    loader.loadAsync(sharedURL('common/textures/T_' + name + '_Albedo.webp'))));
  for (const map of [clouds, meadow]) {
    map.colorSpace = T.SRGBColorSpace;
    map.wrapS = map.wrapT = T.MirroredRepeatWrapping;
    map.anisotropy = 4;
  }
  const blades = pixels(meadow, 192, 192).sort((a,b) => luminance(a)-luminance(b));
  const ground = average(blades);
  // Separate fresh growth from the sun-dried tips by relative chlorophyll
  // reflectance, preserving the sampled colors rather than a fixed palette.
  const growth = blades.filter(c => c.g > c.r && c.g > c.b);
  const foliage = growth.length ? growth : blades;
  const leafTint = adapted(average(foliage), .82);
  const samples = pixels(clouds, 128, 64);
  const horizon = average(samples.slice(-128*7));
  const zenith = average(samples.slice(0, 128*6));
  const diffuse = average(samples);
  const highlights = average(samples.sort((a,b) => luminance(b)-luminance(a)).slice(0, 96));
  const direct = adapted(highlights, .84);
  const ambient = adapted(diffuse, .24);
  const bounce = adapted(ground.clone().multiply(ambient), .46);
  const direction = new T.Vector3(-.86, 0, .51).normalize();
  direction.y = Math.tan(T.MathUtils.degToRad(6));
  direction.normalize();
  const sun = new T.DirectionalLight(direct, 10.5 * luminance(highlights));
  const fill = new T.HemisphereLight(ambient, bounce, .78 + luminance(diffuse)*1.8);
  const fog = new T.FogExp2(horizon, .00132);

  // The image is a strip of clouds, not a full sphere. Reflect its edges
  // around the back of the dome and converge to the sampled zenith overhead.
  const sky = new T.Mesh(new T.SphereGeometry(16000,48,24),new T.ShaderMaterial({
    side: T.BackSide, depthWrite: false,
    uniforms: {
      clouds: {value: clouds}, sunDirection: {value: direction},
      zenith: {value: zenith}, highlights: {value: highlights}, horizon: {value: horizon}
    },
    vertexShader: `
      varying vec3 dir;
      void main(){
        dir = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }`,
    fragmentShader: `
      varying vec3 dir;
      uniform sampler2D clouds;
      uniform vec3 sunDirection, highlights, zenith, horizon;
      void main(){
        vec3 view = normalize(dir);
        vec2 axis = normalize(sunDirection.xz);
        float yaw = atan(dot(view.xz,vec2(axis.y,-axis.x)),dot(view.xz,axis));
        float elevation = asin(clamp(view.y, -1., 1.));
        float u = .5 + yaw / 3.14159265;
        float v = clamp((elevation - .02)*.96 + .04*sin(3.*yaw), .006, .998);
        vec3 sky = texture2D(clouds,vec2(u,v)).rgb;
        float facing = max(0.,dot(view,sunDirection));
        sky = mix(sky,zenith,smoothstep(.52,1.53,elevation));
        sky *= .97 + .26 * facing;
        sky += highlights * (.36*pow(facing,160.) + smoothstep(.99991,.99996,facing));
        gl_FragColor = vec4(mix(horizon,sky,smoothstep(-.12,.07,elevation)),1.);
        #include <colorspace_fragment>
      }`
  }));
  return { sky, direction, sun, fill, fog, meadow, blades, foliage, leafTint, ground };
}
