# badger.fit

The website for [Badger](https://badger.fit), a workout tracker for iPhone and Android. It is a
static [Astro](https://astro.build) site on GitHub Pages: the home page, help, guides, programs,
calculators and legal pages.

**Pushing `main` publishes the site.** There is no staging step. Work on a branch.

## Commands

Astro needs the Node version in `engines` in `package.json`, or newer.

| Command | What it does |
| :-- | :-- |
| `npm run dev` | Local preview at `localhost:4321` |
| `npm run build` | Builds the site and its search index into `dist/` |
| `npm run test:anchors` | Unit tests: links, heading ids, navigation and the calculators' math |
| `node tool/check-dist-links.mjs` | After a build, checks every internal link and `#anchor` |
| `node tool/lighthouse-budget.mjs / /programs/` | After a build, checks pages against the Lighthouse budgets |
| `npm run sheets` | Regenerates the program spreadsheets from the `.badger` files |
| `npm run test:sheets` | Checks that the committed spreadsheets are current |

## Where things are

| Path | Contents |
| :-- | :-- |
| `src/pages/` | One file per page |
| `src/layouts/` | The page shell, and the help and guide layout with its sidebar and contents |
| `src/lib/` | Logic that has tests: navigation, heading ids, plate math, calculators, program files |
| `src/components/` | Header, footer, search, and the home page's sections |
| `src/styles/` | Theme colors, type and the shared `prose` styles |
| `public/programs/` | The programs people download, exported by the app |
| `tool/` | Checks, spreadsheet and image builders, and reports |

`CLAUDE.md` has the rules for publishing, copy, and keeping help in step with the app.
