// Layout: turns a template's layer tree into pixel boxes for one format and direction.
// Pure. Spec: "מבנה הקובץ ומידות", "שכבות", "group", "כתב מימין לשמאל".
//
// Everything is computed in LOGICAL coordinates (x grows from the inline start), then
// mirrored once at the end for RTL. Mirroring is linear, so nested groups, anchors and
// row order all flip correctly without per-case code.
//
// Repeat groups (decided 2026-12-06): one cell per list item. In a stack each cell is as
// tall as its text needs at full size (hug content); if the cells overflow the group,
// the earliest items are dropped, like a chat scrolled to the bottom. In a row, cells
// share the width equally.

import { wrapLines, LINE_HEIGHT } from '../text/fit.js';

const ANCHOR = { start: 0, center: 0.5, end: 1 };
const FULL = { start: 0, top: 0, w: 1, h: 1 };

const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);

// Per-format override: merged by key; frame merges one level deeper (spec: overriding
// frame.top keeps the rest of the frame).
export function applyFormat(layer, formatId) {
  const o = layer.formats?.[formatId];
  if (!o) return layer;
  const out = { ...layer, ...o };
  if (isObj(o.frame)) out.frame = { ...(layer.frame || FULL), ...o.frame };
  return out;
}

export function isFilled(v) {
  if (v == null) return false;
  if (typeof v === 'string') return v.trim() !== '';
  if (Array.isArray(v)) return v.length > 0;
  return true;
}

// Localised constant text: lang, then en, then the first value (spec).
export function pickLang(v, lang) {
  if (!isObj(v)) return v;
  return v[lang] ?? v.en ?? Object.values(v)[0];
}

// {{name}} reads data, {{item.key}} reads the current repeat item. A field inserted into
// surrounding text is wrapped in FSI…PDI (bidi isolation, spec) so an English name or a
// number cannot pull the template's punctuation around. A content that is only the field
// needs no isolation.
const lookup = (name, ctx) => (name.startsWith('item.') ? ctx.item?.[name.slice(5)] : ctx.data?.[name]);
const FIELD = /\{\{\s*([\w.]+)\s*\}\}/g;
export const FSI = '⁨';
export const PDI = '⁩';
export function resolveText(content, ctx) {
  const s = String(pickLang(content, ctx.lang) ?? '');
  const alone = /^\s*\{\{\s*[\w.]+\s*\}\}\s*$/.test(s);
  return s.replace(FIELD, (_, n) => {
    const v = String(pickLang(lookup(n, ctx), ctx.lang) ?? '');
    return alone || v === '' ? v : FSI + v + PDI;
  });
}

// visibleIf: "name" -> shown only if filled; "!name" -> only if empty; "name=value" -> only
// if the field equals value (a choice key); "!name=value" -> only if it does not. item.key allowed.
function visible(layer, ctx) {
  if (layer.visible === false) return false;
  // The "made with" badge is opt-in (spec): drawn only when the user said yes.
  if (layer.role === 'badge' && !ctx.badge) return false;
  if (!layer.visibleIf) return true;
  const neg = layer.visibleIf.startsWith('!');
  const [name, want] = (neg ? layer.visibleIf.slice(1) : layer.visibleIf).split('=');
  const v = lookup(name, ctx);
  return (want === undefined ? isFilled(v) : String(v ?? '') === want) !== neg;
}

// Box of a layer inside its parent box, logical coords. anchor = which point of the
// layer's own box sits at (start, top): ["center","center"] centres it on that point.
function place(frame, anchor, parent) {
  const f = frame || FULL;
  const w = f.w * parent.w;
  const h = f.h * parent.h;
  const [ax, ay] = (anchor || ['start', 'start']).map((a) => ANCHOR[a]);
  return { x: parent.x + f.start * parent.w - ax * w, y: parent.y + f.top * parent.h - ay * h, w, h };
}

function layoutChildren(layers, parent, ctx) {
  const nodes = [];
  for (const raw of layers || []) {
    const layer = applyFormat(raw, ctx.format.id);
    if (!visible(layer, ctx)) continue;
    nodes.push(layoutLayer(layer, place(layer.frame, layer.anchor, parent), ctx));
  }
  return nodes;
}

// stack / row: nodes flow along the main axis in order, separated by gap.
// Each keeps its own size; its main-axis position is replaced by the flow.
function flow(nodes, parent, layout, gapPx) {
  const main = layout === 'stack' ? 'y' : 'x';
  const size = main === 'y' ? 'h' : 'w';
  let cursor = parent[main];
  for (const n of nodes) {
    shift(n, cursor - n.box[main], main);
    cursor += n.box[size] + gapPx;
  }
}
function shift(node, d, axis) {
  node.box[axis] += d;
  for (const c of node.children || []) shift(c, d, axis);
}

// Height a cell needs so every text layer in it fits at full size: for a text layer
// whose frame is fraction h_f of the cell, cell = textHeight / h_f. Width does not
// depend on height, so this is a single pass. Cells without text: null.
function hugHeight(layers, cellW, ctx) {
  let need = null;
  for (const raw of layers) {
    const layer = applyFormat(raw, ctx.format.id);
    if (layer.type !== 'text' || !visible(layer, ctx)) continue;
    const f = layer.frame || FULL;
    const measureAt = ctx.measure(layer);
    const widthU = (f.w * cellW) / ctx.unit;
    const n = Math.min(wrapLines(resolveText(layer.content, ctx), widthU, measureAt(layer.size)).lines.length, layer.maxLines ?? Infinity);
    const px = n * layer.size * (layer.lineHeight ?? LINE_HEIGHT) * ctx.unit;
    need = Math.max(need ?? 0, px / f.h);
  }
  return need;
}

