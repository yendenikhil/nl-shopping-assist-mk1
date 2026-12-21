/** Just enough of a DOM to run the pages' element-building code without a browser. */
export class FakeElement {
  children: Array<FakeElement | string> = [];
  listeners: Record<string, Array<() => unknown>> = {};
  attributes: Record<string, unknown> = {};
  className = '';
  type = '';
  value = '';
  readOnly = false;
  hidden = false;
  selected = false;
  readonly tag: string;
  constructor(tag: string) {
    this.tag = tag;
  }
  append(...nodes: Array<FakeElement | string>) {
    this.children.push(...nodes);
  }
  replaceChildren(...nodes: Array<FakeElement | string>) {
    this.children = nodes;
  }
  set textContent(text: string) {
    this.children = [text];
  }
  get textContent(): string {
    return this.children.map((child) => (typeof child === 'string' ? child : child.textContent)).join('');
  }
  setAttribute(name: string, value: unknown) {
    this.attributes[name] = value;
  }
  addEventListener(name: string, handler: () => unknown) {
    (this.listeners[name] ??= []).push(handler);
  }
  select() {
    this.selected = true;
  }
  /** Clicks and waits for what the handlers started. */
  async click() {
    await Promise.all((this.listeners.click ?? []).map((handler) => handler()));
  }
  find(match: (element: FakeElement) => boolean): FakeElement | undefined {
    if (match(this)) return this;
    for (const child of this.children) {
      const found = typeof child === 'string' ? undefined : child.find(match);
      if (found) return found;
    }
    return undefined;
  }
  button(label: string) {
    return this.find((e) => e.tag === 'button' && e.textContent === label);
  }
}

export const fakeDocument = { createElement: (tag: string) => new FakeElement(tag) };
