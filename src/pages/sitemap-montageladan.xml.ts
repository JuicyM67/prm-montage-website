// Posterna i Montagelådan har en egen sitemap som byggs ur databasen (navsidan står i public/sitemap.xml).
import { getPosts } from '../lib/posts';

export async function GET() {
  const posts = await getPosts();
  const urls = posts.map((p) => `  <url><loc>https://prmmontage.se/montageladan/${p.slug}</loc><lastmod>${p.updated.toISOString().slice(0, 10)}</lastmod><priority>0.6</priority></url>`);
  return new Response(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`, {
    headers: { 'Content-Type': 'application/xml' },
  });
}
