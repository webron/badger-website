// Renders the scroll-linked plate-loading sequence for /tools/plate-calculator/ as numbered WebP frames.
// (First built for the 2026-11-28 trial page /review/scroll-plates/, which stays parked on its branch.)
//
// The frames are drawn in code by the reel kit's Three.js barbell scene (badger-marketing
// social/tools/reel-three.js): primitives and canvas textures, no models, no AI images. Each frame
// is a pure function of t, so a re-run gives the same pack.
//
//   node tool/scroll-frames/render.mjs            both packs (desktop 1200x720, mobile 720x432)
//   MARKETING=/path/to/badger-marketing node tool/scroll-frames/render.mjs
//
// Needs badger-marketing (the reel kit), Playwright from that repo, and cwebp.
//
// Output: public/tools/plates/{lg,sm}/0001.webp ... and public/tools/plates/manifest.json
// (frame count, fps, size, and the kilograms on the bar at each frame, so the page's
// DOM counter matches the picture exactly).
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { calculatePlates, expandPlates, DEFAULT_PLATES, DEFAULT_BAR } from '../../src/lib/plates.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const site = path.resolve(here, '../..');
const marketing = process.env.MARKETING || path.join(os.homedir(), 'Development/badger-marketing');
const tools = path.join(marketing, 'social/tools');
const require = createRequire(path.join(marketing, 'package.json'));
const { chromium } = require('playwright');

const FPS = 30;
// 147.5 kg on a 20 kg bar: 63.75 kg a side. The plates come from the page's own port of Badger's
// calculator (src/lib/plates.js) with the default kg set: 25, 25, 10, 2.5, 1.25.
const TARGET_KG = 147.5;
const PER_SIDE = expandPlates(
  calculatePlates({ targetWeight: TARGET_KG, barWeight: DEFAULT_BAR.kg, plates: DEFAULT_PLATES.kg }).platesPerSide,
).map((p) => p.weight);
const PACKS = [
  { name: 'lg', width: 1200, height: 720, quality: 78 },
  { name: 'sm', width: 720, height: 432, quality: 74 },
];
const CAM = { az0: 34, az1: 22, el0: 9, el1: 13, d0: 298, d1: 312, lx: 22 };
const out = path.join(site, 'public/tools/plates');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'scroll-frames-'));

const page_html = (w, h) => `<!doctype html><html><head><meta charset="utf-8">
<style>
@font-face{font-family:Exo;src:url('${pathToUrl(path.join(site, 'public/fonts/exo2-latin-var.woff2'))}') format('woff2');font-weight:100 900}
html,body{margin:0;background:transparent}
#stage{position:relative;width:${w}px;height:${h}px}
</style></head><body><div id="stage"></div>
<script src="${pathToUrl(path.join(tools, 'vendor/three.r187.min.js'))}"></script>
<script>
  // Transparent frames, so one pack sits on the paper and the slate theme alike. THREE's exports
  // are getters, so swap the namespace for a copy whose renderer always asks for alpha.
  (function () {
    const T = window.THREE;
    class AlphaRenderer extends T.WebGLRenderer { constructor(o) { super(Object.assign({}, o, { alpha: true })); } }
    window.THREE = Object.assign({}, T, { WebGLRenderer: AlphaRenderer });
  })();
</script>
<script src="${pathToUrl(path.join(tools, 'reel-three.js'))}"></script>
<script>
  const B = ReelThree.BRAND;
  // Plate colours are the app's default kg plates (plate_calculator_models.dart), not the reel palette:
  // 25 #DC2626, 10 #16A34A, 2.5 #6B7280, 1.25 #AEB4BC.
  const spec = {
    25:   { kg: 25,   d: 45, w: 3.6, color: '#DC2626', ink: '#FFFFFF' },
    10:   { kg: 10,   d: 34, w: 2.1, color: '#16A34A', ink: '#FFFFFF' },
    2.5:  { kg: 2.5,  d: 19, w: 1.2, color: '#6B7280', ink: '#FFFFFF' },
    1.25: { kg: 1.25, d: 16, w: 1.0, color: '#AEB4BC', ink: '#1C1A16' },
  };
  const plates = ${JSON.stringify(PER_SIDE)}.map((kg) => spec[kg]);
  window.scene = ReelThree.barbellLoading({ parent: document.getElementById('stage'), left: 0, top: 0,
    width: ${w}, height: ${h}, plates, first: 0.35, gap: 0.5, slide: 0.75 });
  window.scene.renderer.setClearColor(0x000000, 0);
  // The reel camera frames a 7-plate bar in a tall reel canvas. On a wide web canvas it leaves the bar
  // small, so re-aim after each draw: closer, a slow quarter-turn from a three-quarter view (plate faces
  // readable) towards a flatter side view, eased over the whole sequence.
  const ease = (x) => (x < .5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
  window.drawFrame = (t) => {
    const s = window.scene;
    s.draw(t, 0);
    const k = ease(Math.min(1, Math.max(0, t / s.duration)));
    const az = (${CAM.az0} + (${CAM.az1} - ${CAM.az0}) * k) * Math.PI / 180;
    const el = (${CAM.el0} + (${CAM.el1} - ${CAM.el0}) * k) * Math.PI / 180;
    const d = ${CAM.d0} + (${CAM.d1} - ${CAM.d0}) * k;
    s.camera.position.set(${CAM.lx} + Math.sin(az) * Math.cos(el) * d, -2 + Math.sin(el) * d, Math.cos(az) * Math.cos(el) * d);
    s.camera.lookAt(${CAM.lx}, -2, 0);
    s.renderer.render(s.scene, s.camera);
  };
</script></body></html>`;

