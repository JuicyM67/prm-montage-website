import { handleSchedule } from '@vercel/schedules';
import { query } from '../../lib/db.mjs';
import { triggerDeploy } from '../../lib/deploy.mjs';

// Körs varje timme (se "schedules" i vercel.json). Har en schemalagd post passerat sitt datum utan att sajten
// byggts om för den, startas ett bygge. Annars händer ingenting. Funktionen har ingen publik adress.
export const POST = handleSchedule(async () => {
  const { rows } = await query(
    `select id, slug from posts
      where status = 'klar' and publish_at <= now() and (deployed_at is null or deployed_at < publish_at)`,
  );
  if (!rows.length) return;
  const result = await triggerDeploy(rows.map((r) => r.slug).join(', '));
  if (!result.ok) throw new Error(result.reason);
  await query('update posts set deployed_at = now() where id = any($1::int[])', [rows.map((r) => r.id)]);
});
