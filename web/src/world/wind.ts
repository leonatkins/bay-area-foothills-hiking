import * as T from 'three';
import { GraphicsQuality } from '../types';
import { groundWind, windRatio } from './marine';
import { SeededRandom } from '../utils/prng';
import { leaf, type PhysicalSkyRig } from './goldenHour';
import { featherShadow } from './vision';

function fallenLeaf() {
  const geo = new T.BufferGeometry();
  const points: number[] = [];
  const indices: number[] = [];
  const colors: number[] = [];
  for (let i = 0; i <= 10; i++) {
    const t = i / 10;
    const w = 0.034 * Math.sin(t * Math.PI) ** 0.68 * (i % 2 ? 0.77 : 1);
    const curl = 0.012 * (t - 0.5) ** 2;
    for (const side of [-1, 0, 1]) {
      points.push(w * side, curl + Math.abs(side) * 0.009, (t - 0.5) * 0.146);
      colors.push(...Array(3).fill(side === 0 ? 1.12 : 0.76 + 0.11 * side));
    }
    if (i) {
      for (const j of [i * 3 - 3, i * 3 - 2]) {
        indices.push(j, j + 3, j + 1, j + 1, j + 3, j + 4);
      }
    }
  }
  geo.setAttribute('position', new T.Float32BufferAttribute(points, 3));
  geo.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

export function wind(
  container: T.Group,
  rig: PhysicalSkyRig,
  ground: (x: number, z: number) => number,
  sources: T.Vector3[],
  initialQuality: GraphicsQuality = 'high'
) {
  const group = new T.Group();
  group.name = 'WindLitterGroup';
  container.add(group);

  const rng = new SeededRandom(701);
  const sway = { value: 0 };
  const flow = new T.Vector2();
  const grassWind = new T.Vector2();
  const grassPlayerPos = new T.Vector2(9999, 9999);
  const grassSunCol = new T.Color(1, 0.95, 0.85);
  const grassGolden = { value: 0 };
  const grass = new T.MeshLambertMaterial({ side: T.DoubleSide, vertexColors: true });
  grass.onBeforeCompile = (shader) => {
    shader.uniforms.windTime = sway;
    shader.uniforms.grassWind = { value: grassWind };
    shader.uniforms.uPlayerPos = { value: grassPlayerPos };
    shader.uniforms.uSunDir = { value: rig.lightDirection };
    shader.uniforms.uSunCol = { value: grassSunCol };
    shader.uniforms.uGolden = grassGolden;
    shader.vertexShader =
      'uniform vec2 grassWind, uPlayerPos; uniform float windTime;\nvarying vec3 vGrassWPos;\nvarying float vBladeTip;\n' +
      shader.vertexShader.replace(
        '#include <project_vertex>',
        `
      vec4 blade=instanceMatrix*vec4(transformed,1.);
      vec2 root=instanceMatrix[3].xz;
      float wind=1.+.38*sin(windTime*1.7)+.22*sin(windTime*.68);
      float ripple=sin(dot(root,grassWind)/max(.01,length(grassWind))-windTime*2.1);
      float flex=max(0.,blade.y-instanceMatrix[3].y);
      vBladeTip=clamp(flex*2.4,0.0,1.0);
      blade.xz+=grassWind*flex*flex*(wind+.65*ripple);
      vec2 away=blade.xz-uPlayerPos;
      float pDist=length(away);
      float push=smoothstep(1.15,0.15,pDist)*flex*0.75;
      if(pDist>0.001) blade.xz+=(away/pDist)*push;
      vGrassWPos=(modelMatrix*blade).xyz;
      vec4 mvPosition=modelViewMatrix*blade;
      gl_Position=projectionMatrix*mvPosition;
    `
      );
    shader.fragmentShader =
      'uniform vec3 uSunDir, uSunCol;\nuniform float uGolden;\nvarying vec3 vGrassWPos;\nvarying float vBladeTip;\n' +
      shader.fragmentShader
        .replace(
          '#include <normal_fragment_begin>',
          `
      #include <normal_fragment_begin>
      vec3 gUpView=normalize((viewMatrix*vec4(0.0,1.0,0.0,0.0)).xyz);
      normal=normalize(mix(normal,gUpView,0.78));
      `
        )
        .replace(
          '#include <lights_fragment_end>',
          `
      #include <lights_fragment_end>
      vec3 toCam=cameraPosition-vGrassWPos;
      vec3 gView=toCam*inversesqrt(max(1e-6,dot(toCam,toCam)));
      float gDot=clamp(dot(gView,-uSunDir),0.0,1.0);
      float gBack=gDot*gDot*gDot;
      float gBroad=pow(max(1e-4,gDot),1.65);
      float tipMask=smoothstep(0.16,0.94,vBladeTip);
      float graze=pow(max(1e-4,1.0-abs(gView.y)),1.6);
      float sunLit=smoothstep(0.008,0.14,dot(reflectedLight.directDiffuse,vec3(0.333)));
      vec3 rimTint=mix(uSunCol,uSunCol*vec3(1.36,0.88,0.34),uGolden);
      float rimStrength=gBack*0.48+uGolden*(gBack*0.58+gBroad*(0.42+0.62*graze))*mix(0.18,1.35,tipMask)*sunLit;
      reflectedLight.directDiffuse+=rimTint*diffuseColor.rgb*rimStrength;
      float troughAO=mix(1.0,mix(0.52,1.14,vBladeTip),uGolden);
      reflectedLight.indirectDiffuse=reflectedLight.indirectDiffuse*troughAO+diffuseColor.rgb*vec3(0.048,0.060,0.038)*mix(0.65,1.0,vBladeTip);
      `
        );
  };
  featherShadow(grass);

  let leafCapacity = 64;
  let dustCapacity = 1024;
  const leafGeo = fallenLeaf();
  const mat = new T.MeshLambertMaterial({ side: T.DoubleSide, vertexColors: true });
  featherShadow(mat);
  let leaves = new T.InstancedMesh(leafGeo, mat, leafCapacity);
  leaves.receiveShadow = true;

  const contactGeo = new T.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const contactMat = new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    vertexShader: `varying vec2 st; varying float strength;
      void main(){
        st=uv-.5; strength=instanceColor.r;
        gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.);
      }`,
    fragmentShader: `varying vec2 st; varying float strength;
      void main(){gl_FragColor=vec4(0.,0.,0.,strength*exp(-16.*dot(st,st)));}`,
  });
  let contact = new T.InstancedMesh(contactGeo, contactMat, leafCapacity);
  contact.setColorAt(0, new T.Color(0));

  const fallbackDepthTex = new T.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
  fallbackDepthTex.needsUpdate = true;

  let dustGeo = new T.BufferGeometry();
  let coords = new T.BufferAttribute(new Float32Array(dustCapacity * 3), 3);
  let sizes = new T.BufferAttribute(new Float32Array(dustCapacity * 2), 2);
  dustGeo.setAttribute('position', coords);
  dustGeo.setAttribute('mote', sizes);
  const uniforms = {
    direct: { value: new T.Color() },
    ambient: { value: new T.Color() },
    pixels: { value: 1 },
    depthSun: { value: fallbackDepthTex as T.Texture },
    hasShadow: { value: 0 },
    lightMatrix: { value: rig.sun.shadow.matrix },
  };
  const dustMat = new T.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    vertexShader: `
      #include <packing>
      attribute vec2 mote;
      uniform float pixels, hasShadow;
      uniform vec3 direct, ambient;
      uniform mat4 lightMatrix;
      uniform sampler2D depthSun;
      varying vec4 tint;
      void main(){
        vec4 p=modelViewMatrix*vec4(position,1.);
        float lit=1.;
        if(hasShadow>.5){
          vec3 q=(lightMatrix*vec4(position,1.)).xyz;
          lit=step(q.z-.0002,unpackRGBAToDepth(texture2D(depthSun,q.xy)));
        }
        gl_Position=projectionMatrix*p;
        gl_PointSize=clamp(mote.x*pixels/max(.4,-p.z),1.,8.);
        tint=vec4((ambient+lit*direct)*0.45,mote.y*0.45*smoothstep(.32,1.,-p.z));
      }`,
    fragmentShader: `varying vec4 tint;
      void main(){
        vec2 d=gl_PointCoord-.5;
        gl_FragColor=vec4(tint.rgb,tint.a*(1.-smoothstep(.01,.25,dot(d,d))));
      }`,
  });
  const dust = new T.Points(dustGeo, dustMat);
  dust.onBeforeRender = (renderer) => {
    if (rig.sun.shadow.map?.texture) {
      uniforms.depthSun.value = rig.sun.shadow.map.texture;
      uniforms.hasShadow.value = 1;
    } else {
      uniforms.depthSun.value = fallbackDepthTex;
      uniforms.hasShadow.value = 0;
    }
    uniforms.pixels.value = renderer.domElement.height;
  };

  for (const obj of [leaves, contact, dust]) {
    obj.frustumCulled = false;
    group.add(obj);
  }

  let dustScale = initialQuality === 'battery' ? 0 : initialQuality === 'low' ? 0.45 : 1;
  let leafScale = initialQuality === 'battery' ? 0.4 : 1;
  dust.visible = dustScale > 0;

  function setQuality(q: GraphicsQuality) {
    dustScale = q === 'battery' ? 0 : q === 'low' ? 0.45 : 1;
    leafScale = q === 'battery' ? 0.4 : 1;
    dust.visible = dustScale > 0;
  }

  function particle(large: boolean) {
    return {
      large,
      p: new T.Vector3(),
      size: rng.range(0.76, 1.32),
      phase: rng.range(0, 6.28),
      color: leaf(rng.range(0.73, 1)).multiplyScalar(rng.range(0.74, 1.54)),
      agl: 0,
      rest: false,
      age: 0,
      wait: 0,
      hidden: 0,
      normal: new T.Quaternion(),
    };
  }
  const particles: ReturnType<typeof particle>[] = [];
  const frustum = new T.Frustum();
  const vp = new T.Matrix4();
  const bounds = new T.Sphere(new T.Vector3(), 0.3);
  const forward = new T.Vector3();
  const origin = new T.Vector3();
  let leafCredit = 0;
  let dustCredit = 0;

  function reserve(n: number, m: number) {
    if (n > leafCapacity) {
      while (n > leafCapacity) leafCapacity *= 2;
      group.remove(leaves, contact);
      leaves.dispose();
      contact.dispose();
      leaves = new T.InstancedMesh(leafGeo, mat, leafCapacity);
      contact = new T.InstancedMesh(contactGeo, contactMat, leafCapacity);
      leaves.receiveShadow = true;
      leaves.frustumCulled = contact.frustumCulled = false;
      contact.setColorAt(0, new T.Color(0));
      group.add(leaves, contact);
    }
    if (m > dustCapacity) {
      while (m > dustCapacity) dustCapacity *= 2;
      dustGeo.dispose();
      dust.geometry = dustGeo = new T.BufferGeometry();
      coords = new T.BufferAttribute(new Float32Array(dustCapacity * 3), 3);
      sizes = new T.BufferAttribute(new Float32Array(dustCapacity * 2), 2);
      dustGeo.setAttribute('position', coords);
      dustGeo.setAttribute('mote', sizes);
    }
  }

  const up = new T.Vector3(0, 1, 0);
  const normal = new T.Vector3();
  const transform = new T.Object3D();
  const shade = new T.Color();
  let time = 0;
  let initial = true;

  function update(
    dt: number,
    playerX: number,
    playerZ: number,
    camera: T.Camera,
    windMph = 6,
    windDirDeg = 275
  ) {
    groundWind(flow);
    if (flow.lengthSq() < 0.04 && windMph > 0.2) {
      const speedMs = windMph * 0.44704;
      const rad = T.MathUtils.degToRad(windDirDeg);
      flow.set(-Math.sin(rad) * speedMs, Math.cos(rad) * speedMs);
    }
    grassWind.copy(flow).multiplyScalar(windRatio(0.35) * 0.14).clampLength(0, 0.27);
    time += dt * Math.min(2, 0.55 + 0.26 * flow.length());
    sway.value = time;

    origin.set(playerX, 0, playerZ);
    grassPlayerPos.set(playerX, playerZ);
    grassSunCol.copy(rig.sun.color).multiplyScalar(Math.min(2.2, rig.sun.intensity * 0.32));
    const lowSun =
      (1 - T.MathUtils.smoothstep(rig.lightDirection.y, 0.04, 0.28)) *
      T.MathUtils.smoothstep(rig.lightDirection.y, 0.0, 0.045);
    grassGolden.value = lowSun * (1 - rig.isNightFactor);
    camera.getWorldDirection(forward);
    forward.y = 0;
    if (forward.lengthSq() < 1e-4) forward.set(0, 0, -1);
    forward.normalize();

    const gust = 1 + 0.38 * Math.sin(time * 1.7) + 0.22 * Math.sin(time * 0.68);
    uniforms.direct.value.copy(rig.sun.color).multiplyScalar(rig.sun.intensity * 0.21);
    uniforms.ambient.value.copy(rig.fill.groundColor).multiply(leaf(0.96)).multiplyScalar(0.69);

    camera.updateMatrixWorld();
    frustum.setFromProjectionMatrix(vp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));

    leafCredit = sources.length
      ? leafCredit + (initial ? 12 * leafScale : dt * gust * 2.4 * leafScale * Math.sqrt(sources.length / 500))
      : 0;
    if (dustScale > 0) {
      dustCredit += initial ? 700 * dustScale : dt * gust * 72 * dustScale;
    }

    while (leafCredit >= 1) {
      const item = particle(true);
      item.p.copy(rng.pick(sources));
      item.wait = rng.range(0.25, 6);
      particles.push(item);
      leafCredit--;
    }
    while (dustCredit >= 1) {
      const item = particle(false);
      const ahead = initial ? rng.range(-3, 14) : rng.range(3, 16);
      const side = rng.range(-1, 1) * 4.5;
      const px = playerX + forward.x * ahead + forward.z * side;
      const pz = playerZ + forward.z * ahead - forward.x * side;
      item.age = initial ? 2 : 0;
      item.rest = false;
      const raised = !initial || rng.next() < 0.8;
      item.p.set(px, ground(px, pz) + (raised ? rng.range(0.12, 2.3) : 0), pz);
      particles.push(item);
      dustCredit--;
    }

    const count = particles.reduce((n, item) => n + Number(item.large), 0);
    reserve(count, particles.length - count);
    let retained = 0;
    let leafIndex = 0;
    let dustIndex = 0;
    for (const item of particles) {
      const { p, size, phase, large } = item;
      const d2 = (origin.x - p.x) ** 2 + (origin.z - p.z) ** 2;
      if (!large && (d2 > 19 ** 2 || item.age >= 18 || dustScale === 0)) continue;
      if (large && item.rest && item.age > 45) {
        bounds.center.copy(p);
        item.hidden = frustum.intersectsSphere(bounds) ? 0 : item.hidden + dt;
        if (item.hidden >= 4) continue;
      }
      particles[retained++] = item;
      item.age += dt;
      const flutter = time * (large ? 4 : 2) + phase;
      item.wait = Math.max(0, item.wait - dt);
      if (!item.rest && !item.wait) {
        const speed = gust * windRatio(item.agl) * (large ? 0.76 : 1);
        const turbulence = (large ? 0.38 : 0.17) * Math.min(1, flow.length());
        p.x += dt * (speed * flow.x + turbulence * Math.sin(flutter));
        p.z += dt * (speed * flow.y + turbulence * Math.cos(flutter));
        p.y += dt * ((large ? -0.69 : -0.23) * size + (large ? 0.5 : 0.28) * Math.sin(flutter * 1.41));
      }
      const floor = item.rest ? p.y - 0.004 : ground(p.x, p.z);
      const gap = Math.max(0, p.y - floor);
      item.agl = gap;
      if (!item.rest && gap <= 0.005) {
        p.y = floor + 0.004;
        item.rest = true;
        if (large) {
          item.age = 0;
          normal
            .set(ground(p.x - 0.05, p.z) - ground(p.x + 0.05, p.z), 0.1, ground(p.x, p.z - 0.05) - ground(p.x, p.z + 0.05))
            .normalize();
          item.normal.setFromUnitVectors(up, normal);
        }
      }
      const fade = large
        ? 1 - item.hidden / 4
        : Math.min(1, item.age) * (1 - T.MathUtils.smoothstep(d2, 16 ** 2, 19 ** 2)) * (1 - T.MathUtils.smoothstep(item.age, 16, 18));
      if (!large) {
        coords.setXYZ(dustIndex, p.x, p.y, p.z);
        sizes.setXY(dustIndex++, size * (item.rest ? 0.007 : 0.013), fade * (item.rest ? 0.44 : 0.42));
        continue;
      }
      const i = leafIndex++;
      leaves.setColorAt(i, item.color);
      transform.position.copy(p);
      transform.scale.setScalar(size * fade);
      transform.quaternion.copy(item.normal);
      transform.rotateY(phase);
      if (!item.rest) {
        const tilt = item.wait ? 0.24 : Math.min(1, gap * 4);
        transform.rotateX(tilt * Math.sin(flutter) * 1.05);
        transform.rotateZ(tilt * Math.cos(flutter * 0.72));
      }
      if (item.wait) transform.translateZ(0.073 * size * fade);
      transform.updateMatrix();
      leaves.setMatrixAt(i, transform.matrix);

      const radius = size * (1 + gap * 6);
      transform.position.y = floor + 0.002;
      transform.scale.set(0.18 * radius, 1, 0.27 * radius);
      transform.quaternion.copy(item.normal);
      transform.rotateY(phase);
      transform.updateMatrix();
      contact.setMatrixAt(i, transform.matrix);
      contact.setColorAt(i, shade.setScalar(0.55 * fade * Math.exp(-gap * 14)));
    }
    particles.length = retained;
    leaves.count = contact.count = leafIndex;
    dustGeo.setDrawRange(0, dustIndex);
    initial = false;
    contact.instanceMatrix.needsUpdate = leaves.instanceMatrix.needsUpdate = true;
    if (contact.instanceColor && leaves.instanceColor) {
      contact.instanceColor.needsUpdate = leaves.instanceColor.needsUpdate = true;
    }
    coords.needsUpdate = sizes.needsUpdate = true;
  }

  function dispose() {
    group.remove(leaves, contact, dust);
    leaves.dispose();
    contact.dispose();
    leafGeo.dispose();
    contactGeo.dispose();
    dustGeo.dispose();
    mat.dispose();
    contactMat.dispose();
    dustMat.dispose();
    grass.dispose();
    fallbackDepthTex.dispose();
    container.remove(group);
  }

  return { grass, update, setQuality, dispose };
}
