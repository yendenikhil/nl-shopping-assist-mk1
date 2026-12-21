# Shopping Assist NL

A shopping list for a household in the Netherlands that compares prices across supermarkets. Add what you buy once and it stays on the List, ready to Pick again. The app shows what each item costs at Albert Heijn, Jumbo, Dirk and Vomar, takes any Offer into account, and splits a Trip into one list per Store so the shop you stand in has only what is cheapest there. It keeps your Price history, tells you when an item you watch is On Offer, and can send the alert to your phone through [ntfy](https://ntfy.sh).

You run your own copy (an Installation) on a machine you control, and everyone in your Household signs in with a name and a password. It is made for the phone first and works on a desktop too. The words it uses are in [GLOSSARY.md](GLOSSARY.md).

## Screenshots

| The List | A Trip | Offers |
|---|---|---|
| *screenshot to come* | *screenshot to come* | *screenshot to come* |

## How prices are fetched

Your Installation asks the Stores itself, from your machine. Nothing is shared with other Installations, and the maintainer runs no server.

- Each Store has a Connector that reads that Store's own website or app service.
- Once a week each Store's whole range is read into your Catalogue. Every day your Installation fetches the Offer folders and checks that each Connector still works. The times are drawn at random for your Installation, so Installations do not all ask at the same moment.
- A Price check on the List or a Trip asks for the current price of the Items on it.
- Jumbo is the exception: its Listings arrive as you search, and the weekly run only re-prices those.
- A new Installation asks no Store anything until an Owner has chosen the Stores. A Store you have just chosen is filled at once, and the card on the List shows how far it is.

## Before you choose Stores

This app reads prices from the Stores' own websites and app services. No Store has approved it, and any of them may block it or change its service at any time.

Jumbo's and Dirk's terms of use forbid automated reading of their sites. Whether those terms apply to someone without an account has not been settled for an app like this one; if you have an account with a Store, you may have agreed to its terms. You decide which Stores your installation reads, and you are responsible for that choice.

The app names itself to each Store, asks slowly, and stops a Store's weekly refresh when that Store blocks it. If a Store asks you to stop, turn it off and open an issue. This is not legal advice.

**Withdrawn.** If a Store objects in writing to the maintainer, the next release leaves its Connector out and its release notes open with a `Withdrawn: <Store>` section: the date, that the Store objected and how, that your data is kept and the Store is no longer asked, and what to do on an older version. A Withdrawn Store cannot be allowed. On older versions the daily check (below) tells the app to stop asking it too. The Connector comes back only if the Store agrees; your Owner then allows it again. No Store is Withdrawn today.

## Where it runs

Docker, on any machine: a Raspberry Pi, a home server, a cheap VM. It has been **tested only from a Dutch home connection**. Stores may refuse addresses of cloud providers or of other countries; the app shows that as a Block on that Store, and nothing in this app can fix it.

## Quick start

You need Docker with Compose v2.

```sh
mkdir shopping-assist-nl && cd shopping-assist-nl
curl -fsSLO https://github.com/yendenikhil/nl-shopping-assist-mk1/releases/latest/download/compose.yaml
docker compose up -d
docker compose logs app        # find the line "Setup code: ..."
```

Open `http://<the machine>:3000`, enter the Setup code, and make the first Owner, their Household and the Stores to read. This is the `compose.yaml` you downloaded:

```yaml
# Shopping Assist NL in Docker: one service, one port, one volume. The app runs its own scheduler,
# so there is no second service. Guides: docs/guide/ in https://github.com/yendenikhil/nl-shopping-assist-mk1
# Settings, all optional, in a .env file next to this one: HOST_PORT (3000) and BIND_ADDRESS (0.0.0.0).
name: shopping-assist-nl

services:
  app:
    image: ghcr.io/yendenikhil/shopping-assist-nl:1
    restart: unless-stopped
    # Everyone signs in, but Docker's published ports bypass ufw: set BIND_ADDRESS to the machine's
    # Tailscale IP (or 127.0.0.1 behind a proxy) to limit who can connect.
    ports:
      - "${BIND_ADDRESS:-0.0.0.0}:${HOST_PORT:-3000}:3000"
    volumes:
      - data:/app/data

volumes:
  # The SQLite database, its backups and the scheduler's record of runs. Survives updates.
  data:
```

It publishes the port on every address of the machine: see [install](docs/guide/install.md) to limit that, and [reach it](docs/guide/reach-it.md) before it is on the internet.

## The daily GitHub check

Once at start and once a day, the Installation asks GitHub for two things: the latest release of this repo, and `notices.json` from the `main` branch. It sends no account, token or version: GitHub sees your Installation's address and the User-Agent `shopping-assist-nl`. Members see the running version in Settings; Owners also see a newer release. A notice can say that a Connector is broken for everyone, or withdraw a Store at its request.

An Owner can switch the check off in Settings. **That also stops a withdrawal from reaching your Installation.** There is no `.env` setting for it. Details: [ADR-0015](docs/adr/0015-installations-read-notices-from-github.md).

## What to expect from the maintainer

One person looks after this in spare time. Answers can take a while, some requests will be declined, and only the latest release gets fixes. Fixes for a broken Connector are the priority. See [CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md).

## Licence

Released under the GNU Affero General Public License, version 3 or any later version (`AGPL-3.0-or-later`, see `LICENSE` and [ADR-0008](docs/adr/0008-released-under-agpl.md)). Copyright (c) 2026 Nik.

- **Covered**: the code, the tests, the documentation and the ADRs.
- **Not covered**: the skills in `.claude/skills/`, which keep their own licences, and the Stores' names and data, including the recorded answers in `test/recordings/`.
- If you change the app and let others use it over a network, offer them your changed source. The More page links to it; set `SOURCE_URL` to its address.

## Guides

- [Using the app](docs/guide/using.md): the List, the Trip, Offers, Matches, people and the Activity, from a shopper's view.
- [Troubleshooting](docs/guide/troubleshooting.md): Blocks, a broken Connector, a Withdrawn Store, an empty Store and a forgotten password.
- [Install](docs/guide/install.md): the full install, the first start and the Stores.
- [Reach it](docs/guide/reach-it.md): from your phone over Tailscale or HTTPS, and the checklist for a public address.
- [Update and restore](docs/guide/update-and-restore.md): updating, backups and rolling back.
- [How the code works](docs/dev/how-it-works.md), for developers.
