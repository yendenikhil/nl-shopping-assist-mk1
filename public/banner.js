// The in-app alert, on every page: how many Watched Products are on Offer, linking to their Offers.
const banner = document.createElement('a');
banner.className = 'offer-banner';
banner.href = '/watches.html';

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
