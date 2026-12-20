// PROTOTYPE, throwaway (issue #93, map #84): three variants of the first start, switchable via ?variant=.
// "Three variants of the first start, switchable via ?variant=, on the throwaway route /prototype-first-start.html."
// Nothing here calls the API. Stores, prices, timings and request counts are MADE UP; all state is in memory.
// Never merge to main: the full prototype lives on a throwaway branch.
import { mountSwitcher } from '/prototype-switcher.js';

const VARIANTS = [
  { key: 'A', name: 'Wizard: everything first' },
  { key: 'B', name: 'Minimum, then a checklist' },
  { key: 'C', name: 'List first' },
];

const STORES = {
  ah: { name: 'AH', minutes: 9, requests: 190, listings: 17200 },
  jumbo: { name: 'Jumbo', minutes: 0, requests: 0, listings: 0 },
  dirk: { name: 'Dirk', minutes: 6, requests: 420, listings: 6900 },
  vomar: { name: 'Vomar', minutes: 4, requests: 60, listings: 6400 },
};
const CODES = Object.keys(STORES);

// A made-up Catalogue: what each Store would answer once filled.
const PRODUCTS = [
  { id: 'melk', name: 'Campina halfvolle melk', size: '1 L', prices: { ah: 1.29, jumbo: 1.25, dirk: 1.15, vomar: 1.19 } },
  { id: 'boter', name: 'Campina boter ongezouten', size: '250 g', prices: { ah: 2.69, jumbo: 2.59, dirk: 2.49, vomar: 2.55 } },
  { id: 'pinda', name: 'Calvé pindakaas', size: '350 g', prices: { ah: 3.49, jumbo: 3.39, dirk: 3.19, vomar: 3.29 }, offer: { store: 'ah', text: '2e halve prijs', card: 'Bonuskaart' } },
  { id: 'pinda2', name: 'Calvé pindakaas met stukjes pinda', size: '350 g', prices: { ah: 3.49, jumbo: 3.39, dirk: null, vomar: 3.29 } },
  { id: 'hagel', name: 'De Ruijter hagelslag puur', size: '390 g', prices: { ah: 3.29, jumbo: 3.25, dirk: 2.99, vomar: 3.15 } },
  { id: 'cola', name: 'Coca-Cola regular', size: '1,5 L', prices: { ah: 2.39, jumbo: 2.35, dirk: 2.19, vomar: 2.29 }, offer: { store: 'jumbo', text: '1+1 gratis' } },
  { id: 'koffie', name: 'Douwe Egberts aroma rood filterkoffie', size: '500 g', prices: { ah: 7.99, jumbo: 7.89, dirk: 7.49, vomar: 7.69 } },
  { id: 'eieren', name: 'Rondeel eieren vrije uitloop', size: '10 st', prices: { ah: 4.29, jumbo: 4.25, dirk: null, vomar: null } },
  { id: 'yoghurt', name: 'Arla Griekse yoghurt', size: '1 kg', prices: { ah: 3.79, jumbo: 3.69, dirk: 3.49, vomar: null } },
];

const TERMS_TWO_SENTENCES =
  'This app reads prices from the Stores’ own websites and app services. No Store has approved it, and any of them may block it or change its service at any time.';

// ---------- state ----------
const params = new URLSearchParams(location.search);
let variant = VARIANTS.some((v) => v.key === params.get('variant')) ? params.get('variant') : 'A';
let persona = params.get('persona') === 'invited' ? 'invited' : 'owner';
let state;
let clockRunning = true;

function freshState() {
  const invited = persona === 'invited';
  const fill = Object.fromEntries(CODES.map((c) => [c, { status: 'idle', startedAt: null, listings: 0 }]));
  if (invited) {
    // Another Household already uses AH, Dirk and Jumbo; the Owner did not allow Vomar.
    for (const c of ['ah', 'dirk']) fill[c] = { status: 'done', startedAt: -9999, listings: STORES[c].listings };
    fill.jumbo = { status: 'done', startedAt: -9999, listings: 0 };
  }
  return {
    screen: firstScreen(),
    minutes: 0,
    allowed: invited ? ['ah', 'jumbo', 'dirk'] : CODES.slice(),
    chosen: [],
    storesConfirmed: false,
    fill,
    requests: Object.fromEntries(CODES.map((c) => [c, 0])),
    // Jumbo is never walked (ADR-0006): it knows only what someone searched for.
    jumboKnown: invited ? ['melk', 'koffie', 'cola'] : [],
    answers: { code: '', household: invited ? 'Buren (named by the Owner in the invitation)' : '', name: '', password: '', homeBranches: {}, bonuskaart: null, ntfyServer: '', ntfyTopic: '' },
    query: '',
    list: [], // A, B: product ids. C: { name, productId|null, open }
    buyDraft: '',
    buyNames: [],
    checklist: { invite: false, alerts: false, branches: false, card: false, hidden: false },
    askedAlerts: null, // C: the in-context question about Offer alerts
    open: [], // which checklist entries are unfolded (kept across re-renders)
    log: [],
  };
}

