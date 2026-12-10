// Validator for qikit.template/1.
// Stage 1: JSON Schema (structure). Stage 2: rules the schema cannot express.
// Same code runs in the plugin (browser, before render) and on the template server.

// Precompiled from the schema at build time (npm run build): no eval at runtime, so it works
// under a CSP without 'unsafe-eval', and no JSON import is needed in the browser.
import schemaValidate from './schema-validator.generated.js';

export const MAX_BYTES = 200 * 1024;
const SCRIPTS = ['latin', 'hebrew', 'arabic'];
const REF_RE = /\{\{\s*(item\.)?([a-zA-Z][a-zA-Z0-9_]*)\s*\}\}/g;
const ASSET_RE = /^assets\.([a-z0-9_]+)$/;
const COLOR_RE = /^\$color\.([a-zA-Z][a-zA-Z0-9]*)$/;
// Presets that end where they started, so a loop template (timeline.loop) may use them.
const LOOP_SAFE = new Set(['pulse', 'shake', 'zoomPunch', 'glitch', 'float']);

const schemaValidator = () => schemaValidate;

/**
 * @param {object|string} input  template object, or its raw JSON text (size is checked on the text)
 * @param {{ svg?: Record<string,string>, allowedLicenses?: string[] }} [options]
 *   svg: file name -> SVG text, to check SVG assets. allowedLicenses: server-owned list
 *   (e.g. ["own", "OFL-1.1"]); when omitted, licenses are only checked for presence by the schema.
 * @returns {{ valid: boolean, errors: Issue[], warnings: Issue[] }}
 * @typedef {{ code: string, path: string, message: string }} Issue
 */
