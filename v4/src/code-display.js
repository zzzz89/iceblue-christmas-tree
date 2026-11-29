import { CUE, clamp } from './config.js';

export const CODE_DISPLAY = {
  transition: .92,
  crossfade: .76,
  chapterDuration: 20,
  // Playback time in seconds and screen-space speed in pixels per second.
  phases: [
    { at: 0, opacity: .43, speed: 12 },
    { at: CUE.start, opacity: .33, speed: 27 },
    { at: CUE.macro, opacity: .23, speed: 11 },
    { at: CUE.climb, opacity: .30, speed: 24 },
    { at: CUE.ignition - .96, opacity: .195, speed: 9 },
    { at: CUE.reveal + .35, opacity: .285, speed: 12 },
  ],
  palette: {
    plain: '#8298B0',
    keyword: '#889EC8',
    function: '#8BB9CF',
    variable: '#91A9BD',
    string: '#9AB7A8',
    number: '#B6A78D',
    comment: '#506579',
    'line-number': '#52677B',
    highlight: '#A5C0DE13',
  },
  mask: { top: 13, bottom: 18, right: 26 },
};

const tokens = /(?<comment>\/\/.*$|\/\*.*?\*\/)|(?<string>"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')|(?<keyword>\b(?:const|let|return|export|function|new|for|if|else|discard|attribute|uniform|varying|float|void|vec[234]|mat[234]|continue|break|true|false)\b)|(?<number>(?<![\w$])(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?|\b[A-Z][A-Z_\d]+\b)|(?<function>[A-Za-z_$][\w$]*(?=\s*\())|(?<variable>[A-Za-z_$][\w$]*)/g;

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
    const type = Object.keys(token.groups).find(name => token.groups[name] !== undefined);
    const span = document.createElement('span');
    span.className = 'code-' + type;
    span.textContent = token[0];
    line.append(text.slice(last, token.index), span);
    last = token.index + token[0].length;
  }
  line.append(text.slice(last));
}

function makeTrack(name, source) {
  const element = document.createElement('div');
  element.className = 'code-track';
  element.hidden = true;
  const page = document.createElement('div');
  page.className = 'code-page';
  const lines = sourceLines(source, name);
  for (const [number, text] of lines) {
    const row = document.createElement('div');
    row.className = 'code-row';
    const lineNo = document.createElement('span');
    lineNo.className = 'line-no';
    lineNo.textContent = number;
    const line = document.createElement('span');
    formatCode(line, text);
    row.append(lineNo, line);
    page.append(row);
  }
  return { element, page, length: lines.length, copies: [], active: -1 };
}

function sample(time) {
  const { phases, transition } = CODE_DISPLAY;
  let opacity = phases[0].opacity;
  let distance = time * phases[0].speed;
  for (let i = 1; i < phases.length; i++) {
    const phase = phases[i];
    const previous = phases[i - 1];
    const elapsed = time - phase.at + transition / 2;
    if (elapsed <= 0) break;
    const u = clamp(elapsed / transition);
    const ramp = u * u * (3 - 2 * u);
    // Integrating the speed ramp keeps translation continuous when speed changes.
    const travelled = transition * u ** 3 * (1 - u / 2) + Math.max(0, elapsed - transition);
    opacity += ramp * (phase.opacity - previous.opacity);
    distance += travelled * (phase.speed - previous.speed);
  }
  return { opacity, distance };
}

export function makeCodeDisplay(code, topics) {
  const root = code.querySelector('#code-scroll');
  const opening = topics.filter(([, name], i) => i === 0 || name !== topics[i - 1][1]);
  const loop = ['needles', 'star', 'branch', 'ribbon'];
  const tracks = new Map();
  for (const [origin, name, source] of opening) {
    const track = makeTrack(name, source);
    track.origin = origin;
    track.distance = sample(origin).distance;
    tracks.set(name, track);
    root.append(track.element);
  }
  for (const [name, value] of Object.entries(CODE_DISPLAY.palette)) {
    code.style.setProperty('--code-' + name, value);
  }
  const { top, bottom, right } = CODE_DISPLAY.mask;
  code.style.setProperty('--code-top', top + '%');
  code.style.setProperty('--code-bottom', (100 - bottom) + '%');
  code.style.setProperty('--code-right', (100 - right) + '%');
  let rowHeight;
  let height;

  function cueAt(time) {
    if (time < CUE.end) {
      const [, name] = opening[opening.findLastIndex(([origin]) => origin <= time)];
      return tracks.get(name);
    }
    const chapter = Math.floor((time - CUE.end) / CODE_DISPLAY.chapterDuration);
    const origin = CUE.end + chapter * CODE_DISPLAY.chapterDuration;
    return { ...tracks.get(loop[chapter % loop.length]), origin, distance: sample(origin).distance };
  }

  function renderTrack(track, cue, distance, weight) {
    if (!track.copies.length) {
      const first = track.page.cloneNode(true);
      track.copies.push(first);
      track.element.append(first);
    }
    track.period ??= track.copies[0].getBoundingClientRect().height;
    const period = track.period;
    const copies = Math.ceil(height / period) + 1;
    while (track.copies.length < copies) {
      const copy = track.page.cloneNode(true);
      copy.children[track.active]?.classList.add('active');
      track.copies.push(copy);
      track.element.append(copy);
    }
    const offset = ((distance - cue.distance + rowHeight * .35) % period + period) % period;
    const line = (Math.floor(offset / rowHeight) + 7) % (track.length + 1);
    if (line !== track.active) {
      for (const copy of track.copies) {
        copy.children[track.active]?.classList.remove('active');
        copy.children[line]?.classList.add('active');
      }
      track.active = line;
    }
    track.element.style.opacity = weight.toFixed(3);
    track.element.style.transform = 'translateY(' + (-offset).toFixed(3) + 'px)';
  }

  return {
    resize() {
      rowHeight = undefined;
      for (const track of tracks.values()) track.period = undefined;
    },
    draw(time) {
      if (rowHeight === undefined) {
        rowHeight = parseFloat(getComputedStyle(code).lineHeight) || 18;
        height = code.clientHeight;
      }
      const current = cueAt(time);
      const previous = cueAt(Math.max(0, current.origin - .001));
      const u = clamp((time - current.origin) / CODE_DISPLAY.crossfade);
      const incoming = current.element === previous.element ? 1 : u * u * (3 - 2 * u);
      const { opacity, distance } = sample(time);
      code.style.opacity = opacity.toFixed(3);
      for (const track of tracks.values()) {
        const primary = track.element === current.element;
        const outgoing = incoming < 1 && track.element === previous.element;
        const hidden = !primary && !outgoing;
        if (track.element.hidden !== hidden) track.element.hidden = hidden;
        if (!hidden) renderTrack(track, primary ? current : previous, distance, primary ? incoming : 1 - incoming);
      }
    },
  };
}
