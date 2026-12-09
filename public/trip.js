// Trip page: a draft Trip's best option per Item (confirm it), a confirmed Trip's Store lists
// (tick Items off, then close the Trip), or a closed Trip's record.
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
const closeButton = document.querySelector('#close');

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

closeButton.addEventListener('click', async () => {
  const unticked = trip.storeLists.flatMap((list) => list.items).filter((item) => !item.ticked).length;
  const question = unticked
    ? `Close the Trip? ${unticked} unticked Item${unticked === 1 ? '' : 's'} will stay on the List.`
    : 'Close the Trip? Everything was ticked off.';
  if (!confirm(question)) return;
  closeButton.disabled = true;
  try {
    render(await api('POST', `/api/trips/${trip.id}/close`));
  } catch (error) {
    status.textContent = `Could not close: ${error.message}`;
  }
  closeButton.disabled = false;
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
  const shopping = trip.status === 'confirmed';
  title.textContent = draft ? 'Validate the Trip' : shopping ? 'Store lists' : 'Closed Trip';
  status.textContent = draft
    ? 'Each Item at its cheapest Store. Confirm to make the Store lists.'
    : shopping
      ? 'Tick Items off as you shop. Close the Trip when done: unticked Items stay on the List.'
      : `Closed ${new Date(trip.closedAt).toLocaleString('nl-NL')}. Ticked Items were bought.`;

  notMatchedSection.hidden = trip.notMatched.length === 0;
  notMatchedEl.replaceChildren(...trip.notMatched.map(renderNotMatched));

  optionsSection.hidden = !draft || trip.items.length === 0;
  optionsEl.replaceChildren(...(draft ? trip.items.map(renderOption) : []));

  storeListsEl.replaceChildren(...trip.storeLists.map(renderStoreList));
  totalEl.textContent = `Total ${euro.format(trip.totalCents / 100)}`;
  confirmButton.hidden = !draft || trip.items.length === 0;
  closeButton.hidden = !shopping;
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
  li.append(storeBadge(item.best.store), optionName(item.quantity, item.best), optionPrice(item.best));
  return li;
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
    li.append(renderStoreListItem(item));
    ul.append(li);
  }
  section.append(heading, ul);
  return section;
}

/** While shopping, the whole row is a checkbox label: tap to tick the Item off, tap again to untick. */
function renderStoreListItem(item) {
  const row = document.createElement(trip.status === 'confirmed' ? 'label' : 'div');
  row.className = `result store-list-item${item.ticked ? ' ticked' : ''}`;
  if (trip.status === 'confirmed') {
    row.classList.add('tickable');
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = item.ticked;
    box.addEventListener('change', async () => {
      box.disabled = true;
      try {
        render(await api('PATCH', `/api/trips/${trip.id}/items/${item.itemId}`, { ticked: box.checked }));
      } catch (error) {
        box.checked = !box.checked;
        box.disabled = false;
        status.textContent = `Could not tick: ${error.message}`;
      }
    });
    row.append(box);
  }
  row.append(optionName(item.quantity, item.option), optionPrice(item.option));
  return row;
}

function optionName(quantity, option) {
  const el = textEl('span', 'name', `${quantity} × ${option.name}`);
  const details = [option.packSize?.text, option.product === 'fallback' ? 'fallback' : ''].filter(Boolean);
  if (details.length) el.append(textEl('span', 'size', details.join(' · ')));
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
