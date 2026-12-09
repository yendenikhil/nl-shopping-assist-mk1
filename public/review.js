// Match review queue: is this Listing the same Product as the candidate? Confirm or reject each
// pair once. Pages of 20, Matches for Products on the List first.
const countEl = document.querySelector('#review-count');
const status = document.querySelector('#review-status');
const matchesEl = document.querySelector('#matches');
const moreButton = document.querySelector('#more');
const scopeButton = document.querySelector('#scope');

const PAGE_SIZE = 20;
const euro = new Intl.NumberFormat('nl-NL', { style: 'currency', currency: 'EUR' });
let total = 0;
// 'list': only Matches touching a Product on the List (the default); 'all': the whole queue.
let scope = 'list';

scopeButton.addEventListener('click', () => {
  scope = scope === 'list' ? 'all' : 'list';
  scopeButton.textContent = scope === 'list' ? 'Show all' : 'Only my List';
  load(0);
});

async function api(method, path) {
  const res = await fetch(path, { method });
  const text = await res.text();
  const data = text ? JSON.parse(text) : undefined;
  if (!res.ok) throw new Error(data?.error ?? `HTTP ${res.status}`);
  return data;
}

moreButton.addEventListener('click', () => load(matchesEl.children.length));

/** Loads a page. Decided pairs leave the queue, so the offset is the number still shown. */
async function load(offset) {
  moreButton.disabled = true;
  try {
    const page = await api('GET', `/api/matches/review?limit=${PAGE_SIZE}&offset=${offset}&scope=${scope}`);
    total = page.total;
    if (offset === 0) matchesEl.replaceChildren();
    matchesEl.append(...page.matches.map(renderMatch));
    update();
  } catch (error) {
    status.textContent = `Could not load the queue: ${error.message}`;
  }
  moreButton.disabled = false;
}

function update() {
  countEl.textContent = total ? `(${total})` : '';
  status.textContent = total ? '' : scope === 'list' ? 'Nothing to review for your List.' : 'Nothing to review.';
  moreButton.hidden = matchesEl.children.length >= total;
}

function renderMatch(match) {
  const li = document.createElement('li');
  li.className = 'review';
  if (match.onList) li.append(textEl('span', 'note', 'On your List'));
  li.append(listingRow(match.listing));
  li.append(textEl('span', 'note', `vs. (${Math.round(match.score * 100)}% alike)`));
  for (const listing of match.candidate.listings) li.append(listingRow(listing));
  const why = match.differences.length ? match.differences.map(describe).join(' · ') : 'Names differ a little';
  li.append(textEl('p', 'review-differences', why));

  const actions = document.createElement('div');
  actions.className = 'review-actions';
  const confirm = button('Same Product', 'confirm');
  const reject = button('Different', 'reject');
  actions.append(confirm, reject);
  li.append(actions);

  for (const [el, decision] of [[confirm, 'confirm'], [reject, 'reject']]) {
    el.addEventListener('click', async () => {
      confirm.disabled = reject.disabled = true;
      try {
        await api('POST', `/api/matches/${match.id}/${decision}`);
        li.remove();
        total -= 1;
        update();
        if (matchesEl.children.length === 0 && total > 0) load(0);
      } catch (error) {
        status.textContent = `Could not save: ${error.message}`;
        confirm.disabled = reject.disabled = false;
      }
    });
  }
  return li;
}

function describe(difference) {
  if (difference.kind === 'packSize') return `Size: ${difference.listing ?? '?'} vs ${difference.candidate ?? '?'}`;
  if (difference.kind === 'attributes') {
    return `Attributes: ${difference.listing.join(', ') || 'none'} vs ${difference.candidate.join(', ') || 'none'}`;
  }
  if (difference.kind === 'words') {
    return `Name: ${difference.listing.join(' ') || 'nothing extra'} vs ${difference.candidate.join(' ') || 'nothing extra'}`;
  }
  return 'Different barcodes';
}

function listingRow(listing) {
  const row = document.createElement('div');
  row.className = 'result';
  const name = textEl('span', 'name', '');
  const link = textEl('a', 'product-link', listing.name);
  link.href = listing.url;
  link.target = '_blank';
  link.rel = 'noopener';
  name.append(link);
  if (listing.packSize?.text || listing.sizeText) name.append(textEl('span', 'size', listing.packSize?.text ?? listing.sizeText));
  row.append(textEl('span', `store store-${listing.store.code}`, listing.store.name), name, textEl('span', 'price', euro.format(listing.priceCents / 100)));
  return row;
}

function button(label, kind) {
  const el = document.createElement('button');
  el.type = 'button';
  el.className = `review-button review-${kind}`;
  el.textContent = label;
  return el;
}

function textEl(tag, className, text) {
  const el = document.createElement(tag);
  el.className = className;
  el.textContent = text;
  return el;
}

load(0);
