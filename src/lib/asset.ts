// /assets/* cachas i ett år (immutable, se vercel.json). Filer som byts ut under samma namn (t.ex. logotyper och favicons)
// får därför ett innehållshash i URL:en, så att återkommande besökare hämtar den nya versionen direkt.
// @ts-ignore node-typer finns inte i tsconfig; filen körs bara vid bygget
import { createHash } from 'node:crypto';
// @ts-ignore
import { readFileSync } from 'node:fs';
// @ts-ignore
import { join } from 'node:path';

declare const process: { cwd(): string };
export const asset = (path: string) => {
  const file = join(process.cwd(), 'public', path.replace(/^\//, ''));
  const hash = createHash('md5').update(readFileSync(file)).digest('hex').slice(0, 8);
  return `${path}?v=${hash}`;
};
