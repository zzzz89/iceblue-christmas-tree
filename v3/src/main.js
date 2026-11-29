import * as T from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { CUE, QUALITY, TAU, VISUAL, clamp, smooth, helixPosition } from './config.js';
import { buildTree } from './tree.js';
import { addSky, buildAtmosphere } from './effects.js';
import { buildOrnaments } from './ornaments.js';
import { makeInterface } from './interface.js';
import { makeCinematography } from './camera.js';
import { makeOptics } from './optics.js';
import { buildNight } from './night.js';

const canvas = document.getElementById('scene');
const state = { paused: false, yaw: 0, pitch: 0, zoom: 1, autoCamera: true };
const time = { value: 0 };
const pixels = { value: 1 };
const beam = new T.Vector3();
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

function start() {
  const options = new URLSearchParams(location.search);
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.06;
  renderer.outputColorSpace = T.SRGBColorSpace;
  scene.add(group, camera);

  const sky = addSky(scene, camera, time);
  const tree = buildTree(group, time);
  const ornaments = buildOrnaments(group, scene, renderer, tree.ornaments);
  const stageCamera = makeCinematography(camera, state, tree.ornaments, tree.jewels);
  const atmosphere = buildAtmosphere(scene, group, time, pixels, tree.jewels, tree.ornaments, camera);
  const night = buildNight(scene, pixels);
  const composer = new EffectComposer(renderer, new T.WebGLRenderTarget(1, 1, {
    type: T.HalfFloatType, depthTexture: VISUAL.depthOfField ? new T.DepthTexture(1, 1, T.UnsignedIntType) : null, samples: Math.min(4, renderer.capabilities.maxSamples),
  }));
  composer.addPass(new RenderPass(scene, camera));
  const resolution = new T.Vector2();
  const bloom = new UnrealBloomPass(resolution, .45, .49, .76);
  composer.addPass(bloom);
  const optics = makeOptics(camera);
  composer.addPass(optics.pass);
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
  let sampleHeight = 1;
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
    sampleHeight = height * pixelRatio;
    ui.resize();
    dirty = true;
  }

  function setQuality(level) {
    quality = clamp(level, 0, QUALITY.length - 1);
    tree.setDetail(QUALITY[quality].foliage);
    atmosphere.setQuality(quality);
    bloom.strength = QUALITY[quality].bloom * VISUAL.bloom;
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
    group.rotation.y = (Math.max(0, cinematicTime - CUE.reveal)
      * .045 * smooth(CUE.reveal, CUE.end, cinematicTime)) % TAU;
    const lens = stageCamera(cinematicTime, aspect, narrow, beam, t);
    camera.updateMatrixWorld();
    pixels.value = sampleHeight / (2 * Math.tan(camera.fov * Math.PI / 360));
    const light = smooth(CUE.start - .9, CUE.start + .26, t) * (1 - smooth(CUE.ignition - .15, CUE.ignition + .55, t));
    ornaments.update(t, beam, 8.5 * light);
    atmosphere.update(t, progress, aspect, narrow);
    night(t);
    optics.update(t, lens, composer.readBuffer, quality);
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
      if (state.autoCamera) {
        const lag = Math.max(0, time.value - cinematicTime - delta);
        cinematicTime = Math.min(time.value, cinematicTime + delta * (1 + Math.min(1.45, lag * .76)));
      }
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
        needles: tree.needleCount, ornaments: ornaments.count, width, height, end: CUE.end,
        buffers: renderer.info.memory.geometries, textures: renderer.info.memory.textures };
    },
  }) });
  requestAnimationFrame(frame);
}
