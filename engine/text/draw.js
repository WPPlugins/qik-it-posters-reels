// Text drawing on a 2D canvas. Spec: "כתב מימין לשמאל" (direction, isolation, fonts).
//
// Font per character by script: every font asset is registered as its own FontFace with
// a unicode-range built from its declared scripts. A font role (heading/body/mono) then
// becomes one CSS family list, and the browser picks, per character, the first family
// whose range covers it: exactly the spec rule, with Arabic shaping intact because each
// run is still drawn by one fillText. Common characters (digits, punctuation, spaces)
// are in every font's range, so the first font in the role wins them.
//
// Direction: each string gets its own base direction from its first strong character
// (mono layers stay LTR). Alignment start/end follows the TEMPLATE direction (spec:
// align is logical and flips in RTL). Inserted fields are isolated in layout.resolveText.

import { fitText, canvasMeasurer, LINE_HEIGHT } from './fit.js';
import { countUp } from '../anim/animate.js';
import { parseMarks, lineSpans } from './marks.js';
import { paintOf } from '../render.js';

const COMMON = 'U+0000-0040, U+005B-0060, U+007B-00BF, U+00D7, U+00F7, U+2000-206F, U+20AA, U+20AC, U+2190-21FF, U+25A0-25FF';
export const SCRIPT_RANGES = {
  latin: 'U+0041-005A, U+0061-007A, U+00C0-00D6, U+00D8-00F6, U+00F8-024F, U+1E00-1EFF',
  hebrew: 'U+0590-05FF, U+FB1D-FB4F',
  arabic: 'U+0600-06FF, U+0750-077F, U+08A0-08FF, U+FB50-FDFF, U+FE70-FEFF',
};

export const familyOf = (assetKey) => `qk-${assetKey}`;

// FontFace descriptors for every font asset: { family, unicodeRange, asset, key }.
export function fontFaceSpecs(template) {
  return Object.entries(template.assets || {})
    .filter(([, a]) => a.type === 'font')
    .map(([key, a]) => ({ key, asset: a, family: familyOf(key), unicodeRange: [COMMON, ...(a.scripts || []).map((s) => SCRIPT_RANGES[s])].join(', ') }));
}

// Registers and loads the template's fonts. urlFor(asset, key) -> URL of the font file.
export async function loadFonts(template, urlFor, fontSet = document.fonts) {
  const faces = fontFaceSpecs(template).map((s) => new FontFace(s.family, `url(${JSON.stringify(urlFor(s.asset, s.key))})`, { unicodeRange: s.unicodeRange }));
  await Promise.all(faces.map((f) => f.load()));
  for (const f of faces) fontSet.add(f);
  return faces;
}

// CSS family list for a font role, from brand.font: ["assets.a", "assets.b"] -> "qk-a", "qk-b", sans-serif
export function roleFamilies(brand, role) {
  const list = brand?.font?.[role] || [];
  return [...list.map((ref) => JSON.stringify(familyOf(ref.replace(/^assets\./, '')))), 'sans-serif'].join(', ');
}

const STRONG_RTL = /[֐-ࣿיִ-﷿ﹰ-﻿]/;
const STRONG_LTR = /[A-Za-zÀ-ɏḀ-ỿ]/;
// Base direction of a string: its first strong character; none -> fallback.
export function stringDir(text, fallback = 'ltr') {
  for (const ch of text) {
    if (STRONG_RTL.test(ch)) return 'rtl';
    if (STRONG_LTR.test(ch)) return 'ltr';
  }
  return fallback;
}

// Resolves $color.name against brand colors; anything else is used as written.
export const colorOf = (v, brand) => (typeof v === 'string' && v.startsWith('$color.') ? brand?.color?.[v.slice(7)] ?? v : v);

