// Trip page: a draft Trip's best option per Item (confirm it), a confirmed Trip's Store lists
// (tick Items off, then close the Trip), or a closed Trip's record.
// Shows /trip.html?id=N, or the latest Trip without an id.
import { CARD } from '/loyalty-card.js';
import { keepCurrent, reloadKeepingMessage } from '/catch-up.js';

const title = document.querySelector('#trip-title');
const status = document.querySelector('#trip-status');
const notMatchedSection = document.querySelector('#not-matched-section');
const notMatchedEl = document.querySelector('#not-matched');
const optionsSection = document.querySelector('#options-section');
const optionsEl = document.querySelector('#options');
const storeListsEl = document.querySelector('#store-lists');
const totalEl = document.querySelector('#total');
const confirmButton = document.querySelector('#confirm');
const backToDraftButton = document.querySelector('#back-to-draft');
const choicesSection = document.querySelector('#choices-section');
const storesEl = document.querySelector('#stores');
const rejectedEl = document.querySelector('#rejected');
const closeButton = document.querySelector('#close');
const brokenEl = document.querySelector('#broken-connectors');
const checkPricesButton = document.querySelector('#check-prices');
const stateEl = document.querySelector('#trip-state');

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
  if (!res.ok) {
    // Another Member got there first ("Anna closed this Trip at 14:40"): the page shows why, and reloads.
    if (res.status === 409) reloadKeepingMessage(status, load);
    throw new Error(data?.error ?? `HTTP ${res.status}`);
  }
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

// Back to draft releases the frozen Store assignments; the server refuses while anything is ticked.
backToDraftButton.addEventListener('click', async () => {
  if (trip.storeLists.some((list) => list.items.some((item) => item.ticked))) {
    status.textContent = 'Untick every Item first, then go back to draft.';
    return;
  }
  backToDraftButton.disabled = true;
  try {
    render(await api('POST', `/api/trips/${trip.id}/back-to-draft`));
  } catch (error) {
    status.textContent = `Could not go back to draft: ${error.message}`;
  }
  backToDraftButton.disabled = false;
});

// Check prices: the shopper may validate today and shop tomorrow, so a Price check of the Trip's
// unticked Items, then the Trip replanned from it.
checkPricesButton.addEventListener('click', async () => {
  checkPricesButton.disabled = true;
  status.textContent = 'Checking prices…';
  try {
    const checked = await api('POST', `/api/trips/${trip.id}/price-check`);
    render(checked);
    status.textContent = `${priceCheckMessage(checked)} ${status.textContent}`;
  } catch (error) {
    status.textContent = `Could not check prices: ${error.message}`;
  }
  checkPricesButton.disabled = false;
});

/**
 * "Prices checked 14:02." by the server's clock, as on the List, then any Store whose prices were
 * not all checked: "3 prices at Jumbo not checked."
 */
function priceCheckMessage({ checkedAt, stores }) {
  const time = new Date(checkedAt).toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit' });
  const parts = [`Prices checked ${time}`];
  for (const { store, unchecked } of stores) {
    if (unchecked > 0) parts.push(`${unchecked} price${unchecked === 1 ? '' : 's'} at ${store.name} not checked`);
  }
  return `${parts.join(' · ')}.`;
}

