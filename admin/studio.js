// QIK-IT Studio (admin preview): validate a template, render it with the engine, save
// the PNG to the media library through the core REST endpoint. Everything runs in the
// browser; nothing is sent anywhere except this site's own REST API.
import { validateTemplate } from '../validator/validate.js';
import { prepare, renderFrame } from '../engine/render.js';
import { stringDir } from '../engine/text/draw.js';
import { loadTemplate as applyBrand } from '../engine/load.js';
import { pickLang, slideRects } from '../engine/layout/layout.js';
import { encodeMp4, canExportMp4 } from './export-mp4.js';
import { seasonFor } from './season.js';
import { monthName, dayMonth, daysLeft, lastDay } from './site-data.js';
import qrcode from '../vendor/qrcode.js';

const config = JSON.parse(document.getElementById('qikit-config').textContent);
const $ = (id) => document.getElementById(id);
const els = { template: $('qikit-template'), format: $('qikit-format'), lang: $('qikit-lang'), fields: $('qikit-fields'), canvas: $('qikit-canvas'), save: $('qikit-save'), download: $('qikit-download'), export: $('qikit-export'), status: $('qikit-status') };
const RTL_LANGS = ['he', 'ar'];

let tpl = null;
let tplId = null;
const fontsLoaded = new Set();
let renderSeq = 0;
let current = null; // last rendered { scene, off, ctx }: the reel export draws its frames from it
let exporting = false;

// A new message means a new action: the previous file's phone QR goes away with it.
const status = (msg, isError = false) => { $('qikit-phone')?.remove(); els.status.textContent = msg; els.status.classList.toggle('is-error', isError); };
// Translated strings come from PHP (config.i18n); %s / %1$s placeholders filled in order.
const t = (key, ...args) => { let i = 0; return (config.i18n?.[key] || key).replace(/%(\d\$)?s/g, (_, n) => String(args[n ? parseInt(n, 10) - 1 : i++] ?? '')); };

// Review request (PHP shows it after a few saves): either answer ends it for this user.
// The review link still opens normally; keepalive lets the request finish as the tab changes.
$('qikit-review')?.addEventListener('click', (e) => {
  if (!e.target.closest('a, button')) return;
  fetch(config.review, { method: 'POST', keepalive: true, headers: { 'X-WP-Nonce': config.nonce } }).catch(() => {});
  $('qikit-review').remove();
});

// Values a field takes from the post / site (spec "מקורות"); ai.* and manual -> default.
const SOURCES = {
  'post.title': () => config.post?.title, 'post.excerpt': () => config.post?.excerpt, 'post.url': () => config.post?.url,
  'post.featured_image': () => config.post?.image, 'product.price': () => config.post?.price, 'product.regular_price': () => config.post?.regular_price,'product.image': () => config.post?.image,
  'site.name': () => config.site?.name,
  // Season of the site's local date, for the Studio's language (admin/season.js).
  'site.season': () => seasonFor(config.site?.today, els.lang.value),
  // Level 3 (admin/site-data.js). undefined = no such data here (the default shows);
  // '' / [] = the site has none (an optional field then stays empty).
  'post.headings': () => config.post?.headings,
  'site.last_month': () => config.site?.month && monthName(config.site.month.month, els.lang.value),
  'site.month_posts': () => count('posts'), 'site.month_products': () => count('products'), 'site.month_comments': () => count('comments'),
  'product.sale_end': () => config.post && dayMonth(config.post.sale_end, els.lang.value),
  'product.sale_days_left': () => config.post && String(daysLeft(config.site?.today, config.post.sale_end) ?? ''),
  'product.sale_last_day': () => config.post && lastDay(config.site?.today, config.post.sale_end),
  ...Object.fromEntries([1, 2, 3].flatMap((n) => ['name', 'image'].map((k) => [`shop.top${n}_${k}`, () => config.site?.top && (config.site.top[n - 1]?.[k] || '')]))),
};
// Last month's count; '' when the site has no such thing (products without WooCommerce).
function count(key) { const m = config.site?.month; return m ? String(m[key] ?? '') : undefined; }
const filled = (v) => (Array.isArray(v) ? v.length > 0 : v != null && String(v).trim() !== '');
const sourced = (f) => SOURCES[f.source]?.() || '';
// A field with no input: its source's value. An optional field whose source has data but is empty
// (no subheadings, no second best seller) is passed as null: left empty, its layer hidden.
function sourcedValue(f) {
  const v = SOURCES[f.source]?.();
  if (v === undefined || v === null || v === false) return '';
  return !filled(v) && f.optional ? null : v;
}
// A template's folder: its own URL when another plugin registered it (config.tplBase), else templates/<id>/.
const tplUrl = (id, file) => `${config.tplBase?.[id] || `${config.base}templates/${id}/`}${file}`;