// Fit once (layout time) and cache on the node: { size, lines, truncated, dir }.
export function prepareText(ctx, node, { unit, brand, dir = 'ltr' }) {
  const L = node.layer;
  const family = roleFamilies(brand, L.font);
  const measureAt = canvasMeasurer(ctx, { family, weight: L.weight || 400, unitPx: unit });
  // highlight: *marks* are taken out before fitting; their spans are kept per line.
  const marked = L.highlight ? parseMarks(node.text ?? '') : null;
  const text = marked ? marked.plain : node.text ?? '';
  const r = fitText({
    text, size: L.size, minSize: L.minSize ?? L.size, width: node.box.w / unit, height: node.box.h / unit,
    lineHeight: L.lineHeight ?? LINE_HEIGHT, maxLines: L.maxLines, fit: L.fit || 'shrink', measureAt,
  });
  node.fit = { ...r, family, dir: L.font === 'mono' ? 'ltr' : stringDir(text, dir) };
  if (marked?.ranges.length) node.fit.marks = lineSpans(marked.plain, marked.ranges, r.lines);
  return node.fit;
}

// Highlight of the marked spans: background (highlight.fill) behind, then the span text
// again in highlight.color, clipped to the span. geo[i] = { start, ly } of line i (start =
// its start edge, x grows toward the end); limit[i] = px of line i shown so far (reveal);
// sweep (0..1, highlightSweep) = part of all marked width covered, in reading order.
function drawHighlights(ctx, f, L, opts, geo, px, limit, sweep, fg) {
  const H = L.highlight;
  const rtl = f.dir === 'rtl';
  const spans = [];
  f.marks.forEach((list, i) => list.forEach(([a, b]) => {
    const line = f.lines[i];
    const x0 = ctx.measureText(line.slice(0, a)).width, x1 = ctx.measureText(line.slice(0, b)).width;
    spans.push({ i, x0: Math.min(x0, limit[i]), x1: Math.min(x1, limit[i]) });
  }));
  let budget = sweep == null ? Infinity : sweep * spans.reduce((s, r) => s + Math.max(0, r.x1 - r.x0), 0);
  const pad = 0.12 * px;
  for (const r of spans) {
    const w = Math.max(0, Math.min(r.x1 - r.x0, budget));
    budget -= w;
    if (w <= 0) continue;
    const { start, ly } = geo[r.i];
    const left = rtl ? start - r.x0 - w : start + r.x0;
    const box = { x: left - pad, y: ly - 0.62 * px, w: w + 2 * pad, h: 1.24 * px };
    if (H.fill) { ctx.fillStyle = paintOf(ctx, H.fill, box, opts.brand); ctx.fillRect(box.x, box.y, box.w, box.h); }
    r.clip = { x: left, w };
  }
  ctx.fillStyle = fg;
  return (drawLine) => { // after the text: marked spans again in highlight.color
    if (!H.color) return;
    for (const r of spans) {
      if (!r.clip) continue;
      ctx.save();
      ctx.beginPath();
      ctx.rect(r.clip.x, geo[r.i].ly - px, r.clip.w, 2 * px);
      ctx.clip();
      ctx.fillStyle = colorOf(H.color, opts.brand);
      drawLine(r.i);
      ctx.restore();
    }
  };
}

// Draws a laid-out text node. Lines are stacked from the top of the box, the block is
// centred vertically in the box. [UNCLEAR] vertical alignment is not in the spec yet.
// Units a reveal counts: words (with their trailing space) or graphemes.
const graphemeSeg = typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;
const unitsOf = (line, by) => (by === 'word'
  ? line.match(/\S+\s*|\s+/g) || []
  : graphemeSeg ? [...graphemeSeg.segment(line)].map((s) => s.segment) : [...line]);

