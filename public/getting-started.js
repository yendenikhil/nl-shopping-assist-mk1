// The Getting started card on the List (#139): how each Store's prices are coming in, a checklist
// ticked from what the Household has done, and for a Member who joined a first line. Hiding it is
// per Member (it is also under More).
const card = document.querySelector('#getting-started');
const welcome = document.querySelector('#gs-welcome');
const storesEl = document.querySelector('#gs-stores');
const checklistEl = document.querySelector('#gs-checklist');
const hideButton = document.querySelector('#gs-hide');

const REFRESH_MS = 30_000;
let whyLink = '#';
let invitationLink = '';

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function fillText({ store, state, minutesLeft, products }) {
  const count = new Intl.NumberFormat('en-GB').format(products ?? 0);
  if (state === 'filling') return `Reading prices… about ${minutesLeft} min left. They appear all at once.`;
  if (state === 'ready') return `Ready: ${count} products.`;
  if (state === 'learning') return `Jumbo's range is never read in full. It learns the products you search for: ${count} so far.`;
  if (state === 'no answer') return `No answer from ${store.name}. The app tries again later; you can use the other Stores meanwhile.`;
  return `${store.name} refused the app. The app does not work around a refusal: it asks nothing until one check tomorrow.`;
}

function storeRow(row) {
  const li = el('li', 'result gs-store');
  li.append(el('span', `store store-${row.store.code}`, row.store.name));
  const text = el('span', 'name', fillText(row));
  if (row.state === 'refused') {
    text.append(' ');
    const why = el('a', '', 'Why');
    why.href = whyLink;
    text.append(why);
  }
  li.append(text);
  return li;
}

function checkRow(done, title, ...rest) {
  const li = el('li', 'result gs-check');
  li.append(el('span', done ? 'gs-tick done' : 'gs-tick', done ? '✓' : '○'));
  const body = el('span', 'name');
  body.append(el('strong', '', title));
  for (const node of rest) body.append(node);
  li.append(body);
  li.querySelector('.gs-tick').setAttribute('aria-label', done ? 'Done' : 'Not done yet');
  return li;
}

const note = (...parts) => {
  const p = el('span', 'size');
  p.append(...parts);
  return p;
};

function settingsLink(text) {
  const a = el('a', '', text);
  a.href = '/settings.html';
  return a;
}

function inviteRow(done) {
  const button = el('button', 'primary-button secondary', 'Make an invitation link');
  const box = el('input', 'gs-link');
  box.type = 'text';
  box.readOnly = true;
  box.hidden = true;
  box.setAttribute('aria-label', 'Invitation link');
  box.value = invitationLink;
  box.hidden = invitationLink === '';
  box.addEventListener('focus', () => box.select());
  const status = el('span', 'status');
  status.setAttribute('aria-live', 'polite');
  button.addEventListener('click', async () => {
    const res = await fetch('/api/invitations', { method: 'POST' }).catch(() => undefined);
    if (!res?.ok) {
      status.textContent = 'Could not make an invitation. Try again.';
      return;
    }
    const { token } = await res.json();
    invitationLink = `${location.origin}/join.html#${token}`;
    box.value = invitationLink;
    box.hidden = false;
    box.select();
    status.textContent = 'Send this link yourself. It works once, for 7 days.';
  });
  return checkRow(done, 'Invite the rest of your Household', note('The link is text to copy; it works once, for 7 days.'), button, box, status);
}

// The invitation row keeps its box and status while the rest of the card refreshes: it is rebuilt only when it ticks.
let inviteRowEl;
let inviteRowDone;
let lastShown = '';

function show(data) {
  const shown = JSON.stringify(data);
  if (shown === lastShown) return; // nothing changed: leave what is on the page alone
  lastShown = shown;
  card.hidden = data.hidden;
  welcome.hidden = data.welcome === null;
  welcome.textContent = data.welcome ?? '';
  storesEl.replaceChildren(...data.stores.map(storeRow));
  const { list, invite, alerts, branches } = data.checklist;
  if (!inviteRowEl || inviteRowDone !== invite) {
    inviteRowEl = inviteRow(invite);
    inviteRowDone = invite;
  }
  checklistEl.replaceChildren(
    checkRow(list, 'Add what you buy', note('Search above. Products appear for each Store once its prices are in; Jumbo’s as you search.')),
    inviteRowEl,
    checkRow(
      alerts.done,
      'Offer alerts through ntfy',
      alerts.topic
        ? note('Subscribe to ', el('strong', '', alerts.topic), ' in the ntfy app. ', settingsLink('Change in Settings'))
        : note('Get a message when something on your List is on Offer. ', settingsLink('Set up in Settings')),
    ),
    checkRow(branches, 'Home branches (optional)', note('For your own reference: prices do not depend on it. ', settingsLink('Enter in Settings'))),
  );
}

let timer;
async function load() {
  clearTimeout(timer);
  const res = await fetch('/api/getting-started').catch(() => undefined);
  if (!res?.ok) return;
  const data = await res.json();
  show(data);
  if (!data.hidden && data.stores.some((row) => row.state === 'filling' || row.state === 'no answer')) timer = setTimeout(load, REFRESH_MS);
}

hideButton.addEventListener('click', async () => {
  const res = await fetch('/api/getting-started/hidden', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ hidden: true }),
  }).catch(() => undefined);
  if (res?.ok) {
    card.hidden = true;
    clearTimeout(timer);
  }
});

fetch('/api/about')
  .then((res) => (res.ok ? res.json() : null))
  .then((about) => {
    if (about?.sourceUrl) whyLink = `${about.sourceUrl}/blob/main/docs/adr/0010-how-much-an-installation-asks-the-stores.md`;
  })
  .catch(() => {})
  .finally(load);
