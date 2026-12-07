// Rapporterna till administratörerna.
//   weekly:  de senaste 7 dagarna jämfört med de 7 dagarna före (varje måndag)
//   monthly: förra kalendermånaden jämfört med månaden före (första måndagen i månaden)
// Förfrågningar och klick kommer från vår databas, sök- och besökssiffror från Search Console och GA4.
// Går en Google-källa inte att läsa skickas rapporten ändå, med en rad som säger det.
import { query } from './db.mjs';
import { googleConfigured, googlePost } from './google.mjs';
import { resolvePeriod, todayInStockholm } from './period.mjs';
import { escapeHtml } from './emails.mjs';

const SITE = 'https://prmmontage.se';

async function leadNumbers(period) {
  const params = [period.start, period.end, period.prevStart, period.prevEnd];
  const { rows } = await query(
    `with p as (select $1::date as cs, ($2::date + 1) as ce, $3::date as ps, ($4::date + 1) as pe),
          ev as (
            select kind as k, created_at at time zone 'Europe/Stockholm' as ts, null::text as source from click_events
            union all
            select 'form', created_at at time zone 'Europe/Stockholm', source from leads
          )
     select k,
            count(*) filter (where ts >= cs and ts < ce)::int as cur,
            count(*) filter (where ts >= ps and ts < pe)::int as prev,
            count(*) filter (where ts >= cs and ts < ce and source ilike '%google%')::int as google
       from ev, p where ts >= ps and ts < ce group by k`,
    params,
  );
  const get = (k) => rows.find((r) => r.k === k) || { cur: 0, prev: 0, google: 0 };
  return { forms: get('form'), phone: get('phone'), email: get('email') };
}

const KINDS = {
  weekly: { period: '7d', minImpressions: 5 },
  monthly: { period: 'lastmonth', minImpressions: 20 },
};

async function searchNumbers(kind, now) {
  const site = process.env.GSC_SITE_URL;
  if (!googleConfigured() || !site) return null;
  // Search Console släpar några dygn.
  const period = resolvePeriod(KINDS[kind].period, { lagDays: 3, now });
  if (period.empty) return null;
  const url = `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(site)}/searchAnalytics/query`;
  const cur = { startDate: period.start, endDate: period.end };
  const prev = { startDate: period.prevStart, endDate: period.prevEnd };
  const [totals, prevTotals, queries] = await Promise.all([
    googlePost(url, cur),
    googlePost(url, prev),
    googlePost(url, { ...cur, dimensions: ['query'], rowLimit: 1000 }),
  ]);
  const rows = (queries.rows || []).map((r) => ({ query: r.keys[0], clicks: r.clicks, impressions: r.impressions, position: r.position }));
  // Företagsnamnet och vanliga felstavningar räknas inte som sökord.
  const nonBrand = rows.filter((r) => !/\bprm\b|\b(pro|pm|pa)[ -]?montage\b/i.test(r.query));
  return {
    period,
    cur: totals.rows?.[0] || { clicks: 0, impressions: 0 },
    prev: prevTotals.rows?.[0] || { clicks: 0, impressions: 0 },
    top: nonBrand.filter((r) => r.clicks > 0).sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions).slice(0, 5),
    near: nonBrand.filter((r) => r.position > 8 && r.position <= 20 && r.impressions >= KINDS[kind].minImpressions).sort((a, b) => b.impressions - a.impressions).slice(0, 5),
  };
}

async function visitNumbers(period) {
  const property = process.env.GA4_PROPERTY_ID;
  if (!googleConfigured() || !property) return null;
  const url = `https://analyticsdata.googleapis.com/v1beta/properties/${property}:runReport`;
  const body = (range) => ({
    dateRanges: [range],
    dimensions: [{ name: 'sessionDefaultChannelGroup' }],
    metrics: [{ name: 'sessions' }],
    limit: 40,
  });
  const [cur, prev] = await Promise.all([
    googlePost(url, body({ startDate: period.start, endDate: period.end })),
    googlePost(url, body({ startDate: period.prevStart, endDate: period.prevEnd })),
  ]);
  const sum = (res, only) => (res.rows || []).filter((r) => !only || r.dimensionValues[0].value === only).reduce((n, r) => n + Number(r.metricValues[0].value), 0);
  return {
    all: { cur: sum(cur), prev: sum(prev) },
    organic: { cur: sum(cur, 'Organic Search'), prev: sum(prev, 'Organic Search') },
  };
}

