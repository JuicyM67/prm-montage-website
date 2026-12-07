// Mäter hur stor del av en sidas huvudtext som även finns på andra sidor i samma grupp
// (t.ex. alla "byta-blandare-<område>"). Körs mot en färdig build (dist/).
//
//   npm run build && node scripts/check-duplication.mjs            # gränsen 15 %
//   node scripts/check-duplication.mjs --max 10 --verbose
//
// Metod: huvudinnehållet (<article class="cv-prose"> eller, på äldre sidor, kolumnen col-lg-8 — alltså utan
// header, footer, sidokolumn, recensioner och CTA-band) delas i överlappande 6-ordsfraser ("shingles"). Duplicering för en
// sida = andelen av dess fraser som finns på minst en annan sida i gruppen. Exit-kod 1 om någon grupp som
// kontrolleras överskrider gränsen.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf(name);
  return i === -1 ? fallback : args[i + 1];
};
const MAX = Number(flag('--max', 15));
const VERBOSE = args.includes('--verbose');
const REPORT_ONLY = args.includes('--report-only'); // visa bara, fail inte (för baslinje på äldre sidor)
const SHINGLE = 6;

const dist = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist');

// Grupper: sidor som är varianter av samma mall och därför riskerar att likna varandra.
// `enforce: false` = bara rapport (för grupper som ännu inte är rättade).
// `onlyFor` = (lista eller funktion) bara dessa sidor kan få bygget att fallera; övriga i gruppen räknas med som jämförelse men rapporteras bara.
const GROUPS = [
  { name: 'byta blandare × område', test: (s) => /^byta-blandare-.+/.test(s), enforce: true },
  { name: 'handyman × område', test: (s) => /^handyman-(?!stockholm$).+/.test(s), enforce: true },
  { name: 'byta lås × område', test: (s) => /^byta-las-(?!cylinder$).+/.test(s), enforce: true },
  { name: 'köksmontering × ort', test: (s) => /^koksmontering-.+/.test(s), enforce: true },
  { name: 'IKEA-köksmontering × ort', test: (s) => /^ikea-koksmontering-.+/.test(s), enforce: true },
  { name: 'VVS småjobb (fristående sidor)', test: (s) => ['byta-vattenlas', 'byta-badkar', 'byta-diskho', 'montera-bankskiva', 'byta-blandare', 'byta-handfat-kommod', 'laga-lackande-blandare', 'installera-diskmaskin', 'byta-toalettstol', 'byta-varmvattenberedare'].includes(s), enforce: true, onlyFor: ['byta-vattenlas', 'byta-badkar', 'byta-diskho', 'montera-bankskiva', 'byta-blandare'] },
  // Posterna i Montagelådan jämförs med varandra och med tjänstesidorna de länkar till; bara posterna kan fälla bygget.
  { name: 'Montagelådan', test: (s) => s.startsWith('montageladan/') || ['byta-termostat-element', 'byta-vattenlas', 'vattenlacka-stockholm', 'laga-lackande-blandare', 'montera-hyllor-tavlor-gardinstanger', 'montera-duschvagg', 'montera-tv-pa-vagg', 'handyman-stockholm', 'montera-dorr-dorrstangare', 'installera-diskmaskin', 'byta-varmvattenberedare', 'byta-toalettstol', 'koksrenovering-stockholm', 'altanbygge-i-stockholm', 'snickeri-stockholm', 'installera-tvattmaskin', 'byta-las-cylinder', 'mobelmontering-stockholm', 'montera-bankskiva'].includes(s), enforce: true, onlyFor: (s) => s.startsWith('montageladan/') },
];

const decode = (s) =>
  s.replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');

function mainText(html) {
  // Ny layout: <article class="cv-prose">…</article>. Äldre layout: kolumnen col-lg-8 (före col-lg-4).
  let a = html.indexOf('<article class="cv-prose');
  if (a === -1) a = html.indexOf('<article class="ml-prose"');
  let b = a === -1 ? -1 : html.indexOf('</article>', a);
  if (a === -1) {
    a = html.indexOf('<div class="col-lg-8">');
    b = html.indexOf('<div class="col-lg-4">', a);
  }
  if (a === -1 || b === -1) return '';
  return decode(
    html
      .slice(a, b)
      .replace(/<script[\s\S]*?<\/script>/g, ' ')
      .replace(/<style[\s\S]*?<\/style>/g, ' ')
      .replace(/<[^>]+>/g, ' '),
  );
}

const words = (text) =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);

function shingles(ws) {
  const out = [];
  for (let i = 0; i + SHINGLE <= ws.length; i++) out.push(ws.slice(i, i + SHINGLE).join(' '));
  return out;
}

if (!fs.existsSync(dist)) {
  console.error('dist/ saknas — kör npm run build först.');
  process.exit(2);
}
const pagesIn = (dir) => (fs.existsSync(path.join(dist, dir)) ? fs.readdirSync(path.join(dist, dir)) : []).filter((f) => f.endsWith('.html')).map((f) => path.posix.join(dir, f.replace(/\.html$/, '')));
const slugs = [...pagesIn(''), ...pagesIn('montageladan')];

let failed = false;
for (const g of GROUPS) {
  const members = slugs.filter(g.test).sort();
  if (members.length < 2) {
    console.log(`\n${g.name}: ${members.length} sida(or) — hoppar över`);
    continue;
  }
  const data = members.map((slug) => {
    const ws = words(mainText(fs.readFileSync(path.join(dist, slug + '.html'), 'utf8')));
    return { slug, words: ws.length, sh: shingles(ws) };
  });
  // Hur många sidor varje fras förekommer på.
  const df = new Map();
  for (const d of data) for (const s of new Set(d.sh)) df.set(s, (df.get(s) || 0) + 1);

  console.log(`\n${g.name} (${members.length} sidor, gräns ${MAX} %${g.enforce && !REPORT_ONLY ? '' : ', endast rapport'})`);
  let worst = 0;
  const counts = (slug) => !g.onlyFor || (typeof g.onlyFor === 'function' ? g.onlyFor(slug) : g.onlyFor.includes(slug));
  for (const d of data) {
    const uniq = new Set(d.sh);
    let dup = 0;
    for (const s of uniq) if (df.get(s) > 1) dup++;
    const pct = uniq.size ? (dup / uniq.size) * 100 : 0;
    if (counts(d.slug)) worst = Math.max(worst, pct);
    const over = pct > MAX;
    console.log(`  ${over ? '✗' : '✓'} ${d.slug.padEnd(40)} ${pct.toFixed(1).padStart(5)} %   (${d.words} ord)${counts(d.slug) ? '' : '  (befintlig sida, endast rapport)'}`);
    if (VERBOSE && over) {
      const shared = [...uniq].filter((s) => df.get(s) > 1).slice(0, 5);
      for (const s of shared) console.log(`        "${s}…"`);
    }
  }
  if (worst > MAX && g.enforce && !REPORT_ONLY) failed = true;
}
if (failed) {
  console.error(`\nFör mycket duplicerat innehåll (> ${MAX} %).`);
  process.exit(1);
}
console.log('\nOK');
