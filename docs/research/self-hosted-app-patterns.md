# How do similar self-hosted apps handle install, updates and login?

Researched 2026-12-20 for issue #86; every link was read that day. It feeds the decisions on accounts and signing
in and on installing and updating, and leaves both open.

**Method.** I cloned the repositories and docs of Mealie, Grocy, Tandoor, Actual Budget, Home Assistant, Immich and
Vaultwarden and read the code behind each claim; links point at the commit read. Newest releases that day: Mealie
v3.33.0, Grocy v4.8.1, Tandoor 2.7.10, Actual v26.12.0, Home Assistant 2026.12.3, Immich v4.0.0, Vaultwarden
1.37.5.

**Evidence labels.** Unmarked = the project's own docs or source. *Issue* = a user's report in the project's
tracker: it shows that a problem happens, not how often. *Tried* = I ran it here. *Unverified* = not confirmed,
listed at the end.

## Short answer

- **Install.** All but Grocy publish ready-made images for `amd64` and `arm64` on GitHub's registry (GHCR), and
  nobody asks users to build. The smallest `compose.yaml` is one service, one port and one volume (Mealie, Actual,
  Vaultwarden).
- **Update.** `docker compose pull && docker compose up -d`, with migrations run when the new version starts.
  Nobody documents a way back other than restoring a backup. Only Grocy's script and Home Assistant's own OS make
  or offer a backup as part of the update; the others tell the user to make one, and Immich also makes one daily.
- **Login.** Everyone has a login on by default. The first account is either made on a setup page (Immich, Tandoor,
  Home Assistant, Actual) or ships with a known password (Mealie, Grocy); Vaultwarden has open sign-up. Members are
  added by an administrator. Sessions on phones last from 90 days to for ever (in Grocy only with "remember me"),
  except Mealie's 48 hours. A forgotten password is solved with a command in the container, without e-mail.
- **Plain HTTP on a home network** works for an ordinary login, if the cookie is not marked `Secure`. Passkeys,
  service workers, push, the clipboard API and a real install to the home screen do not work. Apps that came to
  depend on one of those broke for their HTTP users.
- **Without new dependencies**, Node 24 hashes passwords (`crypto.scrypt`, and `crypto.argon2` since 24.7.0) and
  Hono has cookies and CSRF checks. Neither has sessions or login throttling: those are ours to write.
- **In this repo today**, two things matter for updates: the backup lives in `deploy/docker-install.sh`, so a plain
  `docker compose pull` would migrate without one; and an older version opens a newer database without complaint
  (*tried*).

## Comparison

### Install

| App | Images | Processors | Smallest compose file |
| --- | --- | --- | --- |
| Mealie | [GHCR and Docker Hub][mealie-publish] | amd64, arm64; [32-bit ARM not supported][mealie-checklist] | [1 service][mealie-sqlite], SQLite, version pinned in the example |
| Grocy | [None of its own any more][grocy-docker]; the linuxserver.io community image was [deprecated on 2026-12-19][lsio-grocy] | (linuxserver: amd64, arm64) | None official. [Unpack a zip on a PHP web server][grocy-readme] |
| Tandoor | [Docker Hub and GHCR][tandoor-build] | amd64, arm64 | [2 services][tandoor-compose] (PostgreSQL) plus a `.env` with a secret key, host names and a password |
| Actual | [Docker Hub and GHCR][actual-docker] | amd64, arm64; [Alpine also armv7, armv6][actual-release] | [1 service][actual-compose], SQLite, no required setting |
| Home Assistant | [GHCR][ha-compose]; its [recommended install][ha-container] is its own operating system | amd64, arm64; [32-bit is unsupported][ha-32bit] | 1 service, but `privileged` and host network |
| Immich | [GHCR][immich-compose] | amd64, arm64 | 4 services plus a `.env` |
| Vaultwarden | [GHCR, Docker Hub, Quay][vw-images] | amd64, arm64, [armv7, armv6][vw-bake] | [1 service][vw-compose], SQLite |

*Tried*: the six GHCR images can be read without logging in, and their manifests list the processors above.

### Update