const safe = async (label, fn) => {
  try {
    return await fn();
  } catch (err) {
    console.error(`rapport: ${label} misslyckades`, err?.response?.data || err);
    return null;
  }
};

export async function buildReport(kind = 'weekly', { now = new Date() } = {}) {
  if (!KINDS[kind]) throw new Error(`Okänd rapporttyp: ${kind}`);
  const period = resolvePeriod(KINDS[kind].period, { lagDays: 1, now });
  const [leads, search, visits] = await Promise.all([
    leadNumbers(period),
    safe('Search Console', () => searchNumbers(kind, now)),
    safe('GA4', () => visitNumbers(period)),
  ]);
  return { kind, date: todayInStockholm(now), period, leads, search, visits };
}

const num = (n) => Math.round(n).toLocaleString('sv-SE');
const dec = (n) => n.toFixed(1).replace('.', ',');
const MONTHS = ['januari', 'februari', 'mars', 'april', 'maj', 'juni', 'juli', 'augusti', 'september', 'oktober', 'november', 'december'];
const day = (iso) => `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1]}`;

// Mejlklienter klarar bara tabeller och inline-stilar. Logotypen hämtas från sajten (PNG, för Outlooks skull).
const FONT = "'DM Sans',-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif";
const INK = '#101712';
const MUTED = '#5F6F64';
const LINE = '#E6EDE8';

function badge(cur, prev) {
  if (!prev) return `<span style="display:inline-block;padding:3px 9px;border-radius:999px;background:#EEF2EF;color:${MUTED};font-size:12px;font-weight:700;">ny</span>`;
  const pct = Math.round(((cur - prev) / prev) * 100);
  const [bg, fg] = pct > 0 ? ['#E4F5E8', '#00791F'] : pct < 0 ? ['#FDECEA', '#B42318'] : ['#EEF2EF', MUTED];
  const arrow = pct > 0 ? '▲' : pct < 0 ? '▼' : '';
  return `<span style="display:inline-block;padding:3px 9px;border-radius:999px;background:${bg};color:${fg};font-size:12px;font-weight:700;white-space:nowrap;">${arrow} ${Math.abs(pct)} %</span>`;
}

const tile = (label, cur, prev) => `<td width="33%" valign="top" style="padding:0 5px;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#ffffff;border:1px solid ${LINE};border-radius:14px;"><tr><td align="center" style="padding:18px 6px 16px;">
    <div style="font-size:30px;line-height:1.1;font-weight:800;color:#009828;">${num(cur)}</div>
    <div style="margin:4px 0 10px;font-size:13px;color:${MUTED};">${label}</div>
    ${badge(cur, prev)}
  </td></tr></table>
</td>`;

const card = (title, inner, note) => `<tr><td style="padding:14px 5px 0;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#ffffff;border:1px solid ${LINE};border-radius:14px;"><tr><td style="padding:20px 20px 16px;">
    <h2 style="margin:0 0 8px;font-size:16px;color:${INK};">${title}</h2>
    ${inner}
    ${note ? `<p style="margin:10px 0 0;font-size:12px;line-height:1.5;color:${MUTED};">${note}</p>` : ''}
  </td></tr></table>
</td></tr>`;

const compare = (rows) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:14px;color:${INK};">
  ${rows.map(([label, cur, prev]) => `<tr>
    <td style="padding:11px 0;border-top:1px solid ${LINE};">${label}<div style="font-size:12px;color:${MUTED};">tidigare ${num(prev)}</div></td>
    <td align="right" style="padding:11px 10px;border-top:1px solid ${LINE};font-size:18px;font-weight:800;white-space:nowrap;">${num(cur)}</td>
    <td align="right" width="84" style="padding:11px 0;border-top:1px solid ${LINE};">${badge(cur, prev)}</td>
  </tr>`).join('')}
</table>`;

const queryList = (items) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:14px;color:${INK};">
  ${items.map((q) => `<tr>
    <td style="padding:10px 0;border-top:1px solid ${LINE};">${escapeHtml(q.query)}<div style="font-size:12px;color:${MUTED};">${num(q.clicks)} klick · ${num(q.impressions)} visningar</div></td>
    <td align="right" style="padding:10px 0;border-top:1px solid ${LINE};white-space:nowrap;"><span style="display:inline-block;padding:4px 10px;border-radius:8px;background:#F3F8F4;font-size:12px;font-weight:700;">plats ${dec(q.position)}</span></td>
  </tr>`).join('')}
</table>`;