function firstScreen() {
  if (variant === 'A') return persona === 'owner' ? 'code' : 'invite';
  if (variant === 'B') return 'gate';
  return 'start';
}

// ---------- the simulated fill ----------
function startFill(codes) {
  for (const c of codes) {
    const f = state.fill[c];
    if (f.status !== 'idle') continue; // ADR-0010: a Store is filled once, when first chosen
    if (c === 'jumbo') {
      f.status = 'done'; // nothing to fill: Jumbo learns from searches
      continue;
    }
    f.status = 'filling';
    f.startedAt = state.minutes;
    state.log.push(`${fmtMin(state.minutes)} first fill of ${STORES[c].name} starts`);
  }
}

function tick(minutes) {
  state.minutes += minutes;
  for (const c of CODES) {
    const f = state.fill[c];
    if (f.status !== 'filling') continue;
    const s = STORES[c];
    const frac = Math.min(1, (state.minutes - f.startedAt) / s.minutes);
    state.requests[c] = Math.round(frac * s.requests);
    if (frac >= 1) {
      f.status = 'done';
      f.listings = s.listings;
      state.log.push(`${fmtMin(state.minutes)} ${s.name} done: ${s.listings} Listings written at once (all or nothing)`);
    }
  }
}

function breakStore(c, how) {
  const f = state.fill[c];
  if (c === 'jumbo') {
    f.status = how; // a failed or blocked live search
  } else if (f.status === 'filling' || f.status === 'idle' || f.status === 'done') {
    f.status = how;
    f.listings = how === 'blocked' && f.listings ? f.listings : 0;
  }
  state.log.push(`${fmtMin(state.minutes)} ${STORES[c].name}: ${how === 'failed' ? 'network failure' : 'block (403/429/challenge)'}`);
}

const fmtMin = (m) => `t+${m.toFixed(1)}min`;
const filling = () => CODES.some((c) => state.chosen.includes(c) && state.fill[c].status === 'filling');
const remaining = (c) => Math.max(0, Math.ceil(STORES[c].minutes - (state.minutes - state.fill[c].startedAt)));

// Prices a Household can see now: its chosen Stores, once filled; Jumbo only for products someone searched.
function visiblePrices(product) {
  const out = [];
  for (const c of state.chosen) {
    const price = product.prices[c];
    if (price == null) continue;
    if (c === 'jumbo') {
      if (state.jumboKnown.includes(product.id) && state.fill.jumbo.status !== 'blocked') out.push([c, price]);
    } else if (state.fill[c].status === 'done') out.push([c, price]);
  }
  return out;
}

const matches = (q) => {
  const words = q.toLowerCase().split(/\s+/).filter((w) => w.length >= 3);
  if (words.length === 0) return [];
  return PRODUCTS.filter((p) => words.every((w) => p.name.toLowerCase().includes(w) || w.includes(p.id)));
};

// The live Jumbo search: one request per search of the shopper's own words.
function jumboSearch(q) {
  if (!state.chosen.includes('jumbo') || state.fill.jumbo.status === 'blocked') return;
  if (q.trim().length < 3) return;
  state.requests.jumbo += 1;
  for (const p of matches(q)) if (p.prices.jumbo != null && !state.jumboKnown.includes(p.id)) state.jumboKnown.push(p.id);
  state.log.push(`${fmtMin(state.minutes)} Jumbo searched for "${q}"`);
}

function confirmStores() {
  state.storesConfirmed = true;
  state.log.push(`${fmtMin(state.minutes)} Stores chosen: ${state.chosen.map((c) => STORES[c].name).join(', ') || 'none'}`);
  startFill(state.chosen);
}

// ---------- small HTML helpers ----------
const esc = (s) => String(s).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
const badge = (c) => `<span class="store store-${c}">${STORES[c].name}</span>`;
const euro = (n) => `€${n.toFixed(2).replace('.', ',')}`;

function terms() {
  return `<div class="proto-terms">${TERMS_TWO_SENTENCES} <a href="#" data-act="readmore">Read the rest</a></div>`;
}