// Preview build: the generic font files (heading-900.woff2, body-ar-400.woff2...) are stood in by the
// plugin's own OFL fonts (Heebo for hebrew+latin, Noto Sans Arabic for arabic); any other font file
// (e.g. amatic-sc-700.woff2) is shipped as is in fonts/. Other assets come from the template folder.
// Bound to a template id: a render still loading after a switch keeps its own folder.
const STAND_IN = /^(heading|body)(-ar)?-\d+\.woff2$/;
const urlForTpl = (id) => (asset) => (asset.type === 'font'
  ? `${config.base}fonts/${!STAND_IN.test(asset.file) ? asset.file : asset.scripts?.includes('arabic') ? 'NotoSansArabic.ttf' : 'Heebo.ttf'}`
  : tplUrl(id, asset.file));

async function loadTemplate(id) {
  const text = await (await fetch(tplUrl(id, 'template.json'))).text();
  const json = JSON.parse(text);
  const svg = {};
  for (const a of Object.values(json.assets || {})) if (a.type === 'svg') svg[a.file] = await (await fetch(tplUrl(id, a.file))).text();
  const result = validateTemplate(text, { svg });
  return { json, result };
}

function buildFields() {
  const lang = els.lang.value;
  els.fields.replaceChildren();
  for (const [name, f] of Object.entries(tpl.fields)) {
    if (f.type === 'choice') { // a list: "None", then the options; preselected from its source (e.g. today's season)
      const label = document.createElement('label');
      label.textContent = f.label ? pickLang(f.label, lang) : name;
      const select = document.createElement('select');
      select.name = name;
      for (const [value, text] of [['', t('choiceNone')], ...Object.entries(f.options).map(([k, l]) => [k, pickLang(l, lang)])]) {
        select.append(new Option(text, value));
      }
      const fromSource = sourced(f);
      select.value = fromSource in f.options ? fromSource : (f.default || '');
      select.addEventListener('change', scheduleRender);
      label.append(select);
      els.fields.append(label);
      continue;
    }
    if (f.type !== 'text') continue;
    const label = document.createElement('label');
    label.textContent = f.label ? pickLang(f.label, lang) : name;
    const input = document.createElement('input');
    input.type = 'text';
    input.name = name;
    input.dir = 'auto';
    if (f.maxChars) input.maxLength = f.maxChars;
    // A cleared required field renders the default (engine load stage); a cleared optional one is hidden.
    input.placeholder = pickLang(f.default, lang) ?? '';
    const fromSite = sourcedValue(f);
    input.value = fromSite === null ? '' // the site has no such data (e.g. no third best seller)
      : (fromSite && f.maxChars ? [...String(fromSite)].slice(0, f.maxChars).join('') : String(fromSite)) || input.placeholder;
    input.addEventListener('input', scheduleRender);
    label.append(input);
    els.fields.append(label);
  }
}

// The template with the site's brand colour merged (free: primary only; locked tokens
// stay) and every field resolved: inputs, then post/site sources, then defaults.
function loaded() {
  const values = {};
  for (const [name, f] of Object.entries(tpl.fields)) {
    const input = els.fields.querySelector(`[name="${name}"]`);
    values[name] = input ? (input.value === '' && f.optional ? null : input.value) : sourcedValue(f);
  }
  return applyBrand(tpl, { lang: els.lang.value, values, brand: config.brand, tier: 'free', urlFor: urlForTpl(tplId) });
}

async function render() {
  if (!tpl) return; // no (valid) template loaded yet
  const seq = ++renderSeq;
  const lang = els.lang.value;
  const id = tplId;
  const urlFor = urlForTpl(id);
  const { template, data } = loaded();
  // Spec: direction from the main field's first strong character, else the language.
  const main = data.title || Object.values(data).find((v) => typeof v === 'string' && v.trim());
  const dir = stringDir(main || '', RTL_LANGS.includes(lang) ? 'rtl' : 'ltr');
  const format = tpl.canvas.formats.find((f) => f.id === els.format.value);
  const off = document.createElement('canvas');
  off.width = format.w * (format.slides || 1); // carousel: the whole strip
  off.height = format.h;
  const ctx = off.getContext('2d');
  const scene = await prepare(template, { format: format.id, dir, lang, data, urlFor, ctx, fonts: !fontsLoaded.has(id), badge: !!config.badge });
  fontsLoaded.add(id);
  if (seq !== renderSeq) return; // a newer render started meanwhile
  renderFrame(ctx, scene, template.timeline?.poster ?? 0);
  els.canvas.width = off.width;
  els.canvas.height = off.height;
  const view = els.canvas.getContext('2d');
  view.drawImage(off, 0, 0);
  // Carousel preview: a thin dashed cut between the images (preview only; the files come from off).
  const rects = slideRects(scene.layout, dir);
  if (rects.length > 1) {
    view.save();
    view.strokeStyle = 'rgb(0 0 0 / 45%)';
    view.lineWidth = Math.max(2, off.width / 900);
    view.setLineDash([view.lineWidth * 6, view.lineWidth * 4]);
    for (let k = 1; k < rects.length; k++) { view.beginPath(); view.moveTo(k * format.w, 0); view.lineTo(k * format.w, off.height); view.stroke(); }
    view.restore();
  }
  els.canvas.dataset.rendered = `${id}/${format.id}/${lang}`;
  current = { scene, off, ctx, rects };
  if (!exporting) setButtons(true);
}

