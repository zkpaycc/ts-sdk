import { DEFAULT_ENDPOINTS } from '@zkpay/registry';

export function toPageUrl(link: string, base?: string): URL {
  const url = new URL(link, base);
  if (url.protocol === 'https:' || url.protocol === 'http:') return url;
  throw new Error('The link of a checkout has to start with https:// or http://');
}

export function toPaymentPage(paymentId: string, payOrigin?: string): URL {
  return toPageUrl(`${(payOrigin ?? DEFAULT_ENDPOINTS.pay).replace(/\/+$/, '')}/p/${paymentId}`);
}
