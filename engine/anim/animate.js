// Animation state of a layer at time t (ms). Pure: the state depends only on t (spec rule:
// "no accumulated state"), so any frame can be drawn alone, out of order.
//
// stateAt(layer, t, { dir, unit, position, brand }) ->
//   { dx, dy, scale, rotation, opacity, reveal, color }
//   dx, dy in px (physical, already mirrored for RTL), rotation in degrees, reveal =
//   null | { by: 'word'|'grapheme', p: 0..1, fade }, color = null | resolved CSS colour.
// position = the cell's place among the VISIBLE cells of a repeat group (stagger delay
// = position × stagger); 0 for everything else. count = number of visible cells and
// deadline = poster time (ms): see effectiveStagger.
//
// Several animations on one layer compose: offsets and rotation add, scale and opacity
// multiply, the later reveal / colour wins.
//
// Hold rules: an entrance holds its START state before `at` (hidden until it enters) and
// is identity after; an exit is identity before and holds its END state after; emphasis
// and continuous motion are identity outside their window, except kenBurns, which holds
// its end zoom. `repeat` = number of cycles, `dur` = ONE cycle ([UNCLEAR] in the spec).
import { ease } from './ease.js';
import { colorOf } from '../text/draw.js';

// Magnitudes (spec gives none; decided here, mirrored in the spec). Distances in u.
export const PRESET = {
  slideDistance: 12, // u
  scaleInFrom: 0.6,
  popInFrom: 0,
  scaleOutTo: 0.6,
  pulseScale: 0.08, // +8 % at the peak
  zoomPunchScale: 0.15,
  shakeAmplitude: 1.5, // u
  shakeCycles: 4,
  floatAmplitude: 1.5, // u
  kenBurnsTo: 1.12,
  drawInFillFrom: 0.6, // drawIn: the fill fades in over the last 40 %
  glitchStep: 60, // ms between glitch jumps
  glitchJitter: 1.2, // u, horizontal jump
  glitchSplit: 0.8, // u, colour copies offset
  glitchColors: ['#FF2A6D', '#05D9E8'],
};

const ENTRANCE = new Set(['fadeIn', 'slideIn', 'scaleIn', 'popIn', 'maskReveal', 'drawIn', 'typewriter', 'wordByWord', 'letterByLetter', 'counter', 'highlightSweep']);
const EXIT = new Set(['fadeOut', 'slideOut', 'scaleOut']);
const DEFAULT_EASE = { entrance: 'outCubic', exit: 'inCubic', text: 'linear', other: 'inOutSine' };
const TEXT_PRESETS = new Set(['typewriter', 'letterByLetter', 'wordByWord', 'counter']);
const TEXT = { typewriter: { by: 'grapheme', fade: false }, letterByLetter: { by: 'grapheme', fade: true }, wordByWord: { by: 'word', fade: true } };
// Valid in the schema, not drawn yet: shown in their final (visible) state, with a warning.
// scrollFeed has no definition yet ([UNCLEAR]).
export const NOT_IMPLEMENTED = new Set(['scrollFeed']);

const warned = new Set();
function warnOnce(key) {
  if (warned.has(key)) return;
  warned.add(key);
  globalThis.console?.warn?.(`qikit engine: animation "${key}" is not implemented yet; drawn in its final state`);
}

// mask = { from: [vx, vy], p } (part of the box shown, from that side); draw = 0..1 (drawIn);
// counter = 0..1 (count-up of the first number); glitch = { split } (colour copies, px);
// sweep = 0..1 (highlightSweep: part of the marked words' highlight drawn, reading order).
export const identity = () => ({ dx: 0, dy: 0, scale: 1, rotation: 0, opacity: 1, reveal: null, color: null, mask: null, draw: null, counter: null, glitch: null, sweep: null });
export const isIdentity = (s) => !s.dx && !s.dy && s.scale === 1 && !s.rotation && s.opacity === 1 && !s.reveal && !s.color
  && !s.mask && s.draw == null && s.counter == null && !s.glitch && s.sweep == null;

// Deterministic 0..1 from an integer (glitch jumps depend on t only, never Math.random).
function hash01(n) {
  let x = (n | 0) ^ 0x9e3779b9;
  x = Math.imul(x ^ (x >>> 16), 0x85ebca6b);
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35);
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
}

