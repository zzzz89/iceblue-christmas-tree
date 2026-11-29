import * as T from 'three';
import { CUE, TREE, TAU, randomGenerator, mix, smooth, clamp, helixPosition, passageTime } from './config.js';

const backgroundShader = /* glsl */`
varying vec2 vUv;
uniform float uAspect;
uniform float uCenter;
void main() {
  vec2 p = vUv - vec2(uCenter, .56);
  p.x *= uAspect;
  float pool = exp(-dot(p * vec2(1.32, 1.04), p * vec2(1.32, 1.04)) * 6.);
  float low = exp(-length((vUv - vec2(uCenter, .18)) * vec2(uAspect, 1.22)) * 5.);
  float grain = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056,.00583715))));
  vec3 color = vec3(.0019,.0034,.0082) + pool * vec3(.003,.009,.022)
     + low * vec3(.002,.008,.019);
  gl_FragColor = vec4(color * (.94 + grain * .12), 1.);
}
`;

export function addSky(scene) {
  const material = new T.ShaderMaterial({
    uniforms: { uAspect: { value: 1 }, uCenter: { value: .58 } },
    vertexShader: 'varying vec2 vUv; void main(){vUv=uv;gl_Position=vec4(position.xy, .99999, 1.);}',
    fragmentShader: backgroundShader, depthTest: false, depthWrite: false,
  });
  const sky = new T.Mesh(new T.PlaneGeometry(2, 2), material);
  sky.frustumCulled = false;
  sky.renderOrder = -100;
  scene.add(sky);
  return material.uniforms;
}

const pointVertex = /* glsl */`
attribute float aSize;
attribute float aSeed;
attribute float aBirth;
uniform float uTime;
uniform float uPixels;
uniform float uMode;
uniform float uShow;
uniform vec3 uOrigin;
varying float vAlpha;
varying float vSeed;
void main() {
  vSeed = aSeed;
  float age = uTime - aBirth;
  vec3 p = position;
  float twinkle = .60 + .40 * sin(uTime * (1. + aSeed * 2.6) + aSeed * 166.);
  float light = .38 + twinkle * .62;
  if (uMode == 1.) {
    float converge = smoothstep(0., 2., uTime);
    float theta = aSeed * 380. + uTime * (1.1 + aSeed);
    float radius = length(position.xz) * (1. - converge * .88);
    p.xz = vec2(cos(theta), sin(theta)) * radius + uOrigin.xz * converge;
    p.y = p.y * (1. - converge * .7) + uOrigin.y * converge;
    light *= smoothstep(0., 1.1, uTime) * (1. - smoothstep(2., 3.1, uTime)) * .64;
  }
  if (uMode == 2. || uMode == 3. || uMode == 6.) {
    float passed = max(age, 0.);
    vec3 drift = vec3(cos(aSeed * 637.), .15 + fract(aSeed * 462.) * .77, sin(aSeed * 637.));
    p += drift * passed * (.32 + aSeed * .85);
    p.y -= passed * passed * .21;
    light = step(0., age) * exp(-passed * (uMode == 6. ? 2.9 : 2.25)) * (1. - smoothstep(1.45, 2.7, passed));
  }
  if (uMode == 4.) {
    p.x *= 1. + .076 * sin(uTime * .73 + p.y * 2.);
    p.y *= 1. + .048 * sin(uTime * .65 + aSeed);
    p.z += .23 * sin(uTime * .65 + aSeed * 5.);
    light *= .32 + .68 * pow(.5 + .5 * sin(uTime * 1.55 - aBirth * 12.), 3.);
  }
  if (uMode == 5.) {
    light *= step(0., age) * (.39 + .63 * exp(-max(age, 0.) * 2.7));
  }
  if (uMode == 7.) {
    p.x += sin(uTime * .24 + aSeed * 81.) * .36;
    p.y += sin(uTime * .33 + aSeed * 94.) * .34;
  }
  vAlpha = light * uShow;
  vec4 eye = modelViewMatrix * vec4(p, 1.);
  float pixels = aSize * uPixels / max(1.0, -eye.z);
  gl_PointSize = clamp(pixels, 1.0, 34.);
  gl_Position = projectionMatrix * eye;
}
`;
const pointFragment = /* glsl */`
uniform vec3 uTint;
uniform float uPower;
varying float vAlpha;
varying float vSeed;
void main() {
  if (vAlpha < .012) discard;
  vec2 uv = gl_PointCoord * 2. - 1.;
  float r = dot(uv, uv);
  float pin = exp(-r * 10.5);
  float halo = exp(-r * 4.6) * .19;
  float rays = exp(-min(abs(uv.x),abs(uv.y)) * 39.) * exp(-sqrt(r) * 4.6);
  float light = (pin + halo + step(.93,vSeed) * rays * .57) * (1. - smoothstep(.7, 1., r));
  gl_FragColor = vec4(mix(uTint, vec3(1., 1.08, 1.25), vSeed * .24) * uPower, light * vAlpha);
}
`;

