// The "Source code and licence" link points at the address the server is set to (SOURCE_URL), so a changed copy shows its own.
fetch('/api/about')
  .then((res) => (res.ok ? res.json() : null))
  .then((about) => {
    if (about?.sourceUrl) document.querySelector('#source-link').href = about.sourceUrl;
  })
  .catch(() => {});

// Sign out: this browser's sign-in ends, and the login page opens.
document.querySelector('#sign-out').addEventListener('click', async () => {
  await fetch('/api/logout', { method: 'POST' }).catch(() => {});
  location.replace('/login.html');
});

// Sign out everywhere: every sign-in of this Member ends, this one too.
document.querySelector('#sign-out-everywhere').addEventListener('click', async () => {
  await fetch('/api/sign-out-everywhere', { method: 'POST' }).catch(() => {});
  location.replace('/login.html');
});

// Change password: needs the current one; the Member's other sign-ins end.
document.querySelector('#password-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const status = document.querySelector('#password-status');
  const res = await fetch('/api/password', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ current: document.querySelector('#current-password').value, password: document.querySelector('#new-password').value }),
  }).catch(() => undefined);
  if (res?.ok) {
    event.target.reset();
    status.textContent = 'Password changed. Your other sign-ins have ended.';
  } else {
    status.textContent = (await res?.json().catch(() => undefined))?.error ?? 'Could not change the password. Try again.';
  }
});

// The Getting started card on the List: hidden or shown again for this Member only.
const gettingStartedToggle = document.querySelector('#getting-started-toggle');
const gettingStartedNote = document.querySelector('#getting-started-note');
let gettingStartedHidden = false;
const showGettingStartedState = () => {
  gettingStartedNote.textContent = gettingStartedHidden ? 'Hidden for you. Tap to show it on the List' : 'Shown on the List. Tap to hide it';
};
fetch('/api/getting-started')
  .then((res) => (res.ok ? res.json() : null))
  .then((card) => {
    if (!card) return;
    gettingStartedHidden = card.hidden;
    showGettingStartedState();
  })
  .catch(() => {});
gettingStartedToggle.addEventListener('click', async () => {
  const res = await fetch('/api/getting-started/hidden', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ hidden: !gettingStartedHidden }),
  }).catch(() => undefined);
  if (res?.ok) {
    gettingStartedHidden = !gettingStartedHidden;
    showGettingStartedState();
  }
});

// The Installation activity is for Owners only.
fetch('/api/members')
  .then((res) => (res.ok ? res.json() : null))
  .then((body) => {
    if (body?.youAreOwner) document.querySelector('#installation-activity-link').hidden = false;
  })
  .catch(() => {});
