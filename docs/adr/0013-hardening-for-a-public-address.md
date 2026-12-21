# Signing in guards everything, the app sends its own headers, and the Owner alone chooses where the server sends notifications

The app is being made ready for others to run (#84), and must be safe on a public address behind HTTPS while still working over plain HTTP at home (ADR-0012). Until now every route was open, the server sent no security headers, any Household could point the server at any address through the ntfy setting, and errors went to the client as they were thrown. On 2026-12-20 the owner decided the following (#98).

## What a stranger reaches

- **Without signing in**, only `GET /api/health` (`200 ok`) and the routes for signing in, setup, invitations and resets answer. Every other `/api` route answers 401. The pages and scripts are served to anyone: they hold no data, and the code is public (ADR-0008). A page that gets a 401 goes to the login page.
- **Nothing open shows the version or the Stores** an Installation uses.
- **Errors.** A 500 answers only "Something went wrong"; the error itself goes to the log. Deliberate 4xx messages stay. Why a Store or the ntfy server failed is shown only to Owners; Members see that a Store isn't answering.

## What the app does itself

- **Headers** on every response, whatever proxy is in front: a strict Content Security Policy (`default-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'`), `X-Content-Type-Options: nosniff`, `Referrer-Policy: same-origin`, and HSTS for a year, without `includeSubDomains` or preload. Browsers ignore HSTS over plain HTTP and on IP addresses, so the home case is unaffected. Code that needs any outside source must change the policy on purpose.
- **`X-Forwarded-Proto`** is trusted without a setting, and only to decide whether the cookie is `Secure`. Faking it over plain HTTP only breaks the faker's own sign-in, as browsers refuse a `Secure` cookie over HTTP. No other proxy header is read, for limits, logs or anything else.

## Where the server sends requests

- **The ntfy server is the Owner's setting**, for the whole Installation, defaulting to `https://ntfy.sh`. No address is refused, private and Tailscale ones included: the Owner controls the machine anyway, and an ntfy server on the home network is common. Each Household sets only its topic, sent as one path segment; redirects are not followed. Nothing else anyone types is sent by the server to an address of their choosing.
- **No web route asks every Store at once.** The routes that ran a Catalogue refresh, an Offer fetch and a health check of every Connector are removed; the commands in the container stay, and are how an Owner does these by hand. Signed-in Members can still read which Stores are broken and how refreshes went.
- **Between Households**, the Installation's daily ceiling per Store (ADR-0010) is shared, so a Household runs one Price check at a time, and each sign-in may search Jumbo once every 2 seconds.

## Considered options

- **Refusing private and local addresses for ntfy**, or both that and the Owner's setting: would stop a Member making the server call the home network, but breaks the ntfy server many homelabs run on it. Making the server the Owner's alone closes the same hole.
- **Leaving headers to the reverse proxy**: whether they are sent would depend on each Owner's setup, and plain HTTP at home would get none.
- **A setting naming trusted proxies**, or trusting `X-Forwarded-For`: one more thing to get wrong, for a header the app has no use for (ADR-0012 counts wrong passwords per name).
- **A Catalogue refresh button for Owners**: convenient, but ADR-0010 keeps by-hand refreshes in the command, which refuses a Store refreshed in the last 24 hours.

## Consequences

- ADR-0011's note that any Household can set the ntfy address no longer holds.
- The Docker health check moves from `/api/list` to `/api/health`.
- Built in #132: signing in guards every route listed above, `csrf()` checks every request that changes something and `X-Forwarded-Proto` decides the cookie's `Secure`. The other parts are built by their own tickets.
