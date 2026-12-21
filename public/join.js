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

function show(page) {
  document.querySelector('#heading').textContent = `${page.invitedBy} invited you to join the Household ${page.household}`;
  document.querySelector('#members').textContent = `Its Members now: ${listOf(page.members)}.`;
  document.querySelector('#owners').textContent = `This Installation is run by ${listOf(page.owners)}.`;
  document.querySelector('#join').textContent = `Join ${page.household}`;
  document.querySelector('#about').hidden = false;
  form.hidden = false;
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  form.querySelector('button').disabled = true;
  status.textContent = 'Joining…';
  try {
    await api('POST', { name: form.name.value, password: form.password.value });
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
