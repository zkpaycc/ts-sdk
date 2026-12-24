import { RECOVER_EXIT_CODES, RecoverCliError } from './exit-codes.js';

/** The error leaves out the value, because it can hold a password or an API key. */
export function parseRpcUrl(option: '--rpc' | '--history-rpc', value: string): string {
  const text = value.trim();
  const url = URL.parse(text);
  const isHttp = url?.protocol === 'http:' || url?.protocol === 'https:';
  if (!isHttp || url.username !== '' || url.password !== '') {
    throw new RecoverCliError(
      RECOVER_EXIT_CODES.USAGE,
      `Option ${option} must be an http:// or https:// URL without a username or password`,
    );
  }
  return text;
}
