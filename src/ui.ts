/** Small DOM helpers: describe a panel, then update the old one in place, so focus and half-typed text survive a redraw. */

type Kid = Node | string | null | undefined | false;
export interface Props {
  class?: string; key?: string; title?: string; value?: string; disabled?: boolean;
  click?: () => void; change?: (value: string) => void; [attr: string]: unknown;
}
const HANDLERS = ["onclick", "onchange", "onkeydown", "oninput"] as const;

export function h<K extends keyof HTMLElementTagNameMap>(doc: Document, tag: K, props: Props, ...kids: Kid[]): HTMLElementTagNameMap[K] {
  const e = doc.createElement(tag) as HTMLElement & { value?: string };
  const { class: cls, key, click, change, value, disabled, ...attrs } = props;
  if (cls) e.className = cls;
  if (key) e.dataset.key = key;
  for (const [k, x] of Object.entries(attrs)) if (x !== undefined && x !== false && x !== null) e.setAttribute(k, x === true ? "" : String(x));
  if (disabled) e.setAttribute("disabled", "");
  for (const k of kids) if (k) e.append(k);
  if (value !== undefined) { if (tag === "input") e.setAttribute("value", value); e.value = value; }
  if (click) e.onclick = click;
  // Read the element which fired: morph() hands this handler to the element already on the page.
  if (change) e.onchange = (ev) => change((ev.currentTarget as HTMLInputElement).value);
  return e as unknown as HTMLElementTagNameMap[K];
}

const keyOf = (n: Node | null) => (n as HTMLElement | null)?.dataset?.key ?? "";

/** Make `old` look and behave like `next`, keeping every element which is still there. */
export function morph(old: HTMLElement, next: HTMLElement): void {
  for (const a of [...old.attributes]) if (!next.hasAttribute(a.name)) old.removeAttribute(a.name);
  // Text which is being typed and not committed yet stays; anything else follows the model.
  const o = old as HTMLInputElement, n = next as HTMLInputElement, typing = o.tagName === "INPUT" && o.value !== o.defaultValue && o === o.ownerDocument.activeElement;
  for (const a of [...next.attributes]) if (old.getAttribute(a.name) !== a.value) old.setAttribute(a.name, a.value);
  for (const k of HANDLERS) old[k] = next[k] as never;
  if (/^(INPUT|SELECT|TEXTAREA)$/.test(old.tagName)) {
    if (!typing && o.value !== n.value) o.value = n.value;
  }
  if (old.tagName === "TEXTAREA") return;
  const keyed = new Map([...old.children].filter(keyOf).map((c) => [keyOf(c), c]));
  let at: ChildNode | null = old.firstChild;
  for (const k of [...next.childNodes]) {
    const key = keyOf(k);
    const match: ChildNode | null = key ? keyed.get(key) ?? null : at && !keyOf(at) && at.nodeName === k.nodeName ? at : null;
    if (!match || match.nodeName !== k.nodeName) { old.insertBefore(k, at); continue; }
    if (match === at) at = at.nextSibling; else old.insertBefore(match, at);
    if (k instanceof Text || k.nodeType === 3) { if (match.textContent !== k.textContent) match.textContent = k.textContent; }
    else if (k.nodeName.toLowerCase() === "svg") match.replaceWith(k);
    else morph(match as HTMLElement, k as HTMLElement);
  }
  while (at) { const rest: ChildNode | null = at.nextSibling; at.remove(); at = rest; }
}