function points(parent, entries, clocks, mode, tint, power) {
  const geometry = new T.BufferGeometry();
  const xyz = [];
  const size = [];
  const seed = [];
  const birth = [];
  for (const item of entries) {
    xyz.push(item.p.x, item.p.y, item.p.z);
    size.push(item.size);
    seed.push(item.seed);
    birth.push(item.birth ?? 0);
  }
  for (const [name, values, stride] of [['position', xyz, 3], ['aSize', size, 1], ['aSeed', seed, 1], ['aBirth', birth, 1]]) {
    geometry.setAttribute(name, new T.Float32BufferAttribute(values, stride));
  }
  const uniforms = { ...clocks, uMode: { value: mode }, uTint: { value: new T.Color(tint) },
    uPower: { value: power }, uShow: { value: 1 }, uOrigin: { value: new T.Vector3() } };
  const material = new T.ShaderMaterial({
    uniforms, vertexShader: pointVertex, fragmentShader: pointFragment,
    transparent: true, blending: T.AdditiveBlending, depthWrite: false,
  });
  const object = new T.Points(geometry, material);
  object.frustumCulled = false;
  parent.add(object);
  return object;
}

// @code ribbon
const ribbonFragment = /* glsl */`
uniform float uTime;
uniform float uHead;
uniform vec2 uDraw;
varying vec3 vPath;
varying float vFacing;
float pulse(float arc, float head) {
  float behind = head - arc;
  float tail = exp(-max(behind, 0.) * .92);
  return tail * smoothstep(-.14, .05, behind);
}
void main() {
  float travel = uHead - vPath.y;
  if (travel < -.035) discard;
  float revealed = smoothstep(-.035, .035, travel);
  float phase = (uTime - uDraw.y) * 4.2 + uDraw.x * .26;
  float wave = mod(phase + 1.2, uDraw.x);
  float second = mod(wave + uDraw.x * .53, uDraw.x);
  float cycle = pulse(vPath.y, wave) * smoothstep(0., 1.5, wave) * (1. - smoothstep(uDraw.x - 2.2, uDraw.x, wave));
  cycle += .76 * pulse(vPath.y, second) * smoothstep(0., 1.5, second) * (1. - smoothstep(uDraw.x - 2.2, uDraw.x, second));
  float drawing = (1. - smoothstep(uDraw.y - .1, uDraw.y + .35, uTime)) * exp(-max(travel, 0.) * .64);
  float front = smoothstep(-.62, .87, vFacing);
  float running = smoothstep(uDraw.y, uDraw.y + 1.3, uTime);
  float boost = max(drawing, running * (.19 * front + cycle));
  float bead = pow(.5 + .5 * cos(vPath.y * 40.5), 8.);
  float x = abs(vPath.z);
  float aa = max(.001, fwidth(x));
  float coreWidth = .098 + .13 * boost + .08 * bead;
  float core = 1. - smoothstep(coreWidth - aa, coreWidth + aa, x);
  float halo = exp(-x * x * 8.7) * (1. - smoothstep(.76, 1., x));
  vec3 blue = vec3(.068, .39, 1.18);
  vec3 ice = vec3(.72, 1.24, 1.69);
  vec3 light = core * mix(blue, ice, min(.9, .25 + .56 * boost)) * (.25 + .52 * bead + 1.34 * boost);
  light += blue * halo * (.046 + .23 * boost);
  gl_FragColor = vec4(revealed * light, 1.);
}
`;
// @endcode

