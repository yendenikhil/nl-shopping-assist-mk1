// Activity page (ADR-0016): the Household's changes, newest first, grouped by day, each with Undo while it can still be undone.
const container = document.querySelector('#activity');
const status = document.querySelector('#activity-status');
const older = document.querySelector('#older');
let oldest = null;
let lastDay = null;
let dayList = null;

const dayFormat = new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
const timeFormat = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' });

async function load(before) {
  const res = await fetch(`/api/activity?limit=50${before ? `&before=${before}` : ''}`);
  if (!res.ok) {
    status.textContent = 'Could not load the Activity.';
    return;
  }
  const { entries } = await res.json();
  if (!before) {
    container.replaceChildren();
    lastDay = null;
  }
  for (const entry of entries) render(entry);
  if (entries.length) oldest = entries[entries.length - 1].id;
  older.hidden = entries.length < 50;
  status.textContent = container.children.length ? '' : 'Nothing has changed yet.';
}

function render(entry) {
  const at = new Date(entry.at);
  const day = dayFormat.format(at);
  if (day !== lastDay) {
    const heading = document.createElement('h3');
    heading.className = 'section-title';
    heading.textContent = day;
    dayList = document.createElement('ul');
    dayList.className = 'results';
    container.append(heading, dayList);
    lastDay = day;
  }
  const li = document.createElement('li');
  li.className = 'result';
  const name = document.createElement('span');
  name.className = 'name';
  name.textContent = `${timeFormat.format(at)} · ${entry.text}`;
  const note = document.createElement('span');
  note.className = 'note';
  note.textContent = entry.undone ? 'Undone' : entry.changedSince ? `changed since by ${entry.changedSince.by}` : '';
  if (note.textContent) name.append(note);
  li.append(name);
  if (entry.canUndo) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'link';
    button.textContent = 'Undo';
    button.setAttribute('aria-label', `Undo: ${entry.text}`);
    button.addEventListener('click', () => undo(entry.id));
    li.append(button);
  }
  dayList.append(li);
}

async function undo(id) {
  const res = await fetch(`/api/activity/${id}/undo`, { method: 'POST' });
  if (!res.ok) status.textContent = (await res.json().catch(() => null))?.error ?? 'Could not undo that.';
  await load();
}

older.addEventListener('click', () => load(oldest));
load();