export function validateTemplate(input, options = {}) {
  const errors = [];
  const warnings = [];
  const err = (code, path, message) => errors.push({ code, path, message });
  const warn = (code, path, message) => warnings.push({ code, path, message });

  // --- size + parse ---
  let tpl = input;
  const text = typeof input === 'string' ? input : JSON.stringify(input);
  const bytes = new TextEncoder().encode(text).length;
  if (bytes > MAX_BYTES) err('size', '', `template is ${bytes} bytes, limit ${MAX_BYTES}`);
  if (typeof input === 'string') {
    try {
      tpl = JSON.parse(input);
    } catch (e) {
      err('json', '', `not valid JSON: ${e.message}`);
      return { valid: false, errors, warnings };
    }
  }

  // --- stage 1: schema ---
  const v = schemaValidator();
  if (!v(tpl)) {
    for (const e of v.errors) {
      const extra = e.params?.additionalProperty ?? e.params?.unevaluatedProperty;
      err('schema', e.instancePath || '/', e.message + (extra ? ` (${extra})` : ''));
    }
    // Stage 2 assumes a well-formed tree.
    return { valid: false, errors, warnings };
  }

  // --- stage 2: cross-reference rules ---
  const { fields, assets, brand, canvas, timeline } = tpl;
  const formatIds = canvas.formats.map((f) => f.id);

  // formats
  const dupFormats = formatIds.filter((id, i) => formatIds.indexOf(id) !== i);
  for (const id of new Set(dupFormats)) err('format-dup', '/canvas/formats', `format "${id}" declared twice`);
  // carousel: one strip of `slides` images, cut at export (spec "carousel")
  canvas.formats.forEach((f, i) => {
    if ((f.id === 'carousel') !== (f.slides !== undefined)) {
      err('carousel-slides', `/canvas/formats/${i}`, f.id === 'carousel' ? 'carousel format needs slides' : `slides is only allowed on the carousel format, not "${f.id}"`);
    }
  });
  if (!formatIds.includes(canvas.default)) {
    err('format-default', '/canvas/default', `default "${canvas.default}" is not a declared format`);
  }

  // timeline
  if (timeline.duration === 0 && timeline.poster !== 0) {
    err('poster', '/timeline/poster', 'static template (duration 0) must have poster 0');
  } else if (timeline.poster > timeline.duration) {
    err('poster', '/timeline/poster', `poster ${timeline.poster} is after duration ${timeline.duration}`);
  }
  if (timeline.scenes) {
    const sum = timeline.scenes.reduce((s, sc) => s + sc.duration, 0);
    if (sum !== timeline.duration) {
      warn('scenes-duration', '/timeline/scenes', `scenes add up to ${sum}, duration is ${timeline.duration}`);
    }
  }

  // asset references, typed
  const assetOf = (ref, path, types) => {
    const m = ASSET_RE.exec(ref);
    if (!m) return;
    const a = assets[m[1]];
    if (!a) return err('asset-missing', path, `"${ref}" is not defined in assets`);
    if (types && !types.includes(a.type)) {
      err('asset-type', path, `"${ref}" is ${a.type}, expected ${types.join(' or ')}`);
    }
  };
  if (tpl.meta.preview) assetOf(tpl.meta.preview, '/meta/preview', ['image']);
  if (brand.logo) assetOf(brand.logo, '/brand/logo', ['image', 'svg']);

  // fonts: every role covers latin + hebrew + arabic
  for (const [role, list] of Object.entries(brand.font)) {
    const covered = new Set();
    list.forEach((ref, i) => {
      assetOf(ref, `/brand/font/${role}/${i}`, ['font']);
      const a = assets[ASSET_RE.exec(ref)?.[1]];
      if (a?.type === 'font') a.scripts.forEach((s) => covered.add(s));
    });
    const missing = SCRIPTS.filter((s) => !covered.has(s));
    if (missing.length) {
      err('font-coverage', `/brand/font/${role}`, `font role "${role}" does not cover: ${missing.join(', ')}`);
    }
  }

  // locked tokens exist
  (brand.locked ?? []).forEach((tok, i) => {
    const [kind, key] = tok.split('.');
    const exists = kind === 'logo' ? true : brand[kind] && key in brand[kind];
    if (!exists) err('locked-missing', `/brand/locked/${i}`, `locked token "${tok}" is not defined in brand`);
  });

  // color tokens anywhere in the template
  walkStrings(tpl, '', (s, path) => {
    const m = COLOR_RE.exec(s);
    if (m && !(m[1] in brand.color)) err('color-missing', path, `"${s}" is not defined in brand.color`);
  });

  // localized text: en required, he/ar recommended
  const checkLoc = (val, path) => {
    if (val && typeof val === 'object' && !Array.isArray(val)) {
      if (!('en' in val)) err('locale-en', path, 'localized text must include "en"');
      for (const lang of ['he', 'ar']) {
        if (!(lang in val)) warn('locale-missing', path, `localized text has no "${lang}"`);
      }
    }
  };
  checkLoc(tpl.meta.name, '/meta/name');

  // fields
  for (const [name, f] of Object.entries(fields)) {
    const p = `/fields/${name}`;
    if (f.label) checkLoc(f.label, `${p}/label`);
    if (f.default === undefined) continue;
    if (f.type === 'text' || f.type === 'longtext') {
      checkLoc(f.default, `${p}/default`);
      const variants = typeof f.default === 'string' ? { '': f.default } : f.default;
      for (const [lang, s] of Object.entries(variants)) {
        if (f.maxChars && [...s].length > f.maxChars) {
          err('default-too-long', `${p}/default${lang ? '/' + lang : ''}`,
            `default is ${[...s].length} chars, maxChars ${f.maxChars}`);
        }
      }
    }
    if (f.type === 'image') assetOf(f.default, `${p}/default`, ['image', 'svg']);
    if (f.type === 'list') {
      const n = f.default.length;
      if ((f.min !== undefined && n < f.min) || (f.max !== undefined && n > f.max)) {
        err('default-count', `${p}/default`, `default has ${n} items, allowed ${f.min ?? 0}..${f.max ?? '∞'}`);
      }
      f.default.forEach((item, i) => {
        for (const [k, val] of Object.entries(item)) {
          const spec = f.item[k];
          if (!spec) { err('item-key', `${p}/default/${i}/${k}`, `"${k}" is not in item`); continue; }
          if (spec.startsWith('enum:') && !spec.slice(5).split('|').includes(val)) {
            err('item-enum', `${p}/default/${i}/${k}`, `"${val}" is not one of ${spec.slice(5)}`);
          }
        }
      });
    }
    if (f.type === 'choice' && f.default && !(f.default in f.options)) {
      err('choice-default', `${p}/default`, `"${f.default}" is not one of ${Object.keys(f.options).join(', ')}`);
    }
  }

  // layers
  const ids = new Map();
  let badges = 0;
  const usedFields = new Set();

  const refField = (name, isItem, path, ctx, wantTypes) => {
    if (isItem) {
      if (!ctx.repeat) return err('item-outside-repeat', path, `{{item.${name}}} used outside a repeat group`);
      if (!(name in fields[ctx.repeat].item)) {
        return err('item-key', path, `"${name}" is not a key of list field "${ctx.repeat}"`);
      }
      return;
    }
    const f = fields[name];
    if (!f) return err('field-missing', path, `field "${name}" is not defined in fields`);
    usedFields.add(name);
    if (wantTypes && !wantTypes.includes(f.type)) {
      err('field-type', path, `field "${name}" is ${f.type}, expected ${wantTypes.join(' or ')}`);
    }
  };

  const walkLayers = (layers, base, ctx) => {
    layers.forEach((L, i) => {
      const p = `${base}/${i}`;
      if (ids.has(L.id)) err('layer-dup', `${p}/id`, `layer id "${L.id}" already used at ${ids.get(L.id)}`);
      else ids.set(L.id, `${p}/id`);
      if (L.role === 'badge') badges++;

      for (const fmt of Object.keys(L.formats ?? {})) {
        if (!formatIds.includes(fmt)) err('format-override', `${p}/formats/${fmt}`, `"${fmt}" is not a declared format`);
      }
      if (L.visibleIf) {
        const m = /^!?(item\.)?([^=]+)(?:=(.+))?$/.exec(L.visibleIf);
        refField(m[2], !!m[1], `${p}/visibleIf`, ctx, m[3] !== undefined && !m[1] ? ['choice'] : undefined);
        const f = !m[1] && fields[m[2]];
        if (m[3] !== undefined && f?.type === 'choice' && !(m[3] in f.options)) {
          err('choice-value', `${p}/visibleIf`, `"${m[3]}" is not one of ${Object.keys(f.options).join(', ')}`);
        }
      }
      for (const [j, a] of (L.animations ?? []).entries()) {
        const end = a.keyframes ? a.keyframes.values.at(-1)[0] : a.at + a.dur * (a.repeat ?? 1);
        if (timeline.duration > 0 && end > timeline.duration) {
          warn('anim-past-end', `${p}/animations/${j}`, `ends at ${end}, after duration ${timeline.duration}`);
        }
      }
      // loop: the frame at duration must equal frame 0 (spec "ציר זמן"). Entry/exit presets show the
      // layer in another state before / after them, and kenBurns ends zoomed in; keyframes must end
      // where they start (rotation: a whole number of turns).
      if (timeline.loop) {
        for (const [j, a] of (L.animations ?? []).entries()) {
          const ap = `${p}/animations/${j}`;
          if (a.preset && !LOOP_SAFE.has(a.preset)) err('loop-preset', ap, `"${a.preset}" does not return to its start state, so a loop template cannot use it`);
          if (a.keyframes) {
            const { prop, values } = a.keyframes;
            const v0 = values[0][1], v1 = values.at(-1)[1];
            const same = prop === 'rotation' ? (v1 - v0) % 360 === 0 : JSON.stringify(v0) === JSON.stringify(v1);
            if (!same) err('loop-keyframes', ap, `${prop} starts at ${JSON.stringify(v0)} and ends at ${JSON.stringify(v1)}: a loop must end where it starts`);
          }
        }
      }

      if (L.type === 'text') {
        if (!(L.font in brand.font)) err('font-role', `${p}/font`, `font role "${L.font}" is not defined in brand.font`);
        checkLoc(L.content, `${p}/content`);
        const strings = typeof L.content === 'string' ? [L.content] : Object.values(L.content);
        for (const s of strings) {
          for (const m of s.matchAll(REF_RE)) {
            refField(m[2], !!m[1], `${p}/content`, ctx, ['text', 'longtext', 'number']);
          }
        }
      }
      if (L.type === 'image') {
        const m = /^\{\{(item\.)?(.+)\}\}$/.exec(L.src);
        if (m) refField(m[2], !!m[1], `${p}/src`, ctx, ['image']);
        else assetOf(L.src, `${p}/src`, ['image', 'svg']);
        if (L.mask && L.mask !== 'ellipse') assetOf(L.mask, `${p}/mask`, ['svg']);
      }
      if (L.type === 'shape' && L.src) assetOf(L.src, `${p}/src`, ['svg']);
      if (L.type === 'shape' && typeof L.extent === 'string') {
        const m = /^\{\{(item\.)?(.+)\}\}$/.exec(L.extent);
        refField(m[2], !!m[1], `${p}/extent`, ctx, ['text', 'number']);
        if (!L.stroke) err('extent-no-stroke', `${p}/extent`, 'extent needs a stroke');
      }
      if (L.type === 'shape' && typeof L.turn?.value === 'string') {
        const m = /^\{\{(item\.)?(.+)\}\}$/.exec(L.turn.value);
        refField(m[2], !!m[1], `${p}/turn/value`, ctx, ['text', 'number']);
      }

      if (L.type === 'group') {
        let inner = ctx;
        if (L.repeat) {
          const f = fields[L.repeat];
          if (!f) err('field-missing', `${p}/repeat`, `field "${L.repeat}" is not defined in fields`);
          else if (f.type !== 'list') err('field-type', `${p}/repeat`, `field "${L.repeat}" is ${f.type}, expected list`);
          else { usedFields.add(L.repeat); inner = { repeat: L.repeat }; }
        }
        if (L.children) walkLayers(L.children, `${p}/children`, inner);
        if (L.variants) {
          const spec = inner.repeat && fields[inner.repeat].item[L.variants.by];
          if (inner.repeat && !spec) {
            err('item-key', `${p}/variants/by`, `"${L.variants.by}" is not a key of list field "${inner.repeat}"`);
          } else if (spec?.startsWith('enum:')) {
            const values = spec.slice(5).split('|');
            for (const c of Object.keys(L.variants.cases)) {
              if (!values.includes(c)) err('variant-case', `${p}/variants/cases/${c}`, `"${c}" is not one of ${values.join('|')}`);
            }
            for (const vv of values) {
              if (!(vv in L.variants.cases)) warn('variant-uncovered', `${p}/variants/cases`, `no case for "${vv}"`);
            }
          }
          for (const [c, list] of Object.entries(L.variants.cases)) walkLayers(list, `${p}/variants/cases/${c}`, inner);
        }
      }
    });
  };

  walkLayers(tpl.layers, '/layers', {});
  (timeline.scenes ?? []).forEach((sc, i) => walkLayers(sc.layers, `/timeline/scenes/${i}/layers`, {}));

  if (badges !== 1) err('badge-count', '/layers', `template must have exactly one role:"badge" layer, found ${badges}`);
  for (const name of Object.keys(fields)) {
    if (!usedFields.has(name)) warn('field-unused', `/fields/${name}`, `field "${name}" is not used by any layer`);
  }

  // licenses: the allowed list is owned by the server, so it comes in as an option
  if (options.allowedLicenses) {
    for (const [key, a] of Object.entries(assets)) {
      if (!options.allowedLicenses.includes(a.license)) {
        err('license-not-allowed', `/assets/${key}/license`, `license "${a.license}" is not in the allowed list`);
      }
    }
  }

  // SVG asset contents
  if (options.svg) {
    for (const [key, a] of Object.entries(assets)) {
      if (a.type !== 'svg') continue;
      const src = options.svg[a.file];
      if (src === undefined) { err('svg-missing', `/assets/${key}`, `file "${a.file}" was not provided`); continue; }
      for (const problem of checkSvg(src)) err('svg-unsafe', `/assets/${key}`, `${a.file}: ${problem}`);
    }
  }

  return { valid: errors.length === 0, errors, warnings };
}

