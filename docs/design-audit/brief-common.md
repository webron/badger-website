# Prototype brief: rules shared by all three directions

Repo: the badger.fit Astro site, worktree `/Users/ron/Development/badger-website/.claude/worktrees/design-audit-e8dad6`.
Badger is a workout and strength tracker phone app (Android and iOS). The site sells the app
(home) and answers lifters' questions (guides, help). You build ONE redesign direction as two
real pages, so Ron (product owner) can compare directions. These are prototypes on a branch:
nothing here goes live.

## Where your files go (Do not touch anything else)

- Your direction letter is `X` (a, b or c; given in your task).
- Pages: `src/pages/review/redesign-7f3k/X/index.astro` (home) and
  `src/pages/review/redesign-7f3k/X/stronglifts-5x5-tracker.astro` (guide).
- Your layout, components and CSS: `src/prototypes/X/` only. Scope all CSS to your pages (a
  wrapper class or `<style>` in your own components). Do NOT import `src/styles/home.css` or
  edit `src/styles/*`, `src/components/*`, `src/layouts/*`, any other page, or another
  direction's folder. You MAY import existing components read-only (`BadgerMark`,
  `StoreBadges`, `home/HomeScreen`, `home/RestBar`, `ArrowGlyph`) and `src/store-links.ts`.
  `src/styles/badger-tokens.css` (brand colour primitives) may be imported read-only.
  `BaseLayout.astro` imports `global.css`; you may use BaseLayout (pass `noindex`) and override
  inside your wrapper, or write your own `<html>` shell in `src/prototypes/X/` that copies its
  `<head>` essentials (charset, viewport, CSP meta, fonts preload, theme script). Either way:
  `<meta name="robots" content="noindex, nofollow">` and `data-pagefind-ignore="all"` on `<body>`
  or the main wrapper.
- Static assets you add: `public/review/redesign-7f3k/X/` only.

## How to build and look (the Mac must never build)

NEVER run npm, npx, node, astro, vite or esbuild on this Mac: it kernel-panics. The build runs
on a remote Linux box through one script, from the worktree root:

```bash
docs/design-audit/scripts/proto X /review/redesign-7f3k/X/,/review/redesign-7f3k/X/stronglifts-5x5-tracker/
```

It builds the whole site remotely (about 20 s), then writes screenshots to
`docs/design-audit/proto-shots/X/` named `review_redesign-7f3k_X[_stronglifts-5x5-tracker]-<d|m>-<light|dark>-<fold|full>.png`
(d = 1280x800, m = 390x844 at 2x). A build error prints the log tail. Optional 3rd and 4th
arguments narrow sizes (`d` or `m`) and schemes (`light` or `dark`) for a faster loop. Read the
PNGs to look at your work (crop tall ones with `magick in.png -crop 1280x1600+0+0 +repage
-resize 60% out.png`, output under `/private/tmp/claude-501/proto-X/`). Look at every page at
d and m, light and dark, before you finish. Do not run any dev server.

## Truth rules (binding)

- Every app screen you show is a real screenshot already in the repo
  (`public/assets/screenshots/**`, used through `home/HomeScreen` or `<img>`), or one copied
  from `/Users/ron/Development/badger-marketing/social/brand/app/*.png` into your public folder
  (convert to webp with `cwebp -q 80` or `magick`, max 900 px wide). No AI-generated images, no
  stock photos, no mockup UI that the app does not have, no invented numbers about users,
  ratings, downloads or reviews, no testimonials.
- If you draw app UI in HTML (only where your direction says so), it must match the real app:
  copy look and numbers from a real screenshot, and program numbers must follow the real rules
  (StrongLifts 5x5 in Badger: workouts A and B alternate; A = squat, bench press, barbell row 5x5;
  B = squat, overhead press 5x5, deadlift 1x5; +2.5 kg per successful session, +5 kg on deadlift;
  three misses in a row drop the weight 10%; stall ladder 5x5 then 3x5 then 1x5; work sets rest
  3:00 on new copies of the routine). The rest bar must be the existing `home/RestBar` component
  (it is built to match the app exactly; do not restyle it).
- Phone screens take the theme OPPOSITE to the page (dark app screens on a light page, light
  screens on a dark page); `home/HomeScreen` already does this with the classes
  `.scr-on-paper` / `.scr-on-slate`, whose show/hide CSS lives in `src/styles/home.css`
  (lines 95-130): copy those rules into your own CSS, keyed to your theme switch.
- Copy: reuse existing text from `src/pages/index.astro` and
  `src/pages/guides/stronglifts-5x5-tracker.astro` (read both fully). You may cut, reorder and
  shorten, and write short new headings or captions, but add no new product claims. Never lead
  with free, no subscription, no ads or privacy (they may appear once, low on the page, with
  the `/promise/` link). StrongLifts is someone else's trademark: phrase everything as
  compatibility, keep the guide's closing trademark note. US English, no em or en dashes, no
  curly quotes in source text.
- Never mention an MCP server or AI connector.
- Real links: store links from `src/store-links.ts` through `StoreBadges`; internal links to
  real pages (`/guides/...`, `/help/...`, `/programs/`, `/promise/`). Guide downloads:
  `/programs/stronglifts-5x5.badger` exists; the sheet component is `SheetDownload` (read it).

## Quality floor (applies to every direction)

- Body text at least 16 px (17-18 px preferred on long reading), line length 60-75 characters,
  text contrast at least 4.5:1 in both themes (check with
  `python3 /Users/ron/.claude/plugins/cache/ux-ui-agent-skills/ux-ui-agent-skills/2.9.8/scripts/contrast.py`),
  nothing readable under 12 px except legal small print.
- Light and dark themes both designed (respect `prefers-color-scheme`; a toggle is optional).
- Works at 320, 390 and 1280 px wide with no horizontal scroll. Primary buttons at least 44 px
  tall, every link and control at least 24 px, visible focus ring.
- Fonts: only the self-hosted `Exo 2` and `Literata` in `/fonts/` (already loaded by
  `global.css` via BaseLayout; if you write your own shell, copy the `@font-face` blocks). No
  font CDN, no external requests of any kind.
- Images: `width`/`height` attributes on every `<img>`, `loading="lazy"` below the fold, one
  eager hero image at most. No layout shift.
- `prefers-reduced-motion`: no motion beyond the rest bar's own behaviour.
- One `<h1>` per page, headings in order, landmarks (`header`, `main`, `footer`), alt text on
  every meaningful image.

## When you finish

Reply with: the files you created, the four screenshot paths that best show the home and guide
(d-light fold, m-dark fold of each), and a 6-line note: what the direction changes, what you
could not do and why. Do not commit, do not push, do not write a report file.
