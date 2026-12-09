// Trip page: a draft Trip's best option per Item (confirm it), or a confirmed Trip's Store lists.
// Shows /trip.html?id=N, or the latest Trip without an id.
const title = document.querySelector('#trip-title');
const status = document.querySelector('#trip-status');
const notMatchedSection = document.querySelector('#not-matched-section');
const notMatchedEl = document.querySelector('#not-matched');
const optionsSection = document.querySelector('#options-section');
const optionsEl = document.querySelector('#options');
const storeListsEl = document.querySelector('#store-lists');
const totalEl = document.querySelector('#total');
const confirmButton = document.querySelector('#confirm');

const euro = new Intl.NumberFormat('nl-NL', { style: 'currency', currency: 'EUR' });
const PER = { kg: 'kg', l: 'L', piece: 'piece' };
let trip;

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

confirmButton.addEventListener('click', async () => {
  confirmButton.disabled = true;
  try {
    render(await api('POST', `/api/trips/${trip.id}/confirm`));
  } catch (error) {
    status.textContent = `Could not confirm: ${error.message}`;
  }
  confirmButton.disabled = false;
});

async function load() {
  const id = new URLSearchParams(location.search).get('id');
  try {
    render(await api('GET', id ? `/api/trips/${encodeURIComponent(id)}` : '/api/trips/latest'));
  } catch (error) {
    status.textContent = id ? `Could not load the Trip: ${error.message}` : 'No Trip yet. Validate the List to start one.';
  }
}

function render(next) {
  trip = next;
  const draft = trip.status === 'draft';
  title.textContent = draft ? 'Validate the Trip' : 'Store lists';
  status.textContent = draft ? 'Each Item at its cheapest Store. Confirm to make the Store lists.' : '';

  notMatchedSection.hidden = trip.notMatched.length === 0;
  notMatchedEl.replaceChildren(...trip.notMatched.map(renderNotMatched));

  optionsSection.hidden = !draft || trip.items.length === 0;
  optionsEl.replaceChildren(...(draft ? trip.items.map(renderOption) : []));

  storeListsEl.replaceChildren(...trip.storeLists.map(renderStoreList));
  totalEl.textContent = `Total ${euro.format(trip.totalCents / 100)}`;
  confirmButton.hidden = !draft || trip.items.length === 0;
}

/** A not matched Item links to the List in swap mode, to pick a substitute. */
function renderNotMatched(item) {
  const li = document.createElement('li');
  const link = document.createElement('a');
  link.className = 'result result-link';
  link.href = `/list.html?swap=${item.itemId}`;
  link.append(textEl('span', 'name', `${item.quantity} × ${item.name}`), textEl('span', 'price', 'Substitute ›'));
  li.append(link);
  return li;
}

function renderOption(item) {
  const li = document.createElement('li');
  li.className = 'result';
  const name = optionName(item.quantity, item.best);
  const vomarButton = handPriceButton(item);
  if (vomarButton) name.append(vomarButton);
  li.append(storeBadge(item.best.store), name, optionPrice(item.best));
  return li;
}

// Vomar has no Connector and the catalogue misses most of its range, so its price can be typed in.
// Offered when Vomar has no catalogue price for the Item; then the Trip is replanned.
function handPriceButton(item) {
  const vomar = item.options.find((option) => option.store.code === 'vomar' && option.product === 'chosen');
  if (vomar && !vomar.handEntered) return null;
  const chosen = item.options.find((option) => option.product === 'chosen');
  if (!chosen || item.reason === 'store_brand') return null;
  const button = textEl('button', 'link note', vomar ? `Update Vomar price (${euro.format(vomar.priceCents / 100)})` : 'Enter Vomar price');
  button.type = 'button';
  button.addEventListener('click', async () => {
    const typed = prompt(`Vomar price for one ${chosen.name}, in euros`, vomar ? (vomar.priceCents / 100).toFixed(2) : '');
    if (typed === null) return;
    const priceCents = Math.round(Number(typed.replace(',', '.')) * 100);
    try {
      await api('POST', '/api/hand-entered-prices', { listingId: chosen.listingId, store: 'vomar', priceCents });
      render(await api('GET', `/api/trips/${trip.id}`));
    } catch (error) {
      status.textContent = `Could not save the Vomar price: ${error.message}`;
    }
  });
  return button;
}

function renderStoreList(list) {
  const section = document.createElement('section');
  const heading = document.createElement('h2');
  heading.className = 'section-title store-list-title';
  heading.append(storeBadge(list.store), textEl('span', 'price', euro.format(list.totalCents / 100)));
  const ul = document.createElement('ul');
  ul.className = 'results';
  for (const item of list.items) {
    const li = document.createElement('li');
    li.className = 'result store-list-item';
    li.append(optionName(item.quantity, item.option), optionPrice(item.option));
    ul.append(li);
  }
  section.append(heading, ul);
  return section;
}

function optionName(quantity, option) {
  const el = textEl('span', 'name', `${quantity} × ${option.name}`);
  const details = [
    option.packSize?.text,
    option.product === 'fallback' ? 'fallback' : '',
    option.handEntered ? 'price entered by hand' : '',
  ].filter(Boolean);
  if (details.length) el.append(textEl('span', 'size', details.join(' · ')));
  if (option.stale) el.append(textEl('span', 'stale', 'Stale: entered over 14 days ago'));
  return el;
}

function optionPrice(option) {
  const el = textEl('span', 'price', euro.format(option.effectivePriceCents / 100));
  const unit = option.unitPrice
    ? `${euro.format(option.unitPrice.cents / 100)} / ${PER[option.unitPrice.per]}`
    : 'not comparable';
  el.append(textEl('span', 'unit-price', unit));
  return el;
}

function storeBadge(store) {
  return textEl('span', `store store-${store.code}`, store.name);
}

function textEl(tag, className, text) {
  const el = document.createElement(tag);
  el.className = className;
  el.textContent = text;
  return el;
}

load();
