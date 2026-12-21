// Catching up (ADR-0016): without push, a page asks whether the Household's Activity has an entry newer than the last it saw,
// redraws when there is one, and announces and highlights what another Member changed.

/** The Item ids an entry's subjects name: `item:5` and `trip-item:2:5` both give 5. */
export function itemIdsOf(subjects) {
  return subjects.flatMap((subject) => {
    const [kind, ...rest] = subject.split(':');
    return kind === 'item' || kind === 'trip-item' ? [Number(rest[rest.length - 1])] : [];
  });
}

/**
 * `get(path)` -> parsed JSON; `reload()` redraws the page's data; `show(others)` announces the entries other Members made
 * (called after the redraw). `check()` is the question, `resync()` forgets what happened while the page was hidden.
 */
export function createCatchUp({ get, reload, show }) {
  let latest = null;
  return {
    async resync() {
      latest = (await get('/api/activity?limit=1')).latest;
    },
    async check() {
      if (latest === null) return this.resync();
      const answer = await get(`/api/activity?after=${latest}&limit=100`);
      if (answer.latest <= latest) return;
      latest = answer.latest;
      await reload();
      const others = answer.entries.filter((entry) => !entry.mine).reverse(); // oldest first
      if (others.length) show(others);
    },
  };
}

/** Shows "Anna ticked Melk" for a few seconds and highlights the rows (`data-item-id`) of what changed. */
export function announceChanges(others, doc = document) {
  doc.querySelector('#catch-up-note')?.remove();
  const note = doc.createElement('p');
  note.id = 'catch-up-note';
  note.className = 'status catch-up-note';
  note.setAttribute('role', 'status');
  note.textContent = others.map((entry) => entry.text).join(' · ');
  doc.querySelector('main')?.prepend(note);
  setTimeout(() => note.remove(), 6000);
  for (const id of new Set(others.flatMap((entry) => itemIdsOf(entry.subjects)))) {
    for (const row of doc.querySelectorAll(`[data-item-id="${id}"]`)) {
      row.classList.add('changed');
      setTimeout(() => row.classList.remove('changed'), 4000);
    }
  }
}

/**
 * Keeps a page current: reloads when it comes back into view, and while visible (and `active()`) asks every `everyMs`.
 * `get` is the page's own fetch of JSON.
 */
export function keepCurrent({ get, reload, everyMs, active = () => true }) {
  const catchUp = createCatchUp({ get, reload, show: (others) => announceChanges(others) });
  const ask = () => {
    if (document.visibilityState === 'visible' && active()) catchUp.check().catch(() => {});
  };
  catchUp.resync().catch(() => {});
  setInterval(ask, everyMs);
  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState !== 'visible') return;
    await catchUp.resync().catch(() => {});
    await reload();
  });
}

/** After a refusal (409), the page reloads and keeps the message that says why. */
export function reloadKeepingMessage(statusEl, reload) {
  setTimeout(async () => {
    const message = statusEl.textContent;
    await reload();
    statusEl.textContent = message;
  }, 0);
}
