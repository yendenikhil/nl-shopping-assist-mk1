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
        ntfyServerUrl: ntfyServerUrl.value,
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

function showStores({ stores, notices }) {
  showNotices(notices);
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
        return label;
      }),
    );
  };
  render(allowedBox, 'allowed', () => true);
  render(usedBox, 'used', (store) => store.allowed);
}

const ticked = (box) => [...box.querySelectorAll('input:checked')].map((input) => input.value);

async function saveStores() {
  storesStatus.textContent = 'Saving…';
  try {
    const allowed = ticked(allowedBox);
    // A Store no longer allowed cannot be used.
    const used = ticked(usedBox).filter((code) => allowed.includes(code));
    showStores(await api('PATCH', '/api/settings/stores', { allowed, used }));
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

function showMembers({ members }) {
  membersEl.replaceChildren(
    ...members.map((member) => {
      const li = document.createElement('li');
      li.append(`${member.name}${member.you ? ' (you)' : ''}${member.owner ? ' · Owner' : ''} `);
      if (!member.you) {
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'primary-button secondary';
        remove.textContent = 'Remove';
        remove.addEventListener('click', async () => {
          if (!confirm(`Remove ${member.name}? They are signed out at once. Your Household's data stays.`)) return;
          try {
            await api('DELETE', `/api/members/${member.id}`);
            showMembers(await api('GET', '/api/members'));
            membersStatus.textContent = `${member.name} was removed.`;
          } catch (error) {
            membersStatus.textContent = `Could not remove: ${error.message}`;
          }
        });
        li.append(remove);
      }
      return li;
    }),
  );
}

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

api('GET', '/api/members')
  .then(showMembers)
  .catch((error) => {
    membersStatus.textContent = `Could not load the Members: ${error.message}`;
  });
