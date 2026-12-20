# Every Member signs in with a name and a password, and login cannot be switched off

Until now being on the Tailscale network was the only access control (ADR-0003). The app is being made ready for others to run (#84), and it must be safe on the open internet behind HTTPS, work over plain HTTP at home, and stay bearable every day for two people who never had a login. On 2026-12-20 the owner decided (#90) that **every person has a login of their own, a phone stays signed in for good once it is used, and login is always on**.

## Who signs in

- **A Member** signs in with a name, unique in the Installation, and a password, and belongs to exactly one Household (ADR-0011).
- **An Owner** is a Member with extra rights; there may be several, and the last cannot be removed. Only an Owner chooses the Installation's Stores (ADR-0009), creates and deletes Households, adds or removes any Member, makes a Member an Owner and starts a Catalogue refresh by hand, with the command in the container (ADR-0010, ADR-0013). An Owner sees another Household's Members' names, never its List, Trips or Matches.
- **Any Member** uses their own Household's data, runs a Price check (limited by ADR-0010), changes their own password with the current one, and adds or removes people in their own Household. Removing a Member ends their sign-ins at once; the Household's data stays.

## Getting in, without e-mail

- **The first Owner** is made on a setup page that asks for a one-time code, written to the container log at every start until an Owner exists. It also makes that Owner's Household.
- **A new Member** joins through an invitation link to a Household, made by an Owner or one of its Members: usable once, for 7 days.
- **A forgotten password** is replaced through a reset link, usable once, for 24 hours, made by an Owner, or for an Owner by a command in the container that the login page names. Using it ends the Member's other sign-ins. Links are shown as text to select: the clipboard API does not work over HTTP.
- **Passwords** are at least 15 characters, at most 256, with no other rule (NIST SP 800-63B-4). They are hashed with Argon2id, its parameters stored beside each hash so they can be raised at the next sign-in. This needs Node 24.7, which becomes the lowest supported version.
- **Wrong passwords** are counted per name, not per address, as behind a proxy every request has the proxy's address. After 5 failures in 15 minutes a name gets one try a minute until it signs in or 15 quiet minutes pass; it is never locked, so a stranger cannot shut a Member out. Over 30 failures a minute in the whole Installation pause all sign-ins briefly. An unknown name answers like a known one, in the same time.

## Staying in

- **A sign-in** is a row holding a hash of a random token. Its cookie, `nlsa_session`, is `HttpOnly`, `SameSite=Lax`, lasts 400 days and is renewed in use; a sign-in unused for 180 days ends. A password change or reset ends the other sign-ins, and each Member can sign out everywhere.
- **Plain HTTP at home is supported**: the cookie is `Secure` only when the request came over HTTPS, so nothing in the app may depend on a feature browsers keep for HTTPS (passkeys, service workers, push, the clipboard API).
- **Every request that changes something** must come from the app's own page (Hono's `csrf()`, by `Origin` and `Sec-Fetch-Site`), with no setting to turn it off. A reverse proxy that rewrites `Host` or drops those headers breaks it, so the guide shows one that works.
- **`GET /api/health`** stays open and answers only `200 ok`, for the Docker health check and the install scripts. The scheduler and the command line use the database directly and need no login.

## Considered options

- **No login, behind Tailscale** (ADR-0003): what we did. It cannot be safe on the open internet.
- **One shared password per Household**: one secret and no list of people, but someone moving out means everyone changes it, and nothing says who did what.
- **A switch that turns login off**: convenient behind Tailscale, but the same line on a public address opens everything.
- **Trusting a reverse proxy's user header, or networks such as Tailscale's addresses**: anyone who reaches the port directly could be anyone (Docker publishes ports past `ufw`), and behind a proxy every visitor has the proxy's address.
- **An open setup page for the first account**: whoever finds a fresh install first becomes its Owner.
- **scrypt**: runs on Node 22, but OWASP's strength costs 64 to 128 MiB and a quarter of a second per sign-in on a fast machine, more on a Pi; Argon2id needs 19 MiB and 20 ms.
- **Passkeys**: need HTTPS and a domain name, so they cannot be the way in while plain HTTP is supported.

## Consequences

- Replaces "no login" in ADR-0003; the guide still recommends a private network first.
- The existing household's database must gain a first Owner and Household when it upgrades.
- Systemd installs on Node 22 must upgrade Node before this release.
