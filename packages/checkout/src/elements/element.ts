/** A server that renders pages imports the elements too. It has no `HTMLElement`, and makes none. */
export const BaseElement =
  typeof HTMLElement === 'function' ? HTMLElement : (Object as unknown as typeof HTMLElement);

export function emit(element: HTMLElement, type: string, detail?: unknown): void {
  element.dispatchEvent(new CustomEvent(type, { detail, bubbles: true, composed: true }));
}

export function readText(element: HTMLElement, attribute: string): string | undefined {
  const text = element.getAttribute(attribute)?.trim();
  return text === '' ? undefined : text;
}

/** Frameworks hand the JSON of an attribute to the property of the same name when there is one. */
export type ListProperty<T> = string | readonly T[] | undefined;

export function parseList<T>(list: string | readonly T[], name: string): readonly T[] {
  if (typeof list !== 'string') return list;
  try {
    const parsed: unknown = JSON.parse(list);
    if (Array.isArray(parsed)) return parsed as readonly T[];
  } catch {
    throw new Error(`"${name}" is not valid JSON`);
  }
  throw new Error(`"${name}" has to be a list`);
}

/** A page can set a property before the element is registered. It then hides the accessor. */
export function adoptEarlyProperty<Name extends string>(
  element: HTMLElement & Partial<Record<Name, unknown>>,
  name: Name,
): void {
  const early = Object.getOwnPropertyDescriptor(element, name);
  if (early === undefined) return;
  Reflect.deleteProperty(element, name);
  Reflect.set(element, name, early.value);
}
