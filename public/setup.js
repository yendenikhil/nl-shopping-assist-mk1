// Setup page: the first start of an Installation (ADR-0012, #93). It needs the setup code from the
// container log, makes the first Owner and their Household (or names the existing one when the
// household upgrades), allows and chooses the ticked Stores, and signs the Owner in.
const form = document.querySelector('#setup-form');
const status = document.querySelector('#status');
const storesBox = document.querySelector('#stores');

async function api(method, path, body) {
  const init = { method };
  if (body !== undefined) {
    init.body = JSON.stringify(body);
    init.headers = { 'content-type': 'application/json' };
  }
  const res = await fetch(path, init);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data?.error ?? `HTTP ${res.status}`), { status: res.status });
  return data;
}

function storeRow(store) {
  const label = document.createElement('label');
  label.className = 'setting';
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.value = store.code;
  input.checked = store.ticked;
  label.append(input, ` ${store.name}`);
  if (store.code === 'jumbo') {
    const note = document.createElement('span');
    note.className = 'size';
    note.textContent = 'Starts with no products: it learns the ones you search for.';
    label.append(note);
  }
  return label;
}

function show(state) {
  if (state.mode === 'upgrade') {
    document.querySelector('#heading').textContent = 'Set up your Household';
    document.querySelector('#intro').textContent =
      'Your List, Trips and Stores stay as they are. This makes you the Owner of your Household, and every Member signs in from now on.';
    document.querySelector('#household-hint').textContent = 'Your existing Household. You can rename it.';
    document.querySelector('#household').value = state.household;
    document.querySelector('#create').textContent = 'Save and start';
  }
  storesBox.replaceChildren(...state.stores.map(storeRow));
  document.querySelector('#installer-text').textContent = state.installerText;
  document.querySelector('#installer-link').href = state.installerTextLink;
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  status.textContent = 'Setting up…';
  try {
    await api('POST', '/api/setup', {
      code: form.code.value,
      household: form.household.value,
      name: form.name.value,
      password: form.password.value,
      stores: [...storesBox.querySelectorAll('input:checked')].map((input) => input.value),
    });
    location.replace('/list.html');
  } catch (error) {
    if (error.status === 404) location.replace('/');
    else status.textContent = error.message;
  }
});

api('GET', '/api/setup')
  .then(show)
  .catch((error) => {
    // The page is gone once an Owner exists.
    if (error.status === 404) location.replace('/');
    else status.textContent = `Could not load the setup: ${error.message}`;
  });
