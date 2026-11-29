export const TREE = {
  seed: 20261224,
  height: 7.65,
  firstBranch: 0.75,
  radius: 3.57,
  whorls: 17,
  turns: 5.15,
  heading: 1.62,
};

export const CUE = {
  start: 2.75, macro: 7.3, climb: 10.3, drawEnd: 12.4,
  ignition: 15.25, reveal: 16.9, greeting: 20.2, end: 23.6,
};

export const VISUAL = {
  camera: true,
  bloom: 0.87,
  aurora: 0.70,
  fireworks: 0.78,
  meteors: 0.63,
  stardust: 0.74,
  depthOfField: 0.95,
  ripple: 0.83,
  lensFlare: 0.92,
};

export const QUALITY = [
  { pixelRatio: 0.82, foliage: 2, bloom: 0.32 },
  { pixelRatio: 1.10, foliage: 3, bloom: 0.46 },
  { pixelRatio: 1.48, foliage: 4, bloom: 0.54 },
];

export const TAU = Math.PI * 2;
export const clamp = (value, min = 0, max = 1) => Math.min(max, Math.max(min, value));
export const mix = (a, b, t) => a + (b - a) * t;
export function smooth(a, b, value) {
  const t = clamp((value - a) / (b - a));
  return t * t * (3 - 2 * t);
}
export function randomGenerator(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

// @code helix
export function crownRadius(height) {
  const y = clamp((height - TREE.firstBranch) / (TREE.height - TREE.firstBranch));
  return TREE.radius * (1 - y) ** 1.07 + 0.065;
}

export function helixPosition(progress, target) {
  const y = mix(0.26, TREE.height + 0.11, progress);
  const angle = TREE.heading + TAU * TREE.turns * progress;
  const contour = 0.10 * Math.sin(angle * 2.7 + progress * 2.0);
  const radius = (crownRadius(y + 0.20) + 0.20 + .15 * Math.sin(progress * Math.PI) + contour)
    * (1 - smooth(0.96, 1, progress));
  return target.set(Math.cos(angle) * radius, y, Math.sin(angle) * radius);
}

export function passageTime(progress) {
  return CUE.start + (CUE.drawEnd - CUE.start) * progress;
}

export function branchArrival(height, angle) {
  const turnFraction = (angle - TREE.heading) / TAU;
  const expected = (height + 0.38 - 0.26) / (TREE.height + 0.11 - 0.26);
  const turn = Math.round(expected * TREE.turns - turnFraction);
  return passageTime(clamp((turnFraction + turn) / TREE.turns));
}
// @endcode