function addRibbon(group, clocks, rng) {
  // World-space center and tangent keep the light attached to the occluding scene.
  const steps = 1240;
  const positions = [];
  const tangents = [];
  const coordinates = [];
  const indices = [];
  const arc = [0];
  const centers = Array.from({ length: steps + 1 }, (_, i) => helixPosition(i / steps, new T.Vector3()));
  const tangent = new T.Vector3();
  for (let i = 0; i <= steps; i++) {
    const center = centers[i];
    if (i) arc.push(arc[i - 1] + center.distanceTo(centers[i - 1]));
    tangent.subVectors(centers[Math.min(steps, i + 1)], centers[Math.max(0, i - 1)]).normalize();
    for (const side of [-1, 1]) {
      positions.push(center.x, center.y, center.z);
      tangents.push(tangent.x, tangent.y, tangent.z);
      coordinates.push(i / steps, arc[i], side);
    }
    if (i < steps) {
      const j = i * 2;
      indices.push(j, j + 2, j + 1, j + 1, j + 2, j + 3);
    }
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('aTangent', new T.Float32BufferAttribute(tangents, 3));
  geometry.setAttribute('aPath', new T.Float32BufferAttribute(coordinates, 3));
  geometry.setIndex(indices);
  const uHead = { value: 0 };
  const band = new T.Mesh(geometry, new T.ShaderMaterial({
    uniforms: { ...clocks, uHead, uDraw: { value: new T.Vector2(arc[steps], CUE.drawEnd) } },
    vertexShader: /* glsl */`
    attribute vec3 aTangent;
    attribute vec3 aPath;
    varying vec3 vPath;
    varying float vFacing;
    void main() {
      vPath = aPath;
      vec4 eye = modelViewMatrix * vec4(position,1.);
      vec3 t = mat3(modelViewMatrix) * aTangent;
      vec3 view = normalize(-eye.xyz);
      vec2 radial = position.xz / max(.12, length(position.xz));
      vFacing = dot(view, mat3(modelViewMatrix) * vec3(radial.x, 0., radial.y));
      vec3 across = cross(t, view);
      eye.xyz += across * (vPath.z * .103 / max(.12, length(across)));
      gl_Position = projectionMatrix * eye;
    }`,
    fragmentShader: ribbonFragment, transparent: true, depthWrite: false,
    blending: T.AdditiveBlending, side: T.DoubleSide, forceSinglePass: true,
  }));
  band.frustumCulled = false;
  group.add(band);
  const dust = [];
  const wake = [];
  for (let i = 0; i < 1900; i++) {
    const p = rng();
    const position = helixPosition(p, new T.Vector3());
    const width = .11 * rng() ** 2;
    position.x += width * (rng() - .5);
    position.y += width * (rng() - .5);
    position.z += width * (rng() - .5);
    dust.push({ p: position, size: .015 + rng() ** 2 * .061, seed: rng(), birth: passageTime(p) });
    if (i % 3 === 0) wake.push({ p: position.clone(), size: .022 + rng() ** 2 * .119, seed: rng(), birth: passageTime(p) });
  }
  return {
    particles: [
      points(group, dust, clocks, 5, 0x86c8ff, .78),
      points(group, wake, clocks, 2, 0x80c9ff, 1.75),
    ],
    update(t, progress) {
      band.visible = t >= CUE.start;
      const position = progress * steps;
      const i = Math.min(steps - 1, Math.floor(position));
      uHead.value = mix(arc[i], arc[i + 1], position - i);
    },
  };
}
// @code star
const flareFragment = /* glsl */`
varying vec2 vUv;
uniform float uIntensity;
uniform float uStreak;
uniform float uAnamorphic;
float diffraction(vec2 p, vec2 axis, float sharpness, float decay) {
  vec2 perpendicular = vec2(-axis.y, axis.x);
  float away = abs(dot(p, perpendicular));
  float along = abs(dot(p, axis));
  return exp(-away * sharpness - along * decay);
}
void main() {
  vec2 p = (vUv - .5) * 2.;
  vec2 a = abs(p);
  float r = length(p);
  float core = exp(-r * r * 9700.) * 3.15 + exp(-r * 47.) * .68;
  float bloom = exp(-r * 12.) * .22 + exp(-r * 5.5) * .055;
  float h = diffraction(p, vec2(1., 0.), 115., 5.8);
  float v = diffraction(p, vec2(0., 1.), 121., 5.7) * .60;
  float rays = diffraction(p, vec2(.81,.586), 117., 6.4) * .41;
  rays += diffraction(p, vec2(.78,-.626), 110., 6.9) * .34;
  rays += diffraction(p, vec2(.383,.924), 121., 5.9) * .37;
  rays += diffraction(p, vec2(.309,-.951), 112., 6.65) * .25;
  float edge = (1. - smoothstep(.67, 1., max(a.x, a.y)));
  vec3 blue = vec3(.09,.33,1.);
  vec3 ice = vec3(.68,.88,1.);
  vec3 light = ice * (core + rays + v) + blue * (bloom + h * uStreak * .25);
  if (uAnamorphic > .5) {
    float wings = exp(-a.x * 4.4) * (1. - smoothstep(.15, 1., a.x));
    float white = exp(-a.y * a.y * 1150.) * exp(-a.x * 9.);
    float glow = exp(-a.y * (12. + 15. * a.x)) * wings;
    light = ice * white * .38 + blue * glow * .81;
  }
  gl_FragColor = vec4(light * uIntensity * edge, 1.);
}
`;
// @endcode

function flare(parent, stretch, anamorphic = false) {
  const material = new T.ShaderMaterial({
    uniforms: { uIntensity: { value: 0 }, uStreak: { value: stretch }, uAnamorphic: { value: Number(anamorphic) } },
    vertexShader: 'varying vec2 vUv;void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader: flareFragment, transparent: true, blending: T.AdditiveBlending, depthWrite: false,
  });
  const object = new T.Mesh(new T.PlaneGeometry(1, 1), material);
  object.renderOrder = 10;
  parent.add(object);
  return object;
}

function addFloor(scene, time, rng, clocks) {
  const ground = new T.Mesh(new T.PlaneGeometry(38, 38), new T.ShaderMaterial({
    uniforms: { uTime: time },
    vertexShader: 'varying vec2 vFloor;void main(){vFloor=position.xy;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader: /* glsl */`
    varying vec2 vFloor;
    uniform float uTime;
    void main() {
      float r = length(vFloor * vec2(.98,1.));
      float x = fract(sin(dot(floor(vFloor * 385.), vec2(12.9898,78.233))) * 43758.5453);
      float broad = exp(-r * .67) * (.43 + .57 * smoothstep(.4, 2., uTime));
      float puddle = exp(-r * r * 1.35) * (.63 + .37 * sin(uTime * 2.));
      float r1 = exp(-abs(r - 2.81) * 45.);
      float r2 = exp(-abs(r - 3.44) * 69.);
      float a = atan(vFloor.y,vFloor.x);
      float marks = smoothstep(.94,.99,cos(a * 116.)) * exp(-abs(r - 3.62) * 19.);
      float rings = (r1 * .18 + r2 * .17 + marks * .12) * (.43 + .57 * sin(a * 2. + .8) * sin(a * 2. + .8));
      vec3 color = vec3(.013,.061,.147) * (broad * (.39 + x * .35) + puddle * .37 + rings * smoothstep(1., 3.,uTime));
      float alpha = exp(-r * .12) * (1. - smoothstep(7., 17., r));
      gl_FragColor = vec4(color, alpha);
    }`, depthWrite: false, transparent: true, blending: T.AdditiveBlending,
  }));
  ground.rotation.x = -Math.PI / 2;
  ground.renderOrder = -1;
  scene.add(ground);
  const dust = Array.from({ length: 1900 }, () => {
    const angle = rng() * TAU;
    const r = rng() ** .83 * 5.65;
    return { p: new T.Vector3(Math.cos(angle) * r, .018 + rng() ** 4 * .16, Math.sin(angle) * r),
      size: .016 + rng() ** 3 * .089, seed: rng() };
  });
  return points(scene, dust, clocks, 0, 0x5aaefa, .68);
}

export function buildAtmosphere(scene, group, time, pixels, jewels, ornaments, camera) {
  const rng = randomGenerator(TREE.seed + 12);
  const clocks = { uTime: time, uPixels: pixels };
  const ribbon = addRibbon(group, clocks, rng);
  const floor = addFloor(scene, time, rng, clocks);
  const stars = Array.from({ length: 1250 }, () => {
    const y = rng() * 1.65 - .36;
    const a = rng() * TAU;
    const r = 26 + rng() * 17;
    return { p: new T.Vector3(Math.cos(a) * r, y * r, Math.sin(a) * r),
      size: .018 + rng() ** 3.4 * .16, seed: rng() };
  });
  const skyStars = points(scene, stars, clocks, 0, 0x9ebbe5, 1.13);
  const motes = Array.from({ length: 490 }, () => ({
    p: new T.Vector3((rng() - .5) * 26, rng() * 12, (rng() - .5) * 22),
    size: .012 + rng() ** 3 * .071, seed: rng(),
  }));
  const floating = points(scene, motes, clocks, 7, 0x78c5ff, .83);
  const startup = Array.from({ length: 590 }, () => ({
    p: new T.Vector3(.3 + rng() ** 1.6 * 3.3, rng() ** 2 * .77, .15 + rng()),
    size: .022 + rng() ** 2 * .16, seed: rng(),
  }));
  const charging = points(scene, startup, clocks, 1, 0x64bfff, 1.43);
  helixPosition(0, charging.material.uniforms.uOrigin.value);
  const frostBursts = jewels.filter((_, i) => i % 2 === 0).map(({ p, birth, strength }) =>
    ({ p, birth, seed: strength, size: .020 + rng() ** 2 * .122 }));
  points(group, frostBursts, clocks, 6, 0x8fd5ff, 1.65);
  const lamps = points(group, jewels.map(({ p, birth, strength }) =>
    ({ p, birth, seed: strength, size: .034 + rng() ** 4 * .23 })), clocks, 5, 0x9ed7ff, 2.5);
  points(group, ornaments.flatMap(({ anchor, radius, birth }) => Array.from({ length: 6 }, () => ({
    p: anchor.clone().add(new T.Vector3((rng() - .5) * radius, -.085 - radius * 1.44, (rng() - .5) * radius)),
    seed: rng(), birth: birth + .23 + rng() * .3, size: .037 + rng() * .077,
  }))), clocks, 6, 0xb7dfff, 2.2);
  const ignition = Array.from({ length: 225 }, () => ({
    p: new T.Vector3((rng() - .5) * .13, TREE.height + .21 + (rng() - .5) * .1, (rng() - .5) * .13),
    birth: CUE.ignition + rng() * .26, size: .029 + rng() ** 2 * .18, seed: rng(),
  }));
  points(group, ignition, clocks, 3, 0x8ec9ff, 3.2);
  const heart = points(camera, Array.from({ length: 117 }, (_, i) => {
    const a = (i + rng()) * TAU / 117;
    const r = .91 + rng() * .24;
    const x = 16 * Math.sin(a) ** 3 / 18;
    const y = (13 * Math.cos(a) - 5 * Math.cos(2 * a) - 2 * Math.cos(3 * a) - Math.cos(4 * a)) / 18;
    return { p: new T.Vector3(x * r, y * r, rng() * .15), birth: a / TAU,
      size: .021 + rng() ** 2.4 * .116, seed: rng() };
  }), clocks, 4, 0xa0cbfa, 1.45);

  const head = flare(scene, 1.32);
  const star = flare(scene, 2.16);
  const streak = flare(scene, 0, true);
  const max = new T.Vector3(0, TREE.height + .20, 0);
  star.position.copy(max);
  streak.position.copy(max);
  star.scale.set(3.82, 3.82, 1);
  streak.scale.set(16.0, .88, 1);

  function setFlare(object, amount, width, height = width) {
    object.visible = amount > .006;
    object.material.uniforms.uIntensity.value = amount;
    object.quaternion.copy(camera.quaternion);
    if (width) object.scale.set(width, height, 1);
  }

  return {
    setQuality(level) {
      for (const object of [...ribbon.particles, floor, skyStars, floating, lamps]) {
        const size = object.geometry.attributes.position.count;
        object.geometry.setDrawRange(0, Math.ceil(size * [.50, .76, 1][level]));
      }
    },
    update(t, progress, aspect, narrow) {
      ribbon.update(t, progress);
      const appear = smooth(.26, 2., t);
      const draw = 1 - smooth(CUE.ignition - .18, CUE.ignition + .24, t);
      const initial = smooth(1.53, 2, t);
      helixPosition(progress, head.position);
      if (t < CUE.start) {
        head.position.x *= initial;
        head.position.z *= initial;
        head.position.y = mix(.07, head.position.y, initial);
      }
      head.position.y += .17 * smooth(CUE.drawEnd, CUE.ignition, t);
      head.position.applyAxisAngle(T.Object3D.DEFAULT_UP, group.rotation.y);
      const settle = 1 - .64 * smooth(CUE.drawEnd, CUE.drawEnd + .85, t);
      const charge = .62 * smooth(CUE.ignition - .85, CUE.ignition, t);
      setFlare(head, appear * draw * (settle * 1.63 + charge), 1.58, 1.44);
      const age = t - CUE.ignition;
      const ignitionLight = smooth(-.03, .16, age) * (1.16 + 1.73 * Math.exp(-Math.max(0, age) * 1.65));
      setFlare(star, ignitionLight * (.98 + .055 * Math.sin(t * 2.1)));
      setFlare(streak, ignitionLight * .70);
      floor.material.uniforms.uShow.value = .19 + .55 * appear;
      skyStars.material.uniforms.uShow.value = .35 + .65 * smooth(0, 3, t);
      const depth = 12.8;
      const v = Math.tan(camera.fov * Math.PI / 360) * depth;
      const offset = narrow ? .65 : .73;
      heart.position.set((offset + camera.projectionMatrix.elements[8]) * v * aspect, (narrow ? .33 : .03) * v, -depth);
      heart.scale.setScalar(narrow ? .45 : .82);
      heart.material.uniforms.uShow.value = smooth(6.5, 15, t) * (narrow ? .62 : 1);
    },
  };
}
