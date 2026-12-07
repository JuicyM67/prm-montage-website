import { handleSchedule } from '@vercel/schedules';
import { query, logActivity } from '../../lib/db.mjs';
import { buildReport, renderReport } from '../../lib/report.mjs';
import { sendReport } from '../../lib/emails.mjs';
import { todayInStockholm } from '../../lib/period.mjs';

// Körs av Vercel Schedules varje måndag 08:00 (se "schedules" i vercel.json). Första måndagen i månaden
// skickas dessutom månadsrapporten (cron kan inte uttrycka "första måndagen", så det avgörs här).
// Funktionen har ingen publik adress, bara schemaläggaren kan anropa den.
export const POST = handleSchedule(async (metadata) => {
  const now = metadata.scheduledAt;
  const firstMonday = Number(todayInStockholm(now).slice(8, 10)) <= 7;
  const kinds = firstMonday ? ['weekly', 'monthly'] : ['weekly'];
  const { rows: admins } = await query(`select email from "user" where role = 'admin' and not coalesce(banned, false)`);

  const errors = [];
  for (const kind of kinds) {
    try {
      await sendToAdmins(kind, admins, metadata.executionId, now);
    } catch (err) {
      console.error(`Rapport (${kind}) misslyckades`, err);
      errors.push(kind);
    }
  }
  if (errors.length) throw new Error(`Rapportutskick misslyckades: ${errors.join(', ')}`);
});

async function sendToAdmins(kind, admins, run, now) {
  // Samma körning kan levereras två gånger, därför markeras den innan något skickas.
  const seen = await query("select 1 from activity_log where action = 'report.sent' and meta->>'run' = $1 and meta->>'kind' = $2", [run, kind]);
  if (seen.rows.length) return;

  const { subject, html } = renderReport(await buildReport(kind, { now }));
  await logActivity({ action: 'report.sent', subject: `${admins.length} administratörer`, meta: { run, kind } });

  const results = await Promise.allSettled(admins.map((a) => sendReport({ to: a.email, subject, html })));
  const failed = results.filter((r) => r.status === 'rejected');
  if (failed.length) {
    console.error('Utskick misslyckades', failed.map((f) => String(f.reason)));
    throw new Error(`${failed.length} av ${admins.length} utskick misslyckades`);
  }
}
