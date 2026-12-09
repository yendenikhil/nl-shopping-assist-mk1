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
const backToDraftButton = document.querySelector('#back-to-draft');
const choicesSection = document.querySelector('#choices-section');
const storesEl = document.querySelector('#stores');
const rejectedEl = document.querySelector('#rejected');
const closeButton = document.querySelector('#close');
const brokenEl = document.querySelector('#broken-connectors');
const choiceSection = document.querySelector('#choice-section');
const choiceText = document.querySelector('#choice-text');
const extendButton = document.querySelector('#extend');
const replaceButton = document.querySelector('#replace');
const recheckButton = document.querySelector('#recheck');
const stateEl = document.querySelector('#trip-state');

const euro = new Intl.NumberFormat('nl-NL', { style: 'currency', currency: 'EUR' });
const PER = { kg: 'kg', l: 'L', piece: 'piece' };
const CARD = { bonuskaart: 'Bonuskaart', lidl_plus: 'Lidl Plus' };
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

// The shopper may validate today and shop tomorrow: fetch live prices again and replan what is not ticked.
recheckButton.addEventListener('click', async () => {
  recheckButton.disabled = true;
  status.textContent = 'Checking current prices…';
  try {
    render(await api('POST', `/api/trips/${trip.id}/recheck`));
    status.textContent = `Prices re-checked ${new Date().toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit' })}. ${status.textContent}`;
  } catch (error) {
    status.textContent = `Could not re-check: ${error.message}`;
  }
  recheckButton.disabled = false;
});

/** Rejections and Store exclusions change this Trip only; the page shows the replanned Trip. */
async function change(method, path, body) {
  try {
    render(await api(method, path, body));
  } catch (error) {
    status.textContent = `Could not change the Trip: ${error.message}`;
  }
}

closeButton.addEventListener('click', async () => {
  const unticked = trip.storeLists.flatMap((list) => list.items).filter((item) => !item.ticked).length;
  const question = unticked
    ? `Close the Trip? ${unticked} unticked Item${unticked === 1 ? '' : 's'} will be removed from the List.`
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

/** Validating while this Trip is open (/trip.html?id=N&validate=1): add to it, or close it and start anew. */
async function askExtendOrReplace() {
  const answer = await api('POST', '/api/trips');
  if (!answer.choice) {
    location.replace(`/trip.html?id=${answer.id}`);
    return;
  }
  const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  const parts = [`${count(answer.newItems.length, 'new Item')} on the List.`];
  if (answer.changedItems.length) parts.push(`${count(answer.changedItems.length, 'quantity change')} will be applied.`);
  if (answer.removedItems.length) parts.push(`${count(answer.removedItems.length, 'removed Item')} will leave the Trip.`);
  parts.push('Add to this Trip, or close it and start a new one? Closing removes its unticked Items from the List.');
  choiceText.textContent = parts.join(' ');
  choiceSection.hidden = false;
  const choose = (open) => async () => {
    extendButton.disabled = replaceButton.disabled = true;
    try {
      const next = await api('POST', '/api/trips', { open });
      location.replace(`/trip.html?id=${next.id}`);
    } catch (error) {
      status.textContent = `Could not continue: ${error.message}`;
      extendButton.disabled = replaceButton.disabled = false;
    }
  };
  extendButton.addEventListener('click', choose('extend'));
  replaceButton.addEventListener('click', choose('replace'));
}

async function load() {
  const params = new URLSearchParams(location.search);
  const id = params.get('id');
  try {
    if (params.get('validate')) await askExtendOrReplace();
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
      ? 'Tick Items off as you shop. Close the Trip when done: unticked Items are removed from the List.'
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
  recheckButton.hidden = !(draft || shopping) || trip.items.length === 0;
}

/** "Draft: not confirmed yet", "Shopping: 3 of 8 ticked", "Closed" (#44). */
function tripState() {
  const created = new Date(trip.createdAt).toLocaleString('nl-NL', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  if (trip.status === 'draft') return textEl('span', 'trip-state draft', `Draft · validated ${created} · not confirmed yet`);
  if (trip.status === 'closed') return textEl('span', 'trip-state closed', 'Closed');
  const items = trip.storeLists.flatMap((list) => list.items);
  const ticked = items.filter((item) => item.ticked).length;
  return textEl('span', 'trip-state shopping', `Shopping · ${ticked} of ${items.length} ticked · ${trip.storeLists.length} Store${trip.storeLists.length === 1 ? '' : 's'}`);
}

/** Takes an unticked Item off the Trip and the List (#42). */
function removeButton(item) {
  return linkButton('Remove', `Remove ${item.name} from the Trip and the List`, (event) => {
    event.preventDefault(); // inside a Store list row's label: do not tick
    if (!confirm(`Remove ${item.name} from the Trip and the List?`)) return;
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
  const vomarButton = handPriceButton(item);
  if (vomarButton) name.append(vomarButton);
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

// Vomar has no Connector and the catalogue misses most of its range, so its price can be typed in.
// It sits next to Vomar's catalogue price, if any, and never replaces it; then the Trip is replanned.
function handPriceButton(item) {
  const vomar = item.options.find((option) => option.store.code === 'vomar' && option.product === 'chosen');
  const typed = vomar?.prices.handEntered;
  if (trip.excludedStores.some((store) => store.code === 'vomar')) return null;
  const chosen = item.options.find((option) => option.product === 'chosen');
  if (!chosen || item.reason === 'store_brand') return null;
  const button = textEl('button', 'link note', typed ? `Update Vomar price (${euro.format(typed.priceCents / 100)})` : 'Enter Vomar price');
  button.type = 'button';
  button.addEventListener('click', async () => {
    const typed = prompt(`Vomar price for one ${chosen.name}, in euros`, typed ? (typed.priceCents / 100).toFixed(2) : '');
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
  row.append(name, optionPrice(item.option));
  return row;
}

/** The option's name, linked to its Listing on the Store's website (a hand-entered price has no page). */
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
  if (option.prices.handEntered || option.stale) for (const [label, price] of [['Fetched', option.prices.fetched], ['Entered by hand', option.prices.handEntered]]) {
    if (!price) continue;
    const used = (label === 'Fetched') !== option.handEntered;
    const text = `${label} ${euro.format(price.priceCents / 100)}, ${shortDate(price.at.slice(0, 10))}${used ? ' (compared)' : ''}`;
    el.append(textEl('span', price.stale ? 'stale' : 'size', price.stale ? `${text}, stale (over 14 days old)` : text));
  }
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
