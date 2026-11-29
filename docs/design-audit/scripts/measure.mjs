import { chromium } from 'playwright';
const base = process.env.BASE || 'https://badger.fit';
const pages = (process.env.PAGES || '/,/promise,/about,/programs,/tools/531-calculator,/guides/,/guides/strong-alternative,/help/,/help/logging,/changelog,/glossary').split(',');
const b = await chromium.launch({ executablePath: process.env.EXE || undefined });
for (const [w, h] of [[1280, 800], [390, 844], [320, 640]]) {
  const ctx = await b.newContext({ viewport: { width: w, height: h } }); const p = await ctx.newPage();
  let bytes = 0; p.on('response', async r => { try { const l = r.headers()['content-length']; bytes += l ? +l : 0; } catch {} });
  for (const path of pages) {
    bytes = 0;
    await p.goto(base + path, { waitUntil: 'networkidle' });
    const m = await p.evaluate((w) => {
      const cs = e => e && getComputedStyle(e);
      const main = document.querySelector('main') || document.body;
      const ps = [...main.querySelectorAll('p')].filter(e => e.offsetParent && e.textContent.trim().length > 60);
      const p0 = ps[0]; const h1 = document.querySelector('h1');
      const sizes = {}; ps.forEach(e => { const k = cs(e).fontSize; sizes[k] = (sizes[k] || 0) + 1; });
      const maxCh = Math.max(0, ...ps.map(e => { const r = e.getBoundingClientRect(); return Math.round(r.width / (parseFloat(cs(e).fontSize) * 0.5)); }));
      const r = p0?.getBoundingClientRect();
      const small = [...document.querySelectorAll('a,button,input,select,summary')].filter(e => e.offsetParent).map(e => [e, e.getBoundingClientRect()]).filter(([e, r]) => r.width > 0 && (r.height < 24 || r.width < 24)).length;
      const tiny = [...document.querySelectorAll('body *')].filter(e => e.offsetParent && e.childNodes.length && [...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim()) && parseFloat(cs(e).fontSize) < 12).length;
      return { pFont: sizes, pLH: p0 && cs(p0).lineHeight, pColor: p0 && cs(p0).color, pLeft: r && Math.round(r.left), pWidth: r && Math.round(r.width), maxChApprox: maxCh, h1: h1 && cs(h1).fontSize + ' ' + cs(h1).fontFamily.split(',')[0], bodyFont: cs(document.body).fontFamily.split(',')[0], overflowX: document.documentElement.scrollWidth > w, targetsUnder24: small, textUnder12px: tiny, H: document.documentElement.scrollHeight };
    }, w);
    console.log(w, path, JSON.stringify(m), 'kB~', Math.round(bytes / 1024));
  }
  await ctx.close();
}
await b.close();
