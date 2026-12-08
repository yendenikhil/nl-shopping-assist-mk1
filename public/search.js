// Search page: queries GET /api/search as the shopper types and lists Store, name, Pack size, price and Unit price.
// Listings of the same Product at several Stores are shown together, cheapest first.
const form = document.querySelector('#search-form');
const input = document.querySelector('#search-input');
const status = document.querySelector('#search-status');
const list = document.querySelector('#search-results');

const euro = new Intl.NumberFormat('nl-NL', { style: 'currency', currency: 'EUR' });
let debounce;
let latestQuery = '';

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

async function search(query) {
  latestQuery = query;
  if (!query.trim()) {
    list.replaceChildren();
    status.textContent = '';
    return;
  }
  status.textContent = 'Searching…';
  try {
    const res = await fetch(`/api/search?q=${encodeURIComponent(query)}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { products } = await res.json();
    if (query !== latestQuery) return; // a newer search is on its way
    status.textContent = products.length ? `${products.length} products` : 'No products found';
    list.replaceChildren(...products.map(renderProduct));
  } catch (error) {
    status.textContent = `Search failed: ${error.message}`;
  }
}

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
  li.className = 'result';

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
  price.append(unitPrice);

  li.append(store, name, price);
  return li;
}

const UNIT_LABELS = { kg: 'kg', l: 'L', piece: 'st' };

input.focus();
