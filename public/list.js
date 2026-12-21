// List page: the shared running List. Type to get autocomplete candidates (Products added before
// first) and tap one to add it (check "Store brand" for an own label); tap an Item's name to swap its
// variant; "+ fallback" chooses a fallback Product the same way; change quantities or remove.
// The local candidates show at once; once the typing pauses, what Jumbo's own search adds to them is
// appended under them (#82), so no row moves.
// An Item not on the Trip shows its best option (Store, Effective price, Offer, On Offer) and its
// Suggestions, with Take it (puts that one Item on the Trip) and No thanks.
import { CARD } from '/loyalty-card.js';
import { keepCurrent, reloadKeepingMessage } from '/catch-up.js';

const form = document.querySelector('#add-form');
const input = document.querySelector('#add-input');
const addStatus = document.querySelector('#add-status');
const addResults = document.querySelector('#add-results');
const listStatus = document.querySelector('#list-status');
const noStore = document.querySelector('#no-store');
const itemsEl = document.querySelector('#items');
const itemCount = document.querySelector('#item-count');
const pickAllLabel = document.querySelector('#pick-all-label');
const pickAll = document.querySelector('#pick-all');
const validateButton = document.querySelector('#validate');
const checkPricesButton = document.querySelector('#check-prices');
const clearAllButton = document.querySelector('#clear-all');
const clearAllConfirm = document.querySelector('#clear-all-confirm');
const clearAllText = document.querySelector('#clear-all-text');
const storeBrandBox = document.querySelector('#add-store-brand');
const sameItemBar = document.querySelector('#same-item-bar');
const sameItemText = document.querySelector('#same-item-text');
const sameItemButton = document.querySelector('#same-item');
const sameItemClear = document.querySelector('#same-item-clear');

const euro = new Intl.NumberFormat('nl-NL', { style: 'currency', currency: 'EUR' });
const MAX_QUANTITY = 99;
/** How long after the local candidates show before Jumbo is asked too: a pause in typing. */
const JUMBO_PAUSE_MS = 600;
let debounce;
let jumboPause;
let latestQuery = '';
// Counts the searches, so that an answer to an earlier one is dropped.
let latestSearch = 0;
// What tapping a suggestion does: null adds a new Item; { item, mode: 'swap' | 'fallback' } swaps
// that Item's variant or sets its fallback Product.
let picking = null;
// The (at most two) add-search results marked to link as the same item.
let linkMarks = [];
// Each Item's option and quantity on the latest open Trip (draft or confirmed), by Item id: the Store
// and live price Validation chose, shown instead of the Store the Item was chosen at.
let tripOptions = new Map();

input.addEventListener('input', () => {
  clearTimeout(debounce);
  clearTimeout(jumboPause);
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
  if (!res.ok) {
    // Another Member changed things first (the message names them): show why, and reload.
    if (res.status === 409) reloadKeepingMessage(listStatus, loadList);
    throw new Error(data?.error ?? `HTTP ${res.status}`);
  }
  return data;
}

input.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && picking) stopPicking('');
});

function idleStatus() {
  if (!picking) return '';
  const name = itemListing(picking.item).name;
  const what = picking.mode === 'swap'
    ? `a variant to swap ${name} for`
    : picking.mode === 'link' ? `the same item as ${name} at another Store` : `a fallback for ${name}`;
  return `Choose ${what} (Esc or clear to cancel)`;
}

/** Shows the candidates for `query`; with `askJumbo`, adds Jumbo's after a pause. */
async function search(query, { askJumbo = true } = {}) {
  clearTimeout(jumboPause);
  const searchNo = ++latestSearch;
  latestQuery = query;
  if (!query.trim()) {
    addResults.replaceChildren();
    if (picking && !query) stopPicking('');
    addStatus.textContent = idleStatus();
    return;
  }
  addStatus.textContent = 'Searching…';
  try {
    // "+ same item" offers only Listings at other Stores that are not linked to the Item yet.
    const linking = picking?.mode === 'link';
    const candidates = linking
      ? (await api('GET', `/api/list/items/${picking.item.id}/same-item-candidates?q=${encodeURIComponent(query)}`)).candidates.map((l) => ({ ...l, listings: [l] }))
      : (await api('GET', `/api/list/autocomplete?q=${encodeURIComponent(query)}`)).candidates;
    if (searchNo !== latestSearch) return;
    addStatus.textContent = candidates.length
      ? tapStatus()
      : (linking ? 'Nothing at another Store that is not linked yet' : 'No products found');
    addResults.replaceChildren(...candidates.map(renderCandidate));
    setLinkMarks(linkMarks.filter((t) => candidates.some((c) => c.listings?.some((l) => l.id === t.id))));
    if (askJumbo && !linking) jumboPause = setTimeout(() => addFromJumbo(query, searchNo), JUMBO_PAUSE_MS);
  } catch (error) {
    addStatus.textContent = `Search failed: ${error.message}`;
  }
}

