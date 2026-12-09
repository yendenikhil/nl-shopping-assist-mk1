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
