// Frame rendering: background, shapes, images, text, for one prepared scene.
// prepare() is async (fonts, images, svg paths, layout, text fit); renderFrame() is
// sync and draws a frame at time t, so it can be called 240 times for a reel.
// Animations: anim/animate.js gives each layer's state at t (transform, opacity, text reveal).
//
// Security (work plan): SVG assets never enter the DOM. Only the d attribute of their
// <path> elements is extracted, checked against the same character allowlist as the
// schema, and drawn with Path2D using the template's own fill and stroke.

import { layoutTemplate } from './layout/layout.js';
import { canvasMeasurer } from './text/fit.js';
import { loadFonts, roleFamilies, prepareText, drawText, colorOf } from './text/draw.js';
import { stateAt, identity, PRESET } from './anim/animate.js';

const D_ALLOWED = /^[MmLlHhVvCcSsQqTtAaZz0-9eE.,\s-]+$/;

// <svg viewBox="..."><path d="..."/>...</svg> -> { d: [..], vb: [x, y, w, h] } without a DOM.
export function extractSvgPaths(svgText) {
  const vbm = /viewBox\s*=\s*["']([^"']+)["']/i.exec(svgText);
  const vb = vbm ? vbm[1].trim().split(/[\s,]+/).map(Number) : null;
  const d = [...svgText.matchAll(/<path\b[^>]*?\sd\s*=\s*["']([^"']*)["']/gi)].map((m) => m[1]);
  if (!vb || vb.length !== 4 || vb.some((n) => !Number.isFinite(n)) || vb[2] <= 0 || vb[3] <= 0) throw new Error('svg asset: missing or bad viewBox');
  if (!d.length) throw new Error('svg asset: no <path d>');
  for (const p of d) if (!D_ALLOWED.test(p)) throw new Error('svg asset: path data has disallowed characters');
  return { d, vb };
}

const all = (nodes) => nodes.flatMap((n) => [n, ...all(n.children || [])]);
const assetKey = (ref) => (typeof ref === 'string' && ref.startsWith('assets.') ? ref.slice(7) : null);

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`image failed: ${url}`));
    img.src = url;
  });
}

// options: format, dir, lang, data (resolved fields), urlFor(asset, key) -> URL,
// ctx (a 2D context used for measuring), fonts (false to skip font loading),
// badge (true = draw the opt-in "made with" layer; default hidden).
// A photo from a field (the site's own image) that fails to load counts as no photo: that field is
// emptied and the layout done again, so the template's "no photo" layers (visibleIf "!field") show.
// A template asset that fails is still an error (the template is broken).
export async function prepare(template, options = {}) {
  const { format, dir = 'ltr', lang = 'en', data = {}, urlFor, ctx, fonts = true, badge = false } = options;
  if (fonts) await loadFonts(template, urlFor);
  const fmt = template.canvas.formats.find((f) => f.id === (format || template.canvas.default));
  const unitPx = Math.min(fmt.w, fmt.h) / 100;
  const measure = (layer) => canvasMeasurer(ctx, { family: roleFamilies(template.brand, layer.font), weight: layer.weight || 400, unitPx });
  const L = layoutTemplate(template, { format: fmt.id, dir, lang, data, measure, badge });
  const nodes = all(L.nodes);
  const opts = { unit: L.unit, brand: template.brand, dir };
  for (const n of nodes) if (n.type === 'text') prepareText(ctx, n, opts);

  // Resources: svg paths for path shapes with src, images for image layers.
  const paths = {};
  const images = {};
  const jobs = [];
  const failed = new Set(); // field photo URLs that did not load
  for (const n of nodes) {
    const key = assetKey(n.layer.src);
    if (n.type === 'shape' && n.layer.shape === 'path' && key && !paths[key]) {
      paths[key] = true;
      jobs.push(fetch(urlFor(template.assets[key], key)).then((r) => r.text()).then((t) => { paths[key] = extractSvgPaths(t); }));
    }
    if (n.type === 'image') {
      const url = key ? urlFor(template.assets[key], key) : n.layer.src && /^\{\{\s*(\w+)\s*\}\}$/.test(n.layer.src) ? data[n.layer.src.match(/\w+/)[0]] : null;
      if (url && !images[url]) {
        images[url] = true;
        jobs.push(loadImage(url).then((img) => { images[url] = img; }, (e) => {
          if (key) throw e;
          console.warn(`QIK-IT: ${e.message} - drawn as no photo`);
          failed.add(url);
        }));
      }
      n.imageUrl = url;
    }
  }
  await Promise.all(jobs);
  if (failed.size) {
    const kept = Object.fromEntries(Object.entries(data).map(([k, v]) => [k, failed.has(v) ? '' : v]));
    return prepare(template, { ...options, data: kept, fonts: false });
  }
  return { template, layout: L, opts, paths, images };
}