/** Rejections and Store exclusions change this Trip only; the page shows the replanned Trip. */
async function change(method, path, body) {
  try {
    render(await api(method, path, body));
  } catch (error) {
    status.textContent = `Could not change the Trip: ${error.message}`;
    // The tap was further down the page: bring the message into view, or the tap seems to do nothing.
    status.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
}

closeButton.addEventListener('click', async () => {
  const unticked = trip.storeLists.flatMap((list) => list.items).filter((item) => !item.ticked).length;
  const question = unticked
    ? `Close the Trip? ${unticked} unticked Item${unticked === 1 ? '' : 's'} will be Picked again on the List.`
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
  const params = new URLSearchParams(location.search);
  const id = params.get('id');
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
    ? 'Each Item at its best Store within your settings. Confirm to make the Store lists.'
    : shopping
      ? 'Tick Items off as you shop. Close the Trip when done: unticked Items stay on the List, Picked again.'
      : `Closed ${new Date(trip.closedAt).toLocaleString('nl-NL')}. Ticked Items were bought.`;

  stateEl.replaceChildren(tripState());

  const broken = trip.status === 'closed' ? [] : trip.brokenConnectors;
  brokenEl.replaceChildren(
    ...broken.map(({ store }) =>
      textEl('p', 'connector-broken', `Connector broken: ${store.name}. Its prices and Offers may be out of date.`),
    ),
  );

  notMatchedSection.hidden = trip.notMatched.length === 0;
  notMatchedEl.replaceChildren(...trip.notMatched.map(renderNotMatched));

  optionsSection.hidden = !draft || trip.items.length === 0;
  optionsEl.replaceChildren(...(draft ? trip.items.flatMap(renderOption) : []));

  choicesSection.hidden = !draft;
  storesEl.replaceChildren(...(draft ? renderStoreToggles() : []));
  rejectedEl.replaceChildren(...(draft ? trip.rejectedOptions.map(renderRejected) : []));

  storeListsEl.replaceChildren(...trip.storeLists.map(renderStoreList));
  totalEl.textContent = `Total ${euro.format(trip.totalCents / 100)}`;
  confirmButton.hidden = !draft || trip.items.length === 0;
  closeButton.hidden = !shopping;
  backToDraftButton.hidden = !shopping;
  checkPricesButton.hidden = !(draft || shopping) || trip.items.length === 0;
}

/** "Draft: not confirmed yet", "Shopping: 3 of 8 ticked", "Closed" (#44). */
function tripState() {
  const created = new Date(trip.createdAt).toLocaleString('nl-NL', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  if (trip.status === 'draft') return textEl('span', 'trip-state draft', `Draft · validated ${created} · not confirmed yet`);
  if (trip.status === 'closed') return textEl('span', 'trip-state closed', trip.closedBy ? `Closed by ${trip.closedBy}, ${clock(trip.closedAt)}` : 'Closed');
  const items = trip.storeLists.flatMap((list) => list.items);
  const ticked = items.filter((item) => item.ticked).length;
  const confirmed = trip.confirmedBy ? ` · Confirmed by ${trip.confirmedBy}, ${clock(trip.confirmedAt)}` : '';
  return textEl('span', 'trip-state shopping', `Shopping · ${ticked} of ${items.length} ticked · ${trip.storeLists.length} Store${trip.storeLists.length === 1 ? '' : 's'}${confirmed}`);
}

/** The time of day, "14:02". */
function clock(iso) {
  return new Date(iso).toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit' });
}

/** Takes an unticked Item off the Trip only; it stays on the List, unpicked (#42, #53). */
function removeButton(item) {
  return linkButton('Remove', `Take ${item.name} off the Trip (it stays on the List)`, (event) => {
    event.preventDefault(); // inside a Store list row's label: do not tick
    // No question: the Activity can undo it (ADR-0016).
    change('DELETE', `/api/trips/${trip.id}/items/${item.itemId}`);
  });
}

/** A not matched Item links to the List in swap mode, to choose a substitute. */
function renderNotMatched(item) {
  const li = document.createElement('li');
  const link = document.createElement('a');
  link.className = 'result result-link';
  link.href = `/list.html?swap=${item.itemId}`;
  const name = textEl('span', 'name', `${item.quantity} × ${item.name}`);
  name.append(textEl('span', 'size', notMatchedText(item)));
  link.append(name, textEl('span', 'price', 'Substitute ›'));
  li.append(link);
  if (item.reason === 'unused_store') {
    const settings = document.createElement('a');
    settings.className = 'note';
    settings.href = '/settings.html';
    settings.textContent = 'Choose Stores in Settings';
    li.append(settings);
  }
  if (item.reason === 'store_cap') {
    const raise = document.createElement('a');
    raise.className = 'note';
    raise.href = '/settings.html';
    raise.textContent = 'Raise the Store cap in Settings';
    li.append(raise);
  }
  return li;
}

/** Why the Trip cannot buy this Item (NotMatchedView.reason). */
function notMatchedText(item) {
  const stores = item.soldAt.map((store) => store.name).join(', ');
  switch (item.reason) {
    case 'unused_store':
      return `Only at ${stores}, which you don't use`;
    case 'excluded_store':
      return `Only sold at ${stores}, which you excluded for this Trip`;
    case 'rejected':
      return `You rejected every option (${stores})`;
    case 'store_cap':
      return `Sold at ${stores}, but the Trip already uses the Store cap`;
    default:
      return 'No Store sells it now';
  }
}

function renderOption(item) {
  const li = document.createElement('li');
  li.className = 'result';
  const name = optionName(item.quantity, item.best);
  const why = REASONS[item.reason];
  if (why) name.append(textEl('span', 'size', why));
  const reject = linkButton('Reject', `Reject ${item.best.store.name} for ${item.name}`, () =>
    change('POST', `/api/trips/${trip.id}/items/${item.itemId}/rejections`, { listingId: item.best.listingId }),
  );
  const next = item.options[1];
  name.append(textEl('span', 'note', next ? `next: ${next.store.name} ${euro.format(next.effectivePriceCents / 100)},${onOfferSuffix(next)}` : 'no other option'), reject, ' · ', removeButton(item));
  li.append(storeBadge(item.best.store), name, optionPrice(item.best));
  const suggestions = item.suggestions.map((suggestion) => renderSuggestion(item, suggestion));
  return suggestions.length ? [li, ...suggestions] : li;
}

/**
 * A suggestion under its Item, e.g. "Upsize suggestion: 500 g at Dirk, save €1.42" or "Multi-buy
 * suggestion: take 2 (1+1 gratis) at AH", with Take it / No thanks.
 */
function renderSuggestion(item, suggestion) {
  const li = document.createElement('li');
  li.className = 'result suggestion';
  const { option } = suggestion;
  const multibuy = suggestion.kind === 'multibuy';
  const label = multibuy ? 'Multi-buy suggestion' : 'Upsize suggestion';
  const what = multibuy
    ? `take ${suggestion.quantity} × ${option.name}${option.packSize ? ` ${option.packSize.text}` : ''} (${option.offer.description})`
    : `${option.name} ${option.packSize?.text ?? ''}`.trim();
  const text = textEl('span', 'name', `${label}: `);
  text.append(productLink(option, what), ` at ${option.store.name}`);
  const total = `${euro.format(option.effectivePriceCents / 100)}${multibuy ? ` for ${suggestion.quantity}` : ''}`;
  text.append(textEl('span', 'size', `save ${euro.format(suggestion.savingsCents / 100)} · ${total},${onOfferSuffix(option)}`));
  const path = `/api/trips/${trip.id}/items/${item.itemId}/suggestions/${encodeURIComponent(suggestion.id)}`;
  const actions = document.createElement('span');
  actions.className = 'suggestion-actions';
  actions.append(
    linkButton('Take it', `Take the ${label.toLowerCase()} for ${item.name}`, () => change('POST', `${path}/accept`)),
    linkButton('No thanks', `Don't suggest this again for ${item.name}`, () => change('POST', `${path}/reject`)),
  );
  li.append(text, actions);
  return li;
}

// Why an Item is not at its cheapest Store (Store assignment rules, see /settings.html).
const REASONS = {
  move_threshold: 'Kept at the main Store: elsewhere saves less than the move threshold',
  store_cap: 'Kept here: cheaper at a Store beyond the Store cap',
  not_at_main_store: 'Here because the main Store does not sell it',
  cheaper_elsewhere: 'Moved here: it saves at least the move threshold',
};

/** One toggle per Store that has an option, or is excluded: tap to exclude it, or include it again. */
function renderStoreToggles() {
  const excluded = new Set(trip.excludedStores.map((store) => store.code));
  const stores = new Map(trip.excludedStores.map((store) => [store.code, store]));
  for (const item of trip.items) for (const option of item.options) stores.set(option.store.code, option.store);
  const order = ['ah', 'jumbo', 'lidl', 'dirk', 'vomar'];
  return [...stores.values()]
    .sort((a, b) => order.indexOf(a.code) - order.indexOf(b.code))
    .map((store) => {
      const isExcluded = excluded.has(store.code);
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `store store-${store.code} store-toggle${isExcluded ? ' excluded' : ''}`;
      button.textContent = store.name;
      button.setAttribute('aria-pressed', String(!isExcluded));
      button.setAttribute('aria-label', `${isExcluded ? 'Include' : 'Exclude'} ${store.name} for this Trip`);
      button.addEventListener('click', () =>
        isExcluded
          ? change('DELETE', `/api/trips/${trip.id}/excluded-stores/${store.code}`)
          : change('POST', `/api/trips/${trip.id}/excluded-stores`, { store: store.code }),
      );
      return button;
    });
}

/** A rejected option, with a button to offer it again. */
function renderRejected(rejected) {
  const li = document.createElement('li');
  li.className = 'result result-link';
  const name = textEl('span', 'name', `Rejected: ${rejected.store.name} ${rejected.name}`);
  li.append(
    name,
    linkButton('undo', `Offer ${rejected.store.name} ${rejected.name} again`, () =>
      change('DELETE', `/api/trips/${trip.id}/items/${rejected.itemId}/rejections/${rejected.listingId}`),
    ),
  );
  return li;
}

function linkButton(text, label, onClick) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'link';
  button.textContent = text;
  button.setAttribute('aria-label', label);
  button.addEventListener('click', onClick);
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
  row.dataset.itemId = item.itemId;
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
  const name = optionName(item.quantity, item.option);
  if (trip.status === 'confirmed' && !item.ticked) name.append(removeButton(item));
  // Who ticked it, and when: "Nik · 14:02".
  if (item.ticked && item.tickedBy) name.append(textEl('span', 'size', `${item.tickedBy} · ${clock(item.tickedAt)}`));
  row.append(name, optionPrice(item.option));
  return row;
}

/** The option's name, linked to its Listing on the Store's website, if it has a page there. */
function productLink(option, text = option.name) {
  if (!option.url) return text;
  const link = textEl('a', 'product-link', text);
  link.href = option.url;
  link.target = '_blank';
  link.rel = 'noopener';
  return link;
}

function optionName(quantity, option) {
  const el = textEl('span', 'name', `${quantity} × `);
  el.append(productLink(option));
  const details = [
    option.packSize?.text,
    option.product === 'fallback' ? 'fallback' : '',
  ].filter(Boolean);
  if (details.length) el.append(textEl('span', 'size', details.join(' · ')));
  if (option.offer) el.append(textEl('span', 'offer', offerText(option.offer)));
  if (option.priceFrom) el.append(textEl('span', 'stale', `price from ${shortDate(option.priceFrom)}`));
  if (option.stale) el.append(textEl('span', 'stale', `last seen ${shortDate(option.priceAt.slice(0, 10))}, stale (over 14 days old)`));
  return el;
}

/** e.g. "1+1 gratis · Bonuskaart · until 13 Dec" */
function offerText(offer) {
  return [offer.description, CARD[offer.loyaltyCard], `until ${shortDate(offer.validUntil)}`].filter(Boolean).join(' · ');
}

/** YYYY-MM-DD as "13 Dec". */
function shortDate(day) {
  return new Date(`${day}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

function optionPrice(option) {
  const el = textEl('span', 'price', euro.format(option.effectivePriceCents / 100));
  const unit = option.unitPrice
    ? `${euro.format(option.unitPrice.cents / 100)} / ${PER[option.unitPrice.per]}`
    : 'not comparable';
  el.append(textEl('span', 'unit-price', unit), priceStatusTag(option));
  return el;
}

/** Usual price or On Offer, judged against the Listing's Price history, with the Usual price when on Offer. */
function priceStatusTag(option) {
  const onOffer = option.priceStatus === 'on_offer';
  const el = textEl('span', `price-status${onOffer ? ' on-offer' : ''}`, onOffer ? 'On Offer' : 'Usual price');
  if (onOffer) el.append(textEl('span', 'unit-price', `Usual price ${euro.format(option.usualPriceCents / 100)}`));
  return el;
}

const onOfferSuffix = (option) => (option.priceStatus === 'on_offer' ? ' on Offer' : ' at the Usual price');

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
// No push (ADR-0012): ask every 5 s while a Trip is being shopped, and reload on coming back into view.
keepCurrent({
  get: (path) => fetch(path).then((res) => res.json()),
  reload: load,
  everyMs: 5000,
  active: () => trip?.status === 'confirmed',
});
