import { describe, expect, it } from 'vitest';
import { validateReturnUrl } from './urls.js';

describe('validateReturnUrl', () => {
  it('accepts public https URLs and rejects http by default', () => {
    expect(validateReturnUrl('https://merchant.example/done?order=1')).toBe(true);
    expect(validateReturnUrl('http://merchant.example/done')).toBe(false);
    expect(validateReturnUrl('javascript:alert(1)')).toBe(false);
    expect(validateReturnUrl('not a url')).toBe(false);
  });

  it('rejects credentials, IP literals, hex/decimal/octal IPs, and localhost', () => {
    expect(validateReturnUrl('https://user:pass@merchant.example/done')).toBe(false);
    expect(validateReturnUrl('https://@merchant.example/done')).toBe(false);
    expect(validateReturnUrl('https://127.0.0.1/done')).toBe(false);
    expect(validateReturnUrl('https://8.8.8.8/done')).toBe(false);
    expect(validateReturnUrl('https://[::1]/done')).toBe(false);
    expect(validateReturnUrl('https://0x7f000001/done')).toBe(false);
    expect(validateReturnUrl('https://2130706433/done')).toBe(false);
    expect(validateReturnUrl('https://localhost/done')).toBe(false);
    expect(validateReturnUrl('https://app.localhost/done')).toBe(false);
  });

  it('allows plain loopback http only when allowLocalhost is true', () => {
    expect(validateReturnUrl('http://localhost:3000/done', { allowLocalhost: true })).toBe(true);
    expect(validateReturnUrl('http://127.0.0.1:3000/done', { allowLocalhost: true })).toBe(true);
    expect(validateReturnUrl('http://sub.localhost:3000/done', { allowLocalhost: true })).toBe(true);
    expect(validateReturnUrl('http://0x7f000001:3000/done', { allowLocalhost: true })).toBe(false);
    expect(validateReturnUrl('http://user@localhost:3000/done', { allowLocalhost: true })).toBe(false);
    expect(validateReturnUrl('http://merchant.example/done', { allowLocalhost: true })).toBe(false);
  });
});
