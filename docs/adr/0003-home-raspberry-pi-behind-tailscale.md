# Run on a home Raspberry Pi behind Tailscale, with no login

The system runs on an always-on home machine (Raspberry Pi) and is reached from phones over Tailscale. A residential Dutch connection is needed: Store sites often block cloud addresses. A laptop can't run the daily fetches and the weekly Catalogue refresh reliably. Being on the Tailscale network is the only access control, so there are no user accounts. The household shares one List; ADR-0011 lets one installation serve several Households. The stack is TypeScript end to end, with SQLite as the database.
