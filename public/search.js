// Search page: queries GET /api/search as the shopper types and lists Store, name, Pack size, price and Unit price.
// Listings of the same Product at several Stores are shown together, cheapest first.
const form = document.querySelector('#search-form');
const input = document.querySelector('#search-input');
const status = document.querySelector('#search-status');
const list = document.querySelector('#search-results');
const checkLiveButton = document.querySelector('#check-live');
const sameItemBar = document.querySelector('#same-item-bar');
const sameItemText = document.querySelector('#same-item-text');
const sameItemButton = document.querySelector('#same-item');
const sameItemClear = document.querySelector('#same-item-clear');
const matchesSection = document.querySelector('#matches-section');
const matchesEl = document.querySelector('#search-matches');

const euro = new Intl.NumberFormat('nl-NL', { style: 'currency', currency: 'EUR' });
let debounce;
let latestQuery = '';
// The Listings search shows now, and the (at most two) marked to mark as the same item.
let shown = [];
let picked = [];

input.addEventListener('input', () => {
  clearTimeout(debounce);
  debounce = setTimeout(() => search(input.value), 200);
});

form.addEventListener('submit', (event) => {
  event.preventDefault();
  clearTimeout(debounce);
  search(input.value);
  input.blur(); // hide the phone keyboard to show the results
});

async function api(method, path, body) {
  const init = { method };
  if (body !== undefined) {
    init.body = JSON.stringify(body);
    init.headers = { 'content-type': 'application/json' };
  }
  const res = await fetch(path, init);
  const text = await res.text();
  const data = text ? JSON.parse(text) : undefined;
  if (!res.ok) throw new Error(data?.error ?? `HTTP ${res.status}`);
  return data;
}

async function search(query, { keepLinkMarks = false } = {}) {
  latestQuery = query;
  if (!keepLinkMarks) setLinkMarks([]);
  if (!query.trim()) {
    list.replaceChildren();
    matchesSection.hidden = true;
    shown = [];
    checkLiveButton.hidden = true;
    status.textContent = '';
    return;
  }
  status.textContent = 'Searching…';
  try {
    const { products, matches, stillComing } = await api('GET', `/api/search?q=${encodeURIComponent(query)}`);
    if (query !== latestQuery) return; // a newer search is on its way
    shown = products.flatMap((product) => product.listings);
    const questions = matches.length ? ` · ${matches.length} "same product?" question${matches.length === 1 ? '' : 's'} below` : '';
    const coming = stillComing.length
      ? ` · Still coming: ${stillComing.map(({ store, minutesLeft }) => `${store.name} (about ${minutesLeft} min)`).join(', ')}`
      : '';
    status.textContent = (products.length ? `${products.length} products${questions}` : 'No products found') + coming;
    matchesSection.hidden = matches.length === 0;
    matchesEl.replaceChildren(...matches.map(renderMatch));
    checkLiveButton.hidden = shown.length === 0;
    list.replaceChildren(...products.map(renderProduct));
  } catch (error) {
    status.textContent = `Search failed: ${error.message}`;
  }
}

// Search shows catalogue prices until a Store's Connector fetched them: fetch what is shown, live.
checkLiveButton.addEventListener('click', async () => {
  checkLiveButton.disabled = true;
  status.textContent = 'Checking live prices…';
  try {
    await api('POST', '/api/listings/refresh', { listingIds: shown.slice(0, 50).map((listing) => listing.id) });
    await search(latestQuery, { keepLinkMarks: true });
  } catch (error) {
    status.textContent = `Could not check live prices: ${error.message}`;
  }
  checkLiveButton.disabled = false;
});

/** marks or unmarks a Listing for "Same item"; marking a third replaces the oldest. */
function toggleLinkMark(listing, on) {
  const rest = picked.filter((p) => p.id !== listing.id);
  setLinkMarks(on ? [...rest, listing].slice(-2) : rest);
}

function setLinkMarks(next) {
  picked = next;
  for (const box of list.querySelectorAll('input.pick')) box.checked = picked.some((p) => p.id === Number(box.value));
  sameItemBar.hidden = picked.length === 0;
  if (picked.length === 1) {
    sameItemText.textContent = `${picked[0].store.name} ${picked[0].name}: mark the same item at another Store`;
  } else if (picked.length === 2) {
    const [a, b] = picked;
    sameItemText.textContent = `${a.store.name} ${a.name} = ${b.store.name} ${b.name}?`;
  }
  sameItemButton.disabled = picked.length !== 2 || picked[0].store.code === picked[1].store.code;
  if (picked.length === 2 && sameItemButton.disabled) sameItemText.textContent = 'Mark two different Stores';
}

sameItemClear.addEventListener('click', () => setLinkMarks([]));