export function renderReport({ kind = 'weekly', date, period, leads, search, visits }) {
  const monthly = kind === 'monthly';
  const month = monthly ? `${MONTHS[Number(period.start.slice(5, 7)) - 1]} ${period.start.slice(0, 4)}` : '';
  const missing = `<p style="margin:0;font-size:14px;color:${MUTED};">Kunde inte hämtas den här gången.</p>`;
  const title = monthly ? 'Månadsrapport' : 'Veckorapport';
  const subtitle = monthly
    ? `${month[0].toUpperCase()}${month.slice(1)}, jämfört med ${MONTHS[Number(period.prevStart.slice(5, 7)) - 1]}`
    : `${day(period.start)} till ${day(period.end)}, jämfört med veckan före`;
  const tiles = [
    tile('formulär', leads.forms.cur, leads.forms.prev),
    visits ? tile('besök', visits.all.cur, visits.all.prev) : tile('samtalsklick', leads.phone.cur, leads.phone.prev),
    search ? tile('klick från Google', search.cur.clicks, search.prev.clicks) : tile('mejlklick', leads.email.cur, leads.email.prev),
  ].join('');

  const html = `<!doctype html>
<html lang="sv"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#F3F8F4;font-family:${FONT};color:${INK};">
<div style="display:none;max-height:0;overflow:hidden;">${num(leads.forms.cur)} formulär ${monthly ? `i ${month}` : 'den senaste veckan'}.</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F3F8F4;"><tr><td align="center" style="padding:24px 8px 32px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:580px;">

  <tr><td style="padding:0 5px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#ffffff;border:1px solid ${LINE};border-radius:16px;overflow:hidden;">
      <tr><td align="center" style="padding:24px 20px 20px;"><img src="${SITE}/assets/img/logo/logo-compact.png" width="150" alt="PRM Montage AB" style="display:block;width:150px;height:auto;border:0;"></td></tr>
      <tr><td align="center" bgcolor="#0C100D" style="background:#0C100D;border-top:4px solid #009828;padding:24px 20px;">
        <h1 style="margin:0;font-size:24px;line-height:1.25;color:#ffffff;">${title}</h1>
        <p style="margin:8px 0 0;font-size:14px;color:#C9D3CC;">${subtitle}</p>
      </td></tr>
    </table>
  </td></tr>

  <tr><td style="padding-top:14px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>${tiles}</tr></table></td></tr>

  ${card('Kontakter från sajten', compare([
    ['Formulär', leads.forms.cur, leads.forms.prev],
    ['Klick på telefonnumret', leads.phone.cur, leads.phone.prev],
    ['Klick på mejladressen', leads.email.cur, leads.email.prev],
  ]), `${num(leads.forms.google)} av formulären kom från besökare som hittade er via Google.`)}

  ${card('Besök på sajten', visits ? compare([
    ['Besök totalt', visits.all.cur, visits.all.prev],
    ['Från Google-sökning (ej annonser)', visits.organic.cur, visits.organic.prev],
  ]) : missing, visits ? 'Räknar bara besökare som godkänt statistikcookies.' : '')}

  ${card('Synlighet i Google', search ? compare([
    ['Visningar i sökresultat', search.cur.impressions, search.prev.impressions],
    ['Klick till sajten', search.cur.clicks, search.prev.clicks],
  ]) : missing, search && (!monthly || search.period.end !== period.end) ? `Google släpar några dagar, så här visas ${day(search.period.start)} till ${day(search.period.end)}.` : '')}

  ${search?.top.length ? card('Sökord som ger klick', queryList(search.top)) : ''}
  ${search?.near.length ? card('Sökord nära toppen', queryList(search.near), 'Plats 8 till 20. Här finns mest att vinna.') : ''}

  <tr><td align="center" style="padding:24px 5px 0;">
    <a href="${SITE}/admin" style="display:inline-block;background:#009828;color:#ffffff;text-decoration:none;font-weight:700;font-size:15px;padding:14px 28px;border-radius:10px;">Öppna administrationen</a>
    <p style="margin:22px 0 0;font-size:12px;color:${MUTED};">PRM Montage AB · Industrivägen 19, Solna</p>
  </td></tr>

</table>
</td></tr></table>
</body></html>`;
  return { subject: monthly ? `PRM Montage: månadsrapport ${month}` : `PRM Montage: veckorapport ${date}`, html };
}
