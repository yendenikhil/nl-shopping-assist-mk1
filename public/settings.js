import { memberItem } from '/member-list.js';

// Settings page: the Store assignment rules (move threshold, Store cap), which Validation uses,
// the Home branch per Store, and where the push after the daily Offer fetch goes.
const form = document.querySelector('#settings-form');
const moveThreshold = document.querySelector('#move-threshold');
const storeCap = document.querySelector('#store-cap');
const homeBranches = [...document.querySelectorAll('[data-home-branch]')];
const ntfyServerUrl = document.querySelector('#ntfy-server-url');
const ntfyTopic = document.querySelector('#ntfy-topic');
const status = document.querySelector('#settings-status');

async function api(method, path, body) {
  const init = { method };
  if (body !== undefined) {
    init.body = JSON.stringify(body);
    init.headers = { 'content-type': 'application/json' };
  }
  const res = await fetch(path, init);
  const data = await res.json();
  if (!res.ok) throw new Error(data?.error ?? `HTTP ${res.status}`);
  return data;
}

function show(settings) {
  moveThreshold.value = (settings.moveThresholdCents / 100).toFixed(2);
  storeCap.value = String(settings.storeCap);
  for (const input of homeBranches) input.value = settings.homeBranches[input.dataset.homeBranch] ?? '';
  ntfyServerUrl.value = settings.ntfyServerUrl;
  ntfyTopic.value = settings.ntfyTopic;
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  status.textContent = 'Saving…';
  try {
    show(
      await api('PATCH', '/api/settings', {
        moveThresholdCents: Math.round(Number(moveThreshold.value) * 100),
        storeCap: Number(storeCap.value),
        homeBranches: Object.fromEntries(homeBranches.map((input) => [input.dataset.homeBranch, input.value])),
        // The ntfy server is the Installation's: only an Owner sends it.
        ...(youAreOwner ? { ntfyServerUrl: ntfyServerUrl.value } : {}),
        ntfyTopic: ntfyTopic.value,
      }),
    );
    status.textContent = 'Saved.';
  } catch (error) {
    status.textContent = `Could not save: ${error.message}`;
  }
});

api('GET', '/api/settings')
  .then(show)
  .catch((error) => {
    status.textContent = `Could not load the settings: ${error.message}`;
  });

// The two Store lists: the allowed Stores, and "Stores we use" (only allowed ones can be ticked).
const allowedBox = document.querySelector('#allowed-stores');
const usedBox = document.querySelector('#used-stores');
const storesStatus = document.querySelector('#stores-status');

// Only an Owner changes the allowed Stores and sees the Households; /api/members says which one this is.
let youAreOwner = false;
const noticesEl = document.querySelector('#store-notices');

/** Stores the Owner stopped allowing that this Household chose: shown once, then marked told. */
function showNotices(notices = []) {
  noticesEl.hidden = notices.length === 0;
  noticesEl.replaceChildren(
    ...notices.map(({ store }) => {
      const p = document.createElement('p');
      p.textContent = `${store.name} is no longer allowed. You keep your choice; it is not used until it is allowed again.`;
      return p;
    }),
  );
  if (notices.length > 0) api('POST', '/api/settings/stores/notices/told').catch(() => {});
}

let storesLoaded;
function showStores(data) {
  storesLoaded = data;
  showNotices(data.notices);
  renderStores();
}

function renderStores() {
  const { stores } = storesLoaded;
  const render = (box, key, enabled) => {
    box.replaceChildren(
      ...stores.map((store) => {
        const label = document.createElement('label');
        label.className = 'setting';
        const input = document.createElement('input');
        input.type = 'checkbox';
        input.value = store.code;
        input.checked = store[key];
        input.disabled = !enabled(store);
        input.addEventListener('change', saveStores);
        label.append(input, ` ${store.name}`);
        // After a lasting Block: why the Installation stopped asking, until the Owner ticks it again.
        if (key === 'allowed' && store.stoppedBecause) {
          const why = document.createElement('span');
          why.className = 'size';
          why.textContent = ` Stopped: ${store.stoppedBecause}. Tick it to ask it again.`;
          label.append(why);
        }
        // ADR-0015: a Withdrawn Store cannot be allowed, and says why; a `broken` notice sits next to its status.
        for (const [notice, text, link, linkText] of [
          [store.withdrawn, store.withdrawn && ` Withdrawn: ${store.withdrawn.text}`, store.withdrawn?.releaseNotes, 'Why'],
          [store.broken, store.broken && ` Broken: ${store.broken.text}`, store.broken?.issue, 'Details'],
        ]) {
          if (!notice || (key === 'used' && notice === store.withdrawn)) continue;
          const span = document.createElement('span');
          span.className = 'size';
          span.textContent = text;
          const a = document.createElement('a');
          a.href = link;
          a.textContent = linkText;
          span.append(' ', a);
          label.append(span);
        }
        return label;
      }),
    );
  };
  render(allowedBox, 'allowed', (store) => youAreOwner && !store.withdrawn);
  render(usedBox, 'used', (store) => store.allowed);
}

const ticked = (box) => [...box.querySelectorAll('input:checked')].map((input) => input.value);