function storeChoice() {
  const owner = persona === 'owner';
  const rows = CODES.map((c) => {
    const allowed = state.allowed.includes(c);
    const extra = !allowed
      ? '<span class="note">Not allowed on this Installation. Ask the Owner.</span>'
      : c === 'jumbo'
        ? `<span class="note">Starts with no products: it learns the ones you search for${state.jumboKnown.length && !owner ? ` (${state.jumboKnown.length} so far)` : ''}.</span>`
        : !owner && state.fill[c].status === 'done'
          ? `<span class="note">Prices ready: ${STORES[c].listings.toLocaleString('en-GB')} products</span>`
          : '';
    return `<label class="proto-store${allowed ? '' : ' disabled'}">
      <input type="checkbox" data-store-toggle="${c}" ${state.chosen.includes(c) ? 'checked' : ''} ${allowed ? '' : 'disabled'} />
      ${badge(c)}<span class="name">${owner ? 'I shop here' : 'We shop here'}${extra}</span></label>`;
  }).join('');
  return `<div class="proto-stores">${rows}</div>${terms()}
    ${owner ? '<p class="proto-hint">The Stores you choose are also the ones other Households on this Installation may choose from. Nothing is asked of a Store until you continue.</p>' : ''}`;
}

function fillRow(c) {
  const f = state.fill[c];
  const s = STORES[c];
  let text;
  let bar = '';
  if (c === 'jumbo') {
    text =
      f.status === 'blocked'
        ? 'Jumbo refused the app. Its prices stay as they were; nothing more is asked today.'
        : f.status === 'failed'
          ? 'No answer from Jumbo to the last search. Try again later.'
          : `No products yet: Jumbo’s range is never read in full. It learns each product you search for${state.jumboKnown.length ? `: ${state.jumboKnown.length} so far` : ''}.`;
  } else if (f.status === 'filling') {
    const frac = Math.min(1, (state.minutes - f.startedAt) / s.minutes);
    text = `Reading prices… about ${remaining(c)} min left. They appear all at once when done.`;
    bar = `<span class="bar"><span style="width:${Math.round(frac * 100)}%"></span></span>`;
  } else if (f.status === 'done') {
    text = `Ready: ${s.listings.toLocaleString('en-GB')} products.`;
  } else if (f.status === 'failed') {
    text = `No answer from ${s.name}. The app tries again tonight; you can use the other Stores meanwhile.`;
  } else if (f.status === 'blocked') {
    text = `${s.name} refused the app. The app does not work around a refusal: it asks ${s.name} nothing more until one check tomorrow. <a href="#" data-act="readmore">Why</a>`;
  } else text = 'Not started.';
  return `<div class="proto-fill-row ${f.status}">${badge(c)}<span class="size">${text}</span>${bar}</div>`;
}

const fillRows = () => `<div class="proto-fill">${state.chosen.map(fillRow).join('')}</div>`;

function fillSummary() {
  const parts = state.chosen.map((c) => {
    const f = state.fill[c];
    if (c === 'jumbo') return `Jumbo ${f.status === 'blocked' ? 'refused' : `learns as you search (${state.jumboKnown.length})`}`;
    return `${STORES[c].name} ${{ filling: `${remaining(c)} min`, done: 'ready', failed: 'no answer, retry tonight', blocked: 'refused', idle: '–' }[f.status]}`;
  });
  return parts.join(' · ');
}

function productRow(p, { action = 'add', actionLabel = 'Add' } = {}) {
  const prices = visiblePrices(p);
  const offer = p.offer && state.chosen.includes(p.offer.store) && prices.some(([c]) => c === p.offer.store)
    ? `<span class="proto-offer">${STORES[p.offer.store].name}: ${p.offer.text}${p.offer.card ? ` with ${p.offer.card}` : ''}</span>` : '';
  const waiting = state.chosen.filter((c) => c !== 'jumbo' && p.prices[c] != null && state.fill[c].status === 'filling');
  return `<div class="proto-result">
    <span class="name">${esc(p.name)} <span class="size">${esc(p.size)}</span></span>
    <span class="proto-prices">${prices.map(([c, n]) => `<span class="proto-price">${badge(c)} ${euro(n)}</span>`).join('')}</span>
    ${waiting.length ? `<span class="proto-pending">Still coming: ${waiting.map((c) => `${STORES[c].name} (~${remaining(c)} min)`).join(', ')}</span>` : ''}
    ${offer}
    ${action ? `<button type="button" class="link" data-act="${action}" data-id="${p.id}">${actionLabel}</button>` : ''}
  </div>`;
}

function searchResults() {
  const q = state.query.trim();
  if (q.length < 3) return '';
  const found = matches(q);
  const shown = found.filter((p) => visiblePrices(p).length > 0);
  if (shown.length) return shown.map((p) => productRow(p)).join('');
  if (filling()) {
    return `<p class="status">Nothing yet for “${esc(q)}”. Prices are still coming from ${state.chosen.filter((c) => state.fill[c].status === 'filling').map((c) => `${STORES[c].name} (~${remaining(c)} min)`).join(', ')}.</p>`;
  }
  return `<p class="status">Nothing found for “${esc(q)}”.</p>`;
}

