# Released under the AGPL, so that fixes made in other copies can come back

The app is being made ready for others to run (#84), and the public repo had no licence, so nobody could legally use or change it. On 2026-12-20 the owner decided to release it under the **GNU Affero General Public License, version 3 or any later version** (`AGPL-3.0-or-later`). The project is only lightly maintained and depends on Connectors that break when a Store changes something, so a fix made in someone else's copy is worth being able to take back. The AGPL asks for that even when the changed copy is only offered over a network; the ordinary GPL does not.

## What it covers

- **Covered**: the code, the tests and the documentation, ADRs included. Copyright (c) 2026 Nik.
- **Under their own licences**: the skills in `.claude/skills/` (MIT, and Apache-2.0 for the section of `pr` named in its `CREDITS.md`).
- **Not ours to license**: the Stores' names and data, including the recorded answers in `test/recordings/`.

## Considered options

- **MIT or Apache-2.0**: simpler, and no reason for a developer or company to stay away. Dropped because a changed copy could keep its Connector fixes to itself. It is also the harder choice to undo: a version released under MIT stays MIT, while a sole owner can still loosen the AGPL later.
- **`AGPL-3.0-only`**: dropped because moving to a later version would need the consent of every contributor.
- **A contributor agreement** giving the owner extra rights: dropped as paperwork that puts off the few contributors there may be.

## Consequences

- Contributions come in under the same licence. Once others' code is in, changing to another licence needs their consent.
- A household that runs the app unchanged has nothing extra to do. Someone who changes it and lets others use it over a network must offer those users the changed source. The More page will link to the source and the licence, with the address in one setting, so that a changed copy can point to its own.
- The licence does not stop anyone from running the app as a public service, which is something this project chose not to do itself.
- Code under a licence that does not fit the AGPL cannot be copied in.
