# Install

The whole install, from nothing to a signed-in phone. A short version is in the [README](../../README.md#quick-start). Words with a capital letter are explained in the [glossary](../../GLOSSARY.md).

## What you need

- A machine that stays on: a Raspberry Pi, a home server or a small VM. The [Installation](../../GLOSSARY.md) runs from a Docker image built for `amd64` and `arm64`.
- Docker with Compose v2 (`docker compose version` prints a version). Node.js is not needed: it is in the image.
- It has been tested only from a Dutch home connection. A cloud machine or a foreign address may be refused by a [Store](../../GLOSSARY.md), which the app shows as a [Block](../../GLOSSARY.md) on that Store.

## 1. Download compose.yaml

Make a folder for the Installation and download the `compose.yaml` of the latest release into it:

```sh
mkdir shopping-assist-nl && cd shopping-assist-nl
curl -fsSLO https://github.com/yendenikhil/nl-shopping-assist-mk1/releases/latest/download/compose.yaml
```

It has one service (`app`), one port and one volume (`data`, holding the database and its backups, which survives every update). The image is `ghcr.io/yendenikhil/shopping-assist-nl:1`, which follows the newest `1.x` release. Releases are listed at [github.com/yendenikhil/nl-shopping-assist-mk1/releases](https://github.com/yendenikhil/nl-shopping-assist-mk1/releases).

## 2. Settings (optional)

Put them in a file called `.env` next to `compose.yaml`; Compose reads it.

| Setting | Default | What it does |
|---|---|---|
| `HOST_PORT` | `3000` | The port on the machine. |
| `BIND_ADDRESS` | `0.0.0.0` | The address the port is published on. |

The default publishes the port on **every** address of the machine, and Docker's published ports bypass `ufw`. Everyone must sign in, but the sign-in page is still open to whoever can reach the port. Unless you mean to put the machine on the internet, set `BIND_ADDRESS` to the machine's Tailscale address (or to `127.0.0.1` behind a proxy), as [reach it](reach-it.md) describes.

## 3. Start it

```sh
docker compose up -d
docker compose ps          # the app is "healthy" after about 10 seconds
```

The image's health check is `GET /api/health`, which answers `200 ok`. Logs: `docker compose logs -f app`.

## 4. The first start

Until an [Owner](../../GLOSSARY.md) exists, every start writes a [Setup code](../../GLOSSARY.md) to the log:

```sh
docker compose logs app    # look for the line "Setup code: ..."
```

Open the app in a browser (`http://<the machine>:3000`). It opens on a setup page that asks for the code, then makes the first Owner and their [Household](../../GLOSSARY.md), and lets you tick the Stores to read. Nothing is asked of a Store before you tick it, and you can change the choice later in Settings. After setup the page is gone and the code is no longer written.

An Installation that upgrades from before sign-in names its existing Household on the same page and keeps its [List](../../GLOSSARY.md).

A Store you have just chosen is filled at once; the card at the top of the List shows how far each one is. Jumbo starts empty, and its [Listings](../../GLOSSARY.md) come in as you search.

## 5. Add people

- A new [Member](../../GLOSSARY.md) joins through an [Invitation](../../GLOSSARY.md): an Owner or a Member of that Household makes the link in Settings and sends it by whatever you use to talk. It works once, for 7 days.
- A forgotten password is replaced through a [Reset link](../../GLOSSARY.md) that an Owner makes for the Member in Settings. For an Owner, run `docker compose exec app npm run reset:link -- "Name"` and open the printed path on the app's address. A link works once, for 24 hours.
- Passwords are 15 characters or more, with no other rule.

## What runs by itself

The app starts its own scheduler, so there is no second service. Its times are Europe/Amsterdam. Your Installation draws its own times once and keeps them in `timetable.json` in the data volume (delete it to draw again): the daily health check and [Offer](../../GLOSSARY.md) fetch fall between 06:00 and 09:00, and the weekly [Catalogue](../../GLOSSARY.md) refresh starts on one night of the week between 00:00 and 05:00. A job by hand:

```sh
docker compose exec app node src/cli/fetch-offers.ts
docker compose exec app node src/cli/check-connectors.ts
docker compose exec app node src/cli/refresh-catalogue.ts <store>   # ah, jumbo, dirk or vomar
```

## The daily GitHub check

Once at start and once a day the Installation asks GitHub for the latest release and for `notices.json`, sending only its address and the User-Agent `shopping-assist-nl`. An Owner can switch it off in Settings; that also stops the withdrawal of a Store from reaching the Installation. See the [README](../../README.md#the-daily-github-check).

## Next

- [Reach it](reach-it.md) from your phone away from home.
- [Update and restore](update-and-restore.md).
