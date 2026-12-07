import { guarded, json } from '../../lib/guard.mjs';
import { logActivity } from '../../lib/db.mjs';
import { buildReport, renderReport } from '../../lib/report.mjs';
import { sendReport } from '../../lib/emails.mjs';

// Skickar rapporten direkt till den inloggade administratören (för att se hur den ser ut).
export const POST = guarded(async (request, me) => {
  const body = await request.json().catch(() => ({}));
  const kind = body.kind === 'monthly' ? 'monthly' : 'weekly';
  const { subject, html } = renderReport(await buildReport(kind));
  await sendReport({ to: me.email, subject, html });
  await logActivity({ userId: me.id, action: 'report.test', subject: me.name, meta: { kind } });
  return json({ ok: true });
}, { role: 'admin' });
