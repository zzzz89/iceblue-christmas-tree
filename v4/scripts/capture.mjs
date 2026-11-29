import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { mkdir } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { setTimeout as wait } from 'node:timers/promises';

const endpoint = process.env.CHROME_DEBUG || 'http://127.0.0.1:9227';
const out = process.env.QA_DIR || 'artifacts';
await mkdir(out, { recursive: true });
const tab = await fetch(endpoint + '/json/new?about:blank', { method: 'PUT' }).then(r => r.json());
const socket = new WebSocket(tab.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  socket.addEventListener('open', resolve, { once: true });
  socket.addEventListener('error', reject, { once: true });
});
let next = 0;
const pending = new Map();
const messages = [];
let network = [];
let recording;
socket.addEventListener('message', ({ data }) => {
  const message = JSON.parse(data);
  if (message.id && pending.has(message.id)) {
    const { resolve, reject } = pending.get(message.id);
    pending.delete(message.id);
    if (message.error) reject(new Error(message.error.message));
    else resolve(message.result);
  }
  if (message.method === 'Runtime.exceptionThrown') messages.push(message.params.exceptionDetails.exception?.description);
  if (message.method === 'Runtime.consoleAPICalled' && ['error','warning','warn'].includes(message.params.type)) {
    messages.push(message.params.args.map(item => item.value ?? item.description).join(' '));
  }
  if (message.method === 'Log.entryAdded' && ['error','warning'].includes(message.params.entry.level)) messages.push(message.params.entry.text);
  if (message.method === 'Network.requestWillBeSent') network.push(message.params.request.url);
  if (message.method === 'Page.screencastFrame') {
    const { data, metadata, sessionId } = message.params;
    void cdp('Page.screencastFrameAck', { sessionId }).catch(() => {});
    if (!recording || metadata.timestamp == null) return;
    if (!recording.length || metadata.timestamp - recording.at(-1).time >= .075) {
      recording.push({ time: metadata.timestamp, data });
    }
  }
});
const cdp = (method, params = {}) => new Promise((resolve, reject) => {
  const id = ++next;
  pending.set(id, { resolve, reject });
  socket.send(JSON.stringify({ id, method, params }));
});
const evalPage = async (expression, awaitPromise = false, userGesture = false) => {
  const result = await cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise, userGesture });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
  return result.result.value;
};
const viewport = (width, height) => cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
async function ready() {
  for (let i = 0; i < 60; i++) {
    const state = await evalPage('window.iceblue?.status() ?? (document.getElementById("feedback")?.textContent || null)');
    if (typeof state === 'string') throw new Error(state);
    if (state) return state;
    await wait(330);
  }
  throw new Error('Scene startup timed out');
}
async function screenshot(name, clip) {
  await evalPage('document.fonts.ready.then(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))', true);
  const frame = await cdp('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false, clip });
  await writeFile(resolve(out, name + '.png'), Buffer.from(frame.data, 'base64'));
  return frame.data;
}

async function recordPlayback() {
  await viewport(1280, 720);
  await evalPage(`iceblue.seek(0);
    document.getElementById('hud').hidden = true;
    document.getElementById('code').hidden = false;`);
  await evalPage('document.fonts.ready', true);
  recording = [];
  await cdp('Page.startScreencast', { format: 'jpeg', quality: 83, maxWidth: 960, maxHeight: 540, everyNthFrame: 3 });
  try {
    await evalPage(`new Promise(resolve => {
      document.getElementById('replay').click();
      function check() {
        if (iceblue.status().time < 27) requestAnimationFrame(check);
        else resolve(true);
      }
      requestAnimationFrame(check);
    })`, true);
  } finally {
    await cdp('Page.stopScreencast');
  }
  const frames = recording;
  recording = null;
  if (frames.length < 70) throw new Error('Insufficient live playback frames');
  const directory = resolve(out, 'live-frames');
  await mkdir(directory, { recursive: true });
  const metadata = [];
  for (const [i, frame] of frames.entries()) {
    const name = String(i).padStart(4, '0') + '.jpg';
    await writeFile(resolve(directory, name), Buffer.from(frame.data, 'base64'));
    metadata.push({ name, time: frame.time - frames[0].time });
  }
  await writeFile(resolve(directory, 'frames.json'), JSON.stringify(metadata));
  console.log('Continuous browser recording:', frames.length, 'frames in', metadata.at(-1).time.toFixed(2), 'seconds');
}

async function soakPlayback() {
  await viewport(1600, 900);
  await cdp('Runtime.enable');
  await cdp('Performance.enable');
  await evalPage(`const quality = document.getElementById('quality');
    quality.value = '2'; quality.dispatchEvent(new Event('change'));
    iceblue.seek(33.02); iceblue.seek(26); document.getElementById('hud').hidden = true;
    document.getElementById('code').hidden = false; document.getElementById('greeting').hidden = false;`);
  const reference = await screenshot('replay-reference');
  const inspect = async () => {
    await cdp('HeapProfiler.collectGarbage');
    const state = await evalPage('iceblue.status()');
    const { metrics } = await cdp('Performance.getMetrics');
    return { ...state, heap: metrics.find(metric => metric.name === 'JSHeapUsedSize')?.value };
  };
  const before = await inspect();
  await evalPage(`new Promise(resolve => {
    document.getElementById('replay').click();
    function check() {
      if (iceblue.status().time < 96) requestAnimationFrame(check);
      else { document.getElementById('pause').click(); resolve(true); }
    }
    requestAnimationFrame(check);
  })`, true);
  const after = await inspect();
  await evalPage(`document.getElementById('replay').click(); iceblue.seek(26)`);
  const frame = await screenshot('replay-after-soak');
  const replay = await evalPage(`(async (first, second) => {
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d', { willReadFrequently: true });
    async function pixels(source) {
      const image = new Image();
      image.src = 'data:image/png;base64,' + source;
      await image.decode();
      canvas.width = image.width;
      canvas.height = image.height;
      context.drawImage(image, 0, 0);
      return context.getImageData(0, 0, canvas.width, canvas.height).data;
    }
    const a = await pixels(first);
    const b = await pixels(second);
    let changed = 0;
    let maximum = 0;
    for (let i = 0; i < a.length; i += 4) {
      const error = Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2]));
      if (error > 0) changed++;
      maximum = Math.max(maximum, error);
    }
    return { pixels: a.length / 4, changed, maximum };
  })(${JSON.stringify(reference)}, ${JSON.stringify(frame)})`, true);
  await writeFile(resolve(out, 'soak.json'), JSON.stringify({ before, after, replay }, null, 2));
  console.log('Soak and deterministic replay:', { before, after, replay });
  if (before.buffers !== after.buffers || before.textures !== after.textures) throw new Error('GPU allocation count changed during playback');
  if (replay.maximum > 4 || replay.changed > replay.pixels * .001) throw new Error('Replay frame differs after continuous playback');
}
try {
  await Promise.all(['Page.enable','Runtime.enable','Log.enable','Network.enable'].map(name => cdp(name)));
  await viewport(1600, 900);
  const file = pathToFileURL(resolve('dist/index.html')).href;
  await cdp('Page.navigate', { url: (process.env.QA_URL || 'http://127.0.0.1:4173/') + '?t=2&quality=2&clean=1' });
  console.log(await ready());
  const gpu = await evalPage(`(() => {
    const gl = document.querySelector('canvas').getContext('webgl2');
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    return info && gl.getParameter(info.UNMASKED_RENDERER_WEBGL);
  })()`);
  console.log('Graphics adapter:', gpu);
  const motion = process.argv.includes('--motion');
  const sceneEnd = (await ready()).end ?? 20;
  const seconds = motion || process.argv.includes('--preview')
    ? [2.45, 3.65, 5.35, 8.7, 9.45, 12.25, 15.55, 16.55, 18.95, 21.25, 24.15, 26, 30.6, 33.02]
    : [2.75, 5.35, 8.7, 12.25, 15.55, 18.6, 23.35, 26];
  for (const second of seconds) {
    await evalPage('window.iceblue.seek(' + second + ')');
    await screenshot('frame-' + String(second).padStart(2, '0') + 's');
    console.log('Captured', second);
  }
  await evalPage(`window.iceblue.seek(8.7);
    document.getElementById('code').hidden = true;
    document.getElementById('greeting').hidden = true;`);
  await screenshot('detail', { x: 480, y: 94, width: 870, height: 710, scale: 1 });
  if (!process.argv.includes('--preview')) {
    const controls = await evalPage(`(() => {
      const get = id => document.getElementById(id);
      get('hud').hidden = false;
      get('code').hidden = false;
      get('code-toggle').click();
      if (!get('code').hidden) throw new Error('Code visibility');
      get('code-toggle').click();
      get('settings').click();
      if (get('preferences').hidden) throw new Error('Settings');
      get('en').value = 'Winter wishes';
      get('en').dispatchEvent(new Event('input'));
      if (get('greeting-en').textContent !== 'Winter wishes') throw new Error('Greeting edit');
      get('quality').value = '0';
      get('quality').dispatchEvent(new Event('change'));
      if (iceblue.status().quality !== 0) throw new Error('Quality selection');
      get('hide-controls').click();
      if (!get('hud').hidden) throw new Error('Hide controls');
      get('scene').dispatchEvent(new MouseEvent('dblclick'));
      if (get('hud').hidden) throw new Error('Restore controls');
      get('position').value = 12.65;
      get('position').dispatchEvent(new Event('input'));
      if (iceblue.status().time !== 12.65) throw new Error('Playhead');
      get('replay').click();
      if (iceblue.status().time !== 0 || iceblue.status().paused) throw new Error('Replay');
      get('pause').click();
      if (!iceblue.status().paused) throw new Error('Pause');
      return true;
    })()`);
    console.log('Interface assertions:', controls);
    await cdp('Page.bringToFront');
    const fullscreen = await evalPage(`new Promise(resolve => {
      document.addEventListener('fullscreenchange', () => resolve(Boolean(document.fullscreenElement)), { once: true });
      setTimeout(() => resolve(document.getElementById('feedback').textContent || false), 1300);
      document.getElementById('fullscreen').click();
    })`, true, true);
    console.log('Fullscreen:', fullscreen);
    if (fullscreen === true) await evalPage('document.exitFullscreen()', true);
    await cdp('Page.navigate', { url: (process.env.QA_URL || 'http://127.0.0.1:4173/') + '?t=' + sceneEnd });
    await wait(1300);
    await ready();
    await evalPage('document.getElementById("pause").click()');
    await wait(6500);
    console.log('Loop playback:', await evalPage(`(() => {
      const state = iceblue.status();
      if (state.time <= 23 || state.paused || state.fps <= 0) throw new Error('Loop playback');
      return { time: state.time, renderedFPS: state.fps, quality: state.quality };
    })()`));
    if (motion) {
      const lookup = process.env.QA_URL || 'http://127.0.0.1:4173/';
      await cdp('Page.navigate', { url: lookup });
      await wait(1000);
      await ready();
      const timing = await evalPage(`new Promise(resolve => {
        const spans = [[], [], [], [], [], [], []];
        const boundaries = [2.75, 7.3, 10.3, 15.25, 16.9, 23.6, Infinity];
        const longFrames = [];
        document.getElementById('replay').click();
        let previous;
        function sample(now) {
          const scene = iceblue.status();
          const t = scene.time;
          const index = boundaries.findIndex(end => t < end);
          if (previous !== undefined) {
            const delta = now - previous;
            spans[index].push(delta);
            if (delta > 33.4) longFrames.push({ time: t, delta });
          }
          previous = now;
          if (t < 31) return requestAnimationFrame(sample);
          const report = spans.map((values, i) => {
            const count = values.length;
            const total = values.reduce((sum, ms) => sum + ms, 0);
            values.sort((a, b) => a - b);
            return { phase: ['charge','draw','macro','climb','ignition','reveal','showcase'][i], frames: count,
              fps: Math.round(count * 1000 / total), p95ms: values[Math.floor((count - 1) * .95)],
              maxMs: values.at(-1), over33ms: values.filter(ms => ms > 33.4).length };
          });
          resolve({ quality: scene.quality, report, longFrames });
        }
        requestAnimationFrame(sample);
      })`, true);
      console.log('Full autoplay:', timing);
      await writeFile(resolve(out, 'motion.json'), JSON.stringify({ adapter: gpu, ...timing }, null, 2));
    }
    if (process.argv.includes('--live')) await recordPlayback();
    if (process.argv.includes('--soak')) await soakPlayback();
    network = [];
    await cdp('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
    await viewport(1600, 1000);
    await cdp('Page.navigate', { url: file + '?t=26&quality=1&clean=1' });
    await wait(1200);
    const offline = await ready();
    if (offline.time !== 26 || offline.width !== 1600 || network.some(url => /^https?:/.test(url))) throw new Error('Offline desktop verification failed');
    await screenshot('desktop-16x10');
    await viewport(1920, 800);
    await evalPage('iceblue.seek(26)');
    await screenshot('desktop-wide');
    console.log('Offline file verified:', offline);
  }
  const unique = [...new Set(messages.filter(Boolean))];
  console.log('Browser warnings/errors:', unique);
  if (unique.length) process.exitCode = 1;
} finally {
  socket.close();
  await fetch(endpoint + '/json/close/' + tab.id).catch(() => {});
}
