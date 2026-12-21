// Join page (ADR-0012, #134): an Invitation link, /join.html#<token>. The token is in the fragment,
// so it is never sent to a server in a request line or a Referer. Name and password, then the List.
const form = document.querySelector('#join-form');
const status = document.querySelector('#status');
const token = decodeURIComponent(location.hash.slice(1));

const listOf = (names) => names.join(', ');

async function api(method, body) {
  const init = { method };
  if (body !== undefined) {
    init.body = JSON.stringify(body);
    init.headers = { 'content-type': 'application/json' };
  }
  const res = await fetch(`/api/invitations/${encodeURIComponent(token)}`, init);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data?.error ?? `HTTP ${res.status}`), { status: res.status });
  return data;
}

const storesBox = document.querySelector('#stores');

/** A Store the Owner allows can be ticked; one they do not is greyed out. Filled Stores say how many products they hold. */
function storeRow(store) {
  const label = document.createElement('label');
  label.className = 'setting';
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.value = store.code;
  input.disabled = !store.allowed;
  label.append(input, ` ${store.name} `);
  const note = document.createElement('span');
  note.className = 'size';
  if (!store.allowed) note.textContent = 'Ask the Owner';
  else if (store.products > 0) note.textContent = `Filled: ${store.products} ${store.products === 1 ? 'product' : 'products'}`;
  else if (store.code === 'jumbo') note.textContent = 'Starts with no products: it learns the ones you search for.';
  else note.textContent = 'Not filled yet: it fills in the coming days.';
  label.append(note);
  return label;
}

function show(page) {
  document.querySelector('#owners').textContent = `This Installation is run by ${listOf(page.owners)}.`;
  if (page.newHousehold) {
    document.querySelector('#heading').textContent = `${page.invitedBy} invited you to start a Household`;
    storesBox.replaceChildren(...page.stores.map(storeRow));
    document.querySelector('#new-household').hidden = false;
    form.household.required = true;
    document.querySelector('#join').textContent = 'Create my Household';
  } else {
    document.querySelector('#heading').textContent = `${page.invitedBy} invited you to join the Household ${page.household}`;
    document.querySelector('#members').textContent = `Its Members now: ${listOf(page.members)}.`;
    document.querySelector('#join').textContent = `Join ${page.household}`;
  }
  document.querySelector('#about').hidden = false;
  form.hidden = false;
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  form.querySelector('button').disabled = true;
  status.textContent = 'Joining…';
  try {
    const body = { name: form.name.value, password: form.password.value };
    if (!document.querySelector('#new-household').hidden) {
      body.household = form.household.value;
      body.stores = [...storesBox.querySelectorAll('input:checked')].map((input) => input.value);
    }
    await api('POST', body);
    location.replace('/list.html');
  } catch (error) {
    status.textContent = error.status === 404 ? 'This Invitation no longer works. Ask for a new one.' : error.message;
    form.querySelector('button').disabled = false;
  }
});

api('GET')
  .then(show)
  .catch((error) => {
    document.querySelector('#heading').textContent = 'This Invitation no longer works';
    status.textContent =
      error.status === 404 ? 'It was used, it is older than 7 days, or the link is wrong. Ask a Member of the Household for a new one.' : error.message;
  });
