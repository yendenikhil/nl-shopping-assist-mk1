// Watch page: the List Items on Offer (every Item on the List is watched), with a link to each
// Offer at its Store. Ticket #60 turns this page into the Offers tab.
const status = document.querySelector('#status');
const onOfferSection = document.querySelector('#on-offer-section');
const onOfferEl = document.querySelector('#on-offer');
const othersSection = document.querySelector('#others-section');
const othersEl = document.querySelector('#others');

const euro = new Intl.NumberFormat('nl-NL', { style: 'currency', currency: 'EUR' });
const CARD = { bonuskaart: 'Bonuskaart', lidl_plus: 'Lidl Plus' };
const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });

async function load() {
  try {
    const res = await fetch('/api/watches');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { watches } = await res.json();
    const onOffer = watches.filter((watch) => watch.offers.length > 0);
    const others = watches.filter((watch) => watch.offers.length === 0);
    status.textContent = watches.length ? '' : 'Nothing is on the List yet. Every Item on the List is watched for Offers.';
    onOfferSection.hidden = onOffer.length === 0;
    othersSection.hidden = others.length === 0;
    onOfferEl.replaceChildren(...onOffer.map(renderWatch));
    othersEl.replaceChildren(...others.map(renderWatch));
  } catch (error) {
    status.textContent = `Could not load: ${error.message}`;
  }
}

function renderWatch(watch) {
  const li = document.createElement('li');
  li.className = 'result watch';

  const name = document.createElement('div');
  name.className = 'name';
  name.textContent = watch.name;
  if (watch.sizeText) name.append(span('size', watch.sizeText));
  name.append(...watch.offers.map(renderOffer));

  li.append(name);
  return li;
}

/** "AH · 1+1 gratis · normally €1,99 · until 13 Dec", linking to the Listing at the Store. */
function renderOffer(offer) {
  const el = document.createElement(offer.url ? 'a' : 'span');
  el.className = 'offer';
  if (offer.url) {
    el.href = offer.url;
    el.target = '_blank';
    el.rel = 'noopener';
  }
  el.textContent = [
    offer.store.name,
    offer.description,
    `normally ${euro.format(offer.priceCents / 100)}`,
    `until ${day.format(Date.parse(offer.validUntil))}`,
    CARD[offer.loyaltyCard],
  ]
    .filter(Boolean)
    .join(' · ');
  return el;
}

function span(className, text) {
  const el = document.createElement('span');
  el.className = className;
  el.textContent = text;
  return el;
}

load();
