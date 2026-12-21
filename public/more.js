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
