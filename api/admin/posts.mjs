import { query, logActivity } from '../../lib/db.mjs';
import { guarded, json } from '../../lib/guard.mjs';
import { cleanHtml } from '../../lib/posts-html.mjs';
import { triggerDeploy } from '../../lib/deploy.mjs';
import { servicePages } from '../../lib/service-pages.mjs';

// Montagelådan i admin. Alla inloggade får skriva och redigera; bara administratörer får ta bort utkast.
const isLive = (p) => p.status === 'klar' && p.publish_at && new Date(p.publish_at) <= new Date();
const knownServices = new Set(servicePages.map(([slug]) => slug));
const text = (v, max) => String(v ?? '').trim().slice(0, max);

export const slugify = (s) =>
  s.toLowerCase().replace(/[åä]/g, 'a').replace(/ö/g, 'o').replace(/é/g, 'e')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);

function read(body) {
  const publishAt = body.publish_at ? new Date(body.publish_at) : null;
  const heroImage = text(body.hero_image, 500);
  return {
    title: text(body.title, 120),
    slug: slugify(text(body.slug, 120) || text(body.title, 120)),
    description: text(body.description, 300),
    body_html: cleanHtml(String(body.body_html ?? '').slice(0, 100000)),
    hero_image: /^(\/assets\/|https:\/\/[a-z0-9.-]+\.public\.blob\.vercel-storage\.com\/)/i.test(heroImage) ? heroImage : '',
    hero_alt: text(body.hero_alt, 200),
    services: (Array.isArray(body.services) ? body.services : []).filter((s) => knownServices.has(s)).slice(0, 6),
    faqs: (Array.isArray(body.faqs) ? body.faqs : [])
      .map((f) => ({ q: text(f?.q, 200), a: text(f?.a, 1500) }))
      .filter((f) => f.q && f.a).slice(0, 12),
    status: body.status === 'klar' ? 'klar' : 'utkast',
    publish_at: publishAt && !Number.isNaN(publishAt.getTime()) ? publishAt.toISOString() : null,
  };
}

// Det som måste finnas innan en post får schemaläggas eller publiceras.
function missing(p) {
  const out = [];
  if (!p.title) out.push('rubrik');
  if (!p.description) out.push('beskrivning');
  if (!p.body_html.replace(/<[^>]+>/g, '').trim()) out.push('brödtext');
  if (p.hero_image && !p.hero_alt) out.push('bildtext (alt)');
  if (!p.publish_at) out.push('publiceringsdatum');
  return out;
}

export const GET = guarded(async (request) => {
  const id = Number(new URL(request.url).searchParams.get('id'));
  if (id) {
    const { rows } = await query('select * from posts where id = $1', [id]);
    return rows.length ? json({ post: rows[0] }) : json({ error: 'Posten finns inte.' }, 404);
  }
  const { rows } = await query(
    `select p.id, p.slug, p.title, p.status, p.publish_at, p.updated_at, u.name as updated_by_name
       from posts p left join "user" u on u.id = p.updated_by
      order by coalesce(p.publish_at, p.updated_at) desc`,
  );
  return json({ posts: rows });
});

async function save(request, user) {
  const body = await request.json().catch(() => ({}));
  const id = Number(body.id) || null;
  const before = id ? (await query('select * from posts where id = $1', [id])).rows[0] : null;
  if (id && !before) return json({ error: 'Posten finns inte.' }, 404);

  const p = read(body);
  // Adressen låses när posten har varit publicerad, så att länkar och Googles index inte bryts.
  if (before && (isLive(before) || before.deployed_at)) p.slug = before.slug;
  if (!p.title || !p.slug) return json({ error: 'Posten behöver en rubrik.' }, 400);
  if (p.status === 'klar' && missing(p).length) return json({ error: `Fyll i ${missing(p).join(', ')} först.` }, 400);

  const values = [p.slug, p.title, p.description, p.body_html, p.hero_image, p.hero_alt, p.services, JSON.stringify(p.faqs), p.status, p.publish_at, user.id];
  let saved;
  try {
    saved = (await query(
      id
        ? `update posts set slug=$1, title=$2, description=$3, body_html=$4, hero_image=$5, hero_alt=$6, services=$7,
             faqs=$8, status=$9, publish_at=$10, updated_by=$11, updated_at=now() where id=$12 returning *`
        : `insert into posts (slug, title, description, body_html, hero_image, hero_alt, services, faqs, status, publish_at, updated_by)
             values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) returning *`,
      id ? [...values, id] : values,
    )).rows[0];
  } catch (err) {
    if (err.code === '23505') return json({ error: 'Det finns redan en post med den adressen.' }, 409);
    throw err;
  }
  await logActivity({ userId: user.id, action: id ? 'post.update' : 'post.create', subject: saved.title });

  // Bygg om sajten om ändringen syns utåt: posten är publicerad nu, eller var det före ändringen.
  let deploy = null;
  if (isLive(saved) || (before && isLive(before))) {
    deploy = await triggerDeploy(saved.slug, user.id);
    if (deploy.ok) await query('update posts set deployed_at = now() where id = $1', [saved.id]);
  }
  return json({ post: saved, deploy });
}

export const POST = guarded(save);
export const PATCH = guarded(save);

export const DELETE = guarded(async (request, user) => {
  const id = Number(new URL(request.url).searchParams.get('id'));
  const post = (await query('select title, status, publish_at from posts where id = $1', [id])).rows[0];
  if (!post) return json({ error: 'Posten finns inte.' }, 404);
  if (post.status !== 'utkast') return json({ error: 'Bara utkast kan tas bort. Gör om posten till utkast först.' }, 400);
  await query('delete from posts where id = $1', [id]);
  await logActivity({ userId: user.id, action: 'post.delete', subject: post.title });
  return json({ ok: true });
}, { role: 'admin' });