function appShell(inner) {
  // Real hrefs, so styles.css gives each tab its icon; the click is caught and goes nowhere.
  const tabs = [['List', '/list.html'], ['Trip', '/trip.html'], ['Search', '/'], ['Offers', '/offers.html'], ['More', '/more.html']];
  return `<header class="topbar"><h1>NL Shopping Assist</h1><nav>
    ${tabs.map(([t, href], i) => `<a href="${href}" data-act="tab" ${i === 0 ? 'aria-current="page"' : ''} class="${t === 'More' ? 'nav-more' : ''}">${t}</a>`).join('')}
  </nav></header><main>${inner}</main>`;
}

function listItems() {
  if (!state.list.length) return '<p class="status">Nothing on the List yet.</p>';
  return state.list.map((id) => productRow(PRODUCTS.find((p) => p.id === id), { action: 'remove', actionLabel: 'Remove' })).join('');
}

function addBox(placeholder = 'Add a product, e.g. pindakaas') {
  return `<form class="proto-add" data-act-submit="search"><input id="q" data-bind="query" type="search" placeholder="${placeholder}" value="${esc(state.query)}" autocomplete="off" autocapitalize="none" enterkeyhint="search" />
    <button type="submit" class="primary-button" style="margin:0;width:auto">Search</button></form>`;
}

function accountFields({ household }) {
  const a = state.answers;
  return `
    ${household ? `<label class="proto-field"><span class="name">Name of your Household</span><span class="size">Shown to other Households’ Owners, never your List.</span><input id="household" data-bind="answers.household" value="${esc(a.household)}" placeholder="e.g. Thuis" /></label>` : ''}
    <label class="proto-field"><span class="name">Your name</span><span class="size">You sign in with it.</span><input id="name" data-bind="answers.name" value="${esc(a.name)}" autocomplete="username" autocapitalize="none" /></label>
    <label class="proto-field"><span class="name">Password</span><span class="size">At least 15 characters. A few words in a row is fine.</span><input id="password" data-bind="answers.password" type="password" value="${esc(a.password)}" autocomplete="new-password" /></label>`;
}

function codeField() {
  return `<label class="proto-field"><span class="name">Setup code</span>
    <span class="size">Printed in the container log at every start until an Owner exists: run <span class="proto-code">docker compose logs app</span>.</span>
    <input id="code" data-bind="answers.code" value="${esc(state.answers.code)}" autocomplete="one-time-code" autocapitalize="characters" spellcheck="false" /></label>`;
}

function inviteIntro() {
  return `<p>You were invited to start the Household <strong>Buren</strong> on this Installation. The Owner runs it; they can see your Household’s name and its Members’ names, never your List.</p>`;
}

function branchFields() {
  return state.chosen.map((c) =>
    `<label class="proto-field"><span class="name">${badge(c)} Home branch</span><input id="hb-${c}" data-bind="answers.homeBranches.${c}" value="${esc(state.answers.homeBranches[c] ?? '')}" placeholder="e.g. Utrecht Vredenburg" /></label>`).join('');
}

function cardQuestion() {
  const v = state.answers.bonuskaart;
  return `<div class="proto-nav-buttons">
    <button type="button" class="primary-button${v === true ? '' : ' secondary'}" data-act="bonus" data-v="yes">Yes, a Bonuskaart</button>
    <button type="button" class="primary-button${v === false ? '' : ' secondary'}" data-act="bonus" data-v="no">No</button></div>`;
}

function alertFields() {
  const a = state.answers;
  return `<label class="proto-field"><span class="name">ntfy server</span><span class="size">e.g. https://ntfy.sh, or your own.</span><input id="ntfy-server" data-bind="answers.ntfyServer" type="url" value="${esc(a.ntfyServer)}" autocapitalize="off" /></label>
    <label class="proto-field"><span class="name">ntfy topic</span><span class="size">Subscribe to it in the ntfy app. Choose one that is hard to guess.</span><input id="ntfy-topic" data-bind="answers.ntfyTopic" value="${esc(a.ntfyTopic)}" autocapitalize="off" spellcheck="false" /></label>`;
}

// ---------- Variant A: a wizard, everything first ----------
const A_STEPS = {
  owner: ['code', 'account', 'stores', 'branches', 'cards', 'alerts', 'filling', 'list'],
  invited: ['invite', 'account', 'stores', 'branches', 'cards', 'alerts', 'list'],
};

