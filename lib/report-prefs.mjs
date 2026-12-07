import { query } from './db.mjs';

export const REPORT_KINDS = ['weekly', 'monthly'];

// Alla aktiva användare med vilka rapporter de ska få. Saknas valet (eller tabellen, om db/schema.sql
// inte körts än) får administratörer båda rapporterna och övriga ingen.
export async function usersWithReports() {
  const { rows: users } = await query(`select id, email, role, coalesce(banned, false) as banned from "user"`);
  let prefs = [];
  try {
    prefs = (await query('select user_id, weekly, monthly from report_prefs')).rows;
  } catch (err) {
    if (err?.code !== '42P01') throw err;
  }
  const byUser = new Map(prefs.map((p) => [p.user_id, p]));
  return users.map((u) => {
    const p = byUser.get(u.id);
    const fallback = u.role === 'admin';
    return { ...u, reports: { weekly: p ? p.weekly : fallback, monthly: p ? p.monthly : fallback } };
  });
}

export async function setReport(userId, kind, enabled) {
  if (!REPORT_KINDS.includes(kind)) throw new Error('Okänd rapporttyp');
  await query(
    `insert into report_prefs (user_id, weekly, monthly)
     select id, coalesce(role = 'admin', false), coalesce(role = 'admin', false) from "user" where id = $1
     on conflict (user_id) do nothing`,
    [userId],
  );
  // kind är begränsad till REPORT_KINDS ovan, så kolumnnamnet kan sättas in direkt.
  await query(`update report_prefs set ${kind} = $2 where user_id = $1`, [userId, enabled]);
}
