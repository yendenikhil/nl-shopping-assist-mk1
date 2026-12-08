// List page: the shared running List. Search to add a Product or Store brand item, then change
// quantities, set a fallback Product, or remove.
const form = document.querySelector('#add-form');
const input = document.querySelector('#add-input');
const addStatus = document.querySelector('#add-status');
const addResults = document.querySelector('#add-results');
const listStatus = document.querySelector('#list-status');
const itemsEl = document.querySelector('#items');
const itemCount = document.querySelector('#item-count');
const storeBrandBox = document.querySelector('#add-store-brand');

const euro = new Intl.NumberFormat('nl-NL', { style: 'currency', currency: 'EUR' });
const MAX_QUANTITY = 99;
let debounce;
let latestQuery = '';
// The Item whose fallback Product the shopper is picking from search, or null when adding.
let fallbackFor = null;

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
    const prompt = fallbackFor ? `Tap the fallback for ${itemListing(fallbackFor).name}` : 'Tap a product to add it';
    addStatus.textContent = results.length ? prompt : 'No products found';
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
      if (fallbackFor) {
        await api('PATCH', `/api/list/items/${fallbackFor.id}`, { fallbackListingId: listing.id });
        addStatus.textContent = `Fallback set: ${listing.name}`;
        fallbackFor = null;
      } else {
        const body = { listingId: listing.id, quantity: 1 };
        if (storeBrandBox.checked) body.kind = 'store_brand';
        const item = await api('POST', '/api/list/items', body);
        addStatus.textContent = item.kind === 'store_brand' ? `Added ${listing.name} (Store brand)` : `Added ${listing.name}`;
      }
      input.value = '';
      latestQuery = '';
      storeBrandBox.checked = false;
      addResults.replaceChildren();
      input.placeholder = 'Add a product, e.g. campina boter';
      await loadList();
    } catch (error) {
      addStatus.textContent = `Could not ${fallbackFor ? 'set the fallback' : 'add'}: ${error.message}`;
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

  const product = itemListing(item);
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

  const name = nameWithSize(product.name, product.sizeText);
  name.append(item.kind === 'store_brand' ? note(`Store brand, only at ${item.store.name}`) : fallbackNote(item));
  li.append(storeBadge(product.store), name, quantity, remove);
  return li;
}

/** The Listing an Item stands for: its chosen Product, or its Store brand Listing. */
function itemListing(item) {
  return item.kind === 'store_brand' ? item.listing : item.product;
}

function note(text) {
  const el = document.createElement('span');
  el.className = 'note';
  el.textContent = text;
  return el;
}

/** "Fallback: …" with a clear button, or a button to pick one from search. */
function fallbackNote(item) {
  const el = note(item.fallback ? `Fallback: ${item.fallback.store.name} ${item.fallback.name} ${item.fallback.sizeText}` : '');
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'link';
  if (item.fallback) {
    button.textContent = 'clear';
    button.setAttribute('aria-label', `Clear the fallback for ${item.product.name}`);
    button.addEventListener('click', () => setFallback(item, null));
  } else {
    button.textContent = '+ fallback';
    button.setAttribute('aria-label', `Pick a fallback for ${item.product.name}`);
    button.addEventListener('click', () => {
      fallbackFor = item;
      input.placeholder = `Search a fallback for ${item.product.name}`;
      addStatus.textContent = `Search above for a fallback for ${item.product.name}`;
      addResults.replaceChildren();
      input.value = '';
      input.focus();
    });
  }
  el.append(' ', button);
  return el;
}

async function setFallback(item, fallbackListingId) {
  try {
    await api('PATCH', `/api/list/items/${item.id}`, { fallbackListingId });
  } catch (error) {
    listStatus.textContent = `Could not change the fallback: ${error.message}`;
  }
  await loadList();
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