/** What tapping a candidate does. */
function tapStatus() {
  if (!picking) return 'Tap a product to add it, or mark two at different Stores and press Same item';
  const name = itemListing(picking.item).name;
  const action = picking.mode === 'swap'
    ? `swap ${name} for it`
    : picking.mode === 'link' ? `mark it the same item as ${name}` : `make it the fallback for ${name}`;
  return `Tap a product to ${action}`;
}

/**
 * Appends what Jumbo's own search adds to the candidates shown. Dropped when the search text has
 * changed meanwhile; a Jumbo that fails leaves the local candidates as they are.
 */
async function addFromJumbo(query, searchNo, retried = false) {
  let candidates;
  try {
    const res = await fetch(`/api/list/autocomplete/jumbo?q=${encodeURIComponent(query)}`);
    const data = await res.json();
    // Asked less than 2 s ago: the local candidates stand (the 429 carries them too), and one more try follows.
    if (res.status === 429 && !retried) {
      jumboPause = setTimeout(() => addFromJumbo(query, searchNo, true), data.retryAfterMs ?? 2000);
      return;
    }
    if (!res.ok) return;
    ({ candidates } = data);
  } catch {
    return;
  }
  if (searchNo !== latestSearch || input.value !== query || candidates.length === 0) return;
  if (addResults.children.length === 0) addStatus.textContent = tapStatus();
  addResults.append(...candidates.map(renderCandidate));
}

/** A candidate Product: its name, and the price at each Store that sells it. */
function renderCandidate(listing) {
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
  if (listing.listings.length > 1) {
    const prices = listing.listings.map((l) => `${l.store.name} ${euro.format(l.priceCents / 100)}`).join(' · ');
    const size = document.createElement('span');
    size.className = 'size';
    size.textContent = prices;
    name.append(size);
  }
  button.append(storeBadge(listing.store), name, priceEl(listing.priceCents));
  button.addEventListener('click', () => {
    if (!picking) add(listing);
    else if (picking.mode === 'swap') swapTo(listing);
    else if (picking.mode === 'link') linkTo(listing);
    else setFallbackTo(listing);
  });
  li.append(button);
  // Add-search only: every Store's result to mark for "Same item", each with its Store link to check.
  if (!picking) li.append(linkMarkRows(listing.listings));
  else if (picking.mode === 'link') li.append(storeLink(listing));
  return li;
}

/** The Listing's Store page, to check it is the same item. */
function storeLink(listing) {
  const link = document.createElement('a');
  link.className = 'product-link';
  link.href = listing.url;
  link.target = '_blank';
  link.rel = 'noopener';
  link.textContent = `${listing.store.name} page`;
  link.setAttribute('aria-label', `${listing.name} at ${listing.store.name} (opens the Store page)`);
  return link;
}

/** One row per Store's Listing: a mark box and the Store's page link. */
function linkMarkRows(listings) {
  const rows = document.createElement('ul');
  rows.className = 'results link-mark-rows';
  for (const listing of listings) {
    const row = document.createElement('li');
    row.className = 'link-mark-row';
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.className = 'pick';
    box.value = listing.id;
    box.checked = linkMarks.some((t) => t.id === listing.id);
    box.setAttribute('aria-label', `Same item: ${listing.store.name} ${listing.name}`);
    box.addEventListener('change', () => toggleLinkMark(listing, box.checked));
    const link = storeLink(listing);
    link.textContent = `${listing.store.name}: ${listing.name} ${listing.packSize?.text ?? listing.sizeText ?? ''}`.trim();
    row.append(box, link, priceEl(listing.priceCents));
    rows.append(row);
  }
  return rows;
}

