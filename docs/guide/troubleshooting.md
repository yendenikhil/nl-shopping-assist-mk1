# Troubleshooting

What the app says when a [Store](../../GLOSSARY.md) will not answer, and what you can do about it. The words with a capital letter are in the [glossary](../../GLOSSARY.md). How the app is used is in [using](using.md).

## Blocks

A [Block](../../GLOSSARY.md) is a Store refusing the app: it says no, shows a challenge page, or answers without data that is certainly there. Failing to reach a Store is not a Block.

- **What it does.** After a Block the app asks that Store for nothing except one health check a day, the first at least 24 hours later. When that succeeds, asking resumes.
- **A lasting Block.** After 14 days of failed health checks, or 3 blocked weekly refreshes in a row, the [Installation](../../GLOSSARY.md) stops asking that Store altogether. Every page then says "*Store* is no longer asked for prices: *reason*. Allow it again in Settings." In Settings the Store shows "[Stopped](../../GLOSSARY.md): *reason*. Tick it to ask it again." The Store disappears from search and comparisons; its data is kept.
- **What to do.** Nothing in the app can get round a Block, and it does not try. Common causes are a machine in a data centre or outside the Netherlands. An [Owner](../../GLOSSARY.md) can tick the Store again in Settings under "[Allowed](../../GLOSSARY.md) Stores"; that sends one check at once and, if the Store still refuses, leaves it off. If a Store asks you to stop, turn it off. The reasons are in [ADR-0010](../adr/0010-how-much-an-installation-asks-the-stores.md).

## "Connector broken"

Every day the app checks that each Store's [Connector](../../GLOSSARY.md) still works. When a check fails, the top of every page says "Connector broken: *Store*. Its prices and [Offers](../../GLOSSARY.md) may be out of date." On the [Trip](../../GLOSSARY.md), prices more than 14 days old are marked stale.

- It can be a Block, a Store that is down for a while, or a Store that changed its website, which needs a fix in the app.
- If the Store is back the next day, the message goes by itself.
- If the maintainer knows about it, the page says "*Store*: *text*" with a "Details" link to the issue. When a fix is out it says "A fix for *Store* is in version *x*. Update this Installation to get it." See [update and restore](update-and-restore.md).
- Otherwise open an issue on [GitHub](https://github.com/yendenikhil/nl-shopping-assist-mk1/issues) with the Store's name.

You can keep shopping meanwhile: the other Stores are compared as usual, and a Trip shows the date of an old price.

## Withdrawn

If a Store objects to the app in writing to the maintainer, its Connector is left out of the next release, and that release's notes begin with "[Withdrawn](../../GLOSSARY.md): *Store*". A Withdrawn Store shows on every page as "*Store* is withdrawn and no longer asked: *text*", with a "Why" link to the release notes. It is no longer asked, it cannot be allowed in Settings, and your data about it is kept in case it agrees and comes back. Older versions learn of it from the daily check on GitHub, unless an Owner switched that check off in Settings, in which case update to the latest version. See the [README](../../README.md#before-you-choose-stores).

## A Store starts empty

A newly chosen Store has no [Listings](../../GLOSSARY.md) until its first fill, which starts at once and takes a while. The [Getting started card](../../GLOSSARY.md) at the top of the [List](../../GLOSSARY.md) says how it goes:

- "Reading prices… about *n* min left. They appear all at once." Wait.
- "Ready: *n* products." Done.
- "No answer from *Store*. The app tries again later." The app tries 3 more times, 20 minutes apart, and then once a night. Use the other Stores meanwhile.
- "*Store* refused the app." This is a Block; see above.
- Jumbo says "Jumbo's range is never read in full. It learns the products you search for". It starts empty by design, and a search brings its products in. Its weekly refresh only re-prices those.

If the List says "There is no Store to compare at", your [Household](../../GLOSSARY.md) uses no Store that is allowed: tick one under "Stores we use", or ask the Owner to allow one.

## A forgotten password

Ask an Owner to make you a [Reset link](../../GLOSSARY.md) in Settings and open it: it lets you choose a new password once, within 24 hours. If the Owner forgot theirs, they run on the machine that hosts the app:

```sh
docker compose exec app npm run reset:link -- "Their name"
```

and open the printed path on the app's address. See [install](install.md#5-add-people). The app has no e-mail, so there is no "forgot password" message.
