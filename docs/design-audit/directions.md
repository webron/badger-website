# The three directions (specs for the prototype builders)

All three build the same two pages: the home page and the StrongLifts 5x5 guide
(`/guides/stronglifts-5x5-tracker/`), so Ron compares like with like. Shared rules:
`docs/design-audit/brief-common.md`.

Audit problems every direction must answer (from the live-site audit, 2026-11-29):

1. Guide and help body text is 14.5 px in a grey-brown secondary colour (`rgb(90,83,68)`), H1 is
   30 px: reading pages look small and quiet, most of all on phones.
2. Guides are search landing pages but wear the help-centre shell: a 40-link sidebar, no app
   picture, no install prompt in the content; on a phone, two accordions ("Browse", "On this
   page") sit above the H1.
3. Home feature phones are drawn about 276 px wide, so the app text inside is about 4 px and
   unreadable; the callout chips cover the screen titles.
4. Home desktop has large empty areas (two "split" sections with a lone phone and a short
   paragraph); about 4,500 px for six ideas.
5. Two grids site-wide: single-column pages sit left with half the screen empty at 1280 px,
   guides and help use three columns.
6. A desktop visitor cannot install a phone app from the page they are on: no QR code, no
   smart app banner for iPhone visitors.
7. 20 to 40 text labels per page are under 12 px (eyebrows, sidebar group labels).
8. Callouts use a one-sided 3 px accent left border (a generated-UI tell): use a full hairline
   border with a tinted surface instead.
9. The two store badges render at different heights (App Store about 40 px, Google Play about
   38 px): normalise them to one height in your own CSS.
10. Footer: a full-colour Instagram icon and a white AppTierList pill are the loudest things on
   an earth-toned page: make the Instagram glyph monochrome (currentColor) in your version.

---

## Direction A: "Sharper paper" (evolve what exists)

Idea: keep the identity Ron approved on 2026-11-15 (paper and slate, Literata headlines with the
teal italic second line, Exo 2 body, the stripe rule, opposite-theme phone screens, the rest bar)
and fix the system underneath it. A visitor should feel "same site, more confident".

Home (`a/index.astro`):
- Hero unchanged in content and structure (h1, lede, StoreBadges, two facts, hero phone with
  RestBar and lock-screen chip). Fix: eyebrow no longer orphans "iOS" on phones (shorter text or
  `text-wrap: balance`); on desktop add a small QR code block next to the store badges ("On a
  computer? Scan to get Badger", QR that encodes `https://badger.fit/get` is NOT available, so
  encode `https://badger.fit/` ; make the SVG with
  `qrencode -t SVG -m 1 -o public/review/redesign-7f3k/a/qr.svg 'https://badger.fit/'`, which is
  installed on the Mac; inline it or use it as an `<img>`) shown only at >= 900 px.
- "Between sets" section: replace the three small full phones with three LARGE CROPS of the
  relevant part of the real screen, so app text is readable at 1:1 or larger: crop the plate
  row from the tools screen, the timer dial from set_timer, the set list from program_day. Make
  the crops with `magick` from the 2x source PNGs in
  `/Users/ron/Development/badger-marketing/social/brand/app/` (or the webp in
  `public/assets/screenshots/home/`), both theme variants (paper and slate), into
  `public/review/redesign-7f3k/a/`. Each crop sits in a card with a rounded "screen" edge, the
  caption below. No callout chip may cover app text.
- "After the workout" + "When a lift stalls": one two-column band instead of two half-empty
  splits: each half = a cropped screen (PR chart; stall stage) above its heading and two lines.
- Keep "Bring your history" and the final CTA; the CTA's promise link gets an underline.
- Section spacing: one vertical rhythm (e.g. 96 px desktop, 64 px phone between sections); the
  page should end up roughly 30% shorter on desktop than the live one (live: 4,492 px at 1280).

Guide (`a/stronglifts-5x5-tracker.astro`):
- Article layout, not the help shell: centred 680 px reading column, body 17 px in the BODY ink
  colour (`--badger-paper-text-body` / `--badger-slate-text-body`), line-height 1.6, H1 40-44 px
  Literata, H2 26-28 px.
- Above the H1: a breadcrumb "Guides / Programs". Under the answer paragraph: the "At a glance"
  box (keep). Then a "Run it in Badger" card: a cropped real screen of a StrongLifts workout
  (use `public/assets/screenshots/today-*.webp` or the brand-folder `program_day.png` /
  `stall.png`), store badges, and the `.badger` download link. Same card again at the end.
- Contents: a short "On this page" list under the glance box (not a sidebar), collapsed into a
  `<details>` on phones. No help sidebar. Header and footer as on the live site (copy their
  look into your prototype folder or reuse `Header.astro` / `Footer.astro` read-only).
- Desktop: the reading column is centred; a slim sticky right rail (>= 1100 px) holds the
  contents list and a compact install card with the QR.

Cost to note in your reply: which existing files a rollout would change.

---

## Direction B: "Store-standard" (follow app-marketing convention)

Idea: do what Apple and Google recommend and what most top fitness-app sites do, even where it
is less distinctive: product first, device-led, one big promise per screen, the install action
always one tap away. Dark-first (slate page, paper phone screens), because most visitors see
the app in a gym and most competitor sites are dark; light theme still supported.

Home (`b/index.astro`):
- Header: logo, three links (Programs, Guides, Help), a filled "Get the app" button. On phones a
  sticky bottom install bar appears after the hero scrolls away (store badge for the visitor's
  platform if you can detect it with a tiny inline script on `navigator.userAgent`, else both;
  dismissible; never covers the footer links: add bottom padding).
- Hero: centred layout. Eyebrow, h1 "Log the set. Badger handles the rest." in Exo 2 heavy
  (800), 56-64 px desktop / 38-40 px phone, the second sentence in teal; lede; store badges at
  the official minimum size or larger (App Store badge 40 px tall minimum per Apple marketing
  guidelines); on desktop, a QR code block (see Direction A for how to make it; encode
  `https://badger.fit/`). Below: one large hero device (the training screen with the RestBar
  overlay), visible on a 390x844 phone within the first screen at least in part (the top of
  the phone must show above the fold).
- "Works with your program" strip: plain text chips of program names Badger ships (StrongLifts
  5x5, 5/3/1 Boring But Big, GZCLP, nSuns 531LP, Madcow 5x5, Starting Strength), each linking
  to its guide page (`/guides/stronglifts-5x5-tracker/`, `/guides/531-app/`, `/guides/gzclp-app/`,
  `/guides/nsuns-app/`, `/guides/madcow-app/`, `/guides/starting-strength-app/`).
- Feature tour: four full-width feature rows, alternating, each = one big device (at least
  340 px wide on desktop, full width minus gutters on phones) + eyebrow + H2 + two lines:
  rest timer and lock screen; plate math; program weights and stalls; progress and records.
- "Switching from Strong, Hevy, FitNotes or StrongLifts?" band with four cards linking to the
  switching guides.
- A short FAQ (4 questions, from facts already on the site: phones supported, account needed,
  works offline, import from other apps) as `<details>`.
- Final CTA band, footer.

Guide (`b/stronglifts-5x5-tracker.astro`):
- Hero band (slate surface): breadcrumb, H1 (Exo 2 800, 40 px desktop), the two-sentence answer,
  store badges, and on the right a device showing a real StrongLifts screen (stall or program
  day). On phones the device goes below the badges, cropped to its top half.
- Body: centred 700 px column, 17-18 px, the "At a glance" box as a card, a sticky contents
  rail on desktop >= 1100 px, an inline install card after the second H2, and a final CTA
  band. Same header/footer as B home.

---

## Direction C: "Logbook" (numbers first, distinctive)

Idea: nobody in this category shows the numbers themselves; they show gym photos and phones.
Badger's real product is the numbers on the bar. Make the page itself look like a lifter's
logbook: ruled paper, tabular numerals, plate colours, a coach's margin notes in Literata
italic. App screens appear as "attachments" clipped to the page. Distinctive, but every number
shown must be true to the program rules.

Home (`c/index.astro`):
- Page: paper background with a very faint ruled-line pattern (CSS `repeating-linear-gradient`,
  1 px lines every 32 px at about 6% ink, none in dark mode or subtler), a red-brown margin
  rule on desktop (`--badger-hue-amber` at low opacity is fine) at about 96 px from the left.
- Hero: left, the h1 and lede as today but larger (Literata 64-72 px desktop), store badges;
  right (below on phones), a "session card" drawn in HTML: a mid-program StrongLifts Workout A
  (squat 70 kg, bench press 50 kg, barbell row 50 kg, 5x5 each; each is 2.5 kg more than the
  last session that had the lift), rows of five sets with tabular numbers
  (Exo 2 with `font-variant-numeric: tabular-nums`), ticked sets in teal, the next set
  highlighted, and the real `home/RestBar` component pinned under it ("REST . THEN SET 4").
  Beside the squat row, a small plate strip for 70 kg on a 20 kg bar (25 kg per side = 1x20 +
  1x5 per side; draw plates as coloured rounded rects in IWF colours: 25 red, 20 blue, 15 yellow,
  10 green, 5 white/outlined, 2.5 and smaller grey, heights by plate size).
  A margin note in Literata italic: "+2.5 kg since Tuesday. Badger did that."
- "Between sets" as three logbook entries (no phones): plate math (an HTML plate diagram for
  102.5 kg: bar 20 + per side 25 + 15 + 1.25), timed sets (a big tabular "0:47" with a thin
  dial ring in SVG, caption "Spoken countdown, plays over your music"), program day (a table
  of 5/3/1 week 3 for a 100 kg training max: 75 / 85 / 95 kg for 5 / 3 / 1+, rounded to 2.5).
  Each entry has a small "In the app" link that opens/reveals the real screenshot (a
  `<details>` with the `HomeScreen` image) so the drawn version is backed by the real one.
- "After the workout": a real screenshot clipped to the page like an attachment (slight
  rotation of 1-2 degrees, paper-clip drawn in CSS/SVG, opposite-theme rule kept), next to a
  short annotated list.
- "Bring your history" and the final CTA as ruled entries. Footer as live.

Guide (`c/stronglifts-5x5-tracker.astro`):
- Opens with a "program sheet": a ruled table of the first two weeks (six sessions, A B A / B A B)
  for a lifter starting at squat 20, bench 20, row 30, press 20, deadlift 40 kg (StrongLifts'
  own suggested starts are empty-bar; keep these numbers and label them "Example: starting
  weights"), with +2.5 kg per session per lift and +5 kg on deadlift; then the H1 and the
  two-sentence answer as a margin-noted entry. "At a glance" becomes a ruled key-value list.
- Body: 680 px reading column, 17-18 px body ink colour, H2s in Literata with a small section
  number in the margin on desktop (like the promise page's "No 1"), real screenshots as clipped
  attachments, an install card styled as a torn-off ticket (CSS only) with store badges and the
  `.badger` download.

Dark mode for C: slate page, no ruled lines (or 3% opacity), plates keep their colours, the
margin rule becomes a faint teal.