/** marks or unmarks a result for "Same item"; marking a third replaces the oldest. */
function toggleLinkMark(listing, on) {
  const rest = linkMarks.filter((t) => t.id !== listing.id);
  setLinkMarks(on ? [...rest, listing].slice(-2) : rest);
}

function setLinkMarks(next) {
  linkMarks = next;
  for (const box of addResults.querySelectorAll('input.pick')) box.checked = linkMarks.some((t) => t.id === Number(box.value));
  sameItemBar.hidden = linkMarks.length === 0;
  if (linkMarks.length === 1) {
    sameItemText.textContent = `${linkMarks[0].store.name} ${linkMarks[0].name}: mark the same item at another Store`;
  } else if (linkMarks.length === 2) {
    const [a, b] = linkMarks;
    sameItemText.textContent = `${a.store.name} ${a.name} = ${b.store.name} ${b.name}?`;
  }
  sameItemButton.disabled = linkMarks.length !== 2 || linkMarks[0].store.code === linkMarks[1].store.code;
  if (linkMarks.length === 2 && sameItemButton.disabled) sameItemText.textContent = 'Mark two different Stores';
}

sameItemClear.addEventListener('click', () => setLinkMarks([]));

sameItemButton.addEventListener('click', async () => {
  const [a, b] = linkMarks;
  sameItemButton.disabled = true;
  try {
    await api('POST', '/api/matches/link', { listingId: a.id, otherListingId: b.id });
    setLinkMarks([]);
    await search(latestQuery);
    addStatus.textContent = `Linked: ${a.store.name} ${a.name} and ${b.store.name} ${b.name} are one Product now.`;
    await loadList();
  } catch (error) {
    sameItemText.textContent = `Could not link: ${error.message}`;
    sameItemButton.disabled = false;
  }
});

async function add(listing) {
  try {
    const body = { listingId: listing.id, quantity: 1 };
    if (storeBrandBox.checked) body.kind = 'store_brand';
    const item = await api('POST', '/api/list/items', body);
    clearSearch();
    storeBrandBox.checked = false;
    addStatus.textContent = item.kind === 'store_brand' ? `Added ${listing.name} (Store brand)` : `Added ${listing.name}`;
    await loadList();
  } catch (error) {
    addStatus.textContent = `Could not add: ${error.message}`;
  }
}

async function swapTo(listing) {
  const { item } = picking;
  try {
    await api('PUT', `/api/list/items/${item.id}/product`, { listingId: listing.id });
    stopPicking(`Swapped ${itemListing(item).name} for ${listing.name}`);
    await loadList();
  } catch (error) {
    addStatus.textContent = `Could not swap: ${error.message}`;
  }
}

/** "Same item" (#45): the chosen Listing is the Item's Product at another Store; their Products merge. */
async function linkTo(listing) {
  const { item } = picking;
  try {
    await api('POST', '/api/matches/link', { listingId: item.product.listingId, otherListingId: listing.id });
    stopPicking(`${item.product.name} and ${listing.store.name} ${listing.name} are one Product now`);
    await loadList();
  } catch (error) {
    addStatus.textContent = `Could not mark the same item: ${error.message}`;
  }
}

async function setFallbackTo(listing) {
  const { item } = picking;
  try {
    await api('PATCH', `/api/list/items/${item.id}`, { fallbackListingId: listing.id });
    stopPicking(`Fallback for ${item.product.name}: ${listing.name}`);
    await loadList();
  } catch (error) {
    addStatus.textContent = `Could not set the fallback: ${error.message}`;
  }
}

/**
 * Choose mode: the search box now finds the variant to swap this Item's Product for ('swap'), or
 * its fallback Product ('fallback'). Both start from the Item's name.
 */
function startPicking(item, mode) {
  picking = { item, mode };
  setLinkMarks([]);
  form.classList.add('swapping');
  input.value = itemListing(item).name;
  input.focus();
  input.select();
  // The Item's name, not something typed: Jumbo is asked once the shopper types.
  search(input.value, { askJumbo: false });
}