// Reel export needs WebCodecs and a template with a timeline.
function setButtons(on) {
  els.save.disabled = els.download.disabled = !on;
  els.export.disabled = !(on && canExportMp4() && tpl?.timeline?.duration > 0 && !isCarousel());
}
// A carousel is still images: no reel.
const isCarousel = () => !!tpl?.canvas.formats.find((f) => f.id === els.format.value)?.slides;
// WebCodecs exists only in secure contexts (HTTPS or localhost) of supporting browsers.
if (!canExportMp4()) els.export.title = window.isSecureContext ? t('noWebCodecs') : t('needHttps');

let timer = null;
function scheduleRender() {
  clearTimeout(timer);
  timer = setTimeout(() => { timer = null; render().catch((e) => status(`${t('renderFail')} ${e.message}`, true)); }, 150);
}

let selectSeq = 0;
async function selectTemplate(id) {
  const seq = ++selectSeq;
  setButtons(false);
  const { json, result } = await loadTemplate(id);
  if (seq !== selectSeq) return; // a later selection wins
  tplId = id;
  if (!result.valid) {
    tpl = null;
    status(`${t('invalid', config.templates[id] || id)} ${result.errors.map((e) => `${e.path} ${e.message}`).join('; ')}`, true);
    return;
  }
  tpl = json;
  // Preselected: the carousel if the template has one, else og.
  const pick = tpl.canvas.formats.some((f) => f.slides) ? 'carousel' : 'og';
  els.format.replaceChildren(...tpl.canvas.formats.map((f) => new Option(`${f.id} (${f.slides ? `${f.slides} × ` : ''}${f.w}×${f.h})`, f.id, f.id === pick, f.id === pick)));
  buildFields();
  status('');
  els.status.dataset.valid = id;
  await render();
}

const fileName = (ext = 'png') => `qikit-${tplId}-${els.format.value}-${els.lang.value}.${ext}`;

// Core REST media endpoint: the file body with its type and name; cookie auth + nonce.
// Opened for a post: the file is attached to it.
async function upload(blob, name, type) {
  const res = await fetch(config.post ? `${config.media}${config.media.includes('?') ? '&' : '?'}post=${config.post.id}` : config.media, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'X-WP-Nonce': config.nonce, 'Content-Type': type, 'Content-Disposition': `attachment; filename="${name}"` },
    body: blob,
  });
  const json = await res.json();
  if (!res.ok) throw new Error(json.message || `HTTP ${res.status}`);
  return json;
}

// The saved poster becomes the post's share image (plugin REST route, edit_post checked there).
async function setShareImage(attachment) {
  const res = await fetch(config.og, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'X-WP-Nonce': config.nonce, 'Content-Type': 'application/json' },
    body: JSON.stringify({ post: config.post.id, attachment }),
  });
  if (!res.ok) throw new Error((await res.json()).message || `HTTP ${res.status}`);
  const note = document.createElement('span');
  note.id = 'qikit-og-set';
  note.textContent = ` ${t('ogSet')}`;
  els.status.append(note);
}

function showSaved(json, name) {
  status('');
  const link = document.createElement('a');
  link.href = `post.php?post=${json.id}&action=edit`;
  // FSI/PDI isolate the Latin path (2026/12/x.png) so it reads as one run inside a Hebrew sentence.
  const file = json.media_details?.file || json.source_url?.split('/').pop() || name;
  link.textContent = `${t('saved', `⁨${file}⁩`)} (#${json.id})`;
  link.id = 'qikit-saved';
  els.status.replaceChildren(link);
  showPhone(json.source_url);
}