function renderA() {
  const steps = A_STEPS[persona];
  const i = steps.indexOf(state.screen);
  const last = steps.length - 1; // the List is not a step
  if (state.screen === 'list') {
    document.body.classList.remove('no-nav');
    const strip = state.chosen.some((c) => c !== 'jumbo' && state.fill[c].status !== 'done')
      ? `<p class="proto-strip"><strong>Filling the Catalogue:</strong> ${fillSummary()}</p>` : '';
    return appShell(`${strip}${addBox()}${searchResults()}<h2 class="section-title">On the List</h2>${listItems()}`);
  }
  document.body.classList.add('no-nav');
  const step = `<p class="proto-step">Step ${i + 1} of ${last}</p>`;
  const back = i > 0 ? '<button type="button" class="link" data-act="back">Back</button>' : '';
  const next = (label = 'Next', act = 'next') => `<div class="proto-nav-buttons">${back}<button type="button" class="primary-button" data-act="${act}">${label}</button></div>`;
  const skip = '<button type="button" class="link" data-act="next">Skip</button>';
  const body = {
    code: () => `<h2>Set up NL Shopping Assist</h2><p>This makes you the first Owner of this Installation, and makes your Household.</p>${codeField()}${next()}`,
    invite: () => `<h2>Welcome</h2>${inviteIntro()}${next('Continue')}`,
    account: () => `<h2>Your sign-in</h2>${accountFields({ household: persona === 'owner' })}${next()}`,
    stores: () => `<h2>Where do you shop?</h2>${storeChoice()}${next('Continue', 'confirm-stores-a')}`,
    branches: () => `<h2>Your Home branches</h2><p class="proto-hint">For your own reference: the app’s prices do not depend on it.</p>${branchFields()}${skip}${next()}`,
    cards: () => `<h2>Loyalty cards</h2>${state.chosen.includes('ah') ? `<p>Do you have an AH Bonuskaart? Bonus prices then count when comparing Stores.</p>${cardQuestion()}` : '<p>None of your Stores needs a card for its Offers.</p>'}${skip}${next()}`,
    alerts: () => `<h2>Offer alerts on your phone</h2><p>Each morning the app can send a message through ntfy when something on your List is on Offer.</p>${alertFields()}${skip}${next(persona === 'owner' ? 'Next' : 'Done')}`,
    filling: () => `<h2>Reading the Stores’ prices</h2><p>This takes about ten minutes. You can start your List now; prices appear for each Store as it finishes.</p>${fillRows()}${next('Start your List')}`,
  }[state.screen];
  return `<div class="proto-screen">${step}${body()}</div>`;
}

// ---------- Variant B: the minimum, then a checklist on the List ----------
function renderB() {
  if (state.screen === 'gate') {
    document.body.classList.add('no-nav');
    const owner = persona === 'owner';
    return `<div class="proto-screen">
      <h2>${owner ? 'Set up NL Shopping Assist' : 'Join NL Shopping Assist'}</h2>
      ${owner ? '<p>Three things, then you are in. Everything else can wait.</p>' : inviteIntro()}
      ${owner ? `<h3 class="section-title">1. Prove it is your machine</h3>${codeField()}` : ''}
      <h3 class="section-title">${owner ? '2.' : '1.'} Your sign-in</h3>${accountFields({ household: owner })}
      <h3 class="section-title">${owner ? '3.' : '2.'} Where do you shop?</h3>${storeChoice()}
      <button type="button" class="primary-button" data-act="enter-b">${owner ? 'Create and start' : 'Join and start'}</button>
    </div>`;
  }
  document.body.classList.remove('no-nav');
  const c = state.checklist;
  const item = (key, done, title, body) => `<div class="proto-check"><span class="${done ? 'done' : ''}">${done ? '✓' : '○'}</span>
    <details data-key="${key}" ${state.open.includes(key) ? 'open' : ''}><summary>${title}</summary>${body}</details></div>`;
  const card = c.hidden ? '' : `<section class="proto-card" aria-label="Getting started">
    <h3>Getting started</h3>
    ${fillRows()}
    ${item('list', state.list.length > 0, 'Add what you buy', '<p class="proto-hint">Search above. Products appear for each Store once its prices are in; Jumbo’s appear as you search.</p>')}
    ${item('invite', c.invite, 'Invite the rest of your Household', c.invite
      ? '<p class="proto-hint">Send this link yourself. It works once, for 7 days:</p><p class="proto-code">http://pi.local:3000/join/7Kq2-mW9x-PL4d</p>'
      : '<button type="button" class="primary-button secondary" data-act="check" data-k="invite">Make an invitation link</button>')}
    ${item('alerts', c.alerts, 'Offer alerts on your phone', `${alertFields()}<button type="button" class="primary-button secondary" data-act="check" data-k="alerts">Save</button>`)}
    ${state.chosen.includes('ah') ? item('card', c.card, 'Do you have a Bonuskaart?', `<p class="proto-hint">Bonus prices then count when comparing Stores.</p>${cardQuestion()}`) : ''}
    ${item('branches', c.branches, 'Home branches (optional)', `<p class="proto-hint">For your own reference: the app’s prices do not depend on it.</p>${branchFields()}<button type="button" class="primary-button secondary" data-act="check" data-k="branches">Save</button>`)}
    <button type="button" class="link" data-act="hide-card">Hide this card (it is also under More)</button>
  </section>`;
  return appShell(`${card}${addBox()}${searchResults()}<h2 class="section-title">On the List</h2>${listItems()}`);
}

