// Source site.season (template spec, "sources"): which season a date falls in, for a language.
// Pure, no dependencies: the Hebrew and Hijri dates come from the browser's own calendars
// (Intl, calendar "hebrew" / "islamic-umalqura"), so there are no date tables to keep up to date.
// The date is the site's local date (qikit.php passes current_time('Y-m-d')), not the visitor's.
//
// seasonFor('2026-12-08', 'he') -> 'hanukkah'; '' when no season applies.
// Language-specific seasons come first (a Hebrew site in Hanukkah gets Hanukkah, not New Year).
//   hanukkah     he      3 days before 25 Kislev, through the 8 days
//   ramadan      ar      the month of Ramadan (9) and the first 3 days of Shawwal (Eid al-Fitr)
//   black_friday all     Monday before Black Friday through Cyber Monday
//   new_year     all     26 December - 1 January

const DAY = 86400000;
const utc = (iso) => new Date(iso + 'T12:00:00Z'); // noon UTC: no day shift in any time zone
const parts = (date, calendar) => Object.fromEntries(
  new Intl.DateTimeFormat(`en-u-ca-${calendar}`, { timeZone: 'UTC', month: 'numeric', day: 'numeric' })
    .formatToParts(date).map((p) => [p.type, p.value]),
);
// Hebrew month numbers depend on leap years; the English month name does not.
const hebrew = (date) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-u-ca-hebrew', { timeZone: 'UTC', month: 'long', day: 'numeric' })
    .formatToParts(date).map((x) => [x.type, x.value]));
  return { month: p.month, day: Number(p.day) };
};

function isHanukkah(date) {
  for (let k = -3; k <= 7; k++) { // date is k days after 25 Kislev
    const h = hebrew(new Date(date - k * DAY));
    if (h.month === 'Kislev' && h.day === 25) return true;
  }
  return false;
}

function isRamadan(date) {
  const p = parts(date, 'islamic-umalqura');
  const month = Number(p.month), day = Number(p.day);
  return month === 9 || (month === 10 && day <= 3);
}

function isBlackFriday(date) {
  const y = date.getUTCFullYear();
  const nov1 = new Date(Date.UTC(y, 10, 1, 12));
  const thanksgiving = 1 + ((4 - nov1.getUTCDay() + 7) % 7) + 21; // 4th Thursday of November
  const from = Date.UTC(y, 10, thanksgiving - 3, 12), to = Date.UTC(y, 10, thanksgiving + 4, 12); // Monday .. Cyber Monday
  return date >= from && date <= to;
}

function isNewYear(date) {
  const m = date.getUTCMonth(), d = date.getUTCDate();
  return (m === 11 && d >= 26) || (m === 0 && d === 1);
}

export const SEASONS = ['hanukkah', 'ramadan', 'black_friday', 'new_year'];

export function seasonFor(iso, lang) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso || '')) return '';
  const date = utc(iso);
  if (lang === 'he' && isHanukkah(date)) return 'hanukkah';
  if (lang === 'ar' && isRamadan(date)) return 'ramadan';
  if (isBlackFriday(date)) return 'black_friday';
  if (isNewYear(date)) return 'new_year';
  return '';
}