function stopPicking(message) {
  picking = null;
  form.classList.remove('swapping');
  clearSearch();
  addStatus.textContent = message;
}

function clearSearch() {
  clearTimeout(jumboPause);
  latestSearch++;
  input.value = '';
  latestQuery = '';
  addResults.replaceChildren();
}

async function loadList() {
  try {
    const [{ items, noStoreToCompare }, trip] = await Promise.all([
      api('GET', '/api/list'),
      api('GET', '/api/trips/latest').catch(() => null),
    ]);
    tripOptions = optionsOnTrip(trip);
    noStore.hidden = !noStoreToCompare;
    validateButton.hidden = items.length === 0;
    checkPricesButton.hidden = items.length === 0;
    pickAllLabel.hidden = items.length === 0;
    clearAllButton.hidden = items.length === 0;
    if (items.length === 0) clearAllConfirm.hidden = true;
    const pickable = items.filter((item) => !item.onTrip); // Check all skips the Items on the Trip
    const pickedCount = pickable.filter((item) => item.picked).length;
    pickAll.checked = pickable.length > 0 && pickedCount === pickable.length;
    pickAll.indeterminate = pickedCount > 0 && pickedCount < pickable.length;
    itemCount.textContent = items.length ? `(${items.length})` : '';
    listStatus.textContent = items.length ? '' : 'The List is empty. Search above to add something.';
    itemsEl.replaceChildren(...items.flatMap((item) => [renderItem(item), ...suggestionRows(item)]));
  } catch (error) {
    listStatus.textContent = `Could not load the List: ${error.message}`;
  }
}

function renderItem(item) {
  const li = document.createElement('li');
  li.className = 'result item';
  li.dataset.itemId = item.id;

  const product = itemListing(item);
  const picked = item.onTrip ? onTripMark(product) : pickedBox(item, product);
  const quantity = document.createElement('div');
  quantity.className = 'stepper';
  const where = item.onTrip ? ' on the Trip' : '';
  const minus = stepButton('−', `One less ${product.name}${where}`, item.quantity <= 1, () => setQuantity(item, item.quantity - 1));
  const count = document.createElement('span');
  count.className = 'count';
  count.textContent = item.quantity;
  const plus = stepButton('+', `One more ${product.name}${where}`, item.quantity >= MAX_QUANTITY, () => setQuantity(item, item.quantity + 1));
  quantity.append(minus, count, plus);

  const remove = document.createElement('button');
  remove.type = 'button';
  remove.className = 'remove';
  remove.textContent = '×';
  remove.setAttribute('aria-label', `Remove ${product.name}`);
  remove.addEventListener('click', () => removeItem(item));

  const swap = nameWithSize(product.name, product.packSize?.text ?? product.sizeText, 'button');
  swap.type = 'button';
  swap.className = 'swap';
  swap.setAttribute('aria-label', `Swap variant of ${product.name}`);
  swap.addEventListener('click', () => startPicking(item, 'swap'));
  const name = document.createElement('div');
  name.className = 'name';
  name.append(swap, item.kind === 'store_brand' ? note(`Store brand, only at ${item.store.name}`) : fallbackNote(item));
  if (item.kind === 'product') name.append(sameItemNote(item));
  if (item.rejectedSuggestions > 0) name.append(rejectedSuggestionsNote(item));

  const onTrip = tripOptions.get(item.id);
  const best = item.comparison?.best;
  name.append(onTrip ? tripNote(onTrip) : best ? bestNote(item.comparison) : priceNote(item, product));
  if (item.onTrip && !onTrip) name.append(note('on the Trip'));
  if (item.onTrip) name.append(note('− and + change it on the Trip'));
  const store = onTrip ? onTrip.option.store : best ? best.store : product.store;
  li.append(picked, storeBadge(store), name, quantity, remove);
  return li;
}

/** The Picked checkbox of an Item that is not on the open Trip. */
function pickedBox(item, product) {
  const box = document.createElement('input');
  box.type = 'checkbox';
  box.className = 'picked';
  box.checked = item.picked;
  box.setAttribute('aria-label', `Picked: ${product.name}`);
  box.addEventListener('change', async () => {
    try {
      await api('PATCH', `/api/list/items/${item.id}`, { picked: box.checked });
    } catch (error) {
      listStatus.textContent = `Could not change ${product.name}: ${error.message}`;
    }
    await loadList();
  });
  return box;
}