async function saveStores() {
  storesStatus.textContent = 'Saving…';
  try {
    // Only an Owner changes the allowed Stores; a Member's own choice is checked against them.
    const allowed = youAreOwner ? ticked(allowedBox) : storesLoaded.stores.filter((store) => store.allowed).map((store) => store.code);
    // A Store no longer allowed cannot be used.
    const used = ticked(usedBox).filter((code) => allowed.includes(code));
    showStores(await api('PATCH', '/api/settings/stores', youAreOwner ? { allowed, used } : { used }));
    storesStatus.textContent = 'Saved.';
  } catch (error) {
    storesStatus.textContent = `Could not save: ${error.message}`;
  }
}

api('GET', '/api/settings/stores')
  .then(showStores)
  .catch((error) => {
    storesStatus.textContent = `Could not load the Stores: ${error.message}`;
  });

// The Household's Members, and an Invitation for one more (#134). The link is shown as text to
// select: the clipboard API does not work over plain HTTP.
const membersEl = document.querySelector('#members');
const membersStatus = document.querySelector('#members-status');
const invitationBox = document.querySelector('#invitation');
const invitationLink = document.querySelector('#invitation-link');

function memberContext() {
  return {
    youAreOwner,
    origin: location.origin,
    api,
    confirm: (text) => confirm(text),
    say: (text) => {
      membersStatus.textContent = text;
      householdsStatus.textContent = text;
    },
    reload: loadMembers,
  };
}

function showMembers({ members }) {
  membersEl.replaceChildren(...members.map((member) => memberItem(document, member, memberContext())));
}

const householdsEl = document.querySelector('#households');
const householdsStatus = document.querySelector('#households-status');

function showHouseholds({ households }) {
  householdsEl.replaceChildren(
    ...households.map((household) => {
      const li = document.createElement('li');
      li.append(household.name);
      if (household.you) {
        li.append(' (yours, see Members above)');
        return li;
      }
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'primary-button secondary';
      remove.textContent = 'Delete Household';
      remove.addEventListener('click', async () => {
        if (!confirm(`Delete the Household ${household.name}? Its List, Trips and Matches go, and its Members can no longer sign in. Old backups keep it until you remove them.`)) return;
        try {
          await api('DELETE', `/api/households/${household.id}`);
          await loadMembers();
          householdsStatus.textContent = `${household.name} was deleted.`;
        } catch (error) {
          householdsStatus.textContent = `Could not delete: ${error.message}`;
        }
      });
      const people = document.createElement('ul');
      people.append(...household.members.map((member) => memberItem(document, member, memberContext())));
      li.append(' ', remove, people);
      return li;
    }),
  );
}

/** Loads the Members, and for an Owner the Households and the allowed Stores they may change. */
async function loadMembers() {
  const data = await api('GET', '/api/members');
  youAreOwner = data.youAreOwner;
  showMembers(data);
  document.querySelector('#owner-section').hidden = !youAreOwner;
  ntfyServerUrl.readOnly = !youAreOwner;
  document.querySelector('#ntfy-server-hint').textContent = youAreOwner
    ? 'For the whole Installation, e.g. https://ntfy.sh (the default) or your own. Leave blank for the default.'
    : 'Chosen by an Owner for the whole Installation.';
  document.querySelector('#allowed-hint').textContent = youAreOwner
    ? 'The Stores this Installation may ask for prices.'
    : 'The Stores this Installation may ask for prices. Only an Owner changes them.';
  if (storesLoaded) renderStores();
  if (youAreOwner) showHouseholds(await api('GET', '/api/households'));
}

/** The running version to every Member; an Owner also sees the daily check's switch and a newer release. */
function showUpdates(data) {
  document.querySelector('#version').textContent = `Shopping Assist NL ${data.version}`;
  const section = document.querySelector('#updates-section');
  section.hidden = data.enabled === undefined;
  if (section.hidden) return;
  document.querySelector('#update-check').checked = data.enabled;
  const newer = document.querySelector('#newer');
  newer.hidden = !data.newer;
  if (!data.newer) return;
  newer.replaceChildren(`Version ${data.newer.version} is out. `);
  const link = document.createElement('a');
  link.href = data.newer.url;
  link.textContent = 'Release notes';
  newer.append(link);
  if (data.newer.newMajor) newer.append(' This is a new major version: read the notes before you change the version in your compose file.');
}

document.querySelector('#update-check').addEventListener('change', async (event) => {
  const box = event.target;
  const status = document.querySelector('#updates-status');
  try {
    showUpdates(await api('PATCH', '/api/updates', { enabled: box.checked }));
    status.textContent = '';
  } catch (error) {
    box.checked = !box.checked;
    status.textContent = `Could not save: ${error.message}`;
  }
});

api('GET', '/api/updates')
  .then(showUpdates)
  .catch(() => {});

document.querySelector('#invite').addEventListener('click', async () => {
  try {
    const { token } = await api('POST', '/api/invitations');
    invitationLink.value = `${location.origin}/join.html#${token}`;
    invitationBox.hidden = false;
    invitationLink.select();
  } catch (error) {
    membersStatus.textContent = `Could not make an Invitation: ${error.message}`;
  }
});
invitationLink.addEventListener('focus', () => invitationLink.select());

document.querySelector('#invite-household').addEventListener('click', async () => {
  try {
    const { token } = await api('POST', '/api/households');
    const link = document.querySelector('#household-invitation-link');
    link.value = `${location.origin}/join.html#${token}`;
    document.querySelector('#household-invitation').hidden = false;
    link.select();
  } catch (error) {
    householdsStatus.textContent = `Could not make an Invitation: ${error.message}`;
  }
});

loadMembers()
  .catch((error) => {
    membersStatus.textContent = `Could not load the Members: ${error.message}`;
  });
