# Releasing

How to cut a release. The mechanics are in `.github/workflows/release.yml`; the decisions behind the notices are in [ADR-0015](../adr/0015-installations-read-notices-from-github.md) and [ADR-0009](../adr/0009-how-connectors-identify-themselves.md).

## Tags

Pushing a tag that matches `v*.*.*` publishes. Nothing else does, a push to `main` included.

| Tag | Image tags on `ghcr.io/yendenikhil/shopping-assist-nl` | GitHub Release |
| --- | --- | --- |
| `vX.Y.Z` | `X.Y.Z`, `X.Y`, `X` and `latest` | a release, with generated notes |
| `vX.Y.Z-rc.N` | `X.Y.Z-rc.N` only | marked as a **pre-release** |

A tag with a `-` in it is a candidate. Pre-releases are skipped by GitHub's `/releases/latest`, so an Installation's update check (ADR-0015) never counts a candidate as a newer version, and `:1` and `:latest` do not move.

Steps:

1. `main` is green (the CI workflow) and `package.json`'s `version` is the version you are about to tag (the User-Agent and the version in Settings read it).
2. `git tag vX.Y.Z-rc.1` (or `vX.Y.Z`) and `git push origin <tag>`.
3. Watch the Release workflow. It runs the whole test suite inside the image build, on each architecture (amd64 and arm64), before anything is pushed; a failing test stops the release.
4. Edit the release notes (below), and if a Connector is left out, the `Withdrawn` section goes first.
5. Pull the image on a machine and see it start.

The notes are generated from the merged pull requests (`--generate-notes`); edit them on the release page afterwards (`gh release edit <tag> --notes-file <file>`).

## Withdrawn: a Connector left out

When a Store has objected in writing (ADR-0009), the next release leaves its Connector out, and the release notes **open** with a section:

```
## Withdrawn: <Store>

- Date: when the Store objected.
- The objection: that the Store objected and how (what it wrote, to whom).
- Data: what an Installation has of the Store is kept; the Store is no longer asked.
- If you run an older version: update, or turn the Store off in Settings. Installations that read notices (the default) stop asking it anyway, through the withdrawn notice (below).
- The Connector returns only if the Store agrees.
```

Do the same in the README. Also add the `withdrawn` notice in `notices.json` (below), so older versions stop asking.

## `notices.json`

`notices.json` at the root of `main` is read once a day by every Installation that has the update check on. It is changed only through a pull request, and CI validates it (`test/features/updates/notices.test.ts`, part of `npm run check`). Every Installation reads it the next morning, so a careless change reaches all of them. An entry that is wrong is dropped by the app and fails CI.

```json
{
  "format": 1,
  "stores": {
    "dirk": {
      "broken": {
        "text": "Dirk changed its site; prices are not updating.",
        "issue": "https://github.com/yendenikhil/nl-shopping-assist-mk1/issues/999",
        "fixedIn": "v1.0.2"
      },
      "withdrawn": {
        "text": "Dirk objected to this app asking its site. It is no longer asked.",
        "releaseNotes": "https://github.com/yendenikhil/nl-shopping-assist-mk1/releases/tag/v1.1.0"
      }
    }
  }
}
```

- The key is a Store code the code knows (`ah`, `jumbo`, `dirk`, `vomar`).
- Two kinds per Store. **`broken`**: `text`, `issue` (an issue in this repo) and optionally `fixedIn` as `vX.Y.Z`. **`withdrawn`**: `text` and `releaseNotes` (a page in this repo, usually the release). A `withdrawn` notice stops every version that reads it from asking that Store, so write one only when a release leaves the Connector out.
- Text is plain text (at most 300 characters; no markup or links in it). Links are kept only when they point into `github.com/yendenikhil/nl-shopping-assist-mk1`, over https.
- **The format may only grow.** Old versions read `main` long after they are released and ignore the whole file if they do not know its `format` number. Never rename or drop a field; add new ones as optional.
- To remove a notice (the Store agreed, or the problem is fixed), delete the entry in a pull request. A Store that was withdrawn becomes allowable again but does not restart; an Owner allows it (ADR-0015).

## Guides still true?

Before every release, read the guides under `docs/` and the README against the code and the release workflow, and fix what is no longer true. For a **major** release, also follow the README from nothing on a cold VM (a fresh machine with only Docker and no earlier state), as a stranger would, and fix what stumbles.

## First public release: checklist

A one-off, for v1.0.0. Remove it from this guide once it is done.

1. **Candidate.** Tag `v1.0.0-rc.1` and push it. Once the Release workflow is green, check the pre-release is on the releases page, that `:1.0.0-rc.1` exists and that `:1` and `:latest` do not.
2. **The tester.** Pick someone who is not a developer and has not seen the app. Send them a message with: the README as it is at the `-rc` tag (a link to the file at that tag, not `main`); that they use `:1.0.0-rc.N` in the compose file instead of `:1`; that their Installation asks the Stores for prices when they choose them and they carry that risk (ADR-0009), so they may prefer to choose only some Stores; and that you will not help until they have tried.
3. **Pass criteria.** From the README alone, on their machine, they get the app running, make the first Owner, choose Stores, put an Item on the List and see prices, without asking you. Note how long it took.
4. **What they report.** Every step where they stopped or guessed, any error they saw (with the log: `docker compose logs app`), and anything the README said that was not true.
5. **Stumbles.** A stumble is a bug in the guide until shown otherwise: fix the guide, or the app if the guide cannot make it clear, and tag `-rc.N+1` for the next try. Stumbles that are only the tester's setup are noted in the README if they are likely to repeat. Repeat until a candidate passes without help.
6. **Announce.** Tag `v1.0.0` from the commit that passed (check `package.json` says `1.0.0`). Check that the image tags `1.0.0`, `1.0`, `1` and `latest` exist, and that the README's compose file starts from a clean machine. Edit the release notes. Then post where it should be known (the repository's description and topics, and any place the maintainer decides to announce), linking the release and the README, saying plainly that it is lightly maintained ([CONTRIBUTING.md](../../CONTRIBUTING.md)).
