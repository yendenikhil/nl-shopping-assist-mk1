// List page: the shared running List. Search to add a Product, then change quantities or remove.
const form = document.querySelector('#add-form');
const input = document.querySelector('#add-input');
const addStatus = document.querySelector('#add-status');
const addResults = document.querySelector('#add-results');
const listStatus = document.querySelector('#list-status');
const itemsEl = document.querySelector('#items');
const itemCount = document.querySelector('#item-count');

const euro = new Intl.NumberFormat('nl-NL', { style: 'currency', currency: 'EUR' });
const MAX_QUANTITY = 99;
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

async function search(query) {
  latestQuery = query;
  if (!query.trim()) {
    addResults.replaceChildren();
    addStatus.textContent = '';
    return;
  }
  addStatus.textContent = 'Searching…';
  try {
    const { results } = await api('GET', `/api/search?q=${encodeURIComponent(query)}`);
    if (query !== latestQuery) return;
    addStatus.textContent = results.length ? 'Tap a product to add it' : 'No products found';
    addResults.replaceChildren(...results.map(renderSearchResult));
  } catch (error) {
    addStatus.textContent = `Search failed: ${error.message}`;
  }
}

function renderSearchResult(listing) {
  const li = document.createElement('li');
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'result result-button';
  button.append(
    storeBadge(listing.store),
    nameWithSize(listing.name, listing.sizeText),
    priceEl(listing.priceCents),
  );
  button.addEventListener('click', async () => {
    try {
      await api('POST', '/api/list/items', { listingId: listing.id, quantity: 1 });
      input.value = '';
      latestQuery = '';
      addResults.replaceChildren();
      addStatus.textContent = `Added ${listing.name}`;
      await loadList();
    } catch (error) {
      addStatus.textContent = `Could not add: ${error.message}`;
    }
  });
  li.append(button);
  return li;
}

async function loadList() {
  try {
    const { items } = await api('GET', '/api/list');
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

  li.append(storeBadge(product.store), nameWithSize(product.name, product.sizeText), quantity, remove);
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

function nameWithSize(name, sizeText) {
  const el = document.createElement('span');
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

loadList();
