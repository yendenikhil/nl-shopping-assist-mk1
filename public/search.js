// Search page: queries GET /api/search as the shopper types and lists Store, name and price.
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
    const { results } = await res.json();
    if (query !== latestQuery) return; // a newer search is on its way
    status.textContent = results.length ? `${results.length} results` : 'No products found';
    list.replaceChildren(...results.map(renderListing));
  } catch (error) {
    status.textContent = `Search failed: ${error.message}`;
  }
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
  if (listing.sizeText) {
    const size = document.createElement('span');
    size.className = 'size';
    size.textContent = listing.sizeText;
    name.append(size);
  }

  const price = document.createElement('span');
  price.className = 'price';
  price.textContent = euro.format(listing.priceCents / 100);

  li.append(store, name, price);
  return li;
}

input.focus();
