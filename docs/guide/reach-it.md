# Reach it

How phones get to your [Installation](../../GLOSSARY.md). Choose the first way if you can; the second is for an address on the internet. Terms with a capital letter are in the [glossary](../../GLOSSARY.md).

## A private network first

Everyone signs in with a name and a password, but the safest Installation is one the internet cannot reach at all. [Tailscale](https://tailscale.com) gives your machine and your phones a private network:

1. Install Tailscale on the machine and on each phone, signed in to the same account.
2. Find the machine's Tailscale address: `tailscale ip -4`.
3. Put it in `.env` next to `compose.yaml`, so the port is published only there, and restart:

   ```sh
   echo 'BIND_ADDRESS=100.x.y.z' >> .env      # the address from step 2
   docker compose up -d
   ```

4. On the phone, open `http://100.x.y.z:3000` (or the machine's Tailscale name) and add it to the home screen.

Plain HTTP is fine here: the traffic stays inside Tailscale's encrypted network, and the app works without HTTPS. The same goes for your home network, but then everyone on it can reach the sign-in page.

## HTTPS on a public address

Use a reverse proxy that serves HTTPS and passes requests on to the app. The app sends its own security headers whatever proxy is in front, and turns on the `Secure` cookie flag when the request came over HTTPS.

What the proxy must do:

- **Keep the `Host` header** as the browser sent it.
- **Pass `Origin` and `Sec-Fetch-Site`** through unchanged. The app refuses every request that changes something unless it comes from its own page, and it judges that by these headers. A proxy that rewrites `Host` or drops them breaks every button.
- **Set `X-Forwarded-Proto`** to `https`. The app reads it only to decide whether the cookie is `Secure`, and no other proxy header.

### A Caddy example

[Caddy](https://caddyserver.com) does all three by default, and gets a certificate by itself. Put two more files next to `compose.yaml`. Compose reads `compose.override.yaml` on its own, so `compose.yaml` stays as downloaded and updates leave this alone.

`compose.override.yaml`:

```yaml
services:
  caddy:
    image: caddy:2
    restart: unless-stopped
    ports:
      - "80:80"
      - "443:443"
    volumes:
      - ./Caddyfile:/etc/caddy/Caddyfile:ro
      - caddy_data:/data
    depends_on:
      - app

volumes:
  caddy_data:
```

`Caddyfile` (replace the name with yours; it must point at this machine in DNS):

```
shopping.example.com {
	reverse_proxy app:3000
}
```

`.env`: keep the app's own port off every address but the machine itself:

```
BIND_ADDRESS=127.0.0.1
```

Then `docker compose up -d`. Caddy reaches the app as `app:3000` on the Compose network, so the app needs no published port at all for it.

## Checklist for a public address

- [ ] The app is behind HTTPS and the proxy keeps `Host`, passes `Origin` and `Sec-Fetch-Site`, and sets `X-Forwarded-Proto`.
- [ ] The app's own port is not open to the internet: `BIND_ADDRESS=127.0.0.1`, and no port forward on the router to it (only 80 and 443 to the proxy). Docker bypasses `ufw`, so check from another network.
- [ ] Every [Member](../../GLOSSARY.md) has a password of their own; there is no shared one. An [Owner](../../GLOSSARY.md) removes a Member who leaves, which ends their sign-ins at once.
- [ ] Open to strangers: only the sign-in and setup pages, `GET /api/health` (`200 ok`) and the static files. Nothing there shows the version or the [Stores](../../GLOSSARY.md) you use.
- [ ] You trust everyone you invite: each [Household](../../GLOSSARY.md) sets its own ntfy server in Settings, and your machine sends its notifications to whatever address is typed there.
- [ ] [Backups](update-and-restore.md) are copied off the machine, not only kept on it.
- [ ] You update when a new release comes out: the image is `:1`, so `docker compose pull && docker compose up -d` is enough.
