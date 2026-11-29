import * as T from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { CUE, QUALITY, clamp, mix, smooth, helixPosition } from './config.js';
import { buildTree } from './tree.js';
import { addSky, buildAtmosphere } from './effects.js';
import { buildOrnaments } from './ornaments.js';
import { makeInterface } from './interface.js';

const canvas = document.getElementById('scene');
const state = { paused: false, yaw: 0, pitch: 0, zoom: 1, autoCamera: true };
const time = { value: 0 };
const pixels = { value: 1 };
const beam = new T.Vector3();
const cameraBeam = new T.Vector3();
const focus = new T.Vector3();
const scene = new T.Scene();
const group = new T.Group();
const camera = new T.PerspectiveCamera(36, 1, .055, 101);

let renderer;
try {
  renderer = new T.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
  start();
} catch (error) {
  document.getElementById('hud').hidden = true;
  document.getElementById('feedback').textContent = '无法初始化 WebGL 2。请检查浏览器的硬件加速设置。';
  console.error(error);
}

// @code camera
function stageCamera(time, aspect, narrow) {
  const rise = smooth(1.25, 9.9, time);
  const crown = smooth(8.2, 12.9, time);
  const wide = smooth(14.1, 19.8, time);
  const follow = smooth(2, 4.2, time) * (1 - smooth(8.15, 11.25, time));
  const lowerSkirt = smooth(3.0, 4.85, time) * (1 - smooth(5.2, 7.3, time));
  const orbit = .14 + .65 * rise - .64 * wide;
  const opening = smooth(.2, 2, time) * (1 - smooth(2.05, 3.7, time));
  const close = 7.85 + .69 * rise + 2.95 * crown + .68 * lowerSkirt
    - .73 * smooth(5.5, 7.3, time) * (1 - crown);
  const fit = Math.max(16.12, 12.1 / Math.max(.27, aspect));
  const distance = mix(close, fit, wide) * state.zoom;
  const altitude = mix(mix(.58, 5.60, rise) + .36 * crown - .40 * opening - .43 * lowerSkirt,
    narrow ? 3.24 : 3.60, wide);
  const yaw = orbit + state.yaw;
  const progress = clamp((time - CUE.start - .19) / (CUE.drawEnd - CUE.start));
  helixPosition(progress, cameraBeam);
  focus.set(cameraBeam.x * .12 * follow, altitude + (cameraBeam.y - altitude) * .31 * follow,
    cameraBeam.z * .13 * follow + 1.50 * opening);
  camera.position.set(focus.x + Math.sin(yaw) * distance,
    focus.y + mix(.87, 1.28, wide) + state.pitch,
    focus.z + Math.cos(yaw) * distance);
  camera.lookAt(focus);
}
// @endcode

