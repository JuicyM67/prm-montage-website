import { handleSchedule } from '@vercel/schedules';
import { query, logActivity } from '../../lib/db.mjs';
import { buildReport, renderReport } from '../../lib/report.mjs';
import { sendReport } from '../../lib/emails.mjs';

// Körs av Vercel Schedules varje måndag 08:00 (se "schedules" i vercel.json). Funktionen har ingen publik
// adress, bara schemaläggaren kan anropa den. Samma körning kan levereras två gånger, därför markeras den först.
export const POST = handleSchedule(async (metadata) => {
  const run = metadata.executionId;
  const seen = await query("select 1 from activity_log where action = 'report.sent' and meta->>'run' = $1", [run]);
  if (seen.rows.length) return;

  const { subject, html } = renderReport(await buildReport());
  const { rows: admins } = await query(`select email from "user" where role = 'admin' and not coalesce(banned, false)`);
  await logActivity({ action: 'report.sent', subject: `${admins.length} administratörer`, meta: { run } });

  const results = await Promise.allSettled(admins.map((a) => sendReport({ to: a.email, subject, html })));
  const failed = results.filter((r) => r.status === 'rejected');
  if (failed.length) {
    console.error('Veckorapport: utskick misslyckades', failed.map((f) => String(f.reason)));
    throw new Error(`${failed.length} av ${admins.length} utskick misslyckades`);
  }
});