function pathToUrl(p) { return 'file://' + p.split(path.sep).map(encodeURIComponent).join('/'); }

async function openPage(browser, w, h) {
  const page = await browser.newPage({ viewport: { width: w, height: h } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  const file = path.join(tmp, `stage-${w}.html`);
  fs.writeFileSync(file, page_html(w, h));
  await page.goto(pathToUrl(file));
  await page.evaluate(() => window.settle());
  if (errors.length) throw new Error(errors.join('\n'));
  return page;
}

async function main() {
  let browser = await chromium.launch();
  {
    const probe = await browser.newPage();
    const ok = await probe.evaluate(() => !!document.createElement('canvas').getContext('webgl2'));
    await probe.close();
    if (!ok) {
      await browser.close();
      browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] });
    }
  }
  fs.rmSync(out, { recursive: true, force: true });
  const manifest = { fps: FPS, targetKg: TARGET_KG, barKg: DEFAULT_BAR.kg, perSide: PER_SIDE, packs: {}, kg: [] };
  for (const pack of PACKS) {
    const page = await openPage(browser, pack.width, pack.height);
    const duration = await page.evaluate(() => window.scene.duration);
    const frames = Math.round(duration * FPS);
    const dir = path.join(out, pack.name);
    fs.mkdirSync(dir, { recursive: true });
    let bytes = 0;
    const kg = [];
    for (let i = 0; i < frames; i++) {
      const t = i / FPS;
      const { png, total } = await page.evaluate((t) => {
        window.drawFrame(t);
        return { png: window.scene.canvas.toDataURL('image/png'), total: window.scene.totalKg(t, 0) };
      }, t);
      kg.push(total);
      const name = String(i + 1).padStart(4, '0');
      const pngFile = path.join(tmp, `${pack.name}-${name}.png`);
      fs.writeFileSync(pngFile, Buffer.from(png.split(',')[1], 'base64'));
      const webp = path.join(dir, `${name}.webp`);
      execFileSync('cwebp', ['-quiet', '-q', String(pack.quality), '-alpha_q', '85', '-m', '6', pngFile, '-o', webp]);
      bytes += fs.statSync(webp).size;
    }
    await page.close();
    manifest.packs[pack.name] = { width: pack.width, height: pack.height, frames, bytes };
    manifest.kg = kg;
    console.log(`${pack.name}: ${frames} frames, ${(bytes / 1024).toFixed(0)} KB (${(bytes / frames / 1024).toFixed(1)} KB a frame)`);
  }
  if (manifest.kg[manifest.kg.length - 1] !== TARGET_KG) throw new Error(`last frame shows ${manifest.kg.at(-1)} kg, expected ${TARGET_KG}`);
  fs.writeFileSync(path.join(out, 'manifest.json'), JSON.stringify(manifest) + '\n');
  await browser.close();
  fs.rmSync(tmp, { recursive: true, force: true });
}

main().catch((e) => { console.error(e); process.exit(1); });
