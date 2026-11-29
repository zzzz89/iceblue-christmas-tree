import * as T from 'three';
import { CUE, TAU, TREE, VISUAL, randomGenerator } from './config.js';

const transparent = {
  transparent: true, blending: T.AdditiveBlending, depthWrite: false,
};
const showCycle = 176;
const glowFragment = /* glsl */`
uniform vec3 uTint;
uniform float uGain;
varying float vLight;
void main() {
  if (vLight < .002) discard;
  #ifdef HEADS
    vec2 p = gl_PointCoord * 2. - 1.;
    float r = dot(p,p);
    float head = exp(-r * 8.) + .19 * exp(-r * 2.9);
    float light = vLight * head * (1. - smoothstep(.72, 1., r));
  #else
    float light = vLight;
  #endif
  gl_FragColor = vec4(uTint * uGain, light);
}
`;
const pyroVertex = /* glsl */`
attribute vec3 aVelocity;
attribute vec3 aSpark;
uniform vec3 uCenter;
uniform vec2 uBurst;
uniform float uPixels;
varying float vLight;

void main() {
  float age = uBurst.x;
  float willow = 1. - step(.5, abs(uBurst.y - 1.));
  float icy = step(1.5, uBurst.y);
  float tailTime = mix(.29, .78, willow) * (1. - .47 * icy);
  float localAge = max(0., age - aSpark.y * tailTime);
  float drag = mix(1.38, .83, willow);
  float distance = (1. - exp(-drag * localAge)) / drag;
  vec3 position = uCenter + aVelocity * distance * mix(1., .64, icy);
  position.y -= localAge * localAge * mix(.21, .44, willow);
  float duration = mix(mix(2.48, 3.4, willow), 2.47 + .78 * step(.78, aSpark.x), icy);
  float falloff = (1. - smoothstep(.21, duration, age)) * smoothstep(0., .065, localAge);
  float ember = .74 + .26 * sin(aSpark.x * 395. + age * 9.);
  float lateSpark = smoothstep(.38, .66, age) * pow(max(0., sin(aSpark.x * 89. + age * 8.)), 5.);
  float twinkle = .70 + .23 * sin(aSpark.x * 231. + age * 11.) + .21 * lateSpark;
  vLight = falloff * (1. - aSpark.y) * mix(ember, twinkle, icy) * aSpark.z;
  if (age < 0.) {
    float rising = smoothstep(-1.1, -.04, age - .28 * aSpark.y);
    position = uCenter - vec3(.28 * (1. - rising), (1. - rising) * 5.4, 0.);
    vLight = (1. - aSpark.y) * smoothstep(-1.1, -.89, age) * (1. - smoothstep(-.12, 0., age)) * .55;
  }
  vec4 eye = modelViewMatrix * vec4(position, 1.);
  gl_Position = projectionMatrix * eye;
  gl_PointSize = clamp((.064 + .21 * aSpark.x * aSpark.x) * uPixels / max(1., -eye.z), 1., 10.);
}
`;

function sparkGeometry(tails) {
  const rng = randomGenerator(TREE.seed + 831);
  const particles = 112;
  const segments = tails ? 9 : 1;
  const track = [];
  const velocities = [];
  for (let i = 0; i < particles; i++) {
    const y = 1 - 2 * (i + .5) / particles;
    const angle = i * 2.39996323 + rng() * .14;
    const horizontal = Math.sqrt(1 - y * y);
    const seed = rng();
    const speed = 1.45 + rng() ** .7 * 2.55;
    const intensity = .22 + .78 * rng() ** 1.6;
    const x = Math.cos(angle) * horizontal * speed;
    const z = Math.sin(angle) * horizontal * speed;
    for (let j = 0; j < segments; j++) {
      const offsets = tails ? [j / segments, (j + 1) / segments] : [0];
      for (const fraction of offsets) {
        velocities.push(x, y * speed, z);
        track.push(seed, fraction, intensity);
      }
    }
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.BufferAttribute(new Float32Array(velocities.length), 3));
  geometry.setAttribute('aVelocity', new T.Float32BufferAttribute(velocities, 3));
  geometry.setAttribute('aSpark', new T.Float32BufferAttribute(track, 3));
  return geometry;
}

function fireworkSlot(scene, lineGeometry, pointsGeometry, pixels) {
  const uniforms = {
    uCenter: { value: new T.Vector3() },
    uTint: { value: new T.Color() },
    uBurst: { value: new T.Vector2() },
    uPixels: pixels,
  };
  const tails = new T.LineSegments(lineGeometry, new T.ShaderMaterial({
    ...transparent, uniforms: { ...uniforms, uGain: { value: .71 * VISUAL.fireworks } },
    vertexShader: pyroVertex, fragmentShader: glowFragment,
  }));
  const heads = new T.Points(pointsGeometry, new T.ShaderMaterial({
    ...transparent, defines: { HEADS: 1 }, uniforms: { ...uniforms, uGain: { value: 1.85 * VISUAL.fireworks } },
    vertexShader: pyroVertex, fragmentShader: glowFragment,
  }));
  const group = new T.Group();
  tails.frustumCulled = heads.frustumCulled = false;
  group.add(tails, heads);
  scene.add(group);
  return {
    update(event, localTime) {
      group.visible = Boolean(event);
      if (!event) return;
      uniforms.uCenter.value.copy(event.position);
      uniforms.uTint.value.copy(event.color);
      uniforms.uBurst.value.set(localTime - event.time, event.type);
      tails.geometry.setDrawRange(0, localTime < event.time ? 18 : Infinity);
      heads.geometry.setDrawRange(0, localTime < event.time ? 1 : Infinity);
    },
  };
}

