// Linked tab: Products sold at 2+ Stores that are on the List or bought before. "Not the same"
// separates a Listing from the Product and remembers it, so it is never linked again.
const countEl = document.querySelector('#linked-count');
const status = document.querySelector('#linked-status');
const listEl = document.querySelector('#linked');
const euro = new Intl.NumberFormat('nl-NL', { style: 'currency', currency: 'EUR' });

async function api(method, path, body) {
  const res = await fetch(path, {
    method,
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : undefined;
  if (!res.ok) throw new Error(data?.error ?? `HTTP ${res.status}`);
  return data;
}

async function load() {
  try {
    const { products } = await api('GET', '/api/matches/linked');
    listEl.replaceChildren(...products.map(renderProduct));
    countEl.textContent = products.length ? `(${products.length})` : '';
    status.textContent = products.length ? '' : 'No linked Products on your List or bought before.';
  } catch (error) {
    status.textContent = `Could not load: ${error.message}`;
  }
}

function renderProduct(product) {
  const li = document.createElement('li');
  li.className = 'review';
  li.append(textEl('span', 'note', product.onList ? 'On your List' : 'Bought before'));
  for (const listing of product.listings) {
    const row = document.createElement('div');
    row.className = 'result linked-row';
    const name = textEl('span', 'name', '');
    const link = textEl('a', 'product-link', listing.name);
    link.href = listing.url;
    link.target = '_blank';
    link.rel = 'noopener';
    name.append(link);
    if (listing.packSize?.text || listing.sizeText) name.append(textEl('span', 'size', listing.packSize?.text ?? listing.sizeText));
    const notSame = document.createElement('button');
    notSame.type = 'button';
    notSame.className = 'review-button review-reject';
    notSame.textContent = 'Not the same';
    notSame.addEventListener('click', async () => {
      notSame.disabled = true;
      try {
        await api('POST', '/api/matches/unlink', { listingId: listing.id });
        await load();
      } catch (error) {
        status.textContent = `Could not save: ${error.message}`;
        notSame.disabled = false;
      }
    });
    row.append(
      textEl('span', `store store-${listing.store.code}`, listing.store.name),
      name,
      textEl('span', 'price', euro.format(listing.priceCents / 100)),
      notSame,
    );
    li.append(row);
  }
  return li;
}

function textEl(tag, className, text) {
  const el = document.createElement(tag);
  el.className = className;
  el.textContent = text;
  return el;
}

load();
