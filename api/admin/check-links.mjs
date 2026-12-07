import { guarded, json } from '../../lib/guard.mjs';

// Kontrollerar att de externa länkarna i en post svarar. Bara vanliga publika webbadresser hämtas.
const isPublicUrl = (value) => {
  try {
    const u = new URL(value);
    return /^https?:$/.test(u.protocol) && /^[^:[\]]+\.[a-z]{2,}$/i.test(u.hostname) && !/\.(local|internal|localhost)$/i.test(u.hostname);
  } catch { return false; }
};

export const POST = guarded(async (request) => {
  const { urls } = await request.json().catch(() => ({}));
  const list = [...new Set(Array.isArray(urls) ? urls : [])].filter(isPublicUrl).slice(0, 15);
  const results = await Promise.all(list.map(async (url) => {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(8000), headers: { 'User-Agent': 'Mozilla/5.0 (compatible; linkcheck)' } });
      await res.body?.cancel();
      return { url, ok: res.ok, status: res.status };
    } catch {
      return { url, ok: false, status: 0 };
    }
  }));
  return json({ results });
});
