---
name: answer-first-guides
description: The page structure for badger.fit guide pages that answer a search question (the app alternatives such as Hevy, Strong and FitNotes, import and switching guides, the program pages such as GZCLP and 5/3/1, StrongLifts). Use when writing, rewriting, auditing or scoring a page in src/pages/guides/, adding an FAQ or FAQPage JSON-LD to any page, changing a guide's H1 or opening, or asked to make a guide "answer-first", SEO-friendly or easier to find in search or AI answers.
---

# Answer-first guide pages

Decided 2026-11-29 (Ron), logged in badger-fit `docs/marketing/decisions.md`. This file is the
one source of the rules; the decision entry links here. The reference pages are
`src/pages/guides/hevy-alternative.astro` and `strong-alternative.astro`: copy their shape.

## Which pages

Guide pages someone lands on from a search: the app alternatives (Hevy, Strong, FitNotes,
FitNotes on iPhone), switching and import guides (`switching`, moving from StrongLifts,
StrongLifts 5x5 tracker), the program pages (531, GZCLP, Madcow, nSuns, Starting Strength), the
how-to guides (`machines-and-cardio`, `minimal-equipment`, `ai`) and similar pages added later.

Not for: the home page, `/promise`, `/about`, the hubs (`guides/index`, `guides/overview`) and
the short path pages a reader reaches from inside the guides (just-lifting, optimizer,
program-runner). Those keep their brand headlines.

## The structure

1. **H1 uses the reader's words.** Take them from Search Console queries when there are any
   ("strong app export data" gave "How do I export my Strong app data and keep using it?").
   A how-to question, or one whose answer is news ("Is there a FitNotes app for iPhone?": no),
   stays a question. An "Is there an app that..." question becomes a statement that answers it
   ("Badger runs Madcow 5x5 and keeps the percentages straight"): on badger.fit the answer is
   always "yes, this one", which reads oddly to someone who came from the menu (Ron, 2026-11-29).
   The opening then does not repeat the H1 or start with "Yes". The `ArticleSchema` `headline`
   is the same text as the H1.
2. **The first two sentences answer it.** The export path, what comes across, what the program
   is: no warm-up, no "this page covers".
3. **Define each term where it first appears**, in a short parenthesis: CSV, RPE, PR,
   estimated 1RM, drop set, superset, failure, top set, AMRAP. Link the glossary or a help
   anchor where one exists. The At a glance box (rule 4) is the one exception.
4. **An "At a glance" box** right under the opening: `<div class="callout">` with
   `<span class="caps">At a glance</span>` and 4 to 6 short facts (export path, import path,
   comes across, stays behind, what a second import does; for a program, days per week,
   progression, equipment). The box is a summary: a term in it may wait for its definition
   in the body.
5. **Every H2 is one question** ("What stays behind?", "Can I take my log out of Badger
   later?"). Keep the existing `id`s where other pages link to them; check with
   `grep -rn 'page-name/#' src/`.
6. **Name sources.** Another app's export steps cite that app's own help article, with the
   link. A program cites its author or original post.
7. **3 or 4 FAQs at the end**, under `<h2 id="questions">Questions</h2>`, rendered from one
   `faq` array in the frontmatter that also feeds `<FaqSchema slot="head" faq={faq} />`
   (`src/components/FaqSchema.astro`). Never paste a second FAQPage script block. A program
   page with more FAQs trims to the 4 a lifter would ask; drop "What does Badger cost?".

Leave the `<title>` (HelpLayout `title`) alone unless the task is about titles: it targets
the "X alternative" search, and a title change is its own decision. Bump `dateModified`.

## Facts and claims

- Check every claim about Badger against badger-fit at the **live release tag**
  (`git -C ../badger-fit tag`, the release in `docs/project_status.md`), never against `main`
  or a feature branch: site `main` describes what is in the stores. Record each check, with the
  file and the date, in the page's header comment, as the reference pages do.
- Check another app's export steps by hand in Claude in Chrome against its help article.
  Help sites (Hevy's Zendesk) return 403 to scripts, and a search extract is not a source.
- No claims about a competitor's pricing, accounts or feature set. Say what Badger does and
  what it doesn't do. Keep the trademark fineprint section.
- Do not lead with free, no subscription, no ads or privacy (decisions.md standing rule 1). An
  FAQ may answer "Do I need an account?" plainly.
- Never mention the Badger MCP.

## Before publishing

```bash
../badger-fit/tools/prose_check.py src/pages/guides/<page>.astro
npm run build && npm run test:anchors
```

The prose check flags the trademark fineprint line on every alternative page; that flag is
expected. Score the page against the rubric below and put the before and after in the PR.

## Rubric (0 to 2 each, out of 14)

1. H1 is a lifter's phrase (2 for a question that follows rule 1, 1 for a statement H1). 2. The first two sentences answer it. 3. Terms are defined.
4. A dense fact summary near the top. 5. Named sources. 6. One question per H2.
7. 3 or 4 FAQs plus FAQPage JSON-LD.

The reference pages score 13 (one external source each). Below 11 means the page is not done.