/** In place of the checkbox: an Item on the open Trip cannot be Picked, so it shows a cart that opens the Trip. */
function onTripMark(product) {
  const mark = document.createElement('a');
  mark.className = 'picked on-trip';
  mark.href = '/trip.html';
  mark.title = 'On the Trip';
  mark.setAttribute('aria-label', `${product.name} is on the Trip: open the Trip`);
  return mark;
}

/** Item id -> { option, quantity } the latest Trip assigned it, while that Trip is open. */
function optionsOnTrip(trip) {
  if (!trip || trip.status === 'closed') return new Map();
  const assigned = trip.status === 'draft'
    ? trip.items.map((item) => [item.itemId, { option: item.best, quantity: item.quantity }])
    : trip.storeLists.flatMap((list) => list.items.map((item) => [item.itemId, { option: item.option, quantity: item.quantity }]));
  return new Map(assigned);
}

/** "€2,38 for 2 at Dirk on the Trip · 1+1 gratis": the Trip's live price for the quantity it buys. */
function tripNote({ option, quantity }) {
  const forQuantity = quantity > 1 ? ` for ${quantity}` : '';
  const el = note(`${euro.format(option.effectivePriceCents / 100)}${forQuantity} at ${option.store.name} on the Trip`);
  if (option.offer) el.append(` · ${option.offer.description}`);
  return el;
}

/**
 * The chosen Listing's last known price, for an Item the List does not compare (a Store brand item,
 * or one no Store sells). A Listing left without a price has none to show, and no price is shown for
 * a Listing kept from Lidl, which is no longer a Store.
 */
function priceNote(item, product) {
  if (item.onlyAtUnusedStore) return note(`Only at ${item.onlyAtUnusedStore.name}, which ${item.onlyAtUnusedStore.withdrawn ? 'is withdrawn' : "you don't use"}`);
  if (product.store.code === 'lidl') return note('Lidl is no longer in the app');
  if (!product.priceCents) return note(`No price at ${product.store.name}`);
  return note(`${euro.format((product.priceCents * item.quantity) / 100)} at ${product.store.name}`);
}

/**
 * An Item not on the Trip: "€6,00 at Dirk", its Offer, On Offer (with the Usual price) or Usual price,
 * and "€0,21 less at Dirk" when a Store not on the confirmed Trip is cheaper.
 */
