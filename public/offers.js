// Offers page: first the List Items on Offer (every Item on the List is watched), each with its
// Offer and Store; then This week's Offers by Store, searchable, with "+ add to List".
const status = document.querySelector('#status');
const onOfferSection = document.querySelector('#on-offer-section');
const onOfferEl = document.querySelector('#on-offer');
const form = document.querySelector('#offers-form');
const input = document.querySelector('#offers-input');
const weekStatus = document.querySelector('#week-status');
const weekEl = document.querySelector('#week');

const euro = new Intl.NumberFormat('nl-NL', { style: 'currency', currency: 'EUR' });
const CARD = { bonuskaart: 'Bonuskaart', lidl_plus: 'Lidl Plus' };
const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
let debounce;
let latestQuery = null;

async function loadItemsOnOffer() {
  try {
    const res = await fetch('/api/watches/on-offer');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { products } = await res.json();
    onOfferSection.hidden = products.length === 0;
    onOfferEl.replaceChildren(...products.map(renderProduct));
  } catch (error) {
    status.textContent = `Could not load: ${error.message}`;
  }
}

async function loadWeek(query) {
  latestQuery = query;
  try {
    const res = await fetch(`/api/offers/this-week?q=${encodeURIComponent(query)}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { stores } = await res.json();
    if (query !== latestQuery) return;
    weekStatus.textContent = stores.length ? '' : query ? `No Offers match "${query}".` : 'No Offers this week yet.';
    weekEl.replaceChildren(...stores.map(renderStore));
  } catch (error) {
    weekStatus.textContent = `Could not load: ${error.message}`;
  }
}

function renderProduct(product) {
  const li = document.createElement('li');
  li.className = 'result watch';
  const name = document.createElement('div');
  name.className = 'name';
  name.textContent = product.name;
  if (product.sizeText) name.append(span('size', product.sizeText));
  name.append(...product.offers.map(renderOffer));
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

function renderStore({ store, offers }) {
  const section = document.createElement('section');
  const title = document.createElement('h3');
  title.className = 'section-title';
  title.textContent = store.name;
  const list = document.createElement('ul');
  list.className = 'results';
  list.append(...offers.map(renderWeekOffer));
  section.append(title, list);
  return section;
}

function renderWeekOffer(offer) {
  const li = document.createElement('li');
  li.className = 'result watch';
  const name = document.createElement('div');
  name.className = 'name';
  const link = document.createElement('a');
  link.href = offer.url;
  link.target = '_blank';
  link.rel = 'noopener';
  link.textContent = offer.name;
  name.append(link);
  const terms = [offer.description, `until ${day.format(Date.parse(offer.validUntil))}`, CARD[offer.loyaltyCard]];
  name.append(span('offer', terms.filter(Boolean).join(' · ')));
  li.append(name);

  if (offer.inCatalogue) {
    const add = document.createElement('button');
    add.type = 'button';
    add.className = 'primary-button secondary';
    add.textContent = '+ add to List';
    add.addEventListener('click', () => addToList(offer, add));
    li.append(add);
  } else {
    name.append(span('size', 'not in the catalogue'));
  }
  return li;
}

async function addToList(offer, button) {
  button.disabled = true;
  try {
    const res = await fetch('/api/list/items', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ listingId: offer.listingId }),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    button.textContent = 'On the List';
    loadItemsOnOffer();
  } catch (error) {
    button.disabled = false;
    weekStatus.textContent = `Could not add: ${error.message}`;
  }
}

function span(className, text) {
  const el = document.createElement('span');
  el.className = className;
  el.textContent = text;
  return el;
}

input.addEventListener('input', () => {
  clearTimeout(debounce);
  debounce = setTimeout(() => loadWeek(input.value.trim()), 200);
});
form.addEventListener('submit', (event) => {
  event.preventDefault();
  clearTimeout(debounce);
  loadWeek(input.value.trim());
});

loadItemsOnOffer();
loadWeek('');
