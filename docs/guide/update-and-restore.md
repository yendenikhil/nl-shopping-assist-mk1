# Update and restore

Updating an [Installation](../../GLOSSARY.md), the backups it keeps, and going back to an earlier version. Terms with a capital letter are in the [glossary](../../GLOSSARY.md). Run the commands in the folder with `compose.yaml`.

Coming from an earlier checkout of the code, not from this image? See "Coming from an earlier checkout" in the [`v1.0.0` release notes](https://github.com/yendenikhil/nl-shopping-assist-mk1/releases/tag/v1.0.0).

## Updating

The image is pinned to the major version (`:1`), so an update takes the newest `1.x` and never jumps to a version `2`:

```sh
docker compose pull && docker compose up -d
```

Your data is in the `data` volume and stays. An update refreshes no [Catalogue](../../GLOSSARY.md): a [Store](../../GLOSSARY.md) keeps its prices until its next weekly run. An [Owner](../../GLOSSARY.md) sees a newer release in Settings (see the daily check in the [README](../../README.md#the-daily-github-check)), and the page for each release lists what changed.

Before you update, note the version you run: Settings shows it to every [Member](../../GLOSSARY.md). You need it to roll back.

## Backups

- **Automatic.** When the app starts and a new version has migrations to run on a database that holds data, it first writes `shopping-before-migration-<time in UTC>.db`. So a plain `docker compose pull && docker compose up -d` is covered. The last 5 of these are kept. All the migrations run in one transaction: a failing one leaves the database as it was.
- **By hand.** Before anything risky, and whenever you like, while the app runs:

  ```sh
  docker compose exec app node src/cli/backup.ts
  ```

  It prints where it wrote `shopping-<time in UTC>.db`: one consistent file in `backups/` beside the database. Backups made by hand are never deleted.
- **Off the machine.** The backups are inside the volume, so a lost disk loses them too. Copy them out (and keep them off the machine):

  ```sh
  docker compose cp app:/app/data/backups ./backups
  ```

## Restoring a backup

Restoring puts the database back as it was; what changed since is lost. Stop the app first, and remove the `-wal` and `-shm` files, which belong to the database being replaced:

```sh
docker compose stop app
docker compose run --rm --no-deps app ls data/backups
docker compose run --rm --no-deps app sh -c 'cp data/backups/<backup>.db data/shopping.db && rm -f data/shopping.db-wal data/shopping.db-shm'
docker compose up -d
```

To restore a file you copied out earlier, put it back first with `docker compose cp ./backups/<backup>.db app:/app/data/backups/` (this works on the stopped app too).

## Rolling back to an earlier version

An older version cannot run on a database that a newer one has migrated. So go back in one go: restore the backup made **before** the update, and start the older image on it. Starting the newer image on that restored database would migrate it again.

1. Stop the app and put the backup in place, as above:

   ```sh
   docker compose stop app
   docker compose run --rm --no-deps app ls data/backups
   docker compose run --rm --no-deps app sh -c 'cp data/backups/shopping-before-migration-<time>.db data/shopping.db && rm -f data/shopping.db-wal data/shopping.db-shm'
   ```

2. In `compose.yaml`, change the image line to the version you were on, for example `1.0.0` (the tags are the release numbers, `1.0.0`, `1.0` and `1`):

   ```yaml
       image: ghcr.io/yendenikhil/shopping-assist-nl:1.0.0
   ```

3. Start it:

   ```sh
   docker compose up -d
   ```

To follow the newest `1.x` again later, change the line back to `:1`, and `docker compose pull && docker compose up -d`. Downloading `compose.yaml` again from the latest release does the same.

## "This database was written by a newer version"

If you start an older version on a database a newer one has migrated, the app refuses to start and writes this to the log (`docker compose logs app`):

> This database was written by a newer version: it has migrations this version does not know (…). Run the newer version again, or roll back as the README describes (restore the backup made before that update).

Either run the newer image again (set the image line back), or roll back as above. Nothing was changed: the app stops before it touches the database.
