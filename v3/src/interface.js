import { CUE, clamp, smooth } from './config.js';
import configSource from './config.js?source';
import treeSource from './tree.js?source';
import effectsSource from './effects.js?source';
import cameraSource from './camera.js?source';

const byId = (id) => document.getElementById(id);
const topics = [
  [0, 'stars', effectsSource, '静谧星夜'],
  [1.25, 'helix', configSource, '能量苏醒'],
  [CUE.start, 'helix', configSource, '光束上升'],
  [CUE.start + 1.15, 'branch', treeSource, '树枝生长'],
  [CUE.macro, 'needles', treeSource, '微距观察'],
  [CUE.climb, 'ribbon', effectsSource, '螺旋上升'],
  [CUE.ignition - .74, 'star', effectsSource, '树顶点亮'],
  [CUE.reveal, 'camera', cameraSource, '全景展开'],
];
const loop = [
  'needles', 'star', 'branch', 'ribbon',
];
const tokens = /(\/\/.*$)|("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')|\b(const|let|return|export|function|new|for|if|discard|attribute|uniform|varying|float|void)\b|(\b\d+(?:\.\d*)?|\.\d+)(?:e-?\d+)?|\b([a-zA-Z_$][\w$]*)(?=\()/g;

function sourceLines(source, name) {
  const rows = source.replace(/^\uFEFF/, '').split(/\r?\n/);
  const marker = rows.findIndex(line => line.trim() === '// @code ' + name);
  const start = marker + 1;
  const end = rows.findIndex((line, i) => i >= start && line.trim() === '// @endcode');
  if (marker < 0 || end < 0) throw new Error('Missing code selection: ' + name);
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

function codeCue(t) {
  if (t < CUE.end) {
    const index = topics.findLastIndex(([start]) => start <= t);
    const [start, name] = topics[index];
    return { origin: index === 1 ? 0 : start, name };
  }
  const chapterLength = 17.2;
  const chapter = Math.floor((t - CUE.end) / chapterLength);
  const name = loop[chapter % loop.length];
  return { origin: CUE.end + chapter * chapterLength, name };
}
export function makeInterface(state, actions) {
  const canvas = byId('scene');
  const controls = byId('hud');
  const timeline = byId('position');
  timeline.max = CUE.end;
  const greeting = byId('greeting');
  const code = byId('code');
  const codeScroll = byId('code-scroll');
  const phaseOutput = byId('phase');
  const timestamp = byId('timestamp');
  const preferences = byId('preferences');
  const settings = byId('settings');
  const audio = new Audio();
  audio.loop = true;
  let soundURL;
  let feedbackTimeout;
  const tracks = new Map();
  let rowHeight;
  let lastGreeting;
  let lastPlayhead;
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
    actions.invalidate();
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

  function makePage(name, source) {
    const element = document.createElement('div');
    element.className = 'code-track';
    const page = document.createElement('div');
    page.className = 'code-page';
    const rows = sourceLines(source, name).map(([number, text]) => {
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
    const gap = document.createElement('div');
    gap.style.height = '1.68em';
    element.append(page, gap, page.cloneNode(true));
    element.hidden = true;
    codeScroll.append(element);
    return { element, rows, active: -1 };
  }

  for (const [, name, source] of topics) {
    if (!tracks.has(name)) tracks.set(name, makePage(name, source));
  }

  function drawCode(t) {
    const current = codeCue(t);
    const previous = codeCue(Math.max(0, current.origin - .001));
    const incoming = current.name === previous.name ? 1 : smooth(0, .44, t - current.origin);
    rowHeight ??= parseFloat(getComputedStyle(code).lineHeight) || 18;
    for (const [name, track] of tracks) {
      const cue = name === current.name ? current : name === previous.name && incoming < 1 ? previous : null;
      const hidden = cue === null;
      if (track.element.hidden !== hidden) track.element.hidden = hidden;
      if (!cue) continue;
      const speed = cue.origin > CUE.reveal ? .34 : cue.origin === CUE.reveal ? .56 : .78;
      const scroll = ((t - cue.origin) * speed + .37) % (track.rows.length + 1);
      const line = (Math.floor(scroll) + 7) % track.rows.length;
      if (line !== track.active) {
        track.rows[track.active]?.classList.remove('active');
        track.rows[line]?.classList.add('active');
        track.active = line;
      }
      track.element.style.opacity = (cue === current ? incoming : 1 - incoming).toFixed(3);
      track.element.style.transform = 'translateY(' + (-scroll * rowHeight).toFixed(1) + 'px)';
    }
  }

  return {
    pause, feedback,
    resize() { rowHeight = undefined; },
    update(t) {
      const stage = topics.findLastIndex(([start]) => start <= t);
      if (!code.hidden) drawCode(t);
      const show = smooth(CUE.greeting, CUE.end - .13, t);
      if (show !== lastGreeting) {
        lastGreeting = show;
        greeting.style.opacity = show.toFixed(3);
        greeting.style.transform = 'translateY(' + ((1 - show) * 12).toFixed(1) + 'px)';
      }
      const second = Math.floor(Math.min(t, CUE.end));
      if (second !== lastSecond) {
        lastSecond = second;
        timestamp.textContent = '00:' + String(second).padStart(2, '0');
      }
      const label = t >= CUE.end ? '循环展示' : topics[stage][3];
      if (label !== lastPhase) {
        lastPhase = label;
        phaseOutput.textContent = label;
      }
      const playhead = Math.min(t, CUE.end);
      if (playhead !== lastPlayhead) {
        timeline.value = playhead;
        lastPlayhead = playhead;
      }
    },
  };
}
