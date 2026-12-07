// Veckorapporten till administratörerna: de senaste 28 dagarna jämfört med de 28 dagarna före.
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
  const { rows: other } = await query(
    `select (select count(*)::int from leads where status = 'ny') as unhandled,
            (select count(*)::int from leads where created_at > now() - interval '7 days') as week,
            (select count(*)::int from reviews where source = 'website' and published = false) as pending_reviews`,
  );
  return { forms: get('form'), phone: get('phone'), email: get('email'), ...other[0] };
}

async function searchNumbers() {
  const site = process.env.GSC_SITE_URL;
  if (!googleConfigured() || !site) return null;
  // Search Console släpar några dygn.
  const period = resolvePeriod('28d', { lagDays: 3 });
  const url = `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(site)}/searchAnalytics/query`;
  const cur = { startDate: period.start, endDate: period.end };
  const prev = { startDate: period.prevStart, endDate: period.prevEnd };
  const [totals, prevTotals, queries] = await Promise.all([
    googlePost(url, cur),
    googlePost(url, prev),
    googlePost(url, { ...cur, dimensions: ['query'], rowLimit: 1000 }),
  ]);
  const rows = (queries.rows || []).map((r) => ({ query: r.keys[0], clicks: r.clicks, impressions: r.impressions, position: r.position }));
  const nonBrand = rows.filter((r) => !/\bprm\b/i.test(r.query));
  return {
    period,
    cur: totals.rows?.[0] || { clicks: 0, impressions: 0 },
    prev: prevTotals.rows?.[0] || { clicks: 0, impressions: 0 },
    top: nonBrand.filter((r) => r.clicks > 0).sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions).slice(0, 5),
    near: nonBrand.filter((r) => r.position > 8 && r.position <= 20 && r.impressions >= 20).sort((a, b) => b.impressions - a.impressions).slice(0, 5),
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

export async function buildReport() {
  const period = resolvePeriod('28d', { lagDays: 1 });
  const [leads, search, visits] = await Promise.all([
    leadNumbers(period),
    safe('Search Console', searchNumbers),
    safe('GA4', () => visitNumbers(period)),
  ]);
  return { date: todayInStockholm(), period, leads, search, visits };
}

const num = (n) => Math.round(n).toLocaleString('sv-SE');
const dec = (n) => n.toFixed(1).replace('.', ',');

function change(cur, prev) {
  if (!prev) return '<span style="color:#5F6F64;">ny</span>';
  const pct = Math.round(((cur - prev) / prev) * 100);
  const color = pct > 0 ? '#00791F' : pct < 0 ? '#B42318' : '#5F6F64';
  return `<span style="color:${color};font-weight:700;">${pct > 0 ? '+' : ''}${pct} %</span>`;
}

const row = (label, cur, prev) => `<tr>
  <td style="padding:10px 0;border-top:1px solid #E1EAE3;">${label}</td>
  <td style="padding:10px 8px;border-top:1px solid #E1EAE3;text-align:right;font-weight:700;">${num(cur)}</td>
  <td style="padding:10px 8px;border-top:1px solid #E1EAE3;text-align:right;color:#5F6F64;">${num(prev)}</td>
  <td style="padding:10px 0;border-top:1px solid #E1EAE3;text-align:right;">${change(cur, prev)}</td>
</tr>`;

const heading = (text) => `<h2 style="margin:28px 0 6px;font-size:17px;color:#101712;">${text}</h2>`;

const table = (rows) => `<table role="presentation" width="100%" style="border-collapse:collapse;font-size:14px;">
  <tr style="color:#5F6F64;font-size:12px;"><td></td><td style="text-align:right;padding:0 8px;">Nu</td><td style="text-align:right;padding:0 8px;">Före</td><td style="text-align:right;">Ändring</td></tr>
  ${rows}
</table>`;

const queryList = (items) => `<table role="presentation" width="100%" style="border-collapse:collapse;font-size:14px;">
  ${items.map((q) => `<tr><td style="padding:8px 0;border-top:1px solid #E1EAE3;">${escapeHtml(q.query)}</td><td style="padding:8px 0;border-top:1px solid #E1EAE3;text-align:right;color:#5F6F64;white-space:nowrap;">plats ${dec(q.position)} · ${num(q.clicks)} klick · ${num(q.impressions)} visn.</td></tr>`).join('')}
</table>`;

export function renderReport({ date, period, leads, search, visits }) {
  const unavailable = '<p style="font-size:14px;color:#5F6F64;">Kunde inte hämtas den här gången.</p>';
  const todo = [];
  if (leads.unhandled) todo.push(`${num(leads.unhandled)} förfrågningar är markerade som nya och väntar på svar.`);
  if (leads.pending_reviews) todo.push(`${num(leads.pending_reviews)} omdömen från sajten väntar på godkännande.`);

  const html = `<!doctype html>
<html lang="sv"><body style="margin:0;padding:24px 12px;background:#F3F8F4;font-family:'DM Sans',Arial,sans-serif;color:#101712;">
<table role="presentation" width="100%" style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:16px;padding:28px;"><tr><td>
  <p style="margin:0 0 8px;font-size:13px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;color:#009828;">PRM Montage</p>
  <h1 style="margin:0 0 6px;font-size:23px;">Månadsrapport</h1>
  <p style="margin:0;font-size:14px;color:#5F6F64;">De senaste 28 dagarna (${period.start} till ${period.end}) jämfört med de 28 dagarna före. ${num(leads.week)} nya formulär de senaste 7 dagarna.</p>
  ${todo.length ? `<div style="margin-top:18px;padding:14px 16px;background:#FEF3E2;border-radius:12px;font-size:14px;">${todo.map((t) => `<div>${t}</div>`).join('')}</div>` : ''}

  ${heading('Kontakter från sajten')}
  ${table(row('Formulär', leads.forms.cur, leads.forms.prev) + row('Klick på telefonnumret', leads.phone.cur, leads.phone.prev) + row('Klick på mejladressen', leads.email.cur, leads.email.prev))}
  <p style="margin:8px 0 0;font-size:13px;color:#5F6F64;">${num(leads.forms.google)} av formulären kom från besökare som hittade er via Google.</p>

  ${heading('Besök på sajten')}
  ${visits ? table(row('Besök totalt', visits.all.cur, visits.all.prev) + row('Varav från Google-sökning (ej annonser)', visits.organic.cur, visits.organic.prev)) + '<p style="margin:8px 0 0;font-size:13px;color:#5F6F64;">Räknar bara besökare som godkänt statistikcookies.</p>' : unavailable}

  ${heading('Synlighet i Google')}
  ${search ? table(row('Visningar', search.cur.impressions, search.prev.impressions) + row('Klick', search.cur.clicks, search.prev.clicks)) : unavailable}
  ${search?.top.length ? heading('Sökord som ger klick') + queryList(search.top) : ''}
  ${search?.near.length ? heading('Sökord nära toppen (plats 8 till 20)') + queryList(search.near) : ''}

  <p style="margin:28px 0 0;"><a href="${SITE}/admin" style="display:inline-block;background:#009828;color:#ffffff;text-decoration:none;font-weight:700;padding:13px 22px;border-radius:10px;">Öppna administrationen</a></p>
  <p style="margin:18px 0 0;font-size:12px;color:#5F6F64;">Skickas varje måndag till alla administratörer.</p>
</td></tr></table>
</body></html>`;
  return { subject: `PRM Montage: rapport ${date}`, html };
}
