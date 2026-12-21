import { describe, expect, it } from 'vitest';
import { aListing } from '../../support/fake-price-source.ts';
import { createTestApp } from '../../support/test-app.ts';

// ADR-0016 "Catching up" (#145). Seam: the HTTP API, two Members over one database.
// Pages ask `GET /api/activity?after=<last id seen>` and redraw when entries of other Members come back;
// a refusal caused by another Member's change names them and the time.

const catalogue = [aListing({ store: 'ah', name: 'Campina Halfvolle melk', priceCents: 149, sizeText: '1 l' })];

async function aShoppedTrip() {
  const nik = createTestApp({ listings: catalogue, memberName: 'Nik' });
  await nik.refreshCatalogue();
  const anna = createTestApp({ db: nik.deps.db, memberName: 'Anna' });
  const [found] = (await nik.get('/api/search?q=halfvolle')).body.results as Array<{ id: number }>;
  const itemId = (await nik.post('/api/list/items', { listingId: found!.id })).body.id as number;
  const tripId = (await nik.post('/api/trips')).body.id as number;
  await nik.post(`/api/trips/${tripId}/confirm`);
  return { nik, anna, tripId, itemId };
}

describe('asking for entries newer than the last seen', () => {
  it('returns only the later entries, with what each changed, and the newest id', async () => {
    const { nik, anna, tripId, itemId } = await aShoppedTrip();
    const seen = (await anna.get('/api/activity')).body.latest as number;
    expect((await anna.get(`/api/activity?after=${seen}`)).body).toMatchObject({ entries: [], latest: seen });

    await nik.patch(`/api/trips/${tripId}/items/${itemId}`, { ticked: true });

    const { entries, latest } = (await anna.get(`/api/activity?after=${seen}`)).body;
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ text: 'Nik ticked Campina Halfvolle melk', mine: false });
    expect(entries[0].subjects).toContain(`trip-item:${tripId}:${itemId}`);
    expect(latest).toBe(entries[0].id);
    expect((await nik.get(`/api/activity?after=${seen}`)).body.entries[0].mine).toBe(true);
  });
});

describe('a refusal caused by another Member', () => {
  it('names who closed the Trip and when', async () => {
    const { nik, anna, tripId, itemId } = await aShoppedTrip();
    anna.clock.set('2026-12-08T13:40:00Z'); // 14:40 in Amsterdam
    nik.clock.set('2026-12-08T13:40:00Z');
    await anna.post(`/api/trips/${tripId}/close`);

    const tick = await nik.patch(`/api/trips/${tripId}/items/${itemId}`, { ticked: true });
    expect(tick.status).toBe(409);
    expect(tick.body.error).toBe('Anna closed this Trip at 14:40');
    expect((await nik.post(`/api/trips/${tripId}/close`)).body.error).toBe('Anna closed this Trip at 14:40');
  });

  it('names who confirmed the Trip when a draft is expected', async () => {
    const { anna, tripId } = await aShoppedTrip(); // Nik confirmed it
    const refused = await anna.post(`/api/trips/${tripId}/confirm`);
    expect(refused.status).toBe(409);
    expect(refused.body.error).toMatch(/^Nik confirmed this Trip at \d\d:\d\d$/);
  });

  it("keeps the plain message when the Member's own change caused it", async () => {
    const { nik, tripId } = await aShoppedTrip();
    expect((await nik.post(`/api/trips/${tripId}/confirm`)).body.error).toBe(`Trip ${tripId} is already confirmed`);
  });
});
