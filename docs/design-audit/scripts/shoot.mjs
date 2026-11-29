// node shoot.mjs <outdir>  env BASE, PAGES (comma list), SIZES (d,m), SCHEMES (light,dark), FULL=1
import { chromium } from 'playwright';
import fs from 'node:fs';
const base = process.env.BASE || 'https://badger.fit';
const out = process.argv[2]; fs.mkdirSync(out, { recursive: true });
const pages = (process.env.PAGES || '/,/promise,/about,/programs,/tools/531-calculator,/guides/,/guides/strong-alternative,/guides/stronglifts-5x5-tracker,/help/,/help/logging,/changelog,/glossary').split(',');
const sizes = { d: [1280, 800, 1], m: [390, 844, 2] };
const b = await chromium.launch({ executablePath: process.env.EXE || undefined });
for (const scheme of (process.env.SCHEMES || 'light,dark').split(',')) for (const tag of (process.env.SIZES || 'd,m').split(',')) {
  const [w, h, dpr] = sizes[tag];
  const ctx = await b.newContext({ viewport: { width: w, height: h }, colorScheme: scheme, deviceScaleFactor: dpr });
  const p = await ctx.newPage();
  for (const path of pages) {
    await p.goto(base + path, { waitUntil: 'networkidle' });
    await p.waitForTimeout(500);
    const name = (path.replace(/\//g, '_').replace(/^_|_$/g, '') || 'home') + `-${tag}-${scheme}`;
    await p.screenshot({ path: `${out}/${name}-fold.png` });
    if (process.env.FULL !== '0') {
      const H = await p.evaluate(() => document.documentElement.scrollHeight);
      for (let y = 0; y < H; y += 500) { await p.evaluate(v => window.scrollTo(0, v), y); await p.waitForTimeout(150); }
      await p.evaluate(() => window.scrollTo(0, 0)); await p.waitForTimeout(600);
      await p.screenshot({ path: `${out}/${name}-full.png`, fullPage: true });
    }
    console.log(name);
  }
  await ctx.close();
}
await b.close();
