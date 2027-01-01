import { toPageUrl, toPaymentPage } from './checkout-page.js';

export type CheckoutMode = 'redirect' | 'popup';

export interface CheckoutEventMessage {
  readonly type:
    | 'zkpay:checkout:ready'
    | 'zkpay:checkout:seen'
    | 'zkpay:checkout:paid'
    | 'zkpay:checkout:done'
    | 'zkpay:checkout:cancelled';
  readonly paymentId: string;
  readonly status?: string;
  readonly amountStatus?: string;
  readonly sequence?: number;
}

type Listener = ((event: CheckoutEventMessage) => void) | undefined;

export interface OpenZkpayCheckoutOptions {
  readonly checkoutUrl?: string | undefined;
  readonly paymentId?: string | undefined;
  readonly payOrigin?: string | undefined;
  readonly mode?: CheckoutMode | undefined;
  readonly width?: number | undefined;
  readonly height?: number | undefined;
  readonly onReady?: Listener;
  readonly onSeen?: Listener;
  readonly onPaid?: Listener;
  readonly onDone?: Listener;
  readonly onCancel?: Listener;
  readonly onClose?: (() => void) | undefined;
}

export interface CheckoutHandle {
  readonly mode: CheckoutMode;
  readonly paymentId: string;
  readonly checkoutUrl: string;
  readonly close: () => void;
  readonly closed: Promise<void>;
}

interface CheckoutTarget {
  readonly paymentId: string;
  readonly url: URL;
  /** A link of the shop can lead to the checkout, so the popup reports from either. */
  readonly origins: readonly string[];
}

const DEFAULT_WIDTH = 480;
const DEFAULT_HEIGHT = 760;
const MOBILE_BREAKPOINT = 640;
const CLOSE_POLL_MS = 300;
const PAYMENT_PATH = /\/p\/(zkpay1[0-9a-z]+)/i;

function readPaymentId({ pathname, hash }: URL): string | undefined {
  const match = PAYMENT_PATH.exec(pathname) ?? PAYMENT_PATH.exec(hash);
  return match?.[1]?.toLowerCase();
}

function resolveTarget(options: OpenZkpayCheckoutOptions): CheckoutTarget {
  const givenId = (options.paymentId ?? '').trim().toLowerCase();
  const link = (options.checkoutUrl ?? '').trim();
  const page = toPaymentPage(givenId, options.payOrigin);
  const url = link === '' ? page : toPageUrl(link, page.origin);
  const linkedId = readPaymentId(url);
  const paymentId = linkedId ?? readPaymentId(page);
  if (paymentId === undefined) {
    throw new Error('openZkpayCheckout needs the checkoutUrl or the paymentId of a payment');
  }
  if (linkedId !== undefined && givenId !== '' && linkedId !== givenId) {
    throw new Error('The checkoutUrl and the paymentId belong to different payments');
  }
  return { paymentId, url, origins: [url.origin, page.origin] };
}

/** The settings go behind the `#`, so that no server sees them. A route there keeps its place. */
function toPopupUrl({ href, hash }: URL, opener: string): string {
  const fragment = hash.slice(1);
  const [route = '', query = ''] = fragment.startsWith('/') ? fragment.split('?') : ['', fragment];
  const settings = new URLSearchParams(query);
  settings.set('mode', 'popup');
  settings.set('opener', opener);
  const url = new URL(href);
  url.hash = route === '' ? settings.toString() : `${route}?${settings.toString()}`;
  return url.href;
}

function openWindow(url: string, width: number, height: number): Window | null {
  const left = Math.max(0, Math.round(window.screenX + (window.outerWidth - width) / 2));
  const top = Math.max(0, Math.round(window.screenY + (window.outerHeight - height) / 2));
  const size = `width=${String(width)},height=${String(height)}`;
  const features = `popup=yes,${size},left=${String(left)},top=${String(top)}`;
  return window.open(url, 'zkpay_checkout', features);
}

function redirectTo({ paymentId, url: { href } }: CheckoutTarget): CheckoutHandle {
  window.location.assign(href);
  return {
    mode: 'redirect',
    paymentId,
    checkoutUrl: href,
    close: () => undefined,
    closed: Promise.resolve(),
  };
}

function isMessageAbout(paymentId: string, data: unknown): data is CheckoutEventMessage {
  if (typeof data !== 'object' || data === null) return false;
  const { type, paymentId: id } = data as Partial<Record<keyof CheckoutEventMessage, unknown>>;
  return typeof type === 'string' && typeof id === 'string' && id.toLowerCase() === paymentId;
}

/** Every checkout opens in the same window, so a new one takes the place of the last. */
let finishLast: (() => void) | undefined;

function followPopup(
  popup: Window,
  { paymentId, origins }: CheckoutTarget,
  { onReady, onSeen, onPaid, onDone, onCancel, onClose }: OpenZkpayCheckoutOptions,
): Pick<CheckoutHandle, 'close' | 'closed'> {
  const following = new AbortController();
  const closed = new Promise<void>((resolve) => {
    following.signal.addEventListener('abort', () => {
      resolve();
    });
  });

  function finish(): void {
    if (following.signal.aborted) return;
    following.abort();
    clearInterval(timer);
    onClose?.();
  }

  function close(): void {
    if (following.signal.aborted) return;
    popup.close();
    finish();
  }

  const timer = setInterval(() => {
    if (popup.closed) finish();
  }, CLOSE_POLL_MS);

  window.addEventListener(
    'message',
    ({ data, origin, source }: MessageEvent<unknown>) => {
      if (source !== popup || !origins.includes(origin)) return;
      if (!isMessageAbout(paymentId, data)) return;
      switch (data.type) {
        case 'zkpay:checkout:ready':
          onReady?.(data);
          break;
        case 'zkpay:checkout:seen':
          onSeen?.(data);
          break;
        case 'zkpay:checkout:paid':
          onPaid?.(data);
          break;
        case 'zkpay:checkout:done':
          onDone?.(data);
          close();
          break;
        case 'zkpay:checkout:cancelled':
          onCancel?.(data);
          close();
          break;
      }
    },
    { signal: following.signal },
  );
  const finishPrevious = finishLast;
  finishLast = finish;
  finishPrevious?.();
  return { close, closed };
}

export function openZkpayCheckout(options: OpenZkpayCheckoutOptions): CheckoutHandle {
  const target = resolveTarget(options);
  const isPopup = options.mode === 'popup' && window.innerWidth >= MOBILE_BREAKPOINT;
  if (!isPopup) return redirectTo(target);

  const checkoutUrl = toPopupUrl(target.url, window.location.origin);
  const { width, height } = options;
  const popup = openWindow(checkoutUrl, width ?? DEFAULT_WIDTH, height ?? DEFAULT_HEIGHT);
  if (popup === null) return redirectTo(target);
  return {
    mode: 'popup',
    paymentId: target.paymentId,
    checkoutUrl,
    ...followPopup(popup, target, options),
  };
}
