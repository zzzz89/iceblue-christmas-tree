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
  const seconds = motion ? [1, 2, 3.5, 5, 7.5, 9, 11.4, 13, 15.8, 18, 20]
    : process.argv.includes('--preview') ? [2, 5, 13, 20] : [2, 5, 9, 13, 20];
  for (const second of seconds) {
    await evalPage('window.iceblue.seek(' + second + ')');
    await screenshot('frame-' + String(second).padStart(2, '0') + 's');
    console.log('Captured', second);
  }
  await evalPage(`window.iceblue.seek(16.15);
    document.getElementById('code').hidden = true;
    document.getElementById('greeting').hidden = true;`);
  await cdp('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 920, y: 490, deltaX: 0, deltaY: -445 });
  await screenshot('detail', { x: 550, y: 210, width: 830, height: 690, scale: 1 });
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
    await cdp('Page.navigate', { url: (process.env.QA_URL || 'http://127.0.0.1:4173/') + '?t=20' });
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
        const spans = [[], [], [], [], []];
        const longFrames = [];
        document.getElementById('replay').click();
        let previous;
        function sample(now) {
          const scene = iceblue.status();
          const t = scene.time;
          const index = t < 2 ? 0 : t < 10 ? 1 : t < 15 ? 2 : t < 20 ? 3 : 4;
          if (previous !== undefined) {
            const delta = now - previous;
            spans[index].push(delta);
            if (delta > 33.4) longFrames.push({ time: t, delta });
          }
          previous = now;
          if (t < 24) return requestAnimationFrame(sample);
          const report = spans.map((values, i) => {
            const count = values.length;
            const total = values.reduce((sum, ms) => sum + ms, 0);
            values.sort((a, b) => a - b);
            return { phase: ['charge','draw','ignition','pullback','showcase'][i], frames: count,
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
    network = [];
    await cdp('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
    await viewport(440, 860);
    await cdp('Page.navigate', { url: file + '?t=20&quality=1&clean=1' });
    await wait(1200);
    const offline = await ready();
    if (offline.time !== 20 || offline.width !== 440 || network.some(url => /^https?:/.test(url))) throw new Error('Offline or responsive verification failed');
    await screenshot('portrait');
    console.log('Offline file verified:', offline);
  }
  const unique = [...new Set(messages.filter(Boolean))];
  console.log('Browser warnings/errors:', unique);
  if (unique.length) process.exitCode = 1;
} finally {
  socket.close();
  await fetch(endpoint + '/json/close/' + tab.id).catch(() => {});
}