function bestNote({ best, cheapest }) {
  const el = document.createElement('span');
  el.className = 'list-option';
  el.append(note(`${euro.format(best.effectivePriceCents / 100)} at ${best.store.name}`));
  if (best.priceStatus === 'on_offer') {
    const badge = document.createElement('span');
    badge.className = 'offer-badge';
    badge.textContent = best.offer ? `On Offer · ${best.offer.description}` : 'On Offer';
    el.append(badge, note(`Usual price ${euro.format(best.usualPriceCents / 100)} each`));
  } else {
    el.append(note('Usual price'));
  }
  if (best.offer) el.append(note(offerText(best.offer)));
  if (cheapest) {
    const less = best.effectivePriceCents - cheapest.effectivePriceCents;
    el.append(note(`${euro.format(less / 100)} less at ${cheapest.store.name}`));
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

/**
 * An Item's Suggestions, worded as on the Trip page ("Multi-buy suggestion: take 2 × … (1+1 gratis)
 * at AH, save €1,42"), each with Take it and No thanks.
 */
function suggestionRows(item) {
  return (item.comparison?.suggestions ?? []).map((suggestion) => renderSuggestion(item, suggestion));
}

function renderSuggestion(item, suggestion) {
  const li = document.createElement('li');
  li.className = 'result suggestion list-suggestion';
  const { option } = suggestion;
  const name = itemListing(item).name;
  const multibuy = suggestion.kind === 'multibuy';
  const label = multibuy ? 'Multi-buy suggestion' : 'Upsize suggestion';
  const size = option.packSize ? ` ${option.packSize.text}` : '';
  const what = multibuy
    ? `take ${suggestion.quantity} × ${option.name}${size} (${option.offer.description})`
    : `${option.name}${size}`;
  const text = document.createElement('span');
  text.className = 'name';
  text.textContent = `${label}: ${what} at ${option.store.name}`;
  const total = `${euro.format(option.effectivePriceCents / 100)}${multibuy ? ` for ${suggestion.quantity}` : ''}`;
  const onOffer = option.priceStatus === 'on_offer' ? ' on Offer' : ' at the Usual price';
  const detail = document.createElement('span');
  detail.className = 'size';
  detail.textContent = `save ${euro.format(suggestion.savingsCents / 100)} · ${total},${onOffer}`;
  text.append(detail);
  const path = `/api/list/items/${item.id}/suggestions/${encodeURIComponent(suggestion.id)}`;
  const actions = document.createElement('span');
  actions.className = 'suggestion-actions';
  actions.append(
    actionButton('Take it', `Take the ${label.toLowerCase()} for ${name}: put it on the Trip`, () => takeSuggestion(path)),
    actionButton('No thanks', `Don't suggest this again for ${name}`, () => rejectSuggestion(path, name)),
  );
  li.append(text, actions);
  return li;
}

function actionButton(text, label, onClick) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'link';
  button.textContent = text;
  button.setAttribute('aria-label', label);
  button.addEventListener('click', onClick);
  return button;
}

/** Take it: that one Item goes onto the open Trip (or a new draft); the page stays on the List. */
async function takeSuggestion(path) {
  listStatus.textContent = 'Checking current prices…';
  let message;
  try {
    const { store, newStoreList } = await api('POST', `${path}/take`);
    message = `Added to the Trip at ${store.name}${newStoreList ? ' (new Store list)' : ''}`;
  } catch (error) {
    message = `Could not take it: ${error.message}`;
  }
  await loadList(); // redraws the row with the cart and the Trip's price, and clears the status line
  listStatus.textContent = message;
}

/** No thanks: rejected for good, as on the Trip; counted in "N suggestions turned down · reset". */
async function rejectSuggestion(path, name) {
  try {
    await api('POST', `${path}/reject`);
  } catch (error) {
    await loadList();
    listStatus.textContent = `Could not turn down the suggestion for ${name}: ${error.message}`;
    return;
  }
  await loadList();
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

/** "Fallback: …" with a button to clear it, or a button to choose one. */
function fallbackNote(item) {
  const { fallback } = item;
  const el = note(fallback ? `Fallback: ${fallback.store.name} ${fallback.name} ${fallback.packSize?.text ?? fallback.sizeText}` : '');
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'link';
  if (fallback) {
    button.textContent = 'clear';
    button.setAttribute('aria-label', `Clear the fallback for ${item.product.name}`);
    button.addEventListener('click', () => clearFallback(item));
  } else {
    button.textContent = '+ fallback';
    button.setAttribute('aria-label', `Choose a fallback for ${item.product.name}`);
    button.addEventListener('click', () => startPicking(item, 'fallback'));
  }
  el.append(' ', button);
  return el;
}

/** "+ same item": choose this Product at another Store, when Matching did not link them (#45). */
function sameItemNote(item) {
  const el = note('');
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'link';
  button.textContent = '+ same item at another Store';
  button.setAttribute('aria-label', `Choose ${item.product.name} at another Store`);
  button.addEventListener('click', () => startPicking(item, 'link'));
  el.append(button);
  return el;
}

/** Item settings: "1 suggestion turned down · reset", so a rejected Upsize suggestion can come back. */
function rejectedSuggestionsNote(item) {
  const count = item.rejectedSuggestions;
  const el = note(`${count} suggestion${count === 1 ? '' : 's'} turned down`);
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'link';
  button.textContent = 'reset';
  button.setAttribute('aria-label', `Suggest again for ${itemListing(item).name}`);
  button.addEventListener('click', async () => {
    try {
      await api('DELETE', `/api/list/items/${item.id}/rejected-suggestions`);
      await loadList();
    } catch (error) {
      listStatus.textContent = `Could not reset the suggestions: ${error.message}`;
    }
  });
  el.append(' ', button);
  return el;
}

async function clearFallback(item) {
  try {
    await api('PATCH', `/api/list/items/${item.id}`, { fallbackListingId: null });
  } catch (error) {
    listStatus.textContent = `Could not clear the fallback: ${error.message}`;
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

pickAll.addEventListener('change', async () => {
  try {
    await api('POST', '/api/list/picked', { picked: pickAll.checked });
  } catch (error) {
    listStatus.textContent = `Could not check all / none: ${error.message}`;
  }
  await loadList();
});

// Validation: plan a Trip from the List, then review it on the Trip page.
validateButton.addEventListener('click', async () => {
  validateButton.disabled = true;
  listStatus.textContent = 'Checking current prices…';
  try {
    const trip = await api('POST', '/api/trips');
    // The Picked Items are on the open Trip (or on a new draft): review it on the Trip page.
    location.href = `/trip.html?id=${trip.id}`;
  } catch (error) {
    listStatus.textContent = `Could not validate: ${error.message}`;
    validateButton.disabled = false;
  }
});

// Check prices: a Price check of every Item's Listings, which also replans the open Trip's unticked part.
checkPricesButton.addEventListener('click', async () => {
  checkPricesButton.disabled = true;
  listStatus.textContent = 'Checking prices…';
  let message;
  try {
    message = priceCheckMessage(await api('POST', '/api/list/price-check'));
  } catch (error) {
    message = [`Could not check prices: ${error.message}`];
  }
  await loadList(); // redraws every row at the new prices, and clears the status line
  listStatus.replaceChildren(...message);
  checkPricesButton.disabled = false;
});

/**
 * "Prices checked 14:02 · the Trip changed for 2 Items" (a link to the Trip), then any Store whose
 * prices were not all checked: "3 prices at Jumbo not checked".
 */
function priceCheckMessage({ checkedAt, trip, stores }) {
  const time = new Date(checkedAt).toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit' });
  const parts = [`Prices checked ${time}`];
  if (trip && trip.changedItems > 0) {
    const link = document.createElement('a');
    link.href = `/trip.html?id=${trip.id}`;
    link.textContent = `the Trip changed for ${trip.changedItems} Item${trip.changedItems === 1 ? '' : 's'}`;
    parts.push(' · ', link);
  }
  for (const { store, unchecked } of stores) {
    if (unchecked > 0) parts.push(` · ${unchecked} price${unchecked === 1 ? '' : 's'} at ${store.name} not checked`);
  }
  return parts;
}

// The Trip page links a not matched Item here as /list.html?swap=<itemId> to choose a substitute.
async function start() {
  await loadList();
  const swapId = Number(new URLSearchParams(location.search).get('swap'));
  if (!swapId) return;
  const { items } = await api('GET', '/api/list');
  const item = items.find((i) => i.id === swapId);
  if (item) startPicking(item, 'swap');
}

start();
// No push (ADR-0012): ask every 30 s, and reload on coming back into view.
keepCurrent({ get: (path) => fetch(path).then((res) => res.json()), reload: loadList, everyMs: 30000 });

// Clear all: an in-page confirm. When an open Trip has Items that would leave, it says how many.
clearAllButton.addEventListener('click', async () => {
  try {
    const { itemsOnList, itemsLeavingTrip } = await api('GET', '/api/list/clear-all');
    const ofItems = (n) => `${n} Item${n === 1 ? '' : 's'}`;
    clearAllText.textContent =
      `Remove all ${ofItems(itemsOnList)} from the List?` +
      (itemsLeavingTrip > 0 ? ` Also take ${ofItems(itemsLeavingTrip)} off the open Trip?` : '');
    clearAllConfirm.hidden = false;
  } catch (error) {
    listStatus.textContent = `Could not clear: ${error.message}`;
  }
});

document.querySelector('#clear-all-cancel').addEventListener('click', () => {
  clearAllConfirm.hidden = true;
});

document.querySelector('#clear-all-yes').addEventListener('click', async () => {
  clearAllConfirm.hidden = true;
  try {
    await api('DELETE', '/api/list');
  } catch (error) {
    listStatus.textContent = `Could not clear: ${error.message}`;
  }
  await loadList();
});
