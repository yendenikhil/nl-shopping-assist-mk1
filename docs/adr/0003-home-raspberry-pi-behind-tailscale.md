# Run on a home Raspberry Pi, reached over Tailscale

The system runs on an always-on home machine (Raspberry Pi) and is reached from phones over Tailscale. A residential Dutch connection is needed: Store sites often block cloud addresses. A laptop can't run the daily fetches and the weekly Catalogue refresh reliably. Being on the Tailscale network was the only access control at first; ADR-0012 adds a login for every Member, and ADR-0011 lets one installation serve several Households. The stack is TypeScript end to end, with SQLite as the database.
