// Login page (ADR-0012, #132): a name and a password. The cookie that signs the phone in lasts
// 400 days and is renewed in use, so this page is rarely seen.
const form = document.querySelector('#login-form');
const status = document.querySelector('#status');
const button = document.querySelector('#sign-in');

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  button.disabled = true;
  status.textContent = 'Signing in…';
  try {
    const res = await fetch('/api/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: form.name.value, password: form.password.value }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error ?? `HTTP ${res.status}`);
    location.replace('/list.html');
  } catch (error) {
    status.textContent = error.message;
    button.disabled = false;
  }
});
