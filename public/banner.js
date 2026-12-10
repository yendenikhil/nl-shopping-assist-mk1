// Nav badges on every page (#44): Items on the List, the open Trip's state, Matches to review (on Review and More).
async function navBadges() {
  const nav = (href) => document.querySelector(`.topbar nav a[href="${href}"]`);
  const badge = (link, text, alert = false, extraClass = '') => {
    if (!link || !text) return;
    const el = document.createElement('span');
    el.className = `nav-badge${alert ? ' alert' : ''}${extraClass ? ` ${extraClass}` : ''}`;
    el.textContent = text;
    link.append(' ', el);
  };
  const get = (path) => fetch(path).then((res) => (res.ok ? res.json() : null)).catch(() => null);
  const [list, trip, review] = await Promise.all([
    get('/api/list'),
    get('/api/trips/latest'),
    get('/api/matches/review?limit=1&scope=mine'),
  ]);
  if (list) badge(nav('/list.html'), String(list.items.length));
  if (trip && trip.status !== 'closed') {
    const state = trip.status === 'draft' ? 'draft' : 'shopping';
    badge(nav('/trip.html'), state, false, `nav-state ${state}`); // a dot on a phone, the word on wider screens
  }
  if (review?.total) {
    badge(nav('/review.html'), String(review.total), true);
    // On a phone Review sits under More: the More tab and the More page's Review row carry the count too.
    badge(nav('/more.html'), String(review.total), true);
    badge(document.querySelector('.more-links a[href="/review.html"]'), String(review.total), true);
  }
}
navBadges();

// The in-app alert, on every page: how many Watched Products are on Offer, linking to their Offers.
const banner = document.createElement('a');
banner.className = 'offer-banner';
banner.href = '/offers.html';

try {
  const res = await fetch('/api/watches/on-offer');
  const { count } = await res.json();
  if (count > 0) {
    banner.textContent = `${count} of your Items ${count === 1 ? 'is' : 'are'} on Offer this week`;
    document.querySelector('main').prepend(banner);
  }
} catch {
  // No banner: the page itself still works.
}

// "Connector broken", so a failed daily health check is seen before a shopping day. The Trip page
// shows its own warning with the Trip.
if (!document.querySelector('#broken-connectors')) {
  try {
    const res = await fetch('/api/connectors');
    const { broken } = await res.json();
    document.querySelector('main').prepend(
      ...broken.map(({ store }) => {
        const warning = document.createElement('p');
        warning.className = 'connector-broken';
        warning.setAttribute('role', 'alert');
        warning.textContent = `Connector broken: ${store.name}. Its prices and Offers may be out of date.`;
        return warning;
      }),
    );
  } catch {
    // No warning: the page itself still works.
  }
}

// The Baseline catalogue's freshness (#47, #48): an old import or file, and Stores frozen inside it.
try {
  const res = await fetch('/api/catalogue/status');
  const status = await res.json();
  const day = (iso) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  const warnings = [];
  if (status.stale) {
    const file = status.fileChangedAt ? `, its file from ${day(status.fileChangedAt)}` : '';
    warnings.push(`Catalogue out of date: last imported ${day(status.importedAt)}${file}. Prices not checked live may be old.`);
  }
  for (const { store, unchangedSince } of status.frozenStores) {
    warnings.push(`${store.name} catalogue unchanged since ${day(unchangedSince)}. Its catalogue prices may be out of date.`);
  }
  document.querySelector('main').prepend(
    ...warnings.map((text) => {
      const warning = document.createElement('p');
      warning.className = 'connector-broken';
      warning.setAttribute('role', 'alert');
      warning.textContent = text;
      return warning;
    }),
  );
} catch {
  // No warning: the page itself still works.
}
