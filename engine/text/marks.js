// Highlight marks (decided 2026-12-08): words between a pair of asterisks, *like this*,
// are highlighted on a text layer that has `highlight`. A single asterisk stays as typed;
// a mark cannot span a line break. Pure: no canvas.
import { ELLIPSIS } from './fit.js';

const MARK = /\*([^*\n]+)\*/g;

// "a *b* c" -> { plain: "a b c", ranges: [[2, 3]] } (offsets in plain, end exclusive)
export function parseMarks(text) {
  const ranges = [];
  let plain = '';
  let last = 0;
  for (const m of text.matchAll(MARK)) {
    plain += text.slice(last, m.index);
    ranges.push([plain.length, plain.length + m[1].length]);
    plain += m[1];
    last = m.index + m[0].length;
  }
  plain += text.slice(last);
  return { plain, ranges };
}

// Marked spans of every fitted line: [[from, to], ...] in that line's own offsets. Lines
// are the plain text in order, minus the spaces/newlines they broke at; a truncated last
// line may end with an ellipsis that is not in the text.
export function lineSpans(plain, ranges, lines) {
  let cursor = 0;
  return lines.map((line) => {
    const core = line.endsWith(ELLIPSIS) && !plain.startsWith(line, plain.indexOf(line, cursor)) ? line.slice(0, -1) : line;
    const at = plain.indexOf(core, cursor);
    if (at < 0 || !core) return [];
    cursor = at + core.length;
    return ranges
      .map(([s, e]) => [Math.max(s, at) - at, Math.min(e, cursor) - at])
      .filter(([s, e]) => e > s);
  });
}