// ---------- Variant C: the List first, Stores after, the rest when it matters ----------
function renderC() {
  const owner = persona === 'owner';
  if (state.screen !== 'list') document.body.classList.add('no-nav');
  if (state.screen === 'start') {
    return `<div class="proto-screen"><h2>${owner ? 'Set up NL Shopping Assist' : 'Join NL Shopping Assist'}</h2>
      ${owner ? codeField() : inviteIntro()}${accountFields({ household: owner })}
      <button type="button" class="primary-button" data-act="goto" data-to="buy">Next</button></div>`;
  }
  if (state.screen === 'buy') {
    return `<div class="proto-screen"><p class="proto-step">Nothing is asked of any Store yet</p>
      <h2>What do you usually buy?</h2>
      <p>Write it the way you would on paper: “melk”, “pindakaas”, “koffie”. You choose the exact products when the prices are in.</p>
      <form class="proto-add" data-act-submit="buy-add"><input id="buy" data-bind="buyDraft" value="${esc(state.buyDraft)}" placeholder="e.g. hagelslag" autocomplete="off" autocapitalize="none" enterkeyhint="done" />
      <button type="submit" class="primary-button" style="margin:0;width:auto">Add</button></form>
      <div class="proto-chips">${state.buyNames.map((n, i) => `<span class="proto-chip">${esc(n)}<button type="button" data-act="buy-remove" data-i="${i}" aria-label="Remove ${esc(n)}">×</button></span>`).join('')}</div>
      <div class="proto-nav-buttons"><button type="button" class="link" data-act="goto" data-to="start">Back</button>
      <button type="button" class="primary-button" data-act="goto" data-to="stores">${state.buyNames.length ? `Next with ${state.buyNames.length}` : 'Skip for now'}</button></div></div>`;
  }
  if (state.screen === 'stores') {
    const n = state.buyNames.length;
    return `<div class="proto-screen"><h2>Where do you shop?</h2>${storeChoice()}
      ${n ? `<p class="proto-hint">When you continue, the app reads the prices of the Stores you chose${state.allowed.includes('jumbo') ? `, and searches Jumbo once for each of your ${n} things, in your words` : ''}.</p>` : ''}
      <div class="proto-nav-buttons"><button type="button" class="link" data-act="goto" data-to="buy">Back</button>
      <button type="button" class="primary-button" data-act="confirm-stores-c">Continue</button></div></div>`;
  }
  // the List: each written name waits for prices, then the Household picks the product
  document.body.classList.remove('no-nav');
  const rows = state.list.map((item, i) => {
    if (item.productId) {
      return productRow(PRODUCTS.find((p) => p.id === item.productId), { action: 'c-unpick', actionLabel: 'Change' }).replace('<div class="proto-result">', `<div class="proto-result" data-i="${i}">`).replace('data-act="c-unpick"', `data-act="c-unpick" data-i="${i}"`);
    }
    const found = matches(item.name);
    const ready = found.filter((p) => visiblePrices(p).length > 0);
    const waiting = state.chosen.filter((c) => state.fill[c].status === 'filling');
    let status;
    if (ready.length) status = `<button type="button" class="link" data-act="c-open" data-i="${i}">${item.open ? 'Hide' : `Choose the product (${ready.length} found)`}</button>`;
    else if (waiting.length) status = `<span class="proto-pending">Waiting for prices: ${waiting.map((c) => `${STORES[c].name} ~${remaining(c)} min`).join(', ')}</span>`;
    else status = '<span class="proto-pending">Nothing found in your Stores. Search for it with other words.</span>';
    const choices = item.open ? ready.map((p) => productRow(p, { action: 'c-pick', actionLabel: 'This one' }).replace('data-act="c-pick"', `data-act="c-pick" data-i="${i}"`)).join('') : '';
    return `<div class="proto-result"><span class="name">${esc(item.name)} <span class="size">written down, no product yet</span></span>${status}${choices}</div>`;
  }).join('');
  const offerItem = state.list.find((it) => it.productId && PRODUCTS.find((p) => p.id === it.productId).offer && visiblePrices(PRODUCTS.find((p) => p.id === it.productId)).some(([c]) => c === PRODUCTS.find((p) => p.id === it.productId).offer.store));
  let ask = '';
  if (offerItem && state.askedAlerts === null) {
    const p = PRODUCTS.find((x) => x.id === offerItem.productId);
    ask = `<div class="proto-ask"><strong>${esc(p.name)}</strong> is on Offer at ${STORES[p.offer.store].name} this week${p.offer.card ? ', with a Bonuskaart' : ''}.
      ${p.offer.card && state.answers.bonuskaart === null ? `<p>Do you have a Bonuskaart?</p>${cardQuestion()}` : ''}
      <p>Want a message on your phone when something on your List is on Offer?</p>
      <div class="proto-nav-buttons"><button type="button" class="primary-button secondary" data-act="c-alerts" data-v="yes">Set up alerts</button><button type="button" class="link" data-act="c-alerts" data-v="no">Not now</button></div></div>`;
  } else if (state.askedAlerts === 'yes') {
    ask = `<div class="proto-ask">${alertFields()}<button type="button" class="primary-button secondary" data-act="c-alerts" data-v="saved">Save</button></div>`;
  }
  const strip = state.chosen.some((c) => c !== 'jumbo' && state.fill[c].status !== 'done')
    ? `<p class="proto-strip">${fillSummary()}</p>` : '';
  return appShell(`${strip}${ask}${addBox('Add more, e.g. eieren')}${searchResults()}<h2 class="section-title">On the List</h2>
    ${rows || '<p class="status">Nothing on the List yet.</p>'}
    <p class="proto-hint">Home branches and Offer alerts are in Settings. The app asks about alerts the first time something on your List is on Offer.</p>`);
}

