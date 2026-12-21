// Installation activity page (ADR-0016): what Owners did to the Installation, newest first, grouped by day. Nothing here can be undone.
const container = document.querySelector('#installation');
const status = document.querySelector('#installation-status');
const older = document.querySelector('#older');
let oldest = null;
let lastDay = null;
let dayList = null;

const dayFormat = new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
const timeFormat = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' });

async function load(before) {
  const res = await fetch(`/api/installation-activity?limit=50${before ? `&before=${before}` : ''}`);
  if (!res.ok) {
    status.textContent = res.status === 403 ? 'Only an Owner can see this.' : 'Could not load the Installation activity.';
    return;
  }
  const { entries } = await res.json();
  for (const entry of entries) render(entry);
  if (entries.length) oldest = entries[entries.length - 1].id;
  older.hidden = entries.length < 50;
  status.textContent = container.children.length ? '' : 'Nothing has been done yet.';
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
  li.append(name);
  dayList.append(li);
}

older.addEventListener('click', () => load(oldest));
load();