// ---- paint ----
export function paintOf(ctx, paint, box, brand) {
  if (!paint || typeof paint === 'string') return colorOf(paint, brand);
  const { x, y, w, h } = box;
  let g;
  if (paint.gradient === 'radial') {
    g = ctx.createRadialGradient(x + w / 2, y + h / 2, 0, x + w / 2, y + h / 2, Math.max(w, h) / 2);
  } else {
    // CSS convention: 0deg points up, 180deg = top to bottom. Gradient line spans the box.
    const a = ((paint.angle ?? 180) * Math.PI) / 180;
    const dx = Math.sin(a), dy = -Math.cos(a);
    const half = (Math.abs(w * dx) + Math.abs(h * dy)) / 2;
    const cx = x + w / 2, cy = y + h / 2;
    g = ctx.createLinearGradient(cx - dx * half, cy - dy * half, cx + dx * half, cy + dy * half);
  }
  for (const [o, c] of paint.stops) g.addColorStop(o, colorOf(c, brand));
  return g;
}

function shapePath(n, scene) {
  const { x, y, w, h } = n.box;
  const L = n.layer;
  const u = scene.opts.unit;
  const p = new Path2D();
  if (L.shape === 'rect') {
    if (L.radius) p.roundRect(x, y, w, h, Math.min(L.radius * u, w / 2, h / 2));
    else p.rect(x, y, w, h);
  } else if (L.shape === 'ellipse') {
    // With extent the stroke starts at the top (a progress ring); otherwise at 3 o'clock as before.
    const a0 = n.extent != null ? -Math.PI / 2 : 0;
    p.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, a0, a0 + Math.PI * 2);
  } else if (L.shape === 'line') {
    // [UNCLEAR] spec: a line runs from the box's top-start corner to its bottom-end corner.
    p.moveTo(x, y);
    p.lineTo(x + w, y + h);
  } else if (L.shape === 'path') {
    // d inline: 0..1 coordinates of the frame. src: the svg's viewBox maps to the frame.
    const src = assetKey(L.src) ? scene.paths[assetKey(L.src)] : { d: [L.d], vb: [0, 0, 1, 1] };
    const [vx, vy, vw, vh] = src.vb;
    const m = new DOMMatrix([w / vw, 0, 0, h / vh, x - (vx * w) / vw, y - (vy * h) / vh]);
    for (const d of src.d) p.addPath(new Path2D(d), m);
  }
  return p;
}

// Upper bound of a path's length (no DOM: SVG never enters it). Lines exact, curves by
// their control polygon, arcs as half circles over their chord - all >= the true length,
// so a dash of this length always ends fully drawn. sx, sy = path units -> px.
export function pathLengthBound(d, sx = 1, sy = 1) {
  const tok = d.match(/[a-zA-Z]|-?(?:\d*\.\d+|\d+\.?\d*)(?:[eE][-+]?\d+)?/g) || [];
  let i = 0, cmd = '', x = 0, y = 0, x0 = 0, y0 = 0, len = 0;
  const num = () => Number(tok[i++]);
  const seg = (nx, ny, k = 1) => { len += k * Math.hypot((nx - x) * sx, (ny - y) * sy); x = nx; y = ny; };
  const ARGS = { m: 2, l: 2, h: 1, v: 1, c: 6, s: 4, q: 4, t: 2, a: 7, z: 0 };
  while (i < tok.length) {
    if (/[a-zA-Z]/.test(tok[i])) cmd = tok[i++];
    const c = cmd.toLowerCase(), rel = cmd === c;
    if (c === 'z') { seg(x0, y0); continue; }
    const n = ARGS[c];
    if (n == null || i + n > tok.length) break;
    const v = Array.from({ length: n }, num);
    const bx = rel ? x : 0, by = rel ? y : 0; // relative points are from the segment's start
    const ax = (k) => bx + v[k], ay = (k) => by + v[k];
    if (c === 'm') { x = x0 = ax(0); y = y0 = ay(1); cmd = rel ? 'l' : 'L'; continue; }
    if (c === 'h') seg(ax(0), y);
    else if (c === 'v') seg(x, ay(0));
    else if (c === 'a') seg(ax(5), ay(6), Math.PI / 2);
    else { // l, t: one point; c, s, q: control points then the end point
      for (let k = 0; k < n; k += 2) seg(ax(k), ay(k + 1));
    }
  }
  return len;
}

