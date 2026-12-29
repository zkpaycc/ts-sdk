import { SdkConfigError } from './errors.js';

export type OptionNames<T> = Readonly<Record<keyof T, true>>;

export function assertKnownOptions<T extends object>(
  owner: string,
  options: T,
  names: OptionNames<T>,
): void {
  for (const key of Object.keys(options)) {
    if (!Object.hasOwn(names, key)) {
      throw new SdkConfigError(
        `${owner} has no option "${key}". Use one of: ${Object.keys(names).join(', ')}`,
      );
    }
  }
}

/** Refuses `undefined` too, because an environment variable that is not set is a mistake. */
export function assertOptions<T extends object>(
  owner: string,
  options: T,
  names: OptionNames<T>,
): void {
  assertKnownOptions(owner, options, names);
  for (const [key, value] of Object.entries(options) as [string, unknown][]) {
    if (value === undefined) {
      throw new SdkConfigError(`${key} is undefined. Give ${owner} a value or leave ${key} out`);
    }
  }
}
