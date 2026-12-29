import { SdkConfigError } from './errors.js';

export function parseBaseUrl(option: string, value: string): string {
  const url = URL.parse(value);
  const isHttp = url?.protocol === 'http:' || url?.protocol === 'https:';
  if (!isHttp || url.username !== '' || url.password !== '' || url.search !== '' || url.hash !== '') {
    throw new SdkConfigError(`${option} must be a URL such as https://zkpay.example`);
  }
  return url.href.replace(/\/+$/, '');
}
