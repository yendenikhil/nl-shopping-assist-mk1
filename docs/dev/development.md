# Development

How to set up, run and test the code, and what CI checks. How the code is built is in [how-it-works.md](how-it-works.md); the rules a change follows are in [CODING_STANDARDS.md](../../CODING_STANDARDS.md); the terms are in [GLOSSARY.md](../../GLOSSARY.md); the decisions are in [docs/adr/](../adr/). Before you start on anything bigger than a fix, read [CONTRIBUTING.md](../../CONTRIBUTING.md).

## Set up

You need Node.js 24.7 or later (`engines` in `package.json`) and git. Node runs the TypeScript directly, so there is no build step, and SQLite is Node's built-in `node:sqlite`, so nothing native compiles.

```sh
git clone https://github.com/yendenikhil/nl-shopping-assist-mk1.git
cd nl-shopping-assist-mk1
npm install
```

## Run it

```sh
npm run dev
```

This serves the API and the phone frontend on <http://localhost:3000> and restarts when a source file changes. The database is `data/shopping.db` (git-ignored) and is created on first start. Until an Owner exists, every start writes a setup code to the terminal; the page at `/` asks for it and makes the first Owner. Settings you may want: `PORT` (3000), `HOST` (`0.0.0.0`), `DATABASE_PATH` (`data/shopping.db`). Use another `DATABASE_PATH` to keep a scratch database apart from one you care about.

A new installation asks no Store anything until its Owner has chosen the Stores to read. The Catalogue starts empty; `npm run refresh:catalogue -- <store>|all` fills it with real requests to the Stores, one at a time, so use it sparingly while developing (the Stores' answers are what the tests' recordings are for).

Other scripts, all in `package.json`: `npm start` (no watch), `npm run fetch:offers`, `npm run check:connectors`, `npm run reset:link` (see the README) and `npm run refresh:catalogue`; the commands run once by hand and exit.

## Test

```sh
npm run check              # typecheck + the whole suite: what must pass
npm run typecheck          # tsc --noEmit
npm test                   # the suite once
npm run test:watch         # re-run on change
npx vitest run test/features/list/list-options.test.ts   # one file
```

Tests never touch the network. There are two seams (`CODING_STANDARDS.md`, rule 13; details in [how-it-works.md](how-it-works.md#writing-tests)):

- **Seam 1**, the HTTP API through `createTestApp()` in `test/support/test-app.ts`, with a fake price source and a fake clock. This is the default for a feature.
- **Seam 2**, parsers and Connectors on **recordings** in `test/recordings/`: real answers from a Store, saved as files and read with `readRecording(fileName)`. A parser test gives the recorded text to a pure function and checks what comes out; a Connector test gives its `PoliteHttp` a fake `fetch` that answers with recordings.

A recording is a real answer saved to a file, trimmed to a few products, with nothing personal in it. When a Store changes its answer, save the new answer next to the old one, make the parser read it, and keep the old test if the old shape can still occur. `test/doc-links.test.ts` fails when a relative link in the README or under `docs/` does not resolve, and `test/features/updates/notices.test.ts` validates `notices.json`.

## CI

Two workflows are in `.github/workflows/`:

- **CI** (`ci.yml`) runs on every pull request and on pushes to `main`: Node 24, `npm ci`, `npm run check`. It is the same command you run locally.
- **Release** (`release.yml`) runs only when a `vX.Y.Z` or `vX.Y.Z-rc.N` tag is pushed, never for a push to `main`. Its image build runs the full suite again (the `check` stage of the `Dockerfile`; `docker build --target check .` does the same on your machine). See [releasing.md](releasing.md).

## Contributions

A contribution comes in under the project's licence (AGPL-3.0-or-later, [ADR-0008](../adr/0008-released-under-agpl.md)), with no contributor agreement.

## When you change behaviour

A change that alters what a guide describes updates the guide in the same pull request (`CODING_STANDARDS.md`, rule 23). To add a Store, see [adding-a-store.md](adding-a-store.md).
