import * as T from 'three';
import { CUE, TREE, TAU, clamp, mix, smooth, randomGenerator, crownRadius, branchArrival } from './config.js';

const vec = (x = 0, y = 0, z = 0) => new T.Vector3(x, y, z);
const up = vec(0, 1, 0);
const frostVertex = /* glsl */`
attribute float aBirth;
attribute float aIce;
attribute float aTip;
attribute float aSeed;
attribute float aShade;
uniform float uTime;
uniform float uDetail;
varying vec3 vFrost;
varying float vAge;
varying float vDepth;
void main() {
  vAge = uTime - aBirth;
  vec4 eye = modelViewMatrix * vec4(position, 1.);
  vDepth = -eye.z;
  float flash = exp(-max(vAge, 0.) * 5.2);
  float glint = pow(max(0., sin(uTime * 1.35 + aSeed * 190.)), 10.);
  vec3 dark = vec3(.006, .022, .050);
  vec3 blue = vec3(.046, .148, .285);
  vec3 snow = vec3(.73, .91, 1.14);
  vFrost = mix(dark, mix(blue, snow, aIce * aIce), .12 + .88 * aTip);
  float crust = smoothstep(.48, .93, aIce) * smoothstep(.32, .91, aTip);
  vFrost += vec3(.10, .18, .28) * crust;
  vFrost *= aShade * (.69 + .31 * aSeed + .18 * exp(-vDepth * .088));
  vFrost += vec3(.16, .37, .67) * flash * .55 * aShade + vec3(.05,.11,.18) * glint * aIce * aShade;
  vFrost *= mix(1.24, 1., uDetail);
  gl_Position = projectionMatrix * eye;
}
`;
const frostFragment = /* glsl */`
varying vec3 vFrost;
varying float vAge;
varying float vDepth;
void main() {
  if (vAge < 0.) discard;
  float fog = smoothstep(16., 37., vDepth);
  vec3 color = mix(vFrost * smoothstep(0., .045, vAge), vec3(.012,.029,.055), fog);
  gl_FragColor = vec4(color, 1.);
}
`;

function newLayer() {
  return { position: [], birth: [], ice: [], tip: [], seed: [], shade: [] };
}

function vertex(out, p, birth, ice, tip, seed, shade = 1) {
  out.position.push(p.x, p.y, p.z);
  out.birth.push(birth);
  out.ice.push(ice);
  out.tip.push(tip);
  out.seed.push(seed);
  out.shade.push(shade);
}

function meshFor(layers, material) {
  const geometry = new T.BufferGeometry();
  const fields = [['position', 'position', 3], ['aBirth', 'birth', 1],
    ['aIce', 'ice', 1], ['aTip', 'tip', 1], ['aSeed', 'seed', 1], ['aShade', 'shade', 1]];
  for (const [attribute, field, size] of fields) {
    const values = new Float32Array(layers.reduce((total, layer) => total + layer[field].length, 0));
    let offset = 0;
    for (const layer of layers) {
      values.set(layer[field], offset);
      offset += layer[field].length;
    }
    geometry.setAttribute(attribute, new T.BufferAttribute(values, size));
  }
  geometry.computeBoundingSphere();
  return new T.Mesh(geometry, material);
}

// @code branch
function curvedLimb(origin, direction, length, droop, sweep) {
  const sideways = vec(-direction.z, 0, direction.x).normalize();
  const point = (t) => origin.clone().addScaledVector(direction, length * t)
    .addScaledVector(sideways, sweep * t * t)
    .addScaledVector(up, -droop * t ** 1.55 + length * .17 * (1 - Math.abs(direction.y)) * t ** 5);
  return new T.CubicBezierCurve3(
    point(0), point(.31).lerp(point(.11), .15), point(.69), point(1),
  );
}