sameItemButton.addEventListener('click', async () => {
  const [a, b] = picked;
  sameItemButton.disabled = true;
  try {
    await api('POST', '/api/matches/link', { listingId: a.id, otherListingId: b.id });
    await search(latestQuery);
    status.textContent = `Linked: ${a.store.name} ${a.name} and ${b.store.name} ${b.name} are one Product now.`;
  } catch (error) {
    sameItemText.textContent = `Could not link: ${error.message}`;
    sameItemButton.disabled = false;
  }
});

function renderProduct(product) {
  if (product.listings.length === 1) return renderListing(product.listings[0]);
  const li = document.createElement('li');
  li.className = 'product-group';
  const title = document.createElement('p');
  title.className = 'product-name';
  title.textContent = `${product.name} · ${product.listings.length} stores`;
  const listings = document.createElement('ul');
  listings.className = 'results';
  listings.append(...product.listings.map(renderListing));
  li.append(title, listings);
  return li;
}

function renderListing(listing) {
  const li = document.createElement('li');
  li.className = 'result with-pick';

  const pick = document.createElement('input');
  pick.type = 'checkbox';
  pick.className = 'pick';
  pick.value = listing.id;
  pick.checked = picked.some((p) => p.id === listing.id);
  pick.setAttribute('aria-label', `Same item: ${listing.store.name} ${listing.name}`);
  pick.addEventListener('change', () => toggleLinkMark(listing, pick.checked));

  const store = document.createElement('span');
  store.className = `store store-${listing.store.code}`;
  store.textContent = listing.store.name;

  const name = document.createElement('a');
  name.className = 'name';
  name.href = listing.url;
  name.target = '_blank';
  name.rel = 'noopener';
  name.textContent = listing.name;
  const packSizeText = listing.packSize?.text ?? listing.sizeText;
  if (packSizeText) {
    const size = document.createElement('span');
    size.className = 'size';
    size.textContent = packSizeText;
    name.append(size);
  }

  const price = document.createElement('span');
  price.className = 'price';
  price.textContent = euro.format(listing.priceCents / 100);

  const unitPrice = document.createElement('span');
  if (listing.unitPrice) {
    unitPrice.className = 'unit-price';
    unitPrice.textContent = `${euro.format(listing.unitPrice.cents / 100)} / ${UNIT_LABELS[listing.unitPrice.per]}`;
  } else {
    unitPrice.className = 'unit-price not-comparable';
    unitPrice.textContent = 'not comparable';
  }
  price.append(unitPrice, priceAge(listing));

  li.append(pick, store, name, price);
  return li;
}

/** A pending Match among the results: the Listing against the candidate Product's Listings, linked, with Same / Different. */
function renderMatch(match) {
  const li = document.createElement('li');
  li.className = 'review';
  li.append(matchRow(match.listing), textEl('span', 'note', 'vs.'), ...match.candidate.listings.map(matchRow));
  const actions = document.createElement('div');
  actions.className = 'review-actions';
  const same = textEl('button', 'review-button review-confirm', 'Same product');
  const different = textEl('button', 'review-button review-reject', 'Different');
  for (const [button, decision] of [[same, 'confirm'], [different, 'reject']]) {
    button.type = 'button';
    button.addEventListener('click', async () => {
      same.disabled = different.disabled = true;
      try {
        await api('POST', `/api/matches/${match.id}/${decision}`);
        await search(latestQuery, { keepLinkMarks: true });
      } catch (error) {
        status.textContent = `Could not save: ${error.message}`;
        same.disabled = different.disabled = false;
      }
    });
  }
  actions.append(same, different);
  li.append(actions);
  return li;
}

function matchRow(listing) {
  const row = document.createElement('div');
  row.className = 'result';
  const name = document.createElement('span');
  name.className = 'name';
  const link = textEl('a', 'product-link', listing.name);
  link.href = listing.url;
  link.target = '_blank';
  link.rel = 'noopener';
  name.append(link);
  const size = listing.packSize?.text ?? listing.sizeText;
  if (size) name.append(textEl('span', 'size', size));
  row.append(textEl('span', `store store-${listing.store.code}`, listing.store.name), name, textEl('span', 'price', euro.format(listing.priceCents / 100)));
  return row;
}

function textEl(tag, className, text) {
  const el = document.createElement(tag);
  el.className = className;
  el.textContent = text;
  return el;
}

/** "live 12:40" for a price a Store's Connector fetched, "catalogue 9 Dec" for a Catalogue refresh's. */
function priceAge(listing) {
  const el = document.createElement('span');
  const live = listing.liveAt;
  const at = new Date(live ?? listing.updatedAt);
  const today = at.toDateString() === new Date().toDateString();
  const when = today
    ? at.toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit' })
    : at.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  el.className = `price-age${live ? ' live' : ''}`;
  el.textContent = `${live ? 'live' : 'catalogue'} ${when}`;
  return el;
}

const UNIT_LABELS = { kg: 'kg', l: 'L', piece: 'st' };

input.focus();