// ---------- rendering, with focus kept across re-renders ----------
const app = document.querySelector('#app');
function render() {
  const active = document.activeElement;
  const focusId = active?.id && app.contains(active) ? active.id : null;
  const caret = focusId && 'selectionStart' in active ? [active.selectionStart, active.selectionEnd] : null;
  app.innerHTML = { A: renderA, B: renderB, C: renderC }[variant]();
  if (focusId) {
    const el = document.getElementById(focusId);
    if (el) {
      el.focus();
      try { if (caret) el.setSelectionRange(...caret); } catch { /* not a text field */ }
    }
  }
  renderSim();
}

function setPath(path, value) {
  const keys = path.split('.');
  let obj = state;
  for (const k of keys.slice(0, -1)) obj = obj[k];
  obj[keys.at(-1)] = value;
}

app.addEventListener('input', (event) => {
  const el = event.target;
  if (el.dataset.bind) setPath(el.dataset.bind, el.value);
  if (el.dataset.bind === 'query') render();
});

app.addEventListener('toggle', (event) => {
  const key = event.target.dataset?.key;
  if (!key) return;
  state.open = event.target.open ? [...new Set([...state.open, key])] : state.open.filter((k) => k !== key);
}, true);

app.addEventListener('change', (event) => {
  const el = event.target;
  if (el.dataset.storeToggle) {
    const c = el.dataset.storeToggle;
    state.chosen = el.checked ? [...state.chosen, c] : state.chosen.filter((x) => x !== c);
    state.chosen.sort((a, b) => CODES.indexOf(a) - CODES.indexOf(b));
    render();
  }
});

app.addEventListener('submit', (event) => {
  event.preventDefault();
  const act = event.target.dataset.actSubmit;
  if (act === 'search') jumboSearch(state.query);
  if (act === 'buy-add' && state.buyDraft.trim()) {
    state.buyNames.push(state.buyDraft.trim());
    state.buyDraft = '';
  }
  render();
});

