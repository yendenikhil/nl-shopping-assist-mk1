// PROTOTYPE, throwaway: the floating variant switcher for UI prototypes (?variant=). Never merge to main.
// mountSwitcher({ variants: [{ key, name }], current, onChange }) puts a bar at the bottom centre;
// ← and → cycle too, except while typing in a field.
export function mountSwitcher({ variants, current, onChange }) {
  const bar = document.createElement('div');
  bar.className = 'proto-switcher';
  bar.setAttribute('aria-label', 'Prototype variant switcher');
  const prev = Object.assign(document.createElement('button'), { type: 'button', textContent: '←', title: 'Previous variant' });
  const label = document.createElement('span');
  const next = Object.assign(document.createElement('button'), { type: 'button', textContent: '→', title: 'Next variant' });
  bar.append(prev, label, next);
  document.body.append(bar);

  let index = Math.max(0, variants.findIndex((v) => v.key === current));
  const show = () => {
    const v = variants[index];
    label.textContent = `${v.key} (${v.name})`;
  };
  const go = (step) => {
    index = (index + step + variants.length) % variants.length;
    const url = new URL(location.href);
    url.searchParams.set('variant', variants[index].key);
    history.replaceState(null, '', url);
    show();
    onChange(variants[index].key);
  };
  prev.addEventListener('click', () => go(-1));
  next.addEventListener('click', () => go(1));
  document.addEventListener('keydown', (event) => {
    const el = document.activeElement;
    if (el && (el.matches('input, textarea, select') || el.isContentEditable)) return;
    if (event.key === 'ArrowLeft') go(-1);
    if (event.key === 'ArrowRight') go(1);
  });
  show();
}
