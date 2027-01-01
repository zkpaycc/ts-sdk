import { toPageUrl, toPaymentPage } from './checkout-page.js';

export type CheckoutMode = 'redirect' | 'popup';

export interface CheckoutEventMessage {
  readonly type:
    | 'zkpay:checkout:ready'
    | 'zkpay:checkout:status'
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

/** One of them is enough. A link of the shop that doesn't name the payment needs both. */
export interface CheckoutLink {
  readonly checkoutUrl?: string | undefined;
  readonly paymentId?: string | undefined;
}

export interface OpenZkpayCheckoutOptions extends CheckoutLink {
  readonly payOrigin?: string | undefined;
  readonly mode?: CheckoutMode | undefined;
  readonly width?: number | undefined;
  readonly height?: number | undefined;
  readonly onReady?: Listener;
  readonly onUpdate?: Listener;
  readonly onSeen?: Listener;
  readonly onPaid?: Listener;
  readonly onDone?: Listener;
  readonly onCancel?: Listener;
  readonly onClose?: ((lastMessage: CheckoutEventMessage | undefined) => void) | undefined;
}

export interface OpenZkpayCheckoutEarlyOptions extends Omit<OpenZkpayCheckoutOptions, 'checkoutUrl'> {
  readonly checkoutUrl: PromiseLike<string | CheckoutLink>;
}

type PopupOptions = Omit<OpenZkpayCheckoutOptions, keyof CheckoutLink>;

export interface CheckoutHandle {
  readonly mode: CheckoutMode;
  readonly paymentId: string;
  readonly checkoutUrl: string;
  readonly close: () => void;
  readonly closed: Promise<CheckoutEventMessage | undefined>;
}

interface CheckoutTarget {
  readonly paymentId: string;
  readonly url: URL;
  /** A link of the shop can lead to the checkout, so the popup reports from either. */
  readonly origins: readonly string[];
}

const DEFAULT_WIDTH = 800;
const DEFAULT_HEIGHT = 760;
const MOBILE_BREAKPOINT = 640;
const CLOSE_POLL_MS = 300;
const OPENING_PAGE = 'opening';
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

async function awaitTarget({ checkoutUrl, paymentId, payOrigin }: OpenZkpayCheckoutEarlyOptions): Promise<CheckoutTarget> {
  const answer = await checkoutUrl;
  const link = typeof answer === 'string' ? { checkoutUrl: answer } : answer;
  return resolveTarget({ checkoutUrl: link.checkoutUrl, paymentId: link.paymentId ?? paymentId, payOrigin });
}

/** The settings go behind the `#`, so that no server sees them. A route there keeps its place. */
function toPopupUrl({ href, hash }: URL): string {
  const fragment = hash.slice(1);
  const [route = '', query = ''] = fragment.startsWith('/') ? fragment.split('?') : ['', fragment];
  const settings = new URLSearchParams(query);
  settings.set('mode', 'popup');
  settings.set('opener', window.location.origin);
  const url = new URL(href);
  url.hash = route === '' ? settings.toString() : `${route}?${settings.toString()}`;
  return url.href;
}

function openWindow(url: string, { width, height }: PopupOptions): Window | null {
  const wide = width ?? DEFAULT_WIDTH;
  const high = height ?? DEFAULT_HEIGHT;
  const left = Math.max(0, Math.round(window.screenX + (window.outerWidth - wide) / 2));
  const top = Math.max(0, Math.round(window.screenY + (window.outerHeight - high) / 2));
  const size = `width=${String(wide)},height=${String(high)}`;
  const features = `popup=yes,${size},left=${String(left)},top=${String(top)}`;
  return window.open(url, 'zkpay_checkout', features);
}

function canOpenPopup(mode: CheckoutMode | undefined): boolean {
  return mode === 'popup' && window.innerWidth >= MOBILE_BREAKPOINT;
}

function redirectTo({ paymentId, url: { href } }: CheckoutTarget): CheckoutHandle {
  window.location.assign(href);
  return {
    mode: 'redirect',
    paymentId,
    checkoutUrl: href,
    close: () => undefined,
    closed: Promise.resolve(undefined),
  };
}

function isMessageAbout(paymentId: string, data: unknown): data is CheckoutEventMessage {
  if (typeof data !== 'object' || data === null) return false;
  const { type, paymentId: id } = data as Partial<Record<keyof CheckoutEventMessage, unknown>>;
  return typeof type === 'string' && typeof id === 'string' && id.toLowerCase() === paymentId;
}

function isEarly(
  options: OpenZkpayCheckoutOptions | OpenZkpayCheckoutEarlyOptions,
): options is OpenZkpayCheckoutEarlyOptions {
  const link = options.checkoutUrl as Partial<PromiseLike<unknown>> | null | undefined;
  return typeof link?.then === 'function';
}

interface FollowedPopup {
  readonly finish: () => void;
  readonly close: () => void;
  readonly isCutOff: () => boolean;
  readonly goTo: (url: string) => void;
  readonly expect: (payment: CheckoutTarget) => CheckoutHandle;
}

/** Every checkout opens in the same window, so a new one takes the place of the last. */
let finishLast: (() => void) | undefined;

function takePlaceOfLast({ finish }: FollowedPopup): void {
  const finishPrevious = finishLast;
  finishLast = finish;
  finishPrevious?.();
}

function followPopup(
  popup: Window,
  { onReady, onUpdate, onSeen, onPaid, onDone, onCancel, onClose }: PopupOptions,
): FollowedPopup {
  const following = new AbortController();
  let target: CheckoutTarget | undefined;
  let isConnected = false;
  let lastMessage: CheckoutEventMessage | undefined;
  const closed = new Promise<CheckoutEventMessage | undefined>((resolve) => {
    following.signal.addEventListener('abort', () => {
      resolve(lastMessage);
    });
  });

  function finish(): void {
    if (following.signal.aborted) return;
    following.abort();
    clearInterval(timer);
    try {
      onClose?.(lastMessage);
    } catch (error) {
      reportError(error);
    }
  }

  function close(): void {
    if (following.signal.aborted) return;
    popup.close();
    finish();
  }

  const timer = setInterval(() => {
    if (popup.closed && isConnected) finish();
  }, CLOSE_POLL_MS);

  window.addEventListener(
    'message',
    ({ data, origin, source }: MessageEvent<unknown>) => {
      if (source !== popup) return;
      isConnected = true;
      if (target?.origins.includes(origin) !== true || !isMessageAbout(target.paymentId, data)) return;
      const isReload = data.type === 'zkpay:checkout:ready' && lastMessage !== undefined;
      if (!isReload) lastMessage = data;
      switch (data.type) {
        case 'zkpay:checkout:ready':
          onReady?.(data);
          break;
        case 'zkpay:checkout:status':
          onUpdate?.(data);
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

  return {
    finish,
    close,
    isCutOff: () => popup.closed && !isConnected && !following.signal.aborted,
    goTo: (url) => {
      if (!following.signal.aborted) popup.location.replace(url);
    },
    expect: (payment) => {
      target = payment;
      isConnected = true;
      const { paymentId, url } = payment;
      return { mode: 'popup', paymentId, checkoutUrl: toPopupUrl(url), close, closed };
    },
  };
}

function openNow(options: OpenZkpayCheckoutOptions): CheckoutHandle {
  const target = resolveTarget(options);
  if (!canOpenPopup(options.mode)) return redirectTo(target);
  const popup = openWindow(toPopupUrl(target.url), options);
  if (popup === null) return redirectTo(target);

  const followed = followPopup(popup, options);
  const handle = followed.expect(target);
  takePlaceOfLast(followed);
  return handle;
}

/**
 * The window opens at a page of the checkout, never blank: when the shop sends
 * `Cross-Origin-Opener-Policy: same-origin-allow-popups`, Safari cuts a blank one off from the shop
 * as soon as it goes on to the checkout. With `same-origin`, every browser cuts it off at once. It
 * then looks closed without ever having sent a message, and nothing can lead it to the checkout.
 */
async function openEarly(options: OpenZkpayCheckoutEarlyOptions): Promise<CheckoutHandle> {
  const popup = canOpenPopup(options.mode)
    ? openWindow(toPopupUrl(toPaymentPage(OPENING_PAGE, options.payOrigin)), options)
    : null;
  if (popup === null) return redirectTo(await awaitTarget(options));

  const followed = followPopup(popup, options);
  takePlaceOfLast(followed);
  try {
    const target = await awaitTarget(options);
    if (followed.isCutOff()) {
      followed.finish();
      return redirectTo(target);
    }
    const handle = followed.expect(target);
    followed.goTo(handle.checkoutUrl);
    return handle;
  } catch (error) {
    followed.close();
    throw error;
  }
}

/** Given the promise of a link, this opens the popup at once, while the browser still allows it. */
export function openZkpayCheckout(options: OpenZkpayCheckoutOptions): CheckoutHandle;
export function openZkpayCheckout(options: OpenZkpayCheckoutEarlyOptions): Promise<CheckoutHandle>;
export function openZkpayCheckout(
  options: OpenZkpayCheckoutOptions | OpenZkpayCheckoutEarlyOptions,
): CheckoutHandle | Promise<CheckoutHandle> {
  return isEarly(options) ? openEarly(options) : openNow(options);
}
