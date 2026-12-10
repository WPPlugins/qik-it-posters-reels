// Load stage (work plan, phase 2 step 1): the customer's brand kit merged into the
// template's brand, and every field resolved to the value the layout reads. Pure: no
// DOM, no validator (the caller validates the template first; the engine has no deps).
//
// loadTemplate(template, { lang, values, brand, tier, urlFor })
//   -> { template: effective template (merged brand + assets), data: resolved fields }
// prepare()/renderFrame() take the effective template unchanged.

import { isFilled, pickLang } from './layout/layout.js';

const HEX = /^#[0-9A-Fa-f]{6}([0-9A-Fa-f]{2})?$/;
const ROLES = ['heading', 'body', 'mono'];
const isObj = (v) => v != null && typeof v === 'object' && !Array.isArray(v);
const assetName = (ref) => (typeof ref === 'string' && ref.startsWith('assets.') ? ref.slice(7) : null);

// Fields (spec "שדות"): a filled value wins; otherwise the default, localised by lang
// (lang -> en -> first). An image default is an asset name -> URL via urlFor, because the
// layout reads image data as a URL. optional:true with no value stays empty so visibleIf
// hides its layer; so does an optional field whose value is null, even with a default
// (cleared on purpose, or the site has no such data).
export function resolveFields(template, { lang = 'en', values = {}, urlFor } = {}) {
  const data = {};
  for (const [name, f] of Object.entries(template.fields || {})) {
    const v = values[name];
    if (isFilled(v)) { data[name] = v; continue; }
    if (v === null && f.optional) { data[name] = f.type === 'list' ? [] : ''; continue; }
    const def = f.default;
    if (def === undefined) { data[name] = f.type === 'list' ? [] : ''; continue; }
    if (f.type === 'list') data[name] = def.map((item) => (isObj(item) ? Object.fromEntries(Object.entries(item).map(([k, x]) => [k, pickLang(x, lang)])) : item));
    else if (f.type === 'image') {
      const key = assetName(def);
      data[name] = key && template.assets?.[key] && urlFor ? urlFor(template.assets[key], key) : '';
    } else data[name] = pickLang(def, lang);
  }
  return data;
}

// Brand (spec "ערכת מותג"). customer = { color: { token: hex }, font: { role: [key] },
// logo, assets: { key: { type: 'font', url, scripts } } } [UNCLEAR: shape not in the spec yet].
// - template brand.locked tokens never change (customer cannot send its own locked list);
// - tier 'free': only color.primary and logo; 'pro': every token;
// - a colour that is not hex is ignored (customer input is untrusted);
// - a font role from the customer comes FIRST and the template's list follows, so a
//   script the customer font does not cover falls back to the template fonts;
// - customer font assets are added as brand_<key> (no clash with template keys) and keep
//   their url: urlFor(asset, key) should return asset.url when it has one.
export function mergeBrand(template, customer, { tier = 'pro' } = {}) {
  const base = template.brand || {};
  if (!isObj(customer)) return { brand: base, assets: template.assets || {} };
  const locked = new Set(base.locked || []);
  const allowed = (token) => !locked.has(token) && (tier === 'pro' || token === 'color.primary' || token === 'logo');
  const color = { ...base.color };
  for (const [k, v] of Object.entries(isObj(customer.color) ? customer.color : {})) {
    if (allowed(`color.${k}`) && typeof v === 'string' && HEX.test(v)) color[k] = v;
  }
  const assets = { ...template.assets };
  const added = {};
  for (const [k, a] of Object.entries(isObj(customer.assets) ? customer.assets : {})) {
    if (isObj(a) && a.type === 'font' && Array.isArray(a.scripts) && /^[a-z0-9_]+$/.test(k)) {
      assets[`brand_${k}`] = a;
      added[k] = `assets.brand_${k}`;
    }
  }
  const font = { ...base.font };
  for (const role of ROLES) {
    const list = customer.font?.[role];
    if (!allowed(`font.${role}`) || !Array.isArray(list)) continue;
    const refs = list.map((r) => added[assetName(r) ?? r]).filter(Boolean);
    if (refs.length) font[role] = [...refs, ...(base.font?.[role] || []).filter((r) => !refs.includes(r))];
  }
  const brand = { ...base, color, font };
  if (customer.logo !== undefined && allowed('logo')) brand.logo = customer.logo;
  return { brand, assets };
}

export function loadTemplate(template, { lang = 'en', values, brand, tier, urlFor } = {}) {
  const merged = mergeBrand(template, brand, { tier });
  const effective = { ...template, brand: merged.brand, assets: merged.assets };
  return { template: effective, data: resolveFields(effective, { lang, values, urlFor }) };
}
