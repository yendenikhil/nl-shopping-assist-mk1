# Contributing

Shopping Assist NL is lightly maintained: one person looks after it in spare time. Answers can take a while, and some things will be declined. That is not a verdict on you.

## Welcome

- Fixes for a broken Connector (a Store changed its site or app).
- Bug fixes.
- Documentation.
- Small improvements.

For these, a pull request is fine without asking first.

## Issue first

Open an issue and wait for a reply before writing code for:

- A new feature.
- Any change to the data model.
- A new Store. Adding one is considered only after an issue, and nothing is promised.

## Not accepted

- Borrowing a Store's identity in a Connector ([ADR-0009](docs/adr/0009-how-connectors-identify-themselves.md)).
- Working around a block from a Store ([ADR-0007](docs/adr/0007-weekly-catalogue-refresh-from-each-store.md) and ADR-0009).
- A switch to turn login off, or trusting a network instead ([ADR-0012](docs/adr/0012-every-member-signs-in.md)).
- LLM matching ([ADR-0004](docs/adr/0004-no-llm-in-mk1.md)).

## Working on the code

Read `GLOSSARY.md` for the vocabulary, `docs/adr/` for decisions, and `CODING_STANDARDS.md` for the rules a change follows. `npm run check` must pass. Setup, running, testing and CI are in the [development guide](docs/dev/development.md); a new Store also has [its own guide](docs/dev/adding-a-store.md).

The agent setup (`.claude/`, `CLAUDE.md`) is optional: you do not need it. A pull request written with an AI is fine if its author has read it and answers for it.

## Be kind

Be kind to everyone, including the maintainer. Threads may be closed or locked. There is no separate code of conduct.

## Security

Never report a vulnerability in an issue. See [SECURITY.md](SECURITY.md).
