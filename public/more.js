// The "Source code and licence" link points at the address the server is set to (SOURCE_URL), so a changed copy shows its own.
fetch('/api/about')
  .then((res) => (res.ok ? res.json() : null))
  .then((about) => {
    if (about?.sourceUrl) document.querySelector('#source-link').href = about.sourceUrl;
  })
  .catch(() => {});