// counter: the first number of the text counts from 0 up to its value, in its own format
// (grouping separator, decimals, Arabic-Indic / Persian digits). p >= 1 -> the text as is.
const NUMBER = /[0-9٠-٩۰-۹]+(?:[.,][0-9٠-٩۰-۹]+)*/;
export function countUp(text, p) {
  if (p >= 1) return text;
  const m = NUMBER.exec(text);
  if (!m) return text;
  const tok = m[0];
  const zero = /[٠-٩]/.test(tok) ? 0x0660 : /[۰-۹]/.test(tok) ? 0x06f0 : 48;
  const ascii = tok.replace(/[٠-٩۰-۹]/g, (c) => String(c.charCodeAt(0) - zero));
  const seps = [...ascii.matchAll(/[.,]/g)];
  const last = seps[seps.length - 1];
  // The last separator is the decimal point unless 3 digits follow it (then it groups).
  const decIdx = last && ascii.length - last.index - 1 !== 3 ? last.index : -1;
  const decChar = decIdx >= 0 ? ascii[decIdx] : null;
  const intPart = (decIdx >= 0 ? ascii.slice(0, decIdx) : ascii);
  const groupChar = /[.,]/.exec(intPart)?.[0] || null;
  const decimals = decIdx >= 0 ? ascii.length - decIdx - 1 : 0;
  const target = Number(intPart.replace(/[.,]/g, '') + (decIdx >= 0 ? '.' + ascii.slice(decIdx + 1) : ''));
  const v = (target * Math.max(0, p)).toFixed(decimals);
  let [i, d] = v.split('.');
  if (groupChar) i = i.replace(/\B(?=(\d{3})+(?!\d))/g, groupChar);
  let out = i + (d != null ? decChar + d : '');
  if (zero !== 48) out = out.replace(/[0-9]/g, (c) => String.fromCharCode(zero + Number(c)));
  return text.slice(0, m.index) + out + text.slice(m.index + tok.length);
}

// Unit vector (physical) of a logical direction. start = left in LTR, right in RTL.
function vector(from, dir) {
  const startSign = dir === 'rtl' ? 1 : -1;
  switch (from) {
    case 'start': return [startSign, 0];
    case 'end': return [-startSign, 0];
    case 'top': return [0, -1];
    default: return [0, 1]; // bottom
  }
}

// Raw progress of a preset at t: null = outside its window and no hold applies.
function progress(a, t, delay) {
  const start = a.at + delay;
  const cycles = a.repeat || 1;
  const total = a.dur * cycles;
  if (t < start) return ENTRANCE.has(a.preset) ? 0 : null;
  if (t >= start + total || a.dur === 0) return EXIT.has(a.preset) || a.preset === 'kenBurns' ? 1 : null;
  return ((t - start) % a.dur) / a.dur;
}

function applyPreset(s, a, raw, opts) {
  const name = a.preset;
  const D = PRESET.slideDistance * opts.unit;
  const kind = ENTRANCE.has(name) ? 'entrance' : EXIT.has(name) ? 'exit' : 'other';
  const e = ease(a.ease || DEFAULT_EASE[TEXT_PRESETS.has(name) ? 'text' : kind], raw);
  const lerp = (from, to) => from + (to - from) * e;
  switch (name) {
    case 'fadeIn': s.opacity *= lerp(0, 1); break;
    case 'fadeOut': s.opacity *= lerp(1, 0); break;
    case 'slideIn': case 'slideOut': {
      const [vx, vy] = vector(a.from, opts.dir);
      const k = name === 'slideIn' ? 1 - e : e; // in: from offset to 0; out: from 0 toward `from`
      s.dx += vx * D * k;
      s.dy += vy * D * k;
      s.opacity *= name === 'slideIn' ? Math.min(1, raw * 2) : Math.min(1, (1 - raw) * 2);
      break;
    }
    case 'scaleIn': s.scale *= lerp(PRESET.scaleInFrom, 1); s.opacity *= Math.min(1, raw * 2); break;
    case 'popIn': s.scale *= lerp(PRESET.popInFrom, 1); s.opacity *= Math.min(1, raw * 3); break;
    case 'scaleOut': s.scale *= lerp(1, PRESET.scaleOutTo); s.opacity *= 1 - raw; break;
    case 'pulse': s.scale *= 1 + PRESET.pulseScale * Math.sin(Math.PI * e); break;
    case 'zoomPunch': s.scale *= 1 + PRESET.zoomPunchScale * (raw < 0.2 ? raw / 0.2 : 1 - ease('outCubic', (raw - 0.2) / 0.8)); break;
    case 'shake': s.dx += PRESET.shakeAmplitude * opts.unit * Math.sin(2 * Math.PI * PRESET.shakeCycles * raw) * (1 - raw); break;
    case 'float': s.dy -= PRESET.floatAmplitude * opts.unit * Math.sin(2 * Math.PI * e); break;
    case 'kenBurns': s.scale *= lerp(1, PRESET.kenBurnsTo); break;
    case 'maskReveal': if (e < 1) s.mask = { from: vector(a.from || 'start', opts.dir), p: Math.max(0, e) }; break;
    case 'drawIn': if (e < 1) s.draw = Math.max(0, e); break;
    case 'counter': if (e < 1) s.counter = Math.max(0, e); break;
    case 'highlightSweep': if (e < 1) s.sweep = Math.max(0, e); break;
    case 'glitch': {
      const step = Math.floor((raw * a.dur) / PRESET.glitchStep) + 1;
      if (hash01(step * 3) < 0.3) break; // some steps are clean: the jumps read as glitches
      s.dx += (hash01(step * 3 + 1) * 2 - 1) * PRESET.glitchJitter * opts.unit;
      s.glitch = { split: (0.4 + 0.6 * hash01(step * 3 + 2)) * PRESET.glitchSplit * opts.unit };
      break;
    }
    default:
      if (TEXT[name]) s.reveal = { ...TEXT[name], p: e };
  }
}

