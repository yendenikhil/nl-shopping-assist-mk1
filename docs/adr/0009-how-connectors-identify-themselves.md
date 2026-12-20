# Connectors name this app, and stop when a Store objects

The app is being made ready for others to run (#84), so what one owner accepted for one household had to be decided again for many (#87). Until now only Vomar's Connector sent nothing but its own name: AH's sent the identity of AH's iPhone app, Jumbo's the website's client name, Dirk's the site's `Origin` and `Referer`. On 2026-12-20 the owner decided that **every Connector tells its Store which app is asking, and a Store that says no, in its answers or in writing, is no longer asked**.

## The rule

- The User-Agent always names this app, its version and the repo: `nl-shopping-assist/<version> (+https://github.com/yendenikhil/nl-shopping-assist-mk1)`. It is the same for every installation and holds nothing about the household.
- A Connector never claims to be another program, device or website.
- A value that belongs to a Store's own app or site is sent only when the interface does not answer without it, and is listed here.

| Store | Sent besides the User-Agent and content type | Borrowed from the Store |
| --- | --- | --- |
| AH | `x-application: AHWEBSHOP`; client id `appie-ios` in the token request | Both: AH answers "Can not find application" and "Client not supported" otherwise |
| Jumbo | `apollographql-client-name: nl-shopping-assist`, `apollographql-client-version` with our version | Nothing: Jumbo wants a client name, not its own |
| Dirk | Nothing | Nothing |
| Vomar | Nothing | Nothing |

Tried on 2026-12-20 with ten requests in all: AH's token, product, category and Bonus overview requests, Jumbo's search and Dirk's products query answered this way. The other requests are checked when the code changes (#96); until then it still sends the old headers.

**A Store that answers only to its own app or site has blocked us.** The borrowed identity is not put back, and a contribution that does so is not accepted. That may cost a Store, even AH.

## What ships

The Connectors of all four Stores. A new installation asks no Store anything until its owner has chosen the Stores it reads; none is chosen in advance. An existing installation keeps the Stores it has.

## Who accepts the risk

- The maintainer accepts the risk of publishing the code.
- The owner of an installation accepts the risk of fetching: a block, and what a Store's terms say. They are told in the README, and where they choose Stores. There is no disclaimer to click through.

Jumbo's and Dirk's terms forbid automated reading. Whether that binds someone without an account is not settled (research in #85).

## When a Store objects in writing

- **To the maintainer, about the app**: the maintainer's household stops using that Store, and the next release leaves its Connector out, saying why in the release notes and the README. It comes back only if the Store agrees. Installations already running stop asking that Store through the daily notices check (ADR-0015, which replaces what this said before).
- **To one household**: that household turns the Store off and is asked to report it. The Connector stays for the others, unless the objection is about the app itself.

## Considered options

- **Keep AH's iPhone identity because it works**: dropped. A "false identity" is the closest any Connector came to a criminal provision, and it turned out not to be needed.
- **Every Store on by default**: one step less at first start, but then nobody has chosen to contact a Store that forbids it.
- **Leave out the Stores whose terms forbid automated reading**: dropped. Nothing found requires it, and a comparison without Jumbo is worth much less.

## Consequences

- A Store can see what this app is, reach the maintainer, and block every installation with one rule.
- ADR-0007's "one deliberate exception" no longer holds, and ADR-0006 was wrong that Jumbo needs its website's client name. Both now point here.
- What happens to a Store's Listings and Items when an owner turns it off is still open (#84).