function start() {
  const options = new URLSearchParams(location.search);
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.06;
  renderer.outputColorSpace = T.SRGBColorSpace;
  scene.add(group, camera);

  const sky = addSky(scene);
  const tree = buildTree(group, time);
  const ornaments = buildOrnaments(group, scene, renderer, tree.ornaments);
  const atmosphere = buildAtmosphere(scene, group, time, pixels, tree.jewels, tree.ornaments, camera);
  const composer = new EffectComposer(renderer, new T.WebGLRenderTarget(1, 1, {
    type: T.HalfFloatType, samples: Math.min(4, renderer.capabilities.maxSamples),
  }));
  composer.addPass(new RenderPass(scene, camera));
  const resolution = new T.Vector2();
  const bloom = new UnrealBloomPass(resolution, .45, .49, .76);
  composer.addPass(bloom);
  composer.addPass(new ShaderPass({
    uniforms: { tDiffuse: { value: null } },
    vertexShader: 'varying vec2 vUv; void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse;
    varying vec2 vUv;
    void main() {
      vec2 p = (vUv - .5) * vec2(.90, .73);
      float vignette = 1. - smoothstep(.23, .61, length(p)) * .33;
      vec3 color = texture2D(tDiffuse, vUv).rgb * vignette;
      gl_FragColor = vec4(color, 1.);
    }`,
  }));
  composer.addPass(new OutputPass());

  let quality = 2;
  let automatic = true;
  let dirty = true;
  let lost = false;
  let lastFrame;
  let frameTotal = 0;
  let frameCount = 0;
  let fasterWindows = 0;
  let width = 1;
  let height = 1;
  let aspect = 1;
  let narrow = false;
  let cinematicTime = 0;
  let fps = 0;
  const invalidate = () => { dirty = true; };

  const ui = makeInterface(state, {
    invalidate,
    seek,
    quality(value) {
      automatic = value === 'auto';
      fasterWindows = 0;
      if (!automatic) setQuality(Number(value));
      else invalidate();
    },
  });

  function seek(value, resetMotion) {
    time.value = Math.max(0, value);
    if (resetMotion) cinematicTime = time.value;
    dirty = true;
  }

  function resize() {
    width = Math.max(1, canvas.clientWidth);
    height = Math.max(1, canvas.clientHeight);
    aspect = width / height;
    narrow = width <= 720 || aspect < 1.02;
    camera.aspect = aspect;
    camera.updateProjectionMatrix();
    const shift = narrow ? .026 : .078;
    camera.projectionMatrix.elements[8] -= shift * 2;
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    sky.uAspect.value = aspect;
    sky.uCenter.value = .5 + shift;
    const cap = QUALITY[quality].pixelRatio;
    const deviceScale = window.devicePixelRatio || 1;
    const pixelRatio = Math.min(cap, deviceScale * 1.25, Math.sqrt(3800000 / (width * height)));
    renderer.setPixelRatio(pixelRatio);
    renderer.setSize(width, height, false);
    composer.setPixelRatio(pixelRatio);
    composer.setSize(width, height);
    pixels.value = height * pixelRatio / (2 * Math.tan(camera.fov * Math.PI / 360));
    ui.resize();
    dirty = true;
  }

  function setQuality(level) {
    quality = clamp(level, 0, QUALITY.length - 1);
    tree.setDetail(QUALITY[quality].foliage);
    atmosphere.setQuality(quality);
    bloom.strength = QUALITY[quality].bloom;
    const samples = Math.min(quality === 0 ? 0 : quality === 1 ? 2 : 4, renderer.capabilities.maxSamples);
    for (const target of [composer.renderTarget1, composer.renderTarget2]) {
      if (samples !== target.samples) {
        target.samples = samples;
        target.dispose();
      }
    }
    resize();
  }

  function adapt(frameSeconds) {
    if (!automatic || state.paused || frameSeconds > .32) return;
    frameTotal += frameSeconds;
    frameCount++;
    if (frameTotal < 2.9) return;
    fps = frameCount / frameTotal;
    frameCount = frameTotal = 0;
    if (fps < 46 && quality > 0) {
      setQuality(quality - 1);
      fasterWindows = 0;
    } else {
      fasterWindows = fps >= 58 ? fasterWindows + 1 : 0;
      if (fasterWindows >= 4 && quality < 2) {
        setQuality(quality + 1);
        fasterWindows = 0;
      }
    }
  }

  function draw() {
    const t = time.value;
    const progress = clamp((t - CUE.start) / (CUE.drawEnd - CUE.start));
    helixPosition(progress, beam);
    group.rotation.y = Math.max(0, cinematicTime - CUE.reveal)
      * .083 * smooth(CUE.reveal, CUE.end, cinematicTime);
    stageCamera(cinematicTime, aspect, narrow);
    camera.updateMatrixWorld();
    const light = smooth(1.1, 2.25, t) * (1 - smooth(12.55, 13.4, t));
    ornaments.update(t, beam, 10 * light);
    atmosphere.update(t, progress, aspect, narrow);
    ui.update(t);
    composer.render();
    dirty = false;
  }

  function frame(now) {
    const seconds = lastFrame === undefined ? 0 : (now - lastFrame) / 1000;
    lastFrame = now;
    if (!state.paused && !document.hidden && !lost) {
      const delta = Math.min(seconds, .26);
      time.value += delta;
      if (state.autoCamera) cinematicTime = time.value;
      adapt(seconds);
      dirty = true;
    }
    if (dirty && !lost) draw();
    requestAnimationFrame(frame);
  }

  addEventListener('resize', resize);
  document.addEventListener('visibilitychange', () => { lastFrame = undefined; });
  canvas.addEventListener('webglcontextlost', event => {
    event.preventDefault();
    lost = true;
    ui.feedback('WebGL 渲染已中断。正在等待显卡恢复。');
  });
  canvas.addEventListener('webglcontextrestored', () => location.reload());
  addEventListener('error', (event) => console.error(event.message));

  const selected = options.get('quality');
  const qualityValue = ['0', '1', '2'].includes(selected) ? Number(selected) : 2;
  if (selected !== null && ['0', '1', '2'].includes(selected)) {
    document.getElementById('quality').value = selected;
    automatic = false;
  }
  setQuality(qualityValue);
  if (options.has('t')) {
    const initial = Number(options.get('t'));
    if (Number.isFinite(initial)) seek(initial, true);
    ui.pause(true);
  }
  if (options.get('clean') === '1') document.getElementById('hud').hidden = true;
  renderer.setRenderTarget(composer.readBuffer);
  renderer.compile(scene, camera);
  renderer.setRenderTarget(null);
  draw();

  Object.defineProperty(window, 'iceblue', { value: Object.freeze({
    seek(value) {
      if (!Number.isFinite(value)) return;
      ui.pause(true);
      seek(value, true);
      draw();
    },
    status() {
      return { time: time.value, paused: state.paused, quality, fps,
        needles: tree.needleCount, ornaments: ornaments.count, width, height };
    },
  }) });
  requestAnimationFrame(frame);
}
