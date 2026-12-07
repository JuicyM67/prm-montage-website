import { query, logActivity } from './db.mjs';

// Startar ett nytt produktionsbygge via Vercels deploy hook, så att ändringar i Montagelådan syns på sajten.
// Högst ett bygge varannan minut: ett bygge som redan startats tar ändå med allt som sparats före det läst databasen.
export async function triggerDeploy(reason, userId = null) {
  const hook = process.env.DEPLOY_HOOK_URL;
  if (!hook) return { ok: false, reason: 'DEPLOY_HOOK_URL saknas i Vercel, så sajten byggs inte om automatiskt.' };
  const recent = await query("select 1 from activity_log where action = 'site.deploy' and created_at > now() - interval '2 minutes' limit 1");
  if (recent.rows.length) return { ok: false, reason: 'Ett bygge startades nyss. Prova igen om ett par minuter.' };
  const res = await fetch(hook, { method: 'POST' });
  if (!res.ok) return { ok: false, reason: `Vercel svarade ${res.status} när bygget skulle startas.` };
  await logActivity({ userId, action: 'site.deploy', subject: reason });
  return { ok: true };
}
