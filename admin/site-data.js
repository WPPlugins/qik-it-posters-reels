// Site data for level 3 templates (spec "מקורות"): turns what PHP put in the Studio config
// into field values. No DOM, no deps. Dates are site-local Y-m-d strings (PHP current_time),
// read at noon UTC so no time zone shifts the day. Digits stay Latin, like the rest of the Studio.

const noon = (ymd) => Date.parse(`${ymd}T12:00:00Z`);
const fmt = (lang, opts) => new Intl.DateTimeFormat(`${lang}-u-nu-latn`, { timeZone: 'UTC', ...opts });

/** "2026-11" -> the month's name in lang ("נובמבר", "November", "نوفمبر"); '' without a month. */
export const monthName = (ym, lang) => (ym ? fmt(lang, { month: 'long' }).format(noon(`${ym}-15`)) : '');

/** "2026-12-11" -> day and month in lang ("11 בדצמבר", "December 11"); '' without a date. */
export const dayMonth = (ymd, lang) => (ymd ? fmt(lang, { day: 'numeric', month: 'long' }).format(noon(ymd)) : '');

/** Whole days from today to the sale's last day (0 = ends today); null without both dates or once it has ended. */
export function daysLeft(today, end) {
  if (!today || !end) return null;
  const d = Math.round((noon(end) - noon(today)) / 864e5);
  return d >= 0 ? d : null;
}

/** 'today' (last day), 'tomorrow', or '' (count the days): the choice for product.sale_last_day. */
export const lastDay = (today, end) => ({ 0: 'today', 1: 'tomorrow' })[daysLeft(today, end)] || '';