const actions = {
  next() {
    const steps = A_STEPS[persona];
    state.screen = steps[Math.min(steps.length - 1, steps.indexOf(state.screen) + 1)];
  },
  back() {
    const steps = A_STEPS[persona];
    state.screen = steps[Math.max(0, steps.indexOf(state.screen) - 1)];
  },
  'confirm-stores-a'() {
    confirmStores();
    actions.next();
  },
  'enter-b'() {
    confirmStores();
    state.screen = 'list';
  },
  goto(el) {
    state.screen = el.dataset.to;
  },
  'confirm-stores-c'() {
    confirmStores();
    state.list = state.buyNames.map((name) => ({ name, productId: null, open: false }));
    for (const name of state.buyNames) jumboSearch(name);
    state.screen = 'list';
  },
  'buy-remove'(el) {
    state.buyNames.splice(Number(el.dataset.i), 1);
  },
  add(el) {
    if (variant === 'C') state.list.push({ name: PRODUCTS.find((p) => p.id === el.dataset.id).name, productId: el.dataset.id, open: false });
    else if (!state.list.includes(el.dataset.id)) state.list.push(el.dataset.id);
    state.query = '';
  },
  remove(el) {
    state.list = state.list.filter((id) => id !== el.dataset.id);
  },
  'c-open'(el) {
    const it = state.list[Number(el.dataset.i)];
    it.open = !it.open;
  },
  'c-pick'(el) {
    const it = state.list[Number(el.dataset.i)];
    it.productId = el.dataset.id;
    it.open = false;
  },
  'c-unpick'(el) {
    const it = state.list[Number(el.dataset.i)];
    it.productId = null;
    it.open = true;
  },
  'c-alerts'(el) {
    state.askedAlerts = el.dataset.v;
  },
  bonus(el) {
    state.answers.bonuskaart = el.dataset.v === 'yes';
    state.checklist.card = true;
  },
  check(el) {
    state.checklist[el.dataset.k] = true;
  },
  'hide-card'() {
    state.checklist.hidden = true;
  },
  readmore() {
    alert('PROTOTYPE: links to the full text for installers in the README (decided in #87).');
  },
  tab() {
    alert('PROTOTYPE: the other pages are not part of this prototype.');
  },
};

app.addEventListener('click', (event) => {
  const el = event.target.closest('[data-act]');
  if (!el || !actions[el.dataset.act]) return;
  event.preventDefault();
  actions[el.dataset.act](el);
  render();
});

// ---------- the prototype's own controls: persona, clock, failures, and the state ----------
const sim = document.createElement('details');
sim.className = 'proto-sim';
document.body.append(sim);
sim.innerHTML = `<summary>Prototype ▾</summary><div>
  <div class="lbl">Who is starting</div>
  <select id="sim-persona"><option value="owner">First Owner, empty Installation</option><option value="invited">New Household by invitation, Catalogue full</option></select>
  <div class="lbl">Clock (1 s = 30 s simulated)</div>
  <button data-sim="pause"></button><button data-sim="skip">+3 min</button><button data-sim="reset">Reset</button>
  <div class="lbl">Make a Store fail</div>
  ${CODES.map((c) => `<button data-sim="fail" data-c="${c}">${STORES[c].name}: no answer</button><button data-sim="block" data-c="${c}">${STORES[c].name}: blocks</button>`).join('<br>')}
  <div class="lbl">State</div><pre id="sim-state"></pre></div>`;
const personaSelect = sim.querySelector('#sim-persona');
personaSelect.value = persona;
personaSelect.addEventListener('change', () => {
  persona = personaSelect.value;
  const url = new URL(location.href);
  url.searchParams.set('persona', persona);
  history.replaceState(null, '', url);
  state = freshState();
  render();
});
sim.addEventListener('click', (event) => {
  const b = event.target.closest('[data-sim]');
  if (!b) return;
  const what = b.dataset.sim;
  if (what === 'pause') clockRunning = !clockRunning;
  if (what === 'skip') tick(3);
  if (what === 'reset') state = freshState();
  if (what === 'fail') breakStore(b.dataset.c, 'failed');
  if (what === 'block') breakStore(b.dataset.c, 'blocked');
  render();
});

function renderSim() {
  sim.querySelector('[data-sim="pause"]').textContent = clockRunning ? 'Pause clock' : 'Run clock';
  const total = CODES.reduce((n, c) => n + state.requests[c], 0);
  const { password, ...answers } = state.answers;
  const shown = {
    variant,
    persona,
    screen: state.screen,
    clock: fmtMin(state.minutes),
    requestsToStores: { total, ...state.requests },
    allowedByOwner: state.allowed,
    chosenByHousehold: state.chosen,
    storesConfirmed: state.storesConfirmed,
    fill: Object.fromEntries(CODES.map((c) => [c, `${state.fill[c].status}${state.fill[c].listings ? ` (${state.fill[c].listings})` : ''}`])),
    jumboKnownProducts: state.jumboKnown,
    list: state.list,
    answers: { ...answers, password: password ? `${password.length} chars` : '' },
    log: state.log.slice(-8),
  };
  sim.querySelector('#sim-state').textContent = JSON.stringify(shown, null, 1);
}

setInterval(() => {
  if (!clockRunning) return;
  const before = JSON.stringify(state.fill);
  tick(0.5);
  // Re-render only while something is filling, so typing elsewhere is not disturbed for nothing.
  if (filling() || before !== JSON.stringify(state.fill)) render();
}, 1000);

state = freshState();
render();
mountSwitcher({
  variants: VARIANTS,
  current: variant,
  onChange(key) {
    variant = key;
    state = freshState();
    render();
  },
});
