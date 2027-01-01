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

export function oncePerBatch(update: () => void): () => void {
  let isWaiting = false;
  return () => {
    if (isWaiting) return;
    isWaiting = true;
    queueMicrotask(() => {
      isWaiting = false;
      update();
    });
  };
}

/** Frameworks hand the JSON of an attribute to the property of the same name when there is one. */
export type ListProperty<T> = string | readonly T[] | null | undefined;

function parseJson(name: string, text: string): unknown {
  try {
    return text.trim() === '' ? [] : JSON.parse(text);
  } catch {
    throw new Error(`"${name}" is not valid JSON`);
  }
}

export function isText(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '';
}

export function readList<T extends object>(
  name: string,
  list: ListProperty<T>,
  required: readonly (keyof T & string)[],
): readonly T[] {
  const entries: unknown = typeof list === 'string' ? parseJson(name, list) : (list ?? []);
  if (!Array.isArray(entries)) throw new Error(`"${name}" has to be a list`);
  for (const key of required) {
    if (!entries.every((entry: Partial<T> | null) => isText(entry?.[key]))) {
      throw new Error(`Every entry of "${name}" needs "${key}"`);
    }
  }
  return entries as readonly T[];
}

/** A page can set a property before the element is registered. It then hides the accessor. */
export function adoptEarlyProperty(element: HTMLElement, name: string): void {
  const early = Object.getOwnPropertyDescriptor(element, name);
  if (early === undefined) return;
  Reflect.deleteProperty(element, name);
  Reflect.set(element, name, early.value);
}
