// Publicerade poster i Montagelådan, hämtade ur databasen vid bygget så att sidorna förblir statiska.
// Utan databas (eller om den inte svarar) byggs sajten utan poster.
// @ts-ignore – delad vanlig JS
import { cleanHtml, unlinkUnpublished } from '../../lib/posts-html.mjs';

declare const process: { env: Record<string, string | undefined> };

export interface Post {
  slug: string;
  title: string;
  description: string;
  html: string;
  heroImage: string;
  heroAlt: string;
  services: string[];
  faqs: { q: string; a: string }[];
  published: Date;
  updated: Date;
}

let cache: Promise<Post[]> | undefined;

async function load(): Promise<Post[]> {
  const url = process.env.DATABASE_URL || (import.meta.env as Record<string, string | undefined>).DATABASE_URL;
  if (!url) return [];
  process.env.DATABASE_URL = url;
  try {
    // @ts-ignore – lib/db.mjs är vanlig JS som delas med API-funktionerna
    const { query } = await import('../../lib/db.mjs');
    const result: any = await Promise.race([
      query(`select slug, title, description, body_html, hero_image, hero_alt, services, faqs, publish_at, updated_at
               from posts where status = 'klar' and publish_at <= now() order by publish_at desc, id desc`),
      new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 8000)),
    ]);
    const live = new Set<string>(result.rows.map((r: any) => r.slug));
    console.log(`[posts] ${live.size} publicerade poster`);
    return result.rows.map((r: any) => ({
      slug: r.slug,
      title: r.title,
      description: r.description,
      html: unlinkUnpublished(cleanHtml(r.body_html), live),
      heroImage: r.hero_image,
      heroAlt: r.hero_alt,
      services: r.services ?? [],
      faqs: r.faqs ?? [],
      published: new Date(r.publish_at),
      updated: new Date(Math.max(new Date(r.updated_at).getTime(), new Date(r.publish_at).getTime())),
    }));
  } catch (err) {
    console.warn('[posts] kunde inte läsa poster ur databasen:', (err as Error).message);
    return [];
  }
}

export const getPosts = (): Promise<Post[]> => (cache ??= load());

export const svDate = (d: Date) =>
  new Intl.DateTimeFormat('sv-SE', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Stockholm' }).format(d);
