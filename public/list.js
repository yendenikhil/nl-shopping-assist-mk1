// List page: the shared running List. Type to get autocomplete suggestions (Products added before
// first) and tap one to add it; tap an Item's name to swap its variant; change quantities or remove.
const form = document.querySelector('#add-form');
const input = document.querySelector('#add-input');
const addStatus = document.querySelector('#add-status');
const addResults = document.querySelector('#add-results');
const listStatus = document.querySelector('#list-status');
const itemsEl = document.querySelector('#items');
const itemCount = document.querySelector('#item-count');
const validateButton = document.querySelector('#validate');

const euro = new Intl.NumberFormat('nl-NL', { style: 'currency', currency: 'EUR' });
const MAX_QUANTITY = 99;
let debounce;
let latestQuery = '';
// The Item whose variant is being swapped, or null when tapping a suggestion adds a new Item.
let swapping = null;

input.addEventListener('input', () => {
  clearTimeout(debounce);
  debounce = setTimeout(() => search(input.value), 200);
});

form.addEventListener('submit', (event) => {
  event.preventDefault();
  clearTimeout(debounce);
  search(input.value);
  input.blur();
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

input.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && swapping) stopSwapping('');
});

function idleStatus() {
  return swapping ? `Pick a variant to swap ${swapping.product.name} for (Esc or clear to cancel)` : '';
}

async function search(query) {
  latestQuery = query;
  if (!query.trim()) {
    addResults.replaceChildren();
    if (swapping && !query) stopSwapping('');
    addStatus.textContent = idleStatus();
    return;
  }
  addStatus.textContent = 'Searching…';
  try {
    const { suggestions } = await api('GET', `/api/list/autocomplete?q=${encodeURIComponent(query)}`);
    if (query !== latestQuery) return;
    const action = swapping ? `swap ${swapping.product.name} for it` : 'add it';
    addStatus.textContent = suggestions.length ? `Tap a product to ${action}` : 'No products found';
    addResults.replaceChildren(...suggestions.map(renderSuggestion));
  } catch (error) {
    addStatus.textContent = `Search failed: ${error.message}`;
  }
}

function renderSuggestion(listing) {
  const li = document.createElement('li');
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'result result-button';
  const name = nameWithSize(listing.name, listing.packSize?.text ?? listing.sizeText);
  if (listing.previouslyAdded) {
    const badge = document.createElement('span');
    badge.className = 'previously-added';
    badge.textContent = 'added before';
    name.append(badge);
  }
  button.append(storeBadge(listing.store), name, priceEl(listing.priceCents));
  button.addEventListener('click', () => (swapping ? swapTo(listing) : add(listing)));
  li.append(button);
  return li;
}

async function add(listing) {
  try {
    await api('POST', '/api/list/items', { listingId: listing.id, quantity: 1 });
    clearSearch();
    addStatus.textContent = `Added ${listing.name}`;
    await loadList();
  } catch (error) {
    addStatus.textContent = `Could not add: ${error.message}`;
  }
}

async function swapTo(listing) {
  const item = swapping;
  try {
    await api('PUT', `/api/list/items/${item.id}/product`, { listingId: listing.id });
    stopSwapping(`Swapped ${item.product.name} for ${listing.name}`);
    await loadList();
  } catch (error) {
    addStatus.textContent = `Could not swap: ${error.message}`;
  }
}

/** Swap mode: the search box now finds the variant to swap this Item's Product for. */
function startSwapping(item) {
  swapping = item;
  form.classList.add('swapping');
  input.value = item.product.name;
  input.focus();
  input.select();
  search(input.value);
}

function stopSwapping(message) {
  swapping = null;
  form.classList.remove('swapping');
  clearSearch();
  addStatus.textContent = message;
}

function clearSearch() {
  input.value = '';
  latestQuery = '';
  addResults.replaceChildren();
}

async function loadList() {
  try {
    const { items } = await api('GET', '/api/list');
    validateButton.hidden = items.length === 0;
    itemCount.textContent = items.length ? `(${items.length})` : '';
    listStatus.textContent = items.length ? '' : 'The List is empty. Search above to add something.';
    itemsEl.replaceChildren(...items.map(renderItem));
  } catch (error) {
    listStatus.textContent = `Could not load the List: ${error.message}`;
  }
}

function renderItem(item) {
  const li = document.createElement('li');
  li.className = 'result item';

  const { product } = item;
  const quantity = document.createElement('div');
  quantity.className = 'stepper';
  const minus = stepButton('−', `One less ${product.name}`, item.quantity <= 1, () => setQuantity(item, item.quantity - 1));
  const count = document.createElement('span');
  count.className = 'count';
  count.textContent = item.quantity;
  const plus = stepButton('+', `One more ${product.name}`, item.quantity >= MAX_QUANTITY, () => setQuantity(item, item.quantity + 1));
  quantity.append(minus, count, plus);

  const remove = document.createElement('button');
  remove.type = 'button';
  remove.className = 'remove';
  remove.textContent = '×';
  remove.setAttribute('aria-label', `Remove ${product.name}`);
  remove.addEventListener('click', () => removeItem(item));

  const name = nameWithSize(product.name, product.packSize?.text ?? product.sizeText, 'button');
  name.type = 'button';
  name.classList.add('swap');
  name.setAttribute('aria-label', `Swap variant of ${product.name}`);
  name.addEventListener('click', () => startSwapping(item));

  li.append(storeBadge(product.store), name, quantity, remove);
  return li;
}

function stepButton(label, ariaLabel, disabled, onClick) {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = label;
  button.disabled = disabled;
  button.setAttribute('aria-label', ariaLabel);
  button.addEventListener('click', onClick);
  return button;
}

async function setQuantity(item, quantity) {
  try {
    await api('PATCH', `/api/list/items/${item.id}`, { quantity });
  } catch (error) {
    listStatus.textContent = `Could not change quantity: ${error.message}`;
  }
  await loadList();
}

async function removeItem(item) {
  try {
    await api('DELETE', `/api/list/items/${item.id}`);
  } catch (error) {
    listStatus.textContent = `Could not remove: ${error.message}`;
  }
  await loadList();
}

function storeBadge(store) {
  const el = document.createElement('span');
  el.className = `store store-${store.code}`;
  el.textContent = store.name;
  return el;
}

function nameWithSize(name, sizeText, tag = 'span') {
  const el = document.createElement(tag);
  el.className = 'name';
  el.textContent = name;
  if (sizeText) {
    const size = document.createElement('span');
    size.className = 'size';
    size.textContent = sizeText;
    el.append(size);
  }
  return el;
}

function priceEl(priceCents) {
  const el = document.createElement('span');
  el.className = 'price';
  el.textContent = euro.format(priceCents / 100);
  return el;
}

// Validation: plan a Trip from the List, then review it on the Trip page.
validateButton.addEventListener('click', async () => {
  validateButton.disabled = true;
  try {
    const trip = await api('POST', '/api/trips');
    location.href = `/trip.html?id=${trip.id}`;
  } catch (error) {
    listStatus.textContent = `Could not validate: ${error.message}`;
    validateButton.disabled = false;
  }
});

// The Trip page links a not matched Item here as /list.html?swap=<itemId> to pick a substitute.
async function start() {
  await loadList();
  const swapId = Number(new URLSearchParams(location.search).get('swap'));
  if (!swapId) return;
  const { items } = await api('GET', '/api/list');
  const item = items.find((i) => i.id === swapId);
  if (item) startSwapping(item);
}

start();