function shapeLength(n, scene, exact = false) {
  const L = n.layer;
  const { w, h } = n.box;
  if (L.shape === 'rect') return 2 * (w + h);
  if (L.shape === 'ellipse' && exact) { // Ramanujan: exact for a circle, within 0.04 % otherwise
    const a = w / 2, b = h / 2;
    return Math.PI * (3 * (a + b) - Math.sqrt((3 * a + b) * (a + 3 * b)));
  }
  if (L.shape === 'ellipse') return Math.PI * (w + h) / 2 * 1.1; // Ramanujan is within a few %
  if (L.shape === 'line') return Math.hypot(w, h);
  const src = assetKey(L.src) ? scene.paths[assetKey(L.src)] : { d: [L.d], vb: [0, 0, 1, 1] };
  return src.d.reduce((s, d) => s + pathLengthBound(d, w / src.vb[2], h / src.vb[3]), 0);
}

function drawShape(ctx, n, scene, color = null, draw = null) {
  const L = n.layer;
  const { unit: u, brand } = { unit: scene.opts.unit, brand: scene.opts.brand };
  const path = shapePath(n, scene);
  if (L.shadow) {
    ctx.shadowColor = colorOf(L.shadow.color || '#00000080', brand);
    ctx.shadowOffsetX = (L.shadow.x || 0) * u;
    ctx.shadowOffsetY = (L.shadow.y || 0) * u;
    ctx.shadowBlur = (L.shadow.blur || 0) * u;
  }
  if (L.fill && L.shape !== 'line') {
    ctx.fillStyle = color || paintOf(ctx, L.fill, n.box, brand);
    if (draw != null) { // drawIn: the fill fades in at the end
      ctx.save();
      ctx.globalAlpha *= Math.max(0, (draw - PRESET.drawInFillFrom) / (1 - PRESET.drawInFillFrom));
      ctx.fill(path);
      ctx.restore();
    } else ctx.fill(path);
  }
  if (L.stroke) {
    ctx.shadowColor = 'transparent';
    ctx.strokeStyle = color && !L.fill ? color : colorOf(L.stroke.color, brand);
    ctx.lineWidth = L.stroke.width * u;
    ctx.lineJoin = 'round';
    if (n.extent != null) { // extent: only that part of the stroke (drawIn grows up to it)
      const len = shapeLength(n, scene, true);
      const on = (draw ?? 1) * n.extent * len;
      if (on <= 0) return;
      ctx.setLineDash([on, len + 1]);
    } else if (draw != null) {
      const len = shapeLength(n, scene) + 1;
      ctx.setLineDash([draw * len, len]);
    } else ctx.setLineDash((L.stroke.dash || []).map((d) => d * u));
    ctx.stroke(path);
  }
}

function drawImage(ctx, n, scene) {
  const img = scene.images[n.imageUrl];
  if (!img || img === true) return;
  const L = n.layer;
  const { x, y, w, h } = n.box;
  const u = scene.opts.unit;
  const clip = new Path2D();
  if (L.mask === 'ellipse') clip.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
  else if (L.radius) clip.roundRect(x, y, w, h, Math.min(L.radius * u, w / 2, h / 2));
  else clip.rect(x, y, w, h);
  ctx.clip(clip);
  // cover / contain with focus point (fraction of the image kept at the box centre).
  const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
  const s = (L.fit === 'contain' ? Math.min : Math.max)(w / iw, h / ih);
  const dw = iw * s, dh = ih * s;
  const [fx, fy] = L.focus || [0.5, 0.5];
  const dx = x + Math.min(0, Math.max(w - dw, w / 2 - fx * dw));
  const dy = y + Math.min(0, Math.max(h - dh, h / 2 - fy * dh));
  const f = L.filter || {};
  const css = [f.grayscale && 'grayscale(1)', f.blur && `blur(${f.blur * u}px)`].filter(Boolean).join(' ');
  if (css) ctx.filter = css; // [UNCLEAR] Safari: CanvasRenderingContext2D.filter support
  ctx.drawImage(img, L.fit === 'contain' ? x + (w - dw) / 2 : dx, L.fit === 'contain' ? y + (h - dh) / 2 : dy, dw, dh);
  ctx.filter = 'none';
  if (f.tint) { ctx.globalCompositeOperation = 'color'; ctx.fillStyle = colorOf(f.tint, scene.opts.brand); ctx.fillRect(x, y, w, h); ctx.globalCompositeOperation = 'source-over'; }
  if (f.darken) { ctx.fillStyle = `rgba(0,0,0,${f.darken})`; ctx.fillRect(x, y, w, h); }
}