| App | Tags offered | Migrations | Backup | Going back | Update notice |
| --- | --- | --- | --- | --- | --- |
| Mealie | `vX.Y.Z`, `latest`, `nightly` | [On start][mealie-initdb] | [User is told to][mealie-update]; made and restored in the admin page | Restore | [Admin page asks GitHub's releases][mealie-release], cached a day |
| Grocy | Zip of the latest release | [On visiting `/` or on a version change][grocy-readme] | [`update.sh` makes one][grocy-update] and deletes those over 60 days old | Restore | None found |
| Tandoor | `X.Y.Z`, `latest`, `beta`, `develop` | [On start][tandoor-boot] | [User is told to][tandoor-update]; ["no good way"][tandoor-backup] built in | ["No Downgrading"][tandoor-docker] | None found |
| Actual | `latest`, `nightly`, versions | On start | [Export in the app][actual-backup] | Not described | [The browser asks GitHub's releases][actual-versions], shown as a message |
| Home Assistant | `stable`, versions | On start | [Offered in the update dialog][ha-update] on its own OS; container users do it themselves | Restore; [refuses a newer database and says so][ha-recorder] | Update screen (own OS) |
| Immich | [`v4` (follows the major version)][immich-env], versions, `release` | On start | [Daily, last 14 kept][immich-backup]; restore in the admin page, after a restore point | [Not supported][immich-upgrade]; [refuses a newer database and says so][immich-downgrade] | [Server asks the project's own service][immich-version] |
| Vaultwarden | `latest`, `testing`, `X.Y.Z` | [On start][vw-migrate] | [User's job][vw-backup]; `vaultwarden backup` and an admin button help | Not described | [Admin diagnostics page][vw-admin] |

### Login

| App | First account | Adding people | Session | Forgotten password, no e-mail | Single sign-on or proxy | Can login be switched off? |
| --- | --- | --- | --- | --- | --- | --- |
| Mealie | [Known default][mealie-checklist]: `changeme@example.com` / `MyPassword` | Admin or invitation; open sign-up [off by default][mealie-config] | [48 h, renewed in use][mealie-faq] | [Script in the container][mealie-faq] | OIDC, LDAP, [proxy header with optional shared secret][mealie-config] | No |
| Grocy | [Known default][grocy-readme]: `admin` / `admin` | Admin | [Until the browser closes; 180 days with "remember me"][grocy-session] | No documented way found | LDAP, [proxy header][grocy-config] | [Yes, `DISABLE_AUTH`][grocy-config] |
| Tandoor | [Setup page while there are no users][tandoor-setup] | Invitation link | [1 year][tandoor-settings] | [Command in the container][tandoor-faq] | OIDC and others, LDAP, [proxy header][tandoor-auth] | No |
| Actual | Setup page: one password for the whole server | [Only with OpenID][actual-multi] | [Never expires by default][actual-config] | [Script in the container][actual-reset] | OpenID, [password in a proxy header][actual-cfgdoc] | No |
| Home Assistant | [Setup page][ha-onboarding] | Owner or administrator | [90 days unused][ha-auth] | [Command in the container][ha-locked] | [Trusted networks][ha-providers]; no OIDC among the built-in providers | Per network, still choosing a user unless `allow_bypass_login` |
| Immich | [Setup page][immich-admin]; first to register is admin | Admin | [Cookie 400 days][immich-cookie]; [dropped after 90 days unused][immich-session] | [`immich-admin reset-admin-password`][immich-cli]; admin resets the others | OIDC, passkeys (new in v4) | No (password login alone can be) |
| Vaultwarden | [Open sign-up, on by default][vw-signups] | Sign-up or invitation | [30 days; 90 on phones][vw-auth] | None found in the admin routes; they can remove two-factor, not set a password | OIDC | Admin page only |

## Plain HTTP on a home network

### What the browser does

- **Only HTTPS and the machine itself are trusted.** A [secure context][mdn-sc] needs `https`, or `localhost` and
  `127.0.0.0/8`. `http://192.168.x.x`, `http://pi.local` and a Tailscale address over HTTP are none of these.
- **A `Secure` cookie cannot be set over HTTP** ([MDN][mdn-cookie]), so a login that always sets it fails without
  an error. `SameSite=None` and the `__Host-` prefix need `Secure` too.
- **Passkeys need HTTPS and a domain name.** The spec allows [only the domain format, not an IP address][webauthn],
  and a passkey works only for the name it was made on. Someone who reaches the app by two names (LAN and public)
  needs two, or extra setup: Immich has a setting for [additional domains][immich-passkey].
- **[Service workers][mdn-sw], push, the clipboard API and the screen wake lock** are on MDN's
  [secure-context list][mdn-features]. Today `public/` uses none of them.
- **Installing to the home screen.** MDN says an installable app [must come from HTTPS or localhost][mdn-install],
  and that on Android only Chrome and Samsung Internet really install one, while the others add a shortcut. What a
  phone does with a shortcut to a plain HTTP address is *unverified*. Today `public/` has no manifest.
- **Chrome's new HTTP warning leaves home networks alone.** From Chrome 154 (planned for October 2026; I did not
  check the rollout) it [asks before opening an HTTP site][chrome-http], but by default
  [only public ones][chrome-blog], not local addresses or single-word host names. Whether a Tailscale `*.ts.net`
  name over HTTP counts as public is *unverified*.
- **Cookies ignore ports** ([cookie spec, 8.5][rfc6265bis]). On a homelab several apps share one address on
  different ports, so they see each other's cookies: a generic name such as `session` can clash, and `SameSite`
  does not separate them, because the port is not part of the site.

### What the apps do about it

- **Mealie and Immich set `Secure` per request**, when the browser came over HTTPS ([Mealie][mealie-cookie],
  [Immich][immich-cookie]). Mealie's comment explains why reading an unverified `X-Forwarded-Proto` is harmless
  here: forging it only changes the sender's own cookie.
- **Grocy sets no `Secure` flag at all** ([source][grocy-cookie]): it works everywhere and is weaker behind HTTPS.
- **Vaultwarden says HTTPS is ["pretty much required"][vw-https]**, as its web page needs the browser's crypto API.
  *Issue*: over HTTP the login showed [`Cannot read property 'importKey'`][vw-153] (50 comments).
- **Actual broke for HTTP users in an update** (*issue* [#637][actual-637]), when it came to need
  `SharedArrayBuffer`; a bypass followed. Its docs point to [Tailscale or Caddy][actual-https] for a certificate
  without opening the server to the internet.
- **Mealie's password reset link could only be copied with the clipboard API** (*issue* [#3141][mealie-3141]), so
  over HTTP the admin never saw it.

## What users struggle with

| Problem | Where seen | Why it matters here |
| --- | --- | --- |
| Login fails behind a reverse proxy with a 403 CSRF error | Tandoor [#518][t518] (35 comments), [#2581][t2581] (21) | Hono's `csrf()` can do the same, see below |
| Login throttling that sees one address for everyone locks everyone out | Tandoor [#4555][t4555]: after 2.6.0 all logins got 403, because the proxy's address was empty | Behind a proxy all requests come from the proxy |
| The household bans itself | Home Assistant [#26234][ha26234] (43 comments): own phones and laptops banned | Its ban is off until a threshold is set |
| Logged out again and again on phones | Mealie [#6516][m6516] (38 comments): Safari rejected cookies over 400 days. [#7859][m7859]: iOS home-screen app lost its cookie, which a script wrote as `SameSite=None; Partitioned` | Set the cookie from the server, `Lax`, 400 days at most |
| After an update the app is "like a fresh install" | Tandoor [#4386][t4386]: settings copied wrongly, so data went to a database inside the container | One fixed data path, and no silent second database |
| The app shows the default login though there was data | Mealie [#4123][m4123] | Same: an empty database looks like a first start |
| Rolling back the image breaks the app | Tandoor [#4555][t4555]: rollback "only fixes the login" | See "In this repo" |
| SQLite on a network share | Mealie [#2787][m2787] (the maintainers' diagnosis), and a [warning in its install page][mealie-sqlite] | Our WAL database has the same limit |
| Password reset needs shell access people do not know about | Mealie [#3141][mealie-3141], [#4123][m4123] | The login page can say where the command is |

## What Node 24 and Hono offer without new dependencies

### Password hashing

| | `crypto.scrypt` | `crypto.argon2` |
| --- | --- | --- |
| Available | Node 10.5 and later | [Node 24.7.0 and later][node-crypto]; absent from the Node 22 docs |
| Stability | Module is "2 - Stable" | No label of its own, so the module's "2 - Stable" |
| OWASP's view | [If Argon2id is not available][owasp-pw] | [First choice][owasp-pw] |
| OWASP minimum | N=2^17, r=8, p=1 (128 MiB), or N=2^16, p=2 (64 MiB), down to N=2^13, p=10 (8 MiB) | 19 MiB, 2 passes, 1 lane, or 46 MiB, 1 pass |
| Time here (*tried*) | 246 ms (2^17), 224 ms (2^16, p=2) | 20 ms (19 MiB), 35 ms (46 MiB) |

Measured on Node 24.24.0 on an x64 virtual machine, not on a Raspberry Pi.

- **scrypt's defaults are too weak and its memory cap too low.** The default N is 2^14 with p=1, where OWASP asks
  p=5 at that N, and N=2^17 throws `ERR_CRYPTO_INVALID_SCRYPT_PARAMS` until `maxmem` is raised (*tried*).
- **Argon2 would raise the minimum Node.** `package.json` allows 22.18 and the systemd install uses the machine's
  own Node. The Docker image (`node:24-slim`) has it.
- **Both return bare bytes**, so algorithm, parameters and salt must be stored next to the hash. Doing so allows
  raising the cost at the next login; Actual [moves old bcrypt hashes to Argon2id][actual-password] that way.
- The callback versions do not block other requests; the `Sync` ones would, for a quarter of a second in scrypt's
  case.

### Sessions and cookies

- **Hono has [no session middleware][hono-mw]** among the built-in ones, and no rate limiter. It has
  [signed cookies][hono-cookie], JWT, basic auth, secure headers and body limits.
- **A signed cookie is not a session**: it proves the server made it, but signing out one phone or ending all
  sessions after a password change needs a list on the server. Grocy, Immich and Actual all keep a table; Grocy and
  Immich store only a SHA-256 of the token.
- **OWASP**: [at least 128 bits from a secure generator][owasp-sess], store a hash if reading the database is a
  risk (our backups are copies of it), a new token at login, and let users see their sessions. Its time limits
  (idle 15 to 30 minutes for low risk) fit offices; every app here goes far past them for phones, so a long session
  is a choice to write down.
- **400 days is the ceiling** for a cookie ([cookie spec][rfc6265bis]); Hono throws above it (*tried*). Renewing it
  in use keeps a phone signed in.
- **Throttling**: OWASP ties the count [to the account, not the address][owasp-auth], and warns that a lock can be
  used to shut someone out. Mealie locks the account for [24 hours after 5 tries][mealie-config]; Actual allows
  [5 failures per 15 minutes per address][actual-limit]; Immich has none in its login code, but logs the address.

### CSRF

Hono's [`csrf()`][hono-csrf] passes a request when `Sec-Fetch-Site` is `same-origin` **or** `Origin` equals the
request's own address. It checks only form-like content types, counting a missing one as `text/plain`. *Tried* with
Hono 5.0.3 and node-server 2.1.13:

| Request | Result |
| --- | --- |
| Same site over plain HTTP | Allowed |
| Other site, `text/plain` with a JSON body, or `DELETE` without a type | 403 |
| Other site, `application/json` | **Allowed** by the middleware; a browser asks permission first (CORS preflight), which we never give |
| HTTPS proxy, same site, browser sends `Sec-Fetch-Site` | Allowed |
| HTTPS proxy, same site, no `Sec-Fetch-Site` | 403: the server sees `http://`, the browser says `https://` |
| `curl` without headers | 403 |

- Browsers send `Sec-Fetch-Site` [only to trustworthy addresses][mdn-sfs], so over LAN HTTP the `Origin` check does
  the work, and behind HTTPS the header does. Together they cover both, unless a proxy changes `Host` or removes
  headers.
- The routes read JSON without looking at the content type, so without this check a form on another site could post
  to them.
- Another app on the same machine, on another port, counts as the same *site*, so `SameSite` does not stop its
  forms. It is another *origin*, so this check does. The browser still sends our cookie to that app's server.

## GitHub as the only host

- **Images on GHCR are free**: public packages are free, and container storage and bandwidth are
  ["currently free"][gh-billing], with a month's notice of any change. Limits:
  [10 GB per layer, 10 minutes per upload][gh-cr].
- **A new package starts private** and must be [made public once by hand][gh-visibility]; that cannot be undone.
- **arm64 runners are free for public repositories** ([`ubuntu-24.04-arm` and others][gh-runners]), so a Raspberry
  Pi image can be built and tested on real arm64 instead of emulation.
- **No 32-bit Raspberry Pi.** The official `node:24-slim` image is built for
  [amd64, arm64 and ppc64le, not armv7][node-images].
- **An update check can ask GitHub's releases**, as three of the seven do. Without a token the limit is
  [60 requests an hour per address][gh-rate]; once a day is plenty. It does tell GitHub the address of each
  installation.

## In this repo today

Facts that bear on the decisions, read from the code on `main`:

- **Who makes the backup.** `deploy/docker-install.sh` calls `src/cli/backup.ts` before starting the new version.
  The app itself migrates on opening (`openDatabase()`) without one. With ready-made images the script is no longer
  in the path.
- **A newer database is opened without complaint** (*tried*: an unknown name in `schema_migrations` is ignored).
  The README says an older version cannot run on it, but nothing stops it. Immich and Home Assistant check exactly
  this.
- **Two containers open the same database.** `scheduler` waits for a healthy `app`, so the app migrates first at a
  fresh start. If only one is updated, or a job is run from the new image, the order is not guaranteed.
- **The health check and the install script ask `/api/list`**, which would answer 401 behind a login. Both need an
  address that stays open.
- **Old backups are never deleted**, which is fine by hand and less so when every automatic update makes one.

## Patterns worth copying

Facts and trade-offs; the choice belongs to the later tickets.

1. **One service the user can read in one look**, with no required setting. Our second container is a price none of
   the one-service apps pay, though it costs the user nothing to fill in.
2. **A tag that follows the major version** (Immich's `v4`) beside exact versions. `latest` is simpler but brings
   breaking changes unasked; exact tags are safest but leave people behind.
3. **Backup by the app itself before a migration.** I found none of the seven doing this in its container; it would
   carry our present promise over to `docker compose pull`. Cost: disk space, a retention rule and a slower start.
4. **Refuse a newer database with a clear message** (Immich, Home Assistant). Small, as applied migrations are
   tracked by name.
5. **First account on a setup page**, closed once there is a user. Weak spot: until then, whoever arrives first is
   the admin. Immich offers `IMMICH_ALLOW_SETUP=false`; a one-time code in the container log would also close it,
   but I saw none of the seven do that.
6. **A password reset command in the container**, named on the login page. No mail server needed.
7. **A table of sessions with hashed tokens**, long-lived and renewed in use, ended when the password changes
   (Actual), with a list to end one device (Tandoor, Home Assistant).
8. **`Secure` set per request**, `HttpOnly`, `SameSite=Lax`, a name of our own (`nlsa_session`, say).
9. **Show the version and whether a newer one exists**, in the app, with a switch.
10. **One shared household password** (Actual) is the smallest login: one secret, no user list, and with throttling
    and a strong password usable on the internet. It cannot say who did what, and taking one person's access away
    means changing it for everyone.

## Mistakes worth avoiding

1. **A known default password** (Mealie, Grocy). On the open internet that is an open door until someone changes
   it.
2. **Open sign-up by default** (Vaultwarden), which its own guide tells users to [switch off][vw-hardening].
3. **A secret with a working fallback.** Tandoor starts with [`INSECURE_STANDARD_KEY_SET_IN_ENV`][tandoor-settings]
   if none is set, with only a warning. Random session tokens need no such secret at all.
4. **Trusting a proxy's user header by default.** Both [Mealie][mealie-config] and [Tandoor][tandoor-auth] warn
   that anyone who reaches the port directly can then be any user. Docker publishes ports past `ufw`, so that
   happens easily here.
5. **A "no login on my network" rule by address.** Behind a proxy every visitor has the proxy's address. Home
   Assistant [refuses to trust a network that is also a proxy][ha-providers].
6. **Counting login failures by address without knowing the proxy** (Tandoor #4555), or banning for long (Home
   Assistant #26234).
7. **Requiring HTTPS without saying so**, or making a needed step depend on a secure-context feature (Actual #637,
   Mealie #3141).
8. **Images that someone else maintains.** Grocy retired its own, and the linuxserver.io one was deprecated the day
   before this note.
9. **Switching login off with a setting** (Grocy's `DISABLE_AUTH`) is convenient for our own household behind
   Tailscale, but the same line on a public address opens everything. If it exists, its name and the start-up log
   should say so.

## Not verified

- Hash times on a Raspberry Pi, and memory use when several people sign in at once.
- How iOS and Android treat a home-screen shortcut to a plain HTTP address, and how long its cookie lasts.
- Whether Chrome's warning treats `*.ts.net` or `.local` names over HTTP as public.
- How common each struggle is: issue counts favour big projects and say nothing about people who gave up.
- Grocy: no documented password reset and no update notice were found, which is not proof that none exists. The
  same goes for the other "none found" cells.
- Image tags come from the docs and workflows; I did not install or update any of the apps.
- Immich's passkeys came out two days earlier; a first report ([#34307][i34307], title read only) is open.

[mealie-publish]: https://github.com/mealie-recipes/mealie/blob/6c20729e651052f07ce7863060011eef0d687e67/.github/workflows/publish.yml
[mealie-checklist]: https://github.com/mealie-recipes/mealie/blob/6c20729e651052f07ce7863060011eef0d687e67/docs/docs/documentation/getting-started/installation/installation-checklist.md
[mealie-sqlite]: https://github.com/mealie-recipes/mealie/blob/6c20729e651052f07ce7863060011eef0d687e67/docs/docs/documentation/getting-started/installation/sqlite.md
[grocy-docker]: https://github.com/grocy/grocy-docker
[lsio-grocy]: https://github.com/linuxserver/docker-grocy/blob/4195f8212f307f88902e818b2e35ba76d11ab186/README.md
[grocy-readme]: https://github.com/grocy/grocy/blob/6f3a1f6dd1ed5e1822a057600373c3e2d530cc7e/README.md
[tandoor-build]: https://github.com/TandoorRecipes/recipes/blob/846bcd642310915fab850dd0eb14322deb1d97a9/.github/workflows/build-docker.yml
[tandoor-compose]: https://github.com/TandoorRecipes/recipes/blob/846bcd642310915fab850dd0eb14322deb1d97a9/docs/install/docker/plain/docker-compose.yml
[actual-docker]: https://github.com/actualbudget/actual/blob/6083f238f06191fb6592fd60d8e687ce635cb11b/packages/docs/docs/install/docker.md
[actual-release]: https://github.com/actualbudget/actual/blob/6083f238f06191fb6592fd60d8e687ce635cb11b/.github/workflows/docker-release.yml
[actual-compose]: https://github.com/actualbudget/actual/blob/6083f238f06191fb6592fd60d8e687ce635cb11b/packages/sync-server/docker-compose.yml
[ha-compose]: https://github.com/home-assistant/home-assistant.io/blob/fc953f42720c21687722b48bf607e2566fbf1ce9/source/_includes/installation/container/compose.md
[ha-container]: https://github.com/home-assistant/home-assistant.io/blob/fc953f42720c21687722b48bf607e2566fbf1ce9/source/_includes/installation/container.md
[ha-32bit]: https://github.com/home-assistant/home-assistant.io/blob/fc953f42720c21687722b48bf607e2566fbf1ce9/source/more-info/unsupported/system_architecture.markdown
[immich-compose]: https://github.com/immich-app/immich/blob/5b14411764a781db201da9f6ae9752f7809ae50e/docker/docker-compose.yml
[vw-images]: https://github.com/dani-garcia/vaultwarden/wiki/Which-container-image-to-use
[vw-bake]: https://github.com/dani-garcia/vaultwarden/blob/ee52b1e02dc24f9331ab9cfca8f56d7cb4b01731/docker/docker-bake.hcl#L98
[vw-compose]: https://github.com/dani-garcia/vaultwarden/wiki/Using-Docker-Compose
[mealie-initdb]: https://github.com/mealie-recipes/mealie/blob/6c20729e651052f07ce7863060011eef0d687e67/mealie/db/init_db.py
[mealie-update]: https://github.com/mealie-recipes/mealie/blob/6c20729e651052f07ce7863060011eef0d687e67/docs/docs/documentation/getting-started/updating.md
[mealie-release]: https://github.com/mealie-recipes/mealie/blob/6c20729e651052f07ce7863060011eef0d687e67/mealie/core/release_checker.py
[grocy-update]: https://github.com/grocy/grocy/blob/6f3a1f6dd1ed5e1822a057600373c3e2d530cc7e/update.sh
[tandoor-boot]: https://github.com/TandoorRecipes/recipes/blob/846bcd642310915fab850dd0eb14322deb1d97a9/boot.sh#L89
[tandoor-update]: https://github.com/TandoorRecipes/recipes/blob/846bcd642310915fab850dd0eb14322deb1d97a9/docs/system/updating.md
[tandoor-backup]: https://github.com/TandoorRecipes/recipes/blob/846bcd642310915fab850dd0eb14322deb1d97a9/docs/system/backup.md
[tandoor-docker]: https://github.com/TandoorRecipes/recipes/blob/846bcd642310915fab850dd0eb14322deb1d97a9/docs/install/docker.md
[actual-backup]: https://github.com/actualbudget/actual/blob/6083f238f06191fb6592fd60d8e687ce635cb11b/packages/docs/docs/backup-restore/backup.md
[actual-versions]: https://github.com/actualbudget/actual/blob/6083f238f06191fb6592fd60d8e687ce635cb11b/packages/desktop-client/src/util/versions.ts#L64
[ha-update]: https://github.com/home-assistant/home-assistant.io/blob/fc953f42720c21687722b48bf607e2566fbf1ce9/source/_includes/common-tasks/update.md
[ha-recorder]: https://github.com/home-assistant/core/blob/34986573fe7d85e952b8a274c2cf743f5435ff89/homeassistant/components/recorder/core.py#L785
[immich-env]: https://github.com/immich-app/immich/blob/5b14411764a781db201da9f6ae9752f7809ae50e/docker/example.env
[immich-backup]: https://github.com/immich-app/immich/blob/5b14411764a781db201da9f6ae9752f7809ae50e/docs/docs/administration/backup-and-restore.md
[immich-upgrade]: https://github.com/immich-app/immich/blob/5b14411764a781db201da9f6ae9752f7809ae50e/docs/docs/install/upgrading.md
[immich-downgrade]: https://github.com/immich-app/immich/blob/5b14411764a781db201da9f6ae9752f7809ae50e/server/src/repositories/database.repository.ts#L396
[immich-version]: https://github.com/immich-app/immich/blob/5b14411764a781db201da9f6ae9752f7809ae50e/server/src/repositories/config.repository.ts#L350
[vw-migrate]: https://github.com/dani-garcia/vaultwarden/blob/ee52b1e02dc24f9331ab9cfca8f56d7cb4b01731/src/db/mod.rs#L557
[vw-backup]: https://github.com/dani-garcia/vaultwarden/wiki/Backing-up-your-vault
[vw-admin]: https://github.com/dani-garcia/vaultwarden/blob/ee52b1e02dc24f9331ab9cfca8f56d7cb4b01731/src/api/admin.rs#L704
[mealie-config]: https://github.com/mealie-recipes/mealie/blob/6c20729e651052f07ce7863060011eef0d687e67/docs/docs/documentation/getting-started/installation/backend-config.md
[mealie-faq]: https://github.com/mealie-recipes/mealie/blob/6c20729e651052f07ce7863060011eef0d687e67/docs/docs/documentation/getting-started/faq.md
[grocy-session]: https://github.com/grocy/grocy/blob/6f3a1f6dd1ed5e1822a057600373c3e2d530cc7e/services/SessionService.php
[grocy-config]: https://github.com/grocy/grocy/blob/6f3a1f6dd1ed5e1822a057600373c3e2d530cc7e/config-dist.php#L86
[tandoor-setup]: https://github.com/TandoorRecipes/recipes/blob/846bcd642310915fab850dd0eb14322deb1d97a9/cookbook/views/views.py#L296
[tandoor-settings]: https://github.com/TandoorRecipes/recipes/blob/846bcd642310915fab850dd0eb14322deb1d97a9/recipes/settings.py#L94
[tandoor-faq]: https://github.com/TandoorRecipes/recipes/blob/846bcd642310915fab850dd0eb14322deb1d97a9/docs/faq.md
[tandoor-auth]: https://github.com/TandoorRecipes/recipes/blob/846bcd642310915fab850dd0eb14322deb1d97a9/docs/features/authentication.md
[actual-multi]: https://github.com/actualbudget/actual/blob/6083f238f06191fb6592fd60d8e687ce635cb11b/packages/docs/docs/config/multi-user.md
[actual-config]: https://github.com/actualbudget/actual/blob/6083f238f06191fb6592fd60d8e687ce635cb11b/packages/sync-server/src/load-config.ts#L282
[actual-reset]: https://github.com/actualbudget/actual/blob/6083f238f06191fb6592fd60d8e687ce635cb11b/packages/docs/docs/troubleshooting/reset_password.md
[actual-cfgdoc]: https://github.com/actualbudget/actual/blob/6083f238f06191fb6592fd60d8e687ce635cb11b/packages/docs/docs/config/index.md
[ha-onboarding]: https://github.com/home-assistant/home-assistant.io/blob/fc953f42720c21687722b48bf607e2566fbf1ce9/source/getting-started/onboarding.markdown
[ha-auth]: https://github.com/home-assistant/home-assistant.io/blob/fc953f42720c21687722b48bf607e2566fbf1ce9/source/_docs/authentication.markdown
[ha-locked]: https://github.com/home-assistant/home-assistant.io/blob/fc953f42720c21687722b48bf607e2566fbf1ce9/source/_docs/locked_out.md
[ha-providers]: https://github.com/home-assistant/home-assistant.io/blob/fc953f42720c21687722b48bf607e2566fbf1ce9/source/_docs/authentication/providers.markdown
[immich-admin]: https://github.com/immich-app/immich/blob/5b14411764a781db201da9f6ae9752f7809ae50e/docs/docs/partials/_register-admin.md
[immich-cookie]: https://github.com/immich-app/immich/blob/5b14411764a781db201da9f6ae9752f7809ae50e/server/src/utils/response.ts#L48
[immich-session]: https://github.com/immich-app/immich/blob/5b14411764a781db201da9f6ae9752f7809ae50e/server/src/repositories/session.repository.ts#L21
[immich-cli]: https://github.com/immich-app/immich/blob/5b14411764a781db201da9f6ae9752f7809ae50e/docs/docs/administration/server-commands.md
[vw-signups]: https://github.com/dani-garcia/vaultwarden/blob/ee52b1e02dc24f9331ab9cfca8f56d7cb4b01731/src/config.rs#L678
[vw-auth]: https://github.com/dani-garcia/vaultwarden/blob/ee52b1e02dc24f9331ab9cfca8f56d7cb4b01731/src/auth.rs#L50
[mdn-sc]: https://developer.mozilla.org/en-US/docs/Web/Security/Defenses/Secure_Contexts
[mdn-cookie]: https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Set-Cookie
[webauthn]: https://www.w3.org/TR/webauthn-3/
[immich-passkey]: https://github.com/immich-app/immich/blob/5b14411764a781db201da9f6ae9752f7809ae50e/server/src/services/passkey.service.spec.ts#L196
[mdn-sw]: https://developer.mozilla.org/en-US/docs/Web/API/Service_Worker_API
[mdn-features]: https://developer.mozilla.org/en-US/docs/Web/Security/Defenses/Secure_Contexts/features_restricted_to_secure_contexts
[mdn-install]: https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Guides/Making_PWAs_installable
[chrome-http]: https://chromium.googlesource.com/chromium/src/+/main/docs/security/ask-before-http/ask-before-http-adoption-guide.md
[chrome-blog]: https://blog.google/security/https-by-defau/
[rfc6265bis]: https://www.ietf.org/archive/id/draft-ietf-httpbis-rfc6265bis-22.txt
[mealie-cookie]: https://github.com/mealie-recipes/mealie/blob/6c20729e651052f07ce7863060011eef0d687e67/mealie/routes/auth/auth.py#L120
[grocy-cookie]: https://github.com/grocy/grocy/blob/6f3a1f6dd1ed5e1822a057600373c3e2d530cc7e/middleware/Auth/BaseAuthMiddleware.php#L70
[vw-https]: https://github.com/dani-garcia/vaultwarden/wiki/Enabling-HTTPS
[vw-153]: https://github.com/dani-garcia/vaultwarden/issues/153
[actual-637]: https://github.com/actualbudget/actual/issues/637
[actual-https]: https://github.com/actualbudget/actual/blob/6083f238f06191fb6592fd60d8e687ce635cb11b/packages/docs/docs/config/https.md
[mealie-3141]: https://github.com/mealie-recipes/mealie/issues/3141
[t518]: https://github.com/TandoorRecipes/recipes/issues/518
[t2581]: https://github.com/TandoorRecipes/recipes/issues/2581
[t4555]: https://github.com/TandoorRecipes/recipes/issues/4555
[ha26234]: https://github.com/home-assistant/core/issues/26234
[m6516]: https://github.com/mealie-recipes/mealie/issues/6516
[m7859]: https://github.com/mealie-recipes/mealie/issues/7859
[t4386]: https://github.com/TandoorRecipes/recipes/issues/4386
[m4123]: https://github.com/mealie-recipes/mealie/issues/4123
[m2787]: https://github.com/mealie-recipes/mealie/issues/2787
[node-crypto]: https://nodejs.org/docs/latest-v24.x/api/crypto.html#cryptoargon2algorithm-parameters-callback
[owasp-pw]: https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html
[actual-password]: https://github.com/actualbudget/actual/blob/6083f238f06191fb6592fd60d8e687ce635cb11b/packages/sync-server/src/accounts/password.js
[hono-mw]: https://github.com/honojs/hono/tree/d21b2d8711dc2f88e45d86bf0fdbc0d910288965/src/middleware
[hono-cookie]: https://github.com/honojs/hono/blob/d21b2d8711dc2f88e45d86bf0fdbc0d910288965/src/helper/cookie/index.ts
[owasp-sess]: https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html
[owasp-auth]: https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html#login-throttling
[actual-limit]: https://github.com/actualbudget/actual/blob/6083f238f06191fb6592fd60d8e687ce635cb11b/packages/sync-server/src/app-account.js#L33
[hono-csrf]: https://github.com/honojs/hono/blob/d21b2d8711dc2f88e45d86bf0fdbc0d910288965/src/middleware/csrf/index.ts
[mdn-sfs]: https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Sec-Fetch-Site
[gh-billing]: https://docs.github.com/en/billing/concepts/product-billing/github-packages
[gh-cr]: https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-container-registry
[gh-visibility]: https://docs.github.com/en/packages/learn-github-packages/configuring-a-packages-access-control-and-visibility
[gh-runners]: https://docs.github.com/en/actions/reference/runners/github-hosted-runners
[node-images]: https://github.com/docker-library/official-images/blob/master/library/node
[gh-rate]: https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api
[vw-hardening]: https://github.com/dani-garcia/vaultwarden/wiki/Hardening-Guide
[i34307]: https://github.com/immich-app/immich/issues/34307