function daughterLimb(parent, position, side, length, rng, lift = 0) {
  const heading = parent.getTangent(position);
  const lateral = vec(-heading.z, 0, heading.x).normalize();
  const direction = heading.multiplyScalar(.53 + rng() * .25)
    .addScaledVector(lateral, side * (.62 + rng() * .38));
  direction.y = .08 + rng() * .30 + lift;
  return curvedLimb(parent.getPoint(position), direction.normalize(), length,
    length * (.18 + rng() * .33), (rng() - .5) * length * .34);
}
function wood(curve, width, steps, birth, out, tint, duration = .20, endWidth = width * .06) {
  const samples = [];
  for (let i = 0; i <= steps; i++) {
    const p = curve.getPoint(i / steps);
    const tangent = curve.getTangent(i / steps);
    const x = vec().crossVectors(tangent, Math.abs(tangent.y) > .97 ? vec(1, 0, 0) : up).normalize();
    const y = vec().crossVectors(tangent, x);
    const taper = mix(width, endWidth, i / steps);
    samples.push(Array.from({ length: 5 }, (_, side) => {
      const a = side * TAU / 5;
      return p.clone().addScaledVector(x, taper * Math.cos(a)).addScaledVector(y, taper * Math.sin(a));
    }));
  }
  for (let i = 0; i < steps; i++) {
    for (let side = 0; side < 5; side++) {
      const next = (side + 1) % 5;
      const shade = .16 + .18 * Math.max(0, Math.cos(side * TAU / 5 + .4));
      const lower = birth + duration * i / steps;
      const upper = birth + duration * (i + 1) / steps;
      vertex(out, samples[i][side], lower, tint, .33, side / 5, shade);
      vertex(out, samples[i + 1][side], upper, tint, .33, side / 5, shade);
      vertex(out, samples[i][next], lower, tint, .33, side / 5, shade);
      vertex(out, samples[i][next], lower, tint, .33, side / 5, shade);
      vertex(out, samples[i + 1][side], upper, tint, .33, side / 5, shade);
      vertex(out, samples[i + 1][next], upper, tint, .33, side / 5, shade);
    }
  }
}

// @endcode

// @code needles
function growNeedles(curve, count, scale, birth, layers, rng, exposure, duration) {
  const length = curve.getLength();
  for (let i = 0; i < count; i++) {
    const along = (i + rng()) / count;
    const center = curve.getPoint(along);
    const tangent = curve.getTangent(along);
    const side = vec().crossVectors(tangent, up).normalize();
    const normal = vec().crossVectors(side, tangent).normalize();
    const angle = i * 2.39996 + rng() * .55;
    const fan = Math.sin(angle) * (1.12 + .10 * Math.sin(along * 14.));
    const direction = tangent.clone().multiplyScalar(.30 + rng() * .62)
      .addScaledVector(side, fan)
      .addScaledVector(normal, Math.cos(angle) * .56 + .19)
      .normalize();
    const taper = 1 - .59 * along ** 1.35;
    const size = (.061 + .126 * rng()) * scale * taper;
    const tip = center.clone().addScaledVector(direction, size);
    const width = (.0020 + rng() * .0056) * Math.sqrt(scale);
    const edge = vec().crossVectors(direction, tangent).normalize().multiplyScalar(width);
    const warmSide = clamp(.48 + .39 * Math.cos(angle) + .17 * direction.y);
    const frost = clamp(warmSide * .53 + rng() ** 2.8 * .81);
    const topLight = clamp(.32 + direction.y * .83 - .28 * direction.x);
    const radius = Math.hypot(center.x, center.z);
    const openness = smooth(.06, crownRadius(center.y) * .8 + .13, radius);
    const spray = .81 + .24 * Math.sin(along * 6.4 + curve.v0.x * 4.4);
    const shade = (.08 + .62 * topLight + .50 * openness) * exposure * spray;
    const seed = rng();
    const arrival = birth + duration * along + .025 * rng() + length * .018;
    const layer = layers[i % layers.length];
    vertex(layer, center.clone().sub(edge), arrival, frost * .52, .12, seed, shade);
    vertex(layer, center.clone().add(edge), arrival, frost * .75, .30, seed, shade);
    vertex(layer, tip, arrival + .065, frost, .97, seed, shade);
  }
}
// @endcode

