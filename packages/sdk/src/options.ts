import { SdkConfigError } from './errors.js';

/** The names of every option of `T`. The compiler refuses a list that misses one. */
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

/**
 * Refuses a misspelled option, and one that is there but `undefined`. An environment variable that
 * is not set must not silently mean the same as an option that was left out.
 */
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
