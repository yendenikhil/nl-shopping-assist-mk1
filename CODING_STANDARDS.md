# Coding standards

The rules code in this repo follows. The code review (`/code-review`, Standards axis) checks changes against this file. Each rule says where the details or examples are; `docs/dev/how-it-works.md` explains how things work, this file says what a change must do.

## Language and domain

1. **Use the domain's words.** Names in code, tests, API fields and UI text use `GLOSSARY.md`'s terms (List, Item, Picked, Trip, Validation, Listing, Product, Store, Offer, Offer folder, Watch, …), with the same meaning. A new term goes into the glossary first.
2. **Respect the decisions in `docs/adr/`.** For example no login (ADR-0003), no LLM (ADR-0004), Jumbo identifies itself like the other Connectors (ADR-0009) and is never crawled (ADR-0006). A change that goes against one needs a new ADR.

## TypeScript

3. **Erasable syntax only.** Node runs the TypeScript by type stripping: no `enum`, no `namespace`, no constructor parameter properties (`tsconfig.json` enforces it). how-it-works, Stack.
4. **Import local files with their `.ts` extension.**
5. **`npm run check` stays green**: typecheck and the whole test suite.

## Feature areas

6. **One folder per feature area** in `src/features/<area>/`, with a `routes.ts` router mounted in `src/app.ts` and its logic in sibling files. how-it-works, Adding a feature area.
7. **Read other areas' data through their modules, not with SQL against their tables.** The known exceptions (Matching and the catalogue around `products`) are listed in how-it-works, Adding a feature area. An import cycle between areas is solved with a small module of the owning area (as `trips/open-trip.ts`), not with SQL.
8. **Time comes from the injected clock.** Only `src/clock.ts` reads the system time; no `Date.now()`, `new Date()` or SQL `CURRENT_TIMESTAMP`/`'now'` anywhere else (`test/clock-guard.test.ts`). Timestamps are ISO 8601 strings. how-it-works, The clock.

## Migrations

9. **One SQL file per schema change**, named `YYYYMMDDHHMM_<slug>.sql` with the real current time and a slug for the change.
10. **Never edit or rename a merged migration**; add a new one. Depend only on tables from merged migrations. how-it-works, Migrations.

## Price sources and Connectors

11. **A Connector's parser is pure** (`<store>-parser.ts`: response text in, Listings and Offers out) and maps the Store's promotions onto the four mechanisms there and nowhere else (one documented exception: folder texts that need the shelf price). how-it-works, Connectors.
12. **Every request goes through `PoliteHttp`**: one at a time, at least 1 s apart, no proxies, nothing that gets around bot protection. A Connector signals failure by throwing, never by returning partial data.

## Tests

13. **Test behaviour a shopper would recognise, at the two seams.** Seam 1, the HTTP API through `createTestApp()` (the default); Seam 2, parsers and Connectors on recordings in `test/recordings/`. Only the price sources and the clock are faked. No test touches the network. how-it-works, Writing tests.
14. **Write the failing test first.** For a behaviour change or a bug, write the test at one of the seams, see it fail, then write the code that makes it pass. When a change makes an existing test wrong on purpose, update that test's expectation in the same change and say why in the commit.

## Frontend: mobile first

The app is used on a phone in the shop, so the phone layout is the base and wider screens are the enhancement. Every page and every change to `public/` follows these rules:

15. **Base styles are the phone.** Rules outside a media query are for a narrow screen (from 320 px). Wider layouts are added only with `@media (min-width: 40rem)` (the one breakpoint, in `rem`, at the end of `styles.css`). Never `max-width` queries. ([MDN: mobile first](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Responsive/Mobile_first), [web.dev: responsive basics](https://web.dev/responsive-web-design-basics))
16. **The name gets the width.** A row never puts more than three things side by side on a phone: Store badge, name, price. A row with more controls (List Items, Linked rows, Search rows with link marks) puts the controls on one line and the name on its own full-width line under them (`grid-area` in `styles.css`), and goes back to one line from 40rem.
17. **Tap targets.** At least 24 × 24 CSS px for anything tappable ([WCAG 2.2 SC 2.5.8, AA](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html)); 44 px (`--tap`) for the controls used most: quantity, remove, nav tabs, Store toggles ([Apple: 44 × 44 pt](https://developer.apple.com/design/tips)).
18. **Navigation in thumb reach.** On a phone the nav is a bottom bar of five tabs, List, Trip, Search, Offers, More ([Android: navigation bar, 3 to 5 destinations](https://developer.android.com/design/ui/mobile/guides/layout-and-content/layout-and-nav-patterns)). Review, Linked and Settings are under More (`public/more.html`), and the Review count shows on More. From 40rem the nav is the top bar with every page. A page's nav marks its Review, Linked and Settings links `class="nav-secondary"` and ends with `<a class="nav-more" href="/more.html">More</a>` (`aria-current="true"` on a page under More). Tab icons are in `styles.css` (`--icon` per link), not in the HTML.
19. **No sideways scroll.** Long names wrap (`overflow-wrap: anywhere` on `.name`); nothing has a fixed width wider than the phone. Check a page at 390 px: `document.documentElement.scrollWidth` must equal the viewport width.
20. **Text fields are 16 px or larger** (`1.05rem`), so iOS does not zoom in on focus; `text-size-adjust: 100%` stops landscape text inflation.
21. **Safe areas.** The viewport meta has `viewport-fit=cover`; the top bar, the bottom bar and the body padding use `env(safe-area-inset-*)`, so nothing sits under the notch or the home indicator. Anything sticky at the bottom (the Same item bar) sits above the bottom bar.
22. **An empty status line takes no room** (`.status:empty`), but stays in the page for screen reader announcements.

## Guides

23. **Keep the guides true.** A change that alters behaviour a guide describes (`docs/dev/how-it-works.md`, and the other guides under `docs/`) updates that guide in the same pull request. `test/doc-links.test.ts` fails when a relative link in the README or under `docs/` does not resolve.
