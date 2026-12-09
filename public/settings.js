// Settings page: the Store assignment rules (move threshold, Store cap). Validation uses them.
const form = document.querySelector('#settings-form');
const moveThreshold = document.querySelector('#move-threshold');
const storeCap = document.querySelector('#store-cap');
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
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  status.textContent = 'Saving…';
  try {
    show(
      await api('PATCH', '/api/settings', {
        moveThresholdCents: Math.round(Number(moveThreshold.value) * 100),
        storeCap: Number(storeCap.value),
      }),
    );
    status.textContent = 'Saved. The next Validation uses these.';
  } catch (error) {
    status.textContent = `Could not save: ${error.message}`;
  }
});

api('GET', '/api/settings')
  .then(show)
  .catch((error) => {
    status.textContent = `Could not load the settings: ${error.message}`;
  });