// Allowlist: shape SVGs are single-color by spec, so they need only geometry.
// This is the second line of defense; the engine must never inline SVG into the DOM.
const SVG_ELEMENTS = new Set([
  'svg', 'g', 'path', 'rect', 'circle', 'ellipse', 'line', 'polygon', 'polyline',
  'defs', 'clipPath', 'linearGradient', 'radialGradient', 'stop',
]);
const SVG_ATTRS = new Set([
  'xmlns', 'version', 'viewBox', 'width', 'height', 'preserveAspectRatio', 'id', 'transform',
  'd', 'x', 'y', 'x1', 'y1', 'x2', 'y2', 'cx', 'cy', 'r', 'rx', 'ry', 'fx', 'fy', 'points',
  'fill', 'fill-rule', 'fill-opacity', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin',
  'stroke-miterlimit', 'stroke-dasharray', 'stroke-opacity', 'opacity', 'clip-path', 'clip-rule',
  'clipPathUnits', 'gradientUnits', 'gradientTransform', 'spreadMethod', 'offset', 'stop-color', 'stop-opacity',
]);
const OPEN_TAG = /<([A-Za-z][\w:.-]*)((?:\s+[^\s=/>"']+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/y;
const CLOSE_TAG = /<\/([A-Za-z][\w:.-]*)\s*>/y;
const ATTR = /\s+([^\s=/>"']+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

/** Returns a list of problems; empty means the SVG uses only allowed elements and attributes. */
export function checkSvg(text) {
  const problems = [];
  const src = text.replace(/^﻿/, '').replace(/<\?xml[^?]*\?>/, '').replace(/<!--[\s\S]*?-->/g, '');
  let i = 0;
  while (i < src.length) {
    const lt = src.indexOf('<', i);
    const between = src.slice(i, lt < 0 ? src.length : lt);
    if (between.trim()) problems.push(`text content not allowed: "${between.trim().slice(0, 30)}"`);
    if (lt < 0) break;

    CLOSE_TAG.lastIndex = lt;
    const close = CLOSE_TAG.exec(src);
    if (close) { i = CLOSE_TAG.lastIndex; continue; }

    OPEN_TAG.lastIndex = lt;
    const open = OPEN_TAG.exec(src);
    if (!open) {
      problems.push(`malformed or unsupported markup at: "${src.slice(lt, lt + 30)}"`);
      break; // the rest cannot be tokenized reliably
    }
    const [, name, attrs] = open;
    if (!SVG_ELEMENTS.has(name)) problems.push(`element <${name}> not allowed`);
    for (const m of attrs.matchAll(ATTR)) {
      const attr = m[1];
      const value = m[2] ?? m[3];
      if (!SVG_ATTRS.has(attr)) { problems.push(`attribute ${attr} not allowed on <${name}>`); continue; }
      if (attr === 'xmlns') {
        if (value !== 'http://www.w3.org/2000/svg') problems.push(`unexpected xmlns="${value}"`);
        continue;
      }
      if (value.includes('&')) problems.push(`entity in ${attr} not allowed`);
      if (/url\s*\(/i.test(value) && !/^url\(#[\w-]+\)$/.test(value.trim())) {
        problems.push(`${attr}="${value}": only url(#id) is allowed`);
      }
    }
    i = OPEN_TAG.lastIndex;
  }
  return problems;
}

function walkStrings(node, path, fn) {
  if (typeof node === 'string') return fn(node, path);
  if (Array.isArray(node)) return node.forEach((v, i) => walkStrings(v, `${path}/${i}`, fn));
  if (node && typeof node === 'object') {
    for (const [k, v] of Object.entries(node)) walkStrings(v, `${path}/${k}`, fn);
  }
}