// Keyframes: values [[ms, v], ...] on the absolute timeline ([UNCLEAR]: spec does not say
// absolute or relative); before the first key = first value, after the last = last value.
function keyframeValue(k, t, brand) {
  const vals = [...k.values].sort((a, b) => a[0] - b[0]);
  const held = (v) => (typeof v === 'number' ? v : colorOf(v, brand)); // $color.x resolves at the ends too
  if (t <= vals[0][0]) return held(vals[0][1]);
  const last = vals[vals.length - 1];
  if (t >= last[0]) return held(last[1]);
  const i = vals.findIndex(([ms]) => ms > t);
  const [t0, v0] = vals[i - 1], [t1, v1] = vals[i];
  const e = ease(k.ease || 'linear', (t - t0) / (t1 - t0));
  if (typeof v0 === 'number' && typeof v1 === 'number') return v0 + (v1 - v0) * e;
  return mixColor(colorOf(v0, brand), colorOf(v1, brand), e);
}

function hex(c) {
  const m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(c || '');
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [n >> 16, (n >> 8) & 255, n & 255, m[2] ? parseInt(m[2], 16) / 255 : 1];
}
export function mixColor(a, b, e) {
  const A = hex(a), B = hex(b);
  if (!A || !B) return e < 0.5 ? a : b; // not #rrggbb: switch at the midpoint
  const m = A.map((v, i) => v + (B[i] - v) * e);
  return `rgba(${Math.round(m[0])},${Math.round(m[1])},${Math.round(m[2])},${+m[3].toFixed(3)})`;
}

// Stagger of a repeat group with `count` visible cells. Decided 2026-12-07: never later
// than `deadline` (the poster): when the cells would still be entering at the poster, the
// stagger shrinks so the last visible cell is fully in by then (the newest message is the
// point of a chat). Short lists keep the template's stagger.
export function effectiveStagger(a, count = 1, deadline = null) {
  const s = a.stagger || 0;
  if (!s || count < 2 || deadline == null) return s;
  const room = (deadline - a.at - a.dur * (a.repeat || 1)) / (count - 1);
  return Math.max(0, Math.min(s, room));
}

export function stateAt(layer, t, { dir = 'ltr', unit = 1, position = 0, count = 1, deadline = null, brand } = {}) {
  const s = identity();
  for (const a of layer.animations || []) {
    if (a.keyframes) {
      const k = a.keyframes;
      const v = keyframeValue(k, t, brand);
      switch (k.prop) {
        case 'x': s.dx += (dir === 'rtl' ? -1 : 1) * v * unit; break; // logical: + = toward end
        case 'y': s.dy += v * unit; break;
        case 'scale': s.scale *= v; break;
        case 'rotation': s.rotation += v; break;
        case 'opacity': s.opacity *= v; break;
        case 'color': s.color = v; break;
        default: warnOnce('keyframes.' + k.prop);
      }
      continue;
    }
    if (NOT_IMPLEMENTED.has(a.preset)) { warnOnce(a.preset); continue; }
    const raw = progress(a, t, position * effectiveStagger(a, count, deadline));
    if (raw != null) applyPreset(s, a, raw, { dir, unit });
  }
  return s;
}
