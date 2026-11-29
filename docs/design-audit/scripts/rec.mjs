// Records the narrated walk-through, one clip per segment, paced by the narration.
// env: BASE (http://localhost:PORT), PLAN (plan.json), DURS (durs.json {"1": 3.2, ...}),
//      OUT (dir), EXE (browser). Writes OUT/<seg>.webm and OUT/timings.json
// plan.json: {"segments":[{"name":"a-home","vp":"d"|"m","scheme":"light"|"dark","cap":"bottom"|"top",
//   "steps":[{"line":1,"url":"/x/","sel":"#id"|null,"y":0,"dy":0,"hold":0,"click":"sel"}]}]}
import { chromium } from 'playwright';
import fs from 'node:fs';

const BASE = process.env.BASE, OUT = process.env.OUT;
const plan = JSON.parse(fs.readFileSync(process.env.PLAN, 'utf8'));
const durs = JSON.parse(fs.readFileSync(process.env.DURS, 'utf8'));
fs.mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.EXE });
const timings = {};
const only = process.env.ONLY ? process.env.ONLY.split(',') : null;

const CAP_CSS = (pos, m) => `
#__cap{position:fixed;left:50%;transform:translateX(-50%);${pos}:${m ? 10 : 22}px;z-index:2147483647;
max-width:${m ? 92 : 78}%;width:max-content;background:rgba(14,13,11,.86);color:#fff;
font:600 ${m ? 14.5 : 21}px/1.38 'Exo 2',system-ui,sans-serif;padding:${m ? '8px 12px' : '11px 20px'};
border-radius:10px;text-align:center;pointer-events:none;box-shadow:0 4px 18px rgba(0,0,0,.3)}
#__cap:empty{display:none}`;

for (const seg of plan.segments) {
  if (only && !only.includes(seg.name)) continue;
  const m = seg.vp === 'm';
  const size = m ? { width: 390, height: 844 } : { width: 1280, height: 800 };
  const ctx = await browser.newContext({
    viewport: size, deviceScaleFactor: m ? 2 : 1, colorScheme: seg.scheme || 'light',
    isMobile: m, hasTouch: m,
    userAgent: m ? 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' : undefined,
    recordVideo: { dir: OUT + '/raw', size },
  });
  const css = CAP_CSS(seg.cap || 'bottom', m);
  await ctx.addInitScript((c) => {
    const add = () => { if (document.getElementById('__cap')) return; const s = document.createElement('style'); s.textContent = c; document.head.appendChild(s);
      const d = document.createElement('div'); d.id = '__cap'; d.textContent = window.__capText || ''; document.body.appendChild(d); };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', add); else add();
  }, css);
  const page = await ctx.newPage();
  const t0 = Date.now();
  let cur = null;
  const tl = [];
  // A still first frame so the clip does not open on a blank page.
  const first = seg.steps[0];
  await page.goto(BASE + first.url, { waitUntil: 'networkidle' }); cur = first.url;
  await page.evaluate(async () => { await document.fonts.ready; });
  if (first.sel || first.y) await scrollTo(page, first, true);
  await page.waitForTimeout(400);
  const lead = (Date.now() - t0) / 1000;
  for (const st of seg.steps) {
    if (st.url && st.url !== cur) {
      await page.goto(BASE + st.url, { waitUntil: 'networkidle' }); cur = st.url;
      await page.evaluate(async () => { await document.fonts.ready; });
      if (st.sel || st.y) await scrollTo(page, st, true);
      await page.waitForTimeout(250);
    }
    const text = st.caption;
    const start = (Date.now() - t0) / 1000;
    await page.evaluate((t) => { window.__capText = t; const d = document.getElementById('__cap'); if (d) d.textContent = t; }, text);
    tl.push({ line: st.line, t: start });
    const dur = durs[String(st.line)] || 3;
    const until = Date.now() + (dur + 0.15 + 0.55 + (st.hold || 0)) * 1000;
    if ((st.sel || st.y || st.dy) && !st.url_only) { await page.waitForTimeout(st.delay ?? 500); await scrollTo(page, st, false, st.ms); }
    if (st.open) { await page.waitForTimeout(700); await page.evaluate(({ sel, from, to }) => { const d = [...document.querySelectorAll(sel)]; d.slice(from, to).forEach((x) => (x.open = true)); }, st.open);
      if (st.after_dy) { await page.waitForTimeout(400); await scrollTo(page, { dy: st.after_dy }, false, 900); } }
    if (st.click) { await page.waitForTimeout(700); await page.click(st.click).catch((e) => console.error('click', e.message)); if (st.after_dy) { await page.waitForTimeout(300); await scrollTo(page, { dy: st.after_dy }, false, 900); } }
    const left = until - Date.now();
    if (left > 0) await page.waitForTimeout(left);
  }
  await page.evaluate(() => { const d = document.getElementById('__cap'); if (d) d.textContent = ''; });
  await page.waitForTimeout(500);
  const end = (Date.now() - t0) / 1000;
  const vpath = await page.video().path();
  await ctx.close();
  fs.renameSync(vpath, `${OUT}/${seg.name}.webm`);
  timings[seg.name] = { lead, end, lines: tl, vp: seg.vp };
  console.log(seg.name, 'done', end.toFixed(1), 's');
}
fs.writeFileSync(`${OUT}/timings.json`, JSON.stringify(timings, null, 1));
await browser.close();

async function scrollTo(page, st, instant, ms = 1300) {
  await page.evaluate(async ({ sel, y, dy, instant, ms }) => {
    let target = window.scrollY;
    if (sel) { const el = document.querySelector(sel); if (el) target = el.getBoundingClientRect().top + window.scrollY - (y || 0); }
    else if (typeof y === 'number' && y) target = y;
    if (dy) target = window.scrollY + dy;
    target = Math.max(0, Math.min(target, document.documentElement.scrollHeight - innerHeight));
    if (instant) { window.scrollTo(0, target); return; }
    const from = window.scrollY, d = target - from, t0 = performance.now();
    await new Promise((res) => { const f = (now) => { const p = Math.min(1, (now - t0) / ms); const e = p < .5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
      window.scrollTo(0, from + d * e); p < 1 ? requestAnimationFrame(f) : res(); }; requestAnimationFrame(f); });
  }, { sel: st.sel, y: st.y, dy: st.dy, instant, ms });
}
