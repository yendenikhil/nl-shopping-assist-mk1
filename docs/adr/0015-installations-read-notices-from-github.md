# Installations read notices from GitHub, and a Withdrawn Store is asked by no version

The app is being made ready for others to run (#84), with no server run by the maintainer. When a Store objects in writing, the next release leaves its Connector out (ADR-0009), but an Installation still on an older version would keep asking that Store. Owners would also not hear that a Connector is broken for everyone, or that a fix is out. On 2026-12-20 the owner decided (#100) that **each Installation reads the latest release and a notices file from GitHub once a day, and a notice that withdraws a Store stops every version that reads it from asking that Store**.

## The daily check

- **What it asks.** Two requests, with no account or token: GitHub's latest release for the repo (`/releases/latest`), and `notices.json` at the root of `main`. The User-Agent is `shopping-assist-nl`, without the version. GitHub sees the Installation's address once a day.
- **When.** Once at start and once a day, at the Installation's own random time in the 06:00–09:00 window (ADR-0010). The first check waits until setup is done. A forgotten Installation keeps checking, so a withdrawal reaches it too.
- **Failures** are logged and nothing else: no retry, nothing on screen, and the last good answer is kept.
- **The Owner can turn it off** in Settings. It is on by default, and there is no `.env` setting. The README says what is sent, where, and that turning it off also stops withdrawals from reaching the Installation.

## The notices file

- **Two kinds of notice per Store.** `broken`: a short text, a link to the issue, and optionally the version that fixes it. `withdrawn`: a short text and a link to the release notes.
- **What it cannot do.** Text is shown as plain text. Links are kept only if they point into this repo on github.com. A notice names only a Store the code already knows, and it can do nothing but tell, or withdraw that Store. A compromised file can therefore at worst turn Stores off.
- **One format for years.** Old versions read `main` long after they are released, so the file carries a format number and may only grow. An app that does not know the number ignores the file.
- **Changed only through a pull request.** CI validates it on every pull request.

## Withdrawn

- **A release that leaves a Connector out** makes its Store Withdrawn. It is not Allowed and cannot be allowed. Everything is kept, as when a Store stops being used (ADR-0014). Settings and the List say why, and Items only it sells stay on the List, marked.
- **A `withdrawn` notice does the same on older versions.** Turning the check off afterwards does not undo it. The code is open, so this is good faith, not a lock.
- **When the notice leaves the file**, because the Store agreed or by mistake, the Store becomes allowable again but does not restart: an Owner allows it, and Households keep their choice (ADR-0014).
- **The release notes** open with a `Withdrawn: <Store>` section: the date, that the Store objected and how, that the data is kept and the Store no longer asked, what Owners on older versions should do, and that the Connector comes back only if the Store agrees. The README says the same.

## Who sees what

- **The running version** shows in Settings to signed-in Members, and nowhere open (ADR-0013).
- **A newer version** shows in Settings to Owners only: any newer stable release, with a warning when it is a new major that the compose file does not pin. Release candidates never count, so the release workflow marks `-rc.N` tags as pre-releases, which `/releases/latest` skips.
- **A `broken` notice** shows next to the Store's status for each Household that chooses the Store, and in Settings for Owners.
- **A fix in a newer version** puts one line on the List for Owners until the Installation runs it. A fix does not turn back on a Store that a lasting Block switched off; that stays the Owner's step (ADR-0010).
- Nothing is pushed through ntfy.

## Considered options

- **Never ask GitHub**, and leave updates to GitHub's release e-mails or tools like Diun: nothing sent from the Installation, but an old version would keep asking a Store that objected, and the maintainer could not show the Store otherwise.
- **A notice that only tells**, leaving the Owner to stop: closer to each Owner accepting the risk of fetching (ADR-0009), but most Installations would go on asking a Store that has said no.
- **Only the Releases API**, without a file: no file to maintain, but nothing can be said between releases, and withdrawing needs more than a version number.
- **Turning a Store off for good when withdrawn**, deleting its data as was done for Lidl: dropped for the reasons in ADR-0014. A Store that agrees comes back where it was.

## Consequences

- Replaces ADR-0009's "Installations already running cannot be switched off from here": they can, wherever the check is on.
- Every Installation depends on `notices.json` staying valid on `main`, so a careless change reaches all of them the next morning.
- The check, the Owner switch and the version in Settings are built (#140); showing `broken` and `withdrawn` notices is not yet, and until it is the notices are read and kept but not shown.