function burst(t, x, y, z, type, tint) {
  return { time: t, position: new T.Vector3(x, y, z), type, color: new T.Color(tint) };
}

function addFireworks(scene, pixels) {
  const rng = randomGenerator(TREE.seed + 919);
  const events = [
    burst(CUE.reveal + 3.70, -8.35, 8.65, -14.8, 0, 0xc9e6ff),
    burst(CUE.end - .54, 6.75, 9.15, -17.8, 1, 0xf1c995),
    burst(CUE.end + 2.05, -9.2, 6.70, -20.1, 2, 0x9bd2ff),
  ];
  const interval = showCycle / 9;
  for (let i = 0; i < 9; i++) {
    const t = CUE.end + 14 + i * interval + rng() * 4.5;
    const side = rng() > .5 ? 1 : -1;
    const type = Math.floor(rng() * 3);
    const tint = [0xd9e6ff, 0xecc58d, rng() > .54 ? 0xc7bff1 : 0x94d0ff][type];
    const scheduled = CUE.end + (t - CUE.end) % showCycle;
    events.push(burst(scheduled, side * (7.0 + rng() * 2.2), 7.65 + rng() * 2.7, -15 - rng() * 6, type, tint));
  }
  // Separate draw ranges within each slot while retaining a single immutable attribute set.
  const tails = sparkGeometry(true);
  const heads = sparkGeometry(false);
  const slots = Array.from({ length: 2 }, () => fireworkSlot(scene, tails.clone(), heads.clone(), pixels));
  return (t) => {
    const localTime = t < CUE.end + showCycle ? t : CUE.end + (t - CUE.end) % showCycle;
    let slot = 0;
    for (const event of events) {
      if (t >= CUE.end + showCycle && event.time < CUE.end + 4) continue;
      if (localTime >= event.time - 1.1 && localTime < event.time + 3.45 && slot < slots.length) {
        slots[slot++].update(event, localTime);
      }
    }
    while (slot < slots.length) slots[slot++].update(null, localTime);
  };
}

const meteorVertex = /* glsl */`
attribute float aTrail;
uniform vec3 uOrigin;
uniform vec3 uDirection;
uniform float uPhase;
uniform float uPixels;
varying float vLight;
void main() {
  float time = clamp(uPhase, 0., 1.);
  float lag = aTrail * .24;
  vec3 position = uOrigin + uDirection * (time - lag);
  position.y += .22 * sin((time - lag) * 3.1);
  float fade = smoothstep(0., .09, uPhase) * (1. - smoothstep(.64, 1., uPhase));
  vLight = fade * pow(1. - aTrail, 2.4) * smoothstep(lag, lag + .09, uPhase);
  vec4 eye = modelViewMatrix * vec4(position,1.);
  gl_Position = projectionMatrix * eye;
  gl_PointSize = clamp(.41 * uPixels / max(1., -eye.z), 1., 12.);
}
`;

function addMeteors(scene, pixels) {
  const rng = randomGenerator(TREE.seed + 415);
  const events = [];
  for (let t = CUE.end + 8.8; t < CUE.end + showCycle - 4; t += 17 + rng() * 11) {
    const side = rng() > .52 ? -1 : 1;
    events.push({ time: t, span: 1.14 + rng() * .38,
      origin: new T.Vector3(side * (11 + rng() * 8), 13 + rng() * 4, -37 - rng() * 16),
      direction: new T.Vector3(-side * (9 + rng() * 5), -2.6 - rng() * 2.9, .2 + rng() * 5) });
  }
  const uniforms = {
    uOrigin: { value: new T.Vector3() }, uDirection: { value: new T.Vector3() },
    uPhase: { value: -1 }, uPixels: pixels, uTint: { value: new T.Color(0xa5d0ff) },
  };
  const geometry = tail => {
    const geo = new T.BufferGeometry();
    geo.setAttribute('position', new T.BufferAttribute(new Float32Array(tail.length * 3), 3));
    geo.setAttribute('aTrail', new T.Float32BufferAttribute(tail, 1));
    return geo;
  };
  const streak = new T.Line(geometry(Array.from({ length: 30 }, (_, i) => i / 29)), new T.ShaderMaterial({
    ...transparent, uniforms: { ...uniforms, uGain: { value: 1.48 * VISUAL.meteors } },
    vertexShader: meteorVertex, fragmentShader: glowFragment,
  }));
  const head = new T.Points(geometry([0, .23, .45]), new T.ShaderMaterial({
    ...transparent, defines: { HEADS: 1 }, uniforms: { ...uniforms, uGain: { value: 2.8 * VISUAL.meteors } },
    vertexShader: meteorVertex, fragmentShader: glowFragment,
  }));
  streak.frustumCulled = head.frustumCulled = false;
  const group = new T.Group();
  group.add(streak, head);
  scene.add(group);
  return (t) => {
    const localTime = CUE.end + (t - CUE.end) % showCycle;
    const event = events.find(item => localTime >= item.time && localTime < item.time + item.span);
    group.visible = Boolean(event);
    if (!event) return;
    uniforms.uPhase.value = (localTime - event.time) / event.span;
    uniforms.uOrigin.value.copy(event.origin);
    uniforms.uDirection.value.copy(event.direction);
  };
}

export function buildNight(scene, pixels) {
  const fireworks = VISUAL.fireworks > 0 ? addFireworks(scene, pixels) : null;
  const meteors = VISUAL.meteors > 0 ? addMeteors(scene, pixels) : null;
  return (t) => {
    fireworks?.(t);
    meteors?.(t);
  };
}
