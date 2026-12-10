// Text fitting: line wrapping, shrink (binary search on font size), clip, ellipsis.
// Pure and environment-free: the caller injects measurement, so this runs in Node tests
// and in the browser (see canvasMeasurer). Spec: "fit" in the template-format spec;
// algorithm decided 2026-12-06 (binary search, 0.5u steps, once at layout time).
//
// Units: everything is in template units (u). measureAt(size) returns a function
// (str) => width in u for text at that font size.

export const STEP = 0.5;
export const ELLIPSIS = '…';
export const LINE_HEIGHT = 1.25; // default line height, multiplier of size

const segmenter = typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;
const graphemes = (s) => (segmenter ? Array.from(segmenter.segment(s), (g) => g.segment) : Array.from(s));

// Greedy wrap. Measures whole candidate lines (not word sums) so shaping and kerning
// (Arabic joining, Hebrew marks) are measured as drawn. Explicit \n always breaks.
// A word wider than the box is broken by grapheme. overflow = some single grapheme
// is wider than the box (nothing can make that line fit).
export function wrapLines(text, width, measure) {
  const lines = [];
  let overflow = false;
  for (const para of String(text).split('\n')) {
    const words = para.split(/[ \t]+/).filter(Boolean);
    if (!words.length) { lines.push(''); continue; }
    let line = '';
    for (const word of words) {
      const candidate = line ? line + ' ' + word : word;
      if (measure(candidate) <= width) { line = candidate; continue; }
      if (line) lines.push(line);
      line = '';
      if (measure(word) <= width) { line = word; continue; }
      // Break an over-long word by grapheme.
      for (const g of graphemes(word)) {
        if (line && measure(line + g) > width) { lines.push(line); line = ''; }
        if (!line && measure(g) > width) overflow = true;
        line += g;
      }
    }
    lines.push(line);
  }
  return { lines, overflow };
}

// How many lines fit: maxLines and the box height, never fewer than 1.
function allowedLines(size, { height, lineHeight, maxLines }) {
  const byHeight = height == null ? Infinity : Math.floor(height / (size * lineHeight) + 1e-9);
  return Math.max(1, Math.min(maxLines ?? Infinity, byHeight));
}

// Cut to n lines; with ellipsis, the last kept line is trimmed grapheme by grapheme
// until "line…" fits the width.
function truncate(text, lines, n, width, measure, ellipsis) {
  if (lines.length <= n) return { lines, truncated: false };
  const kept = lines.slice(0, n);
  if (ellipsis) {
    let g = graphemes(kept[n - 1]);
    const fits = () => measure(g.join('').trimEnd() + ELLIPSIS) <= width;
    while (g.length && !fits()) g.pop();
    kept[n - 1] = g.join('').trimEnd() + ELLIPSIS;
  }
  return { lines: kept, truncated: true };
}

// Returns { size, lines, truncated }.
//   text, size, width: required. minSize defaults to size (no shrink possible).
//   height: box height in u (optional). lineHeight: multiplier of size (default 1.25).
//   fit: 'shrink' | 'clip' | 'ellipsis' (default 'shrink').
export function fitText({ text, size, minSize = size, width, height, lineHeight = LINE_HEIGHT, maxLines, fit = 'shrink', measureAt }) {
  const box = { height, lineHeight, maxLines };
  const attempt = (s) => {
    const measure = measureAt(s);
    const { lines, overflow } = wrapLines(text, width, measure);
    return { s, measure, lines, ok: !overflow && lines.length <= allowedLines(s, box) };
  };
  const finish = (a, ellipsis) => ({ size: a.s, ...truncate(text, a.lines, allowedLines(a.s, box), width, a.measure, ellipsis) });

  const full = attempt(size);
  if (full.ok || fit !== 'shrink') return finish(full, fit !== 'clip');

  // Binary search over the 0.5u grid in [minSize, size): largest step that fits.
  let lo = Math.ceil(minSize / STEP - 1e-9);
  let hi = Math.floor(size / STEP + 1e-9) - 1;
  let best = null;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const a = attempt(mid * STEP);
    if (a.ok) { best = a; lo = mid + 1; } else hi = mid - 1;
  }
  if (best) return finish(best, true);
  // Even minSize does not fit: stay at minSize and ellipsize.
  return finish(attempt(Math.min(size, Math.ceil(minSize / STEP - 1e-9) * STEP)), true);
}

// Browser helper: a measureAt backed by a 2D canvas context.
// unitPx = pixels per u (1% of the canvas short side). letterSpacing is a multiplier of
// size (em), applied per grapheme, so it scales with shrink like lineHeight does.
export function canvasMeasurer(ctx, { family, weight = 400, unitPx, letterSpacing = 0 }) {
  return (size) => {
    const px = size * unitPx;
    return (str) => {
      ctx.font = `${weight} ${px}px ${family}`;
      const w = ctx.measureText(str).width;
      return (w + (letterSpacing ? letterSpacing * px * graphemes(str).length : 0)) / unitPx;
    };
  };
}