// Opacity and rotation apply to the node and its children (a group moves as one).
// Mirroring (flip) applies only to the node's own shape or image: text is never mirrored.
const warned = new Set();
function warnOnce(key, msg) {
  if (warned.has(key)) return;
  warned.add(key);
  globalThis.console?.warn?.(msg);
}

function drawNode(ctx, n, scene, t, position = 0, count = 1) {
  const L = n.layer;
  const own = n.type !== 'cell'; // a repeat cell carries the group's layer: don't re-apply it
  const { x, y, w, h } = n.box;
  const cx = x + w / 2, cy = y + h / 2;
  // A repeat group animates per cell (stagger by visible position, capped so the last
  // visible cell is in by the poster), not as a whole.
  const a = n.type === 'group' && L.repeat ? identity()
    : stateAt(L, t, { ...scene.opts, position, count, deadline: scene.template.timeline?.poster ?? null });
  if (a.opacity <= 0) return;
  ctx.save();
  if (own && L.opacity != null) ctx.globalAlpha *= L.opacity;
  ctx.globalAlpha *= a.opacity;
  if (a.dx || a.dy) ctx.translate(a.dx, a.dy);
  // turn: drawIn swings the shape from `from` to its angle instead of drawing the stroke.
  let turn = 0;
  if (n.turn) {
    turn = n.turn.from + (n.turn.angle - n.turn.from) * (a.draw ?? 1);
    a.draw = null;
  }
  const rot = (own ? L.rotation || 0 : 0) + turn + a.rotation;
  if (rot || a.scale !== 1) {
    ctx.translate(cx, cy);
    if (rot) ctx.rotate(((n.flip ? -1 : 1) * rot * Math.PI) / 180);
    if (a.scale !== 1) ctx.scale(a.scale, a.scale);
    ctx.translate(-cx, -cy);
  }
  // drawIn needs a solid stroke; anything else is revealed like maskReveal (from start).
  if (a.draw != null && !(n.type === 'shape' && L.stroke && !L.stroke.dash)) {
    warnOnce('drawIn-fallback', `qikit engine: drawIn on "${L.id || n.type}" without a solid stroke: revealed with maskReveal`);
    a.mask = { from: [scene.opts.dir === 'rtl' ? 1 : -1, 0], p: a.draw };
    a.draw = null;
  }
  if (a.mask) { // maskReveal: only the part of the box on the `from` side, growing to all of it
    const [vx, vy] = a.mask.from, p = a.mask.p;
    const mw = vx ? w * p : w, mh = vy ? h * p : h;
    ctx.beginPath();
    ctx.rect(vx > 0 ? x + w - mw : x, vy > 0 ? y + h - mh : y, mw, mh);
    ctx.clip();
  }
  const own_ = (color, draw) => {
    ctx.save();
    if (n.flip && (n.type === 'shape' || n.type === 'image')) { ctx.translate(cx, cy); ctx.scale(-1, 1); ctx.translate(-cx, -cy); }
    if (n.type === 'shape') drawShape(ctx, n, scene, color, draw);
    else if (n.type === 'image') drawImage(ctx, n, scene);
    else if (n.type === 'text') drawText(ctx, n, scene.opts, color ? { ...a, color } : a);
    ctx.restore();
  };
  if (a.glitch) { // colour copies either side, then the layer itself on top
    PRESET.glitchColors.forEach((c, i) => {
      ctx.save();
      ctx.translate((i ? 1 : -1) * a.glitch.split, 0);
      ctx.globalAlpha *= n.type === 'image' ? 0.35 : 0.8;
      own_(c, a.draw);
      ctx.restore();
    });
  }
  own_(a.color, a.draw);
  const kids = n.children || [];
  kids.forEach((c, i) => (c.type === 'cell' ? drawNode(ctx, c, scene, t, i, kids.length) : drawNode(ctx, c, scene, t)));
  ctx.restore();
}

export function renderFrame(ctx, scene, t = 0) { // eslint-disable-line no-unused-vars
  const { layout: L, template } = scene;
  ctx.save();
  ctx.clearRect(0, 0, L.width, L.height);
  const bg = template.canvas.background?.fill;
  if (bg) { ctx.fillStyle = paintOf(ctx, bg, { x: 0, y: 0, w: L.width, h: L.height }, template.brand); ctx.fillRect(0, 0, L.width, L.height); }
  for (const n of L.nodes) drawNode(ctx, n, scene, t);
  ctx.restore();
}