// Draws the already-fitted lines (never re-wraps). anim = state from anim/animate.js:
// reveal { by, p, fade } shows the first p of the units; colour overrides the layer colour.
// A partly revealed line keeps its final position: the revealed prefix is drawn from the
// line's start edge, the unit being revealed is the next prefix clipped to its own span
// (keeps Arabic joining). Assumes one direction per line; mixed-bidi lines = [UNCLEAR].
export function drawText(ctx, node, opts, anim = null) {
  const { unit, brand, dir = 'ltr' } = opts;
  const L = node.layer;
  const f = node.fit || prepareText(ctx, node, opts);
  const px = f.size * unit;
  const lh = px * (L.lineHeight ?? LINE_HEIGHT);
  const { x, y, w, h } = node.box;
  const align = L.align || 'start';
  const physical = align === 'center' ? 'center' : (align === 'start') === (dir === 'ltr') ? 'left' : 'right';
  const ax = physical === 'left' ? x : physical === 'right' ? x + w : x + w / 2;
  const top = y + (h - f.lines.length * lh) / 2;
  ctx.save();
  ctx.font = `${L.weight || 400} ${px}px ${f.family}`;
  ctx.direction = f.dir;
  ctx.textAlign = physical;
  ctx.textBaseline = 'middle';
  const fg = anim?.color || colorOf(L.color, brand);
  ctx.fillStyle = fg;
  const reveal = anim?.reveal && anim.reveal.p < 1 ? anim.reveal : null;
  // Line geometry for highlights: start edge (x grows toward the end) and middle y.
  const rtl0 = f.dir === 'rtl';
  const geo = f.marks ? f.lines.map((line, i) => {
    const width = ctx.measureText(line).width;
    const left = physical === 'left' ? ax : physical === 'right' ? ax - width : ax - width / 2;
    return { start: rtl0 ? left + width : left, ly: top + i * lh + lh / 2 };
  }) : null;
  if (!reveal) {
    // counter: only the line holding the first number changes; the fit stays the final one.
    const k = anim?.counter != null ? f.lines.findIndex((l) => countUp(l, 0) !== l) : -1;
    const lineAt = (i) => ctx.fillText(i === k ? countUp(f.lines[i], anim.counter) : f.lines[i], ax, top + i * lh + lh / 2);
    const recolor = geo && drawHighlights(ctx, f, L, opts, geo, px, f.lines.map(() => Infinity), anim?.sweep ?? null, fg);
    f.lines.forEach((_, i) => lineAt(i));
    if (recolor) recolor(lineAt);
    ctx.restore();
    return;
  }
  const lines = f.lines.map((l) => unitsOf(l, reveal.by));
  const total = lines.reduce((s, u) => s + u.length, 0);
  const shown = reveal.p * total;
  let done = Math.floor(shown);
  let recolor = null;
  if (geo) { // highlights only as far as each line is revealed (whole units)
    let left = done;
    const limit = lines.map((units) => { const n = Math.max(0, Math.min(left, units.length)); left -= units.length; return ctx.measureText(units.slice(0, n).join('')).width; });
    recolor = drawHighlights(ctx, f, L, opts, geo, px, limit, anim?.sweep ?? null, fg);
  }
  const doneAll = done;
  let frac = reveal.fade ? shown - done : 0; // only the one unit being revealed fades
  const rtl = f.dir === 'rtl';
  ctx.textAlign = 'start';
  lines.forEach((units, i) => {
    if (done <= 0 && frac === 0) return;
    const ly = top + i * lh + lh / 2;
    const width = ctx.measureText(f.lines[i]).width;
    const left = physical === 'left' ? ax : physical === 'right' ? ax - width : ax - width / 2;
    const start = rtl ? left + width : left;
    const n = Math.min(done, units.length);
    if (n > 0) ctx.fillText(units.slice(0, n).join(''), start, ly);
    if (n < units.length && frac > 0) {
      const w0 = n > 0 ? ctx.measureText(units.slice(0, n).join('')).width : 0;
      const w1 = ctx.measureText(units.slice(0, n + 1).join('')).width;
      ctx.save();
      ctx.beginPath();
      ctx.rect(rtl ? start - w1 - lh : start + w0, ly - lh, w1 - w0 + lh, 2 * lh); // lh pad: overhangs
      ctx.clip();
      ctx.globalAlpha *= frac;
      ctx.fillText(units.slice(0, n + 1).join(''), start, ly);
      ctx.restore();
      frac = 0;
    }
    done -= units.length;
  });
  if (recolor) { // revealed whole units again in highlight.color (start-aligned like above)
    ctx.textAlign = 'start';
    let left = doneAll;
    const parts = lines.map((units) => { const n = Math.max(0, Math.min(left, units.length)); left -= units.length; return units.slice(0, n).join(''); });
    recolor((i) => parts[i] && ctx.fillText(parts[i], geo[i].start, geo[i].ly));
  }
  ctx.restore();
}