export function buildTree(group, time) {
  const rng = randomGenerator(TREE.seed);
  const skeleton = newLayer();
  const foliage = Array.from({ length: 4 }, newLayer);
  const ornaments = [];
  const jewels = [];
  const trunk = curvedLimb(vec(0, .05, 0), vec(.008, 1, .006).normalize(), TREE.height, 0, .02);
  wood(trunk, .103, 56, CUE.start + .03, skeleton, .12, CUE.drawEnd - CUE.start - .19, .012);
  for (let tier = 0; tier < TREE.whorls; tier++) {
    const u = tier / (TREE.whorls - 1);
    const height = mix(TREE.firstBranch, TREE.height - .19, u);
    const count = Math.round(mix(11, 5, u));
    for (let j = 0; j < count; j++) {
      const angle = tier * 2.39996 + TAU * j / count + (rng() - .5) * .26;
      const y = height + (rng() - .5) * mix(.43, .28, u) + .12 * Math.sin(angle * 1.7 + tier);
      const length = crownRadius(y) * (.68 + rng() * .34) + .045;
      const direction = vec(Math.cos(angle), mix(.025, .82, u) + (rng() - .5) * .39, Math.sin(angle)).normalize();
      const root = trunk.getPointAt(clamp((y - .05) / TREE.height));
      const branch = curvedLimb(root, direction, length, length * (.16 + rng() * .29), (rng() - .5) * length * .51);
      const contact = branch.getPoint(.82);
      const birth = branchArrival(contact.y, Math.atan2(contact.z, contact.x));
      const exposure = .66 + .43 * Math.cos(angle + .29) ** 2 + .19 * Math.sin(tier * 3.2 + j);
      const travel = .09 + .065 * length;
      wood(branch, .0145 * length + .006, 8, birth, skeleton, .20, travel);
      growNeedles(branch, Math.ceil(23 * length + 15), .58 + length * .15, birth, foliage, rng, exposure, travel);
      const forks = Math.ceil(4 + length * 2.8);
      for (let k = 0; k < forks; k++) {
        const s = .19 + .76 * (k + .22 * rng()) / forks;
        const side = k % 2 === 0 ? 1 : -1;
        const forkLength = length * (.53 - .33 * s) * (.72 + rng() * .39) + .06;
        const fork = daughterLimb(branch, s, side, forkLength, rng, .13 * Math.sin(tier + k * 1.7));
        const forkBirth = birth + travel * s + .035;
        wood(fork, .011 * forkLength + .003, 3, forkBirth, skeleton, .37);
        growNeedles(fork, Math.ceil(32 + 38 * forkLength), .49 + .34 * Math.sqrt(length), forkBirth, foliage, rng, exposure, .16);
        for (let n = 0; n < 4; n++) {
          const q = .24 + .16 * n + rng() * .08;
          const twigLength = forkLength * (.39 - n * .055) + .065;
          const twig = daughterLimb(fork, q, n % 2 === 0 ? -side : side, twigLength, rng);
          const twigBirth = forkBirth + q * .16 + .015;
          growNeedles(twig, Math.ceil(14 + 31 * twigLength), .51 + .32 * Math.sqrt(length), twigBirth, foliage, rng, exposure, .10);
          if (rng() < .29) jewels.push({ p: twig.getPoint(.64 + rng() * .36), birth: twigBirth + .19, strength: rng() });
        }
      }
      if (tier < TREE.whorls - 3 && (j + tier * 2) % 3 === 0) {
        const anchor = branch.getPoint(.79 + .20 * rng());
        const radius = (.126 + .074 * rng() ** 1.3) * mix(1.17, .76, u);
        ornaments.push({ anchor, radius, birth: clamp(birth + .72 + rng() * .62, CUE.start + 2.95, CUE.drawEnd + 1.65),
          color: (tier + Math.floor(j / 3)) % 4, seed: rng() });
      }
    }
  }
  for (let i = 0; i < 30; i++) {
    const height = mix(TREE.height - 2.7, TREE.height - .06, (i + rng()) / 30);
    const angle = i * 2.39996;
    const direction = vec(.49 * Math.cos(angle), 1, .49 * Math.sin(angle)).normalize();
    const shoot = curvedLimb(vec(0, height, 0), direction, .12 + .69 * rng() * (1 - i / 33), .02, .06);
    growNeedles(shoot, 67, .66 + rng() * .29, branchArrival(height, angle) + .15, foliage, rng, 1.12, .17);
  }
  const material = new T.ShaderMaterial({
    uniforms: { uTime: time, uDetail: { value: 1 } },
    vertexShader: frostVertex, fragmentShader: frostFragment, side: T.DoubleSide,
  });
  const woodMesh = meshFor([skeleton], material);
  const needles = meshFor(foliage, material);
  group.add(woodMesh, needles);
  return {
    ornaments, jewels, needleCount: needles.geometry.attributes.position.count / 3,
    setDetail(level) {
      const vertices = foliage.slice(0, level).reduce((count, layer) => count + layer.birth.length, 0);
      needles.geometry.setDrawRange(0, vertices);
      material.uniforms.uDetail.value = level / foliage.length;
    },
  };
}

