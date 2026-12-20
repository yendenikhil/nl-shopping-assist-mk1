# Each installation asks little, at its own time, and holds back when refused

The app is being made ready for others to run (#84). The limits it had were made for one installation: every one would ask at the same moment, requests made by hand had none, and after a block most requests still went out. A limit also cannot be changed from here in an installation that is already running. On 2026-12-20 the owner decided the following (#88).

## What an installation asks

- **It fetches for itself.** No price file is published for installations to share. (Sharing Product links is a separate decision.)
- **Its own times.** Each installation draws them at random once and keeps them; there is no setting to change them. The daily health check and Offer fetch fall between 06:00 and 09:00, the health check first. The weekly Catalogue refresh is on one night of the week, starting between 00:00 and 05:00, so that a network failure can still be retried before 06:00. All times are Europe/Amsterdam.
- **First fill.** A newly chosen Store with no Listings is filled at once, whatever the hour. Turning a Store off and on again does not fill it a second time.
- **By hand.** No web route runs a Catalogue refresh or an Offer fetch; the commands stay. The refresh command refuses a Store refreshed successfully in the last 24 hours.
- **Price checks** leave out a Listing fetched live in the last 15 minutes.
- **Ceiling.** 2,000 requests per Store per day, not a setting. Reaching it stops requests to that Store until the next day, and the app says so.
- **One pace.** The server, the scheduler and the commands share the 1 s between requests to a Store, and the block record below.

## When it holds back

- **A block** (ADR-0007 says what counts) stops every request to that Store except one health check a day, the first at least 24 hours later. Once it succeeds, everything resumes; the weekly refresh waits for its next night.
- **A lasting block.** After 14 days of failed health checks, or 3 blocked weekly refreshes in a row, the installation stops asking that Store altogether, says so on screen, and waits for the owner to turn it on again.
- **A failed Offer fetch** retries only the failed Store, and only after a network failure.
- **A forgotten installation.** When nobody has opened the app for 4 weeks, the weekly refresh pauses. The daily health check and Offer fetch go on, so Offer notifications still arrive. After someone opens the app again, the refresh waits for its usual night.

The maintainer's installation follows the same rules.

## Considered options

- **A published price file** that installations download: far fewer requests, but republishing the Stores' prices was the highest legal risk in the research (#85).
- **The same fixed times everywhere, or times the owner can set**: either lets the installations pile onto one hour.
- **Always Friday night, spread over hours only**: with 100 installations at about 1,200 requests each, over 5 requests a second across the Stores; spread over the week, under 1.
- **Keep asking after a block, as before**: bearable from one installation, not from many.

## Consequences

- A household's full Catalogue may be refreshed on any night, not before the weekend. The Listings of the List are still fetched daily.
- A Store switched off by a lasting block stays off after a fix is released, until the owner turns it on.
- Replaces the fixed refresh time and the list of requests still sent after a block in ADR-0007 and ADR-0006.
- Not yet built: until it is, the code runs on the old times and limits.
