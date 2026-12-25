import { describe, expect, it } from 'vitest';
import { SdkConfigError } from './errors.js';
import { parseBaseUrl } from './urls.js';

describe('parseBaseUrl', () => {
  it.each([
    ['https://api.zkpay.example', 'https://api.zkpay.example'],
    ['https://api.zkpay.example/', 'https://api.zkpay.example'],
    ['http://localhost:3000/zkpay//', 'http://localhost:3000/zkpay'],
  ])('reads %s as %s', (value, url) => {
    expect(parseBaseUrl('baseUrl', value)).toBe(url);
  });

  it.each([
    '',
    'api.zkpay.example',
    '/v2',
    'ftp://api.zkpay.example',
    'https://user:pass@api.zkpay.example',
    'https://api.zkpay.example?key=1',
    'https://api.zkpay.example#top',
  ])('refuses "%s" without repeating it', (value) => {
    expect(() => parseBaseUrl('baseUrl', value)).toThrow(
      new SdkConfigError('baseUrl must be a URL such as https://zkpay.example'),
    );
  });
});
