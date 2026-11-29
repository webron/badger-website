// node axe.mjs  -> JSON of violations per page/scheme
import { chromium } from 'playwright';
import fs from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const axeSrc = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const base = process.env.BASE || 'https://badger.fit';
const pages = (process.env.PAGES || '/,/promise,/about,/programs,/tools/531-calculator,/guides/,/guides/strong-alternative,/help/,/help/logging,/changelog,/glossary').split(',');
const b = await chromium.launch({ executablePath: process.env.EXE || undefined }); const res = {};
for (const scheme of ['light', 'dark']) for (const [w, h] of [[1280, 800], [390, 844]]) {
  const ctx = await b.newContext({ viewport: { width: w, height: h }, colorScheme: scheme }); const p = await ctx.newPage();
  for (const path of pages) {
    await p.goto(base + path, { waitUntil: 'networkidle' }); await p.addScriptTag({ content: axeSrc });
    const r = await p.evaluate(async () => (await axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa', 'best-practice'] })).violations.map(v => ({ id: v.id, impact: v.impact, help: v.help, nodes: v.nodes.slice(0, 6).map(n => ({ t: n.target.join(' '), s: n.failureSummary?.slice(0, 220), html: n.html.slice(0, 160) })), n: v.nodes.length })));
    res[`${path} ${w} ${scheme}`] = r;
  }
  await ctx.close();
}
await b.close(); console.log(JSON.stringify(res, null, 1));
