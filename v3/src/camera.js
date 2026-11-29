import { Vector3 } from 'three';
import { CUE, VISUAL, clamp, mix, smooth } from './config.js';

// Each shot specifies orbit, dolly radius, eye height, target height/advance, and FOV.
const shots = [
  [0,             .17, 13.65, .72, .48, .3,  37],
  [CUE.start,     .28,  9.37, .91, .38, 1.5, 36],
  [5.1,           .49,  9.96, 1.82, 1.64, .2, 36],
  [CUE.macro,     .69,  7.02, 2.56, 2.69, .30, 36],
  [8.7,           .78,  5.36, 3.18, 2.98, .84, 34],
  [CUE.climb,     .87,  6.32, 4.12, 4.31, .58, 35],
  [CUE.drawEnd,   .86,  8.90, 5.10, 5.86, .20, 36],
  [CUE.ignition,  .78,  9.78, 5.44, 6.28, .16, 36.5],
  [CUE.reveal,    .69, 10.48, 5.25, 5.90, .04, 36.5],
  [19.1,          .39, 14.92, 4.90, 4.05, 0, 36.3],
  [CUE.end,       .14, 16.98, 4.75, 3.69, 0, 36],
];

const derivatives = shots.map((key, i) => key.map((value, channel) => {
  if (!channel || i === 0 || i === shots.length - 1) return 0;
  const previous = shots[i - 1];
  const next = shots[i + 1];
  const left = (value - previous[channel]) / (key[0] - previous[0]);
  const right = (next[channel] - value) / (next[0] - key[0]);
  return left * right <= 0 ? 0 : 2 / (1 / left + 1 / right);
}));

function channel(index, component, u) {
  const a = shots[index];
  const b = shots[index + 1];
  const span = b[0] - a[0];
  const u2 = u * u;
  const u3 = u2 * u;
  return (2 * u3 - 3 * u2 + 1) * a[component] + (-2 * u3 + 3 * u2) * b[component]
    + (u3 - 2 * u2 + u) * span * derivatives[index][component]
    + (u3 - u2) * span * derivatives[index + 1][component];
}

export function makeCinematography(camera, state, ornaments, jewels) {
  const target = new Vector3();
  const forward = new Vector3();
  const ornament = new Vector3();
  const needle = new Vector3();
  const axis = new Vector3(Math.sin(.80), 0, Math.cos(.80));
  const selected = ornaments.filter(item => item.color === 0 || item.color === 2)
    .filter(item => item.birth < 7.85)
    .reduce((best, item) => {
      const score = Math.abs(item.anchor.y - 2.74) * 1.7 - item.anchor.dot(axis) * .48;
      return best && best.score < score ? best : { item, score };
    }, null);
  if (selected) {
    const { anchor, radius } = selected.item;
    ornament.copy(anchor);
    ornament.y -= .085 + 1.44 * radius;
  } else ornament.set(.85, 2.7, .83);
  let bestDistance = Infinity;
  for (const item of jewels) {
    const d = item.p.distanceToSquared(ornament);
    if (d < .13 || item.birth > 8.5 || item.p.dot(axis) > ornament.dot(axis) + .4) continue;
    if (d < bestDistance) {
      bestDistance = d;
      needle.copy(item.p);
    }
  }
  if (!Number.isFinite(bestDistance)) needle.copy(ornament).addScaledVector(axis, -.38);
  const lens = { amount: 0, focus: 8 };
  const depths = new Vector3();

  // @code camera
  function update(time, aspect, narrow, beam, effectTime = time) {
    const t = VISUAL.camera ? time : CUE.end;
    const index = Math.min(shots.length - 2, Math.max(0, shots.findLastIndex(key => key[0] <= t)));
    const u = clamp((t - shots[index][0]) / (shots[index + 1][0] - shots[index][0]));
    const wide = smooth(CUE.reveal, CUE.end, t);
    const quiet = VISUAL.camera ? Math.max(0, t - CUE.end) : 0;
    const breathe = smooth(0, 6, quiet);
    const yaw = channel(index, 1, u) + state.yaw + .037 * breathe * Math.sin(quiet * .126);
    const distance = Math.max(4.78, (channel(index, 2, u)
      + wide * Math.max(0, 12.1 / Math.max(aspect, .27) - 16.98)
      + .22 * breathe * Math.sin(quiet * .28)) * state.zoom);
    const azimuth = Math.sin(yaw);
    const elevation = Math.cos(yaw);
    const advance = channel(index, 5, u);
    target.set(azimuth * advance, channel(index, 4, u) - (narrow ? .20 * wide : 0), elevation * advance);
    const macro = smooth(6.8, 8.35, t) * (1 - smooth(9.25, 10.85, t));
    const rack = smooth(8.5, 9.65, t);
    depths.copy(ornament).lerp(needle, rack);
    target.lerp(depths, macro * .73);
    camera.position.set(azimuth * (distance + advance),
      channel(index, 3, u) + state.pitch + .06 * breathe * Math.sin(quiet * .21),
      elevation * (distance + advance));
    camera.lookAt(target);
    camera.fov = channel(index, 6, u);
    camera.updateProjectionMatrix();
    camera.projectionMatrix.elements[8] -= (narrow ? .026 : .074) * 2;
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    camera.getWorldDirection(forward);
    const pass = .24 * smooth(9.55, 10.15, effectTime) * (1 - smooth(10.15, 10.7, effectTime));
    depths.lerp(beam, pass);
    lens.focus = Math.max(1.4, depths.sub(camera.position).dot(forward));
    lens.amount = macro * VISUAL.depthOfField;
    return lens;
  }
  // @endcode

  return update;
}