// "Open on your phone": a QR of the saved file's public URL (never a wp-admin URL: the phone
// is not logged in), plus the same URL as a plain link. No URL in the answer -> nothing shown.
function showPhone(url) {
  $('qikit-phone')?.remove();
  if (!url) return;
  const href = new URL(url, location.href).href; // ASCII only (punycode host, %-encoded path): Byte mode
  const qr = qrcode(0, 'M');
  qr.addData(href, 'Byte');
  qr.make();
  const n = qr.getModuleCount();
  const quiet = 4;
  const scale = Math.max(4, Math.floor(180 / (n + 2 * quiet)));
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = (n + 2 * quiet) * scale;
  canvas.id = 'qikit-qr';
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', t('qrAlt'));
  canvas.dataset.url = href;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#000';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) ctx.fillRect((c + quiet) * scale, (r + quiet) * scale, scale, scale);
  const box = document.createElement('div');
  box.id = 'qikit-phone';
  box.className = 'qikit-phone';
  const label = document.createElement('p');
  label.textContent = t('openOnPhone');
  const a = document.createElement('a');
  a.href = href;
  a.textContent = href;
  a.dir = 'ltr';
  a.target = '_blank';
  a.rel = 'noopener';
  box.append(label, canvas, a);
  els.status.after(box);
}

// The files to save or download: one PNG, or a carousel's images in swipe order (-1 ... -N),
// each cut from the strip.
function images() {
  const { off, rects } = current;
  if (rects.length === 1) return [{ canvas: els.canvas, name: fileName() }];
  return rects.map((r, i) => {
    const c = document.createElement('canvas');
    c.width = r.w; c.height = r.h;
    c.getContext('2d').drawImage(off, r.x, r.y, r.w, r.h, 0, 0, r.w, r.h);
    return { canvas: c, name: fileName().replace(/\.png$/, `-${i + 1}.png`) };
  });
}

els.download.addEventListener('click', () => {
  for (const { canvas, name } of images()) {
    const a = document.createElement('a');
    a.href = canvas.toDataURL('image/png');
    a.download = name;
    a.click();
  }
});

els.save.addEventListener('click', async () => {
  els.save.disabled = true;
  status(t('saving'));
  try {
    const list = images();
    if (list.length > 1) {
      // Carousel: one upload per image, in order; a failure names the image. The share image
      // comes from og (a 4:5 slice is not one), so the checkbox does not apply here.
      const saved = [];
      for (const [i, { canvas, name }] of list.entries()) {
        const blob = await new Promise((r) => canvas.toBlob(r, 'image/png'));
        try { saved.push(await upload(blob, name, 'image/png')); } catch (e) { throw new Error(`${i + 1}/${list.length}: ${e.message}`); }
      }
      showSaved(saved[0], list[0].name);
      $('qikit-saved').textContent = t('saved', saved.map((j, i) => `⁨${j.media_details?.file || j.source_url?.split('/').pop() || list[i].name}⁩ (#${j.id})`).join(', '));
      $('qikit-saved').dataset.count = saved.length;
      return;
    }
    const blob = await new Promise((r) => els.canvas.toBlob(r, 'image/png'));
    const json = await upload(blob, fileName(), 'image/png');
    showSaved(json, fileName());
    if (config.post && $('qikit-og')?.checked) await setShareImage(json.id);
  } catch (e) {
    status(t('saveFailed', e.message), true);
  } finally {
    els.save.disabled = false;
  }
});

els.export.addEventListener('click', async () => {
  exporting = true;
  setButtons(false);
  [els.template, els.format, els.lang].forEach((el) => { el.disabled = true; });
  try {
    if (timer) { clearTimeout(timer); timer = null; await render(); } // export what the fields say now
    const { scene, off, ctx } = current;
    const name = fileName('mp4');
    const { blob, frames } = await encodeMp4({
      canvas: off,
      durationMs: tpl.timeline.duration,
      fps: tpl.timeline.fps,
      draw: (t) => renderFrame(ctx, scene, t),
      onProgress: (i, n) => { if (i % 15 === 0 || i === n) status(t('encoding', i, n)); },
    });
    els.status.dataset.frames = frames;
    status(t('savingReel', (blob.size / 1e6).toFixed(1)));
    showSaved(await upload(blob, name, 'video/mp4'), name);
  } catch (e) {
    status(t('exportFail', e.message), true);
  } finally {
    exporting = false;
    [els.template, els.format, els.lang].forEach((el) => { el.disabled = false; });
    setButtons(true);
  }
});

els.template.replaceChildren(...Object.entries(config.templates).map(([id, name]) => new Option(name, id)));
els.lang.value = config.lang;
els.template.addEventListener('change', () => selectTemplate(els.template.value).catch((e) => status(e.message, true)));
els.format.addEventListener('change', scheduleRender);
// Before the first template has loaded there is nothing to rebuild: selectTemplate reads the language itself.
els.lang.addEventListener('change', () => { if (!tpl) return; buildFields(); scheduleRender(); });
selectTemplate(els.template.value).catch((e) => status(e.message, true));
