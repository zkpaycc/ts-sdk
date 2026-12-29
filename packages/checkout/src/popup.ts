import { DEFAULT_ENDPOINTS } from '@zkpay/registry';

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

export interface OpenZkpayCheckoutOptions {
  readonly checkoutUrl?: string | undefined;
  readonly paymentId?: string | undefined;
  readonly payOrigin?: string | undefined;
  readonly mode?: CheckoutMode | undefined;
  readonly width?: number | undefined;
  readonly height?: number | undefined;
  readonly onReady?: ((event: CheckoutEventMessage) => void) | undefined;
  readonly onSeen?: ((event: CheckoutEventMessage) => void) | undefined;
  readonly onPaid?: ((event: CheckoutEventMessage) => void) | undefined;
  readonly onDone?: ((event: CheckoutEventMessage) => void) | undefined;
  readonly onCancel?: ((event: CheckoutEventMessage) => void) | undefined;
  readonly onClose?: (() => void) | undefined;
}

export interface CheckoutHandle {
  readonly mode: 'popup' | 'redirect';
  readonly paymentId: string;
  readonly checkoutUrl: string;
  readonly close: () => void;
  readonly closed: Promise<void>;
}

const DEFAULT_PAY_ORIGIN = DEFAULT_ENDPOINTS.pay;
const DEFAULT_WIDTH = 480;
const DEFAULT_HEIGHT = 760;
const MOBILE_BREAKPOINT = 640;
const CLOSE_POLL_MS = 300;
const PAYMENT_PATH_RE = /\/p\/(zkpay1[0-9a-z]+)/i;

function resolveCheckoutTarget(options: OpenZkpayCheckoutOptions): {
  readonly paymentId: string;
  readonly url: URL;
} {
  const baseOrigin = options.payOrigin ?? DEFAULT_PAY_ORIGIN;
  if (options.checkoutUrl !== undefined) {
    const url = new URL(options.checkoutUrl, baseOrigin);
    const matched = PAYMENT_PATH_RE.exec(url.pathname) ?? PAYMENT_PATH_RE.exec(url.hash);
    const paymentId = options.paymentId ?? matched?.[1]?.toLowerCase() ?? '';
    return { paymentId, url };
  }
  if (options.paymentId !== undefined && options.paymentId.trim() !== '') {
    const paymentId = options.paymentId.trim().toLowerCase();
    const url = new URL(`/p/${paymentId}`, baseOrigin);
    return { paymentId, url };
  }
  throw new Error('openZkpayCheckout requires checkoutUrl or paymentId');
}

function withPopupFragment(url: URL, openerOrigin: string): string {
  const next = new URL(url.href);
  const existing = next.hash.startsWith('#') ? next.hash.slice(1) : '';
  if (existing.startsWith('/')) {
    const [route = '', query = ''] = existing.split('?');
    const params = new URLSearchParams(query);
    params.set('mode', 'popup');
    params.set('opener', openerOrigin);
    next.hash = `#${route}?${params.toString()}`;
  } else {
    const params = new URLSearchParams(existing);
    params.set('mode', 'popup');
    params.set('opener', openerOrigin);
    next.hash = `#${params.toString()}`;
  }
  return next.href;
}

const KNOWN_MESSAGE_TYPES = new Set<string>([
  'zkpay:checkout:ready',
  'zkpay:checkout:seen',
  'zkpay:checkout:paid',
  'zkpay:checkout:done',
  'zkpay:checkout:cancelled',
]);

function isCheckoutMessage(data: unknown): data is CheckoutEventMessage {
  if (typeof data !== 'object' || data === null) return false;
  const candidate = data as { readonly type?: unknown; readonly paymentId?: unknown };
  return (
    typeof candidate.type === 'string' &&
    typeof candidate.paymentId === 'string' &&
    KNOWN_MESSAGE_TYPES.has(candidate.type)
  );
}

export function openZkpayCheckout(options: OpenZkpayCheckoutOptions): CheckoutHandle {
  const { paymentId, url } = resolveCheckoutTarget(options);
  const requestedMode = options.mode ?? 'redirect';
  const useRedirect = requestedMode === 'redirect' || window.innerWidth < MOBILE_BREAKPOINT;

  if (useRedirect) {
    window.location.assign(url.href);
    return {
      mode: 'redirect',
      paymentId,
      checkoutUrl: url.href,
      close: () => undefined,
      closed: Promise.resolve(),
    };
  }

  const width = options.width ?? DEFAULT_WIDTH;
  const height = options.height ?? DEFAULT_HEIGHT;
  const left = Math.max(0, Math.round(window.screenX + (window.outerWidth - width) / 2));
  const top = Math.max(0, Math.round(window.screenY + (window.outerHeight - height) / 2));
  const popupUrl = withPopupFragment(url, window.location.origin);
  const features = `popup=yes,width=${String(width)},height=${String(height)},left=${String(left)},top=${String(top)}`;
  const popup = window.open(popupUrl, 'zkpay_checkout', features);

  if (popup === null) {
    window.location.assign(url.href);
    return {
      mode: 'redirect',
      paymentId,
      checkoutUrl: url.href,
      close: () => undefined,
      closed: Promise.resolve(),
    };
  }

  const expectedOrigin = url.origin;
  let cleanedUp = false;
  let resolveClosed!: () => void;
  const closed = new Promise<void>((resolve) => {
    resolveClosed = resolve;
  });

  const cleanup = (): void => {
    if (cleanedUp) return;
    cleanedUp = true;
    window.removeEventListener('message', onMessage);
    window.clearInterval(timer);
    options.onClose?.();
    resolveClosed();
  };

  const onMessage = (event: MessageEvent): void => {
    if (event.origin !== expectedOrigin) return;
    if (!isCheckoutMessage(event.data)) return;
    if (paymentId !== '' && event.data.paymentId.toLowerCase() !== paymentId) return;
    switch (event.data.type) {
      case 'zkpay:checkout:ready':
        options.onReady?.(event.data);
        break;
      case 'zkpay:checkout:seen':
        options.onSeen?.(event.data);
        break;
      case 'zkpay:checkout:paid':
        options.onPaid?.(event.data);
        break;
      case 'zkpay:checkout:done':
        options.onDone?.(event.data);
        if (!popup.closed) popup.close();
        cleanup();
        break;
      case 'zkpay:checkout:cancelled':
        options.onCancel?.(event.data);
        if (!popup.closed) popup.close();
        cleanup();
        break;
    }
  };

  const timer = window.setInterval(() => {
    if (popup.closed) cleanup();
  }, CLOSE_POLL_MS);

  window.addEventListener('message', onMessage);

  return {
    mode: 'popup',
    paymentId,
    checkoutUrl: popupUrl,
    close: () => {
      if (!popup.closed) popup.close();
      cleanup();
    },
    closed,
  };
}
