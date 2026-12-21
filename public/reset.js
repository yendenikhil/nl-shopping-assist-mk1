// Reset page (ADR-0012, #136): the link's token is in the address after the #, so it never reaches
// a server log. Setting a password ends the Member's other sign-ins; then they sign in as usual.
const token = decodeURIComponent(location.hash.slice(1));
const form = document.querySelector('#reset-form');
const status = document.querySelector('#status');
const whose = document.querySelector('#whose');
const button = document.querySelector('#save');

async function show() {
  const res = await fetch(`/api/resets/${encodeURIComponent(token)}`);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    status.textContent = data?.error ?? 'This link does not work. Ask an Owner for a new one.';
    return;
  }
  whose.textContent = `Choose a new password for ${data.name}.`;
  form.hidden = false;
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  button.disabled = true;
  status.textContent = 'Saving…';
  try {
    const res = await fetch(`/api/resets/${encodeURIComponent(token)}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ password: form.password.value }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error ?? `HTTP ${res.status}`);
    form.hidden = true;
    status.textContent = 'Your password is changed. Sign in with it.';
  } catch (error) {
    status.textContent = error.message;
    button.disabled = false;
  }
});

show().catch(() => {
  status.textContent = 'Could not reach the app. Try again in a moment.';
});