function layoutRepeat(node, layer, box, ctx) {
  if (!ctx.measure && layer.layout !== 'row') throw new Error(`layout: group "${layer.id}" repeats in a stack: pass measure`);
  const items = ctx.data?.[layer.repeat] ?? [];
  const gap = (layer.gap || 0) * ctx.unit;
  const row = layer.layout === 'row';
  const n = items.length;
  const cells = items.map((item, index) => {
    const ictx = { ...ctx, item };
    const layers = layer.variants ? layer.variants.cases[item[layer.variants.by]] || [] : layer.children;
    const even = { w: row ? (box.w - gap * (n - 1)) / n : box.w, h: row ? box.h : (box.h - gap * (n - 1)) / n };
    const h = row ? even.h : hugHeight(layers, box.w, ictx) ?? even.h;
    const cellBox = { x: box.x, y: box.y, w: even.w, h };
    return { id: `${layer.id}[${index}]`, type: 'cell', index, item, layer, box: cellBox, children: layoutChildren(layers, cellBox, ictx) };
  });
  // Overflow (stack): drop the earliest items until the rest fit. Always keep the last.
  if (!row) {
    let total = cells.reduce((s, c) => s + c.box.h, 0) + gap * (cells.length - 1);
    while (cells.length > 1 && total > box.h + 1e-6) total -= cells.shift().box.h + gap;
  }
  node.children = cells;
  flow(cells, box, row ? 'row' : 'stack', gap);
}

// shape extent: a 0..1 number, or one field whose first number is a percent ("37%" -> 0.37).
// Empty or no number -> 0 (nothing drawn); clamped to 0..1.
export function extentOf(v, ctx) {
  if (typeof v === 'number') return Math.min(1, Math.max(0, v));
  const m = /-?\d+(?:[.,]\d+)?/.exec(resolveText(v, ctx).replace(/[٠-٩]/g, (d) => d.charCodeAt(0) - 0x660));
  return m ? Math.min(1, Math.max(0, Number(m[0].replace(',', '.')) / 100)) : 0;
}

function layoutLayer(layer, box, ctx) {
  const node = { id: layer.id, type: layer.type, layer, box };
  if (layer.type === 'text') node.text = resolveText(layer.content, ctx);
  if (layer.type === 'shape' && layer.extent != null) node.extent = extentOf(layer.extent, ctx);
  // turn: the angle a value puts the shape at (a gauge needle), same percent rule as extent.
  if (layer.type === 'shape' && layer.turn) {
    const { value, from, to } = layer.turn;
    node.turn = { from, angle: from + (to - from) * extentOf(value, ctx) };
  }
  if (layer.type !== 'group') return node;
  if (layer.repeat) return layoutRepeat(node, layer, box, ctx), node;
  node.children = layoutChildren(layer.children, box, ctx);
  const mode = layer.layout || 'none';
  if (mode !== 'none') flow(node.children, box, mode, (layer.gap || 0) * ctx.unit);
  return node;
}

function mirror(node, W) {
  node.box.x = W - node.box.x - node.box.w;
  for (const c of node.children || []) mirror(c, W);
}
function markFlip(node, rtl) {
  node.flip = rtl && node.layer.mirror === true && node.type !== 'cell';
  for (const c of node.children || []) markFlip(c, rtl);
}

// template: a validated qikit.template/1 object.
// options: format (id, default canvas.default), dir ('ltr'|'rtl'), lang, data (resolved
// field values; lists as arrays of items), measure(layer) -> measureAt for that text
// layer's font (needed for repeat in a stack; see canvasMeasurer in text/fit.js).
// Returns { format, width, height, unit, safe, nodes: [{ id, type, layer, box, flip, text?, children? }] }
// box is in canvas pixels; unit = px per u (1% of the short side); layer = the layer
// after its format override; text = resolved content of text layers; repeat groups
// have children of type 'cell' carrying { index, item }.
export function layoutTemplate(template, { format: formatId, dir = 'ltr', lang = 'en', data = {}, measure, badge = false } = {}) {
  const format = template.canvas.formats.find((f) => f.id === (formatId || template.canvas.default));
  if (!format) throw new Error(`layout: template "${template.id}" has no format "${formatId}"`);
  // carousel: w x h is ONE image; the canvas is a strip of `slides` of them. unit and
  // safe stay per image, so text is as big as in a single image.
  const slides = format.slides || 1;
  const W = format.w * slides;
  const H = format.h;
  const ctx = { format, data, lang, measure, badge, unit: Math.min(format.w, H) / 100 };
  const nodes = layoutChildren(template.layers, { x: 0, y: 0, w: W, h: H }, ctx);
  const rtl = dir === 'rtl';
  for (const n of nodes) {
    if (rtl) mirror(n, W);
    markFlip(n, rtl);
  }
  const [sx, sy] = format.safe || [0, 0];
  const sw = format.w;
  return { format: format.id, width: W, height: H, unit: ctx.unit, slides, slideWidth: sw, safe: { x: sx * sw, y: sy * H, w: sw - 2 * sx * sw, h: H - 2 * sy * H }, nodes };
}

// The images of a carousel strip in swipe order: [{ x, y, w, h }] in canvas pixels.
// rtl: the strip is mirrored, so image 1 is its rightmost part (decided 2026-12-09).
// A single-image format gives one rect, the whole canvas.
export function slideRects({ slides = 1, slideWidth, width, height }, dir = 'ltr') {
  const w = slideWidth ?? width;
  return Array.from({ length: slides }, (_, i) => ({ x: (dir === 'rtl' ? slides - 1 - i : i) * w, y: 0, w, h: height }));
}
