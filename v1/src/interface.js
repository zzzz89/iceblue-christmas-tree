import * as T from 'three';
import { CUE, clamp, smooth } from './config.js';
import configSource from './config.js?source';
import treeSource from './tree.js?source';
import effectsSource from './effects.js?source';
import mainSource from './main.js?source';

const byId = (id) => document.getElementById(id);
const topics = [
  [0, 'helix', configSource, '能量汇聚'],
  [2, 'helix', configSource, '光束上升'],
  [3.65, 'branch', treeSource, '树枝生长'],
  [5.45, 'needles', treeSource, '松针成形'],
  [7.5, 'ribbon', effectsSource, '灯带一路点亮'],
  [9.65, 'camera', mainSource, '镜头升起'],
  [11.95, 'star', effectsSource, '树顶点亮'],
  [15, 'camera', mainSource, '全景展开'],
];
const loop = [
  ['camera', mainSource], ['star', effectsSource], ['needles', treeSource], ['ribbon', effectsSource],
];
const tokens = /(\/\/.*$)|("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')|\b(const|let|return|export|function|new|for|if|discard|attribute|uniform|varying|float|void)\b|(\b\d+(?:\.\d*)?|\.\d+)(?:e-?\d+)?|\b([a-zA-Z_$][\w$]*)(?=\()/g;

function sourceLines(source, name) {
  const rows = source.replace(/^\uFEFF/, '').split(/\r?\n/);
  const start = rows.findIndex(line => line === '// @code ' + name) + 1;
  const end = rows.indexOf('// @endcode', start);
  return rows.slice(start, end).map((line, i) => [start + i + 1, line]);
}

function formatCode(line, text) {
  let last = 0;
  for (const token of text.matchAll(tokens)) {
    line.append(text.slice(last, token.index));
    const span = document.createElement('span');
    const types = ['note', 'string', 'key', 'num', 'call'];
    span.className = 'code-' + types[token.slice(1).findIndex(Boolean)];
    span.textContent = token[0];
    line.append(span);
    last = token.index + token[0].length;
  }
  line.append(text.slice(last));
}

export function makeInterface(state, actions) {
  const canvas = byId('scene');
  const controls = byId('hud');
  const timeline = byId('position');
  const greeting = byId('greeting');
  const code = byId('code');
  const codeScroll = byId('code-scroll');
  const preferences = byId('preferences');
  const settings = byId('settings');
  const audio = new Audio();
  audio.loop = true;
  let soundURL;
  let feedbackTimeout;
  let section;
  let pageHeight;
  let codeRows;
  let active = -1;
  let lastSecond = -1;
  let lastPhase;
  let drag;

  function feedback(message) {
    byId('feedback').textContent = message;
    clearTimeout(feedbackTimeout);
    feedbackTimeout = setTimeout(() => { byId('feedback').textContent = ''; }, 3700);
  }

  function pause(value = !state.paused) {
    state.paused = value;
    byId('pause').textContent = value ? '▶' : 'Ⅱ';
    byId('pause').setAttribute('aria-label', value ? '继续' : '暂停');
    actions.invalidate();
  }

  function fullscreen() {
    const request = document.fullscreenElement ? document.exitFullscreen?.() : document.documentElement.requestFullscreen?.();
    if (!request) feedback('当前浏览器无法切换全屏');
    request?.catch(() => feedback('浏览器未允许切换全屏'));
  }

  function toggleCode() {
    code.hidden = !code.hidden;
    byId('code-toggle').setAttribute('aria-pressed', String(!code.hidden));
  }

  function setSettings(open) {
    preferences.hidden = !open;
    settings.setAttribute('aria-expanded', String(open));
  }

  function toggleControls() {
    controls.hidden = !controls.hidden;
    if (controls.hidden) {
      setSettings(false);
      feedback('按 H 或双击画面恢复控件');
    }
  }

  byId('replay').onclick = () => {
    Object.assign(state, { yaw: 0, pitch: 0, zoom: 1, autoCamera: true });
    byId('auto-camera').checked = true;
    actions.seek(0, true);
    pause(false);
  };
  byId('pause').onclick = () => pause();
  byId('fullscreen').onclick = fullscreen;
  byId('code-toggle').onclick = toggleCode;
  settings.onclick = () => setSettings(preferences.hidden);
  byId('hide-controls').onclick = toggleControls;
  byId('quality').onchange = ({ target }) => actions.quality(target.value);
  byId('auto-camera').onchange = ({ target }) => {
    state.autoCamera = target.checked;
    actions.invalidate();
  };
  for (const lang of ['en', 'cn']) {
    byId(lang).oninput = ({ target }) => { byId('greeting-' + lang).textContent = target.value; };
  }
  timeline.oninput = () => actions.seek(Number(timeline.value), true);
  byId('music').onchange = async ({ target }) => {
    if (!target.files.length) return;
    audio.pause();
    if (soundURL) URL.revokeObjectURL(soundURL);
    soundURL = URL.createObjectURL(target.files[0]);
    audio.src = soundURL;
    byId('music-toggle').hidden = false;
    try { await audio.play(); } catch { feedback('无法播放这段音频'); }
  };
  byId('music-toggle').onclick = async () => {
    if (!audio.paused) audio.pause();
    else {
      try { await audio.play(); } catch { feedback('无法播放这段音频'); }
    }
  };
  const syncSound = () => { byId('music-toggle').textContent = audio.paused ? '播放音乐' : '暂停音乐'; };
  audio.onpause = audio.onplay = syncSound;

  window.addEventListener('keydown', (event) => {
    if (event.repeat || event.target.closest?.('input,select,button,textarea')) return;
    const key = event.key.toLowerCase();
    if (key === ' ') { event.preventDefault(); pause(); }
    if (key === 'r') byId('replay').click();
    if (key === 'f') fullscreen();
    if (key === 'c') toggleCode();
    if (key === 'h') toggleControls();
    if (key === 'escape') setSettings(false);
  });
  canvas.addEventListener('pointerdown', (e) => {
    if (drag || e.button !== 0) return;
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (drag?.id !== e.pointerId) return;
    state.yaw += (drag.x - e.clientX) * .005;
    state.pitch = clamp(state.pitch + (e.clientY - drag.y) * .006, -.95, 2.8);
    drag.x = e.clientX;
    drag.y = e.clientY;
    actions.invalidate();
  });
  for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    canvas.addEventListener(event, (e) => { if (drag?.id === e.pointerId) drag = undefined; });
  }
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    state.zoom = clamp(state.zoom * Math.exp(e.deltaY * (e.deltaMode === 1 ? .026 : .0011)), .53, 1.72);
    actions.invalidate();
  }, { passive: false });
  canvas.addEventListener('dblclick', () => { if (controls.hidden) toggleControls(); });

  function codePage(name, source) {
    if (section === name) return;
    section = name;
    active = -1;
    const page = document.createElement('div');
    page.className = 'code-page';
    codeRows = sourceLines(source, name).map(([number, text]) => {
      const row = document.createElement('div');
      row.className = 'code-row';
      const lineNo = document.createElement('span');
      lineNo.className = 'line-no';
      lineNo.textContent = number;
      const line = document.createElement('span');
      formatCode(line, text);
      row.append(lineNo, line);
      page.append(row);
      return row;
    });
    const overflow = page.cloneNode(true);
    const gap = document.createElement('div');
    gap.style.height = '1.68em';
    codeScroll.replaceChildren(page, gap, overflow);
    pageHeight = page.getBoundingClientRect().height + gap.getBoundingClientRect().height;
  }

  return {
    pause, feedback,
    resize() { section = undefined; },
    update(t) {
      const stage = topics.findLastIndex(([start]) => start <= t);
      const [start, name, source, phase] = topics[stage];
      const ongoing = Math.max(0, t - CUE.end);
      const chapter = Math.floor(ongoing / 8.7) % loop.length;
      const [topic, content] = t >= CUE.end ? loop[chapter] : [name, source];
      if (!code.hidden) {
        codePage(topic, content);
        const age = t >= CUE.end ? ongoing % 8.7 : t - start;
        const line = (Math.floor(age * 3.25) + 4) % codeRows.length;
        if (active !== line) {
          codeRows[active]?.classList.remove('active');
          codeRows[line]?.classList.add('active');
          active = line;
        }
        const offset = (age * 16 + 8) % Math.max(1, pageHeight);
        codeScroll.style.transform = 'translateY(' + (-offset).toFixed(1) + 'px)';
      }
      const show = smooth(15.45, 19.2, t);
      greeting.style.opacity = show.toFixed(3);
      greeting.style.transform = 'translateY(' + ((1 - show) * 12).toFixed(1) + 'px)';
      const second = Math.floor(Math.min(t, CUE.end));
      if (second !== lastSecond) {
        lastSecond = second;
        byId('timestamp').textContent = '00:' + String(second).padStart(2, '0');
      }
      const label = t >= CUE.end ? '循环展示' : phase;
      if (label !== lastPhase) {
        lastPhase = label;
        byId('phase').textContent = label;
      }
      timeline.value = Math.min(t, CUE.end);
    },
  };
}
