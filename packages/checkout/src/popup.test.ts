// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  openZkpayCheckout,
  type CheckoutHandle,
  type OpenZkpayCheckoutOptions,
} from './popup.js';

const CHECKOUT_URL = 'https://pay.zkpay.cc/p/zkpay1abc';

describe('openZkpayCheckout', () => {
  const assign = vi.fn();
  const popup = { closed: false, close: vi.fn() };
  const open = vi.fn<(url: string, name: string, features: string) => unknown>(() => popup);

  beforeEach(() => {
    vi.useFakeTimers();
    popup.closed = false;
    vi.stubGlobal('open', open);
    vi.stubGlobal('innerWidth', 1280);
    vi.stubGlobal('location', { origin: 'https://shop.example', assign });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  describe('as a redirect', () => {
    it('leaves the page for the checkout by default', () => {
      const handle = openZkpayCheckout({ checkoutUrl: CHECKOUT_URL });

      expect(handle).toMatchObject({ mode: 'redirect', paymentId: 'zkpay1abc' });
      expect(assign).toHaveBeenCalledWith(CHECKOUT_URL);
      expect(open).not.toHaveBeenCalled();
    });

    it('makes the link from a payment id', () => {
      openZkpayCheckout({ paymentId: ' ZKPAY1ABC ', payOrigin: 'https://pay.example' });

      expect(assign).toHaveBeenCalledWith('https://pay.example/p/zkpay1abc');
    });

    it('keeps the path of a checkout that is not at the root', () => {
      openZkpayCheckout({ paymentId: 'zkpay1abc', payOrigin: 'https://shop.example/pay/' });

      expect(assign).toHaveBeenCalledWith('https://shop.example/pay/p/zkpay1abc');
    });

    it('opens a link of the shop when it is told which payment that is', () => {
      const checkoutUrl = 'https://shop.example/checkout/4411';

      expect(openZkpayCheckout({ checkoutUrl, paymentId: 'zkpay1abc' })).toMatchObject({
        paymentId: 'zkpay1abc',
        checkoutUrl,
      });
      expect(assign).toHaveBeenCalledWith(checkoutUrl);
    });

    it.each([undefined, null, ''])('makes the link itself when the one it gets is %j', (link) => {
      openZkpayCheckout({ checkoutUrl: link as string, paymentId: 'zkpay1abc' });

      expect(assign).toHaveBeenCalledWith(CHECKOUT_URL);
    });

    it('takes null for an option that is not set', () => {
      const unset = { mode: null, payOrigin: null } as unknown as OpenZkpayCheckoutOptions;

      expect(openZkpayCheckout({ paymentId: 'zkpay1abc', ...unset }).mode).toBe('redirect');
      expect(assign).toHaveBeenCalledWith(CHECKOUT_URL);
    });

    it('is used instead of a popup in a narrow window', () => {
      vi.stubGlobal('innerWidth', 390);

      expect(openZkpayCheckout({ checkoutUrl: CHECKOUT_URL, mode: 'popup' }).mode).toBe('redirect');
      expect(assign).toHaveBeenCalledWith(CHECKOUT_URL);
    });

    it('is used when the browser blocks the popup', () => {
      open.mockReturnValueOnce(null);

      expect(openZkpayCheckout({ checkoutUrl: CHECKOUT_URL, mode: 'popup' }).mode).toBe('redirect');
      expect(assign).toHaveBeenCalledWith(CHECKOUT_URL);
    });
  });

  it.each<[string, OpenZkpayCheckoutOptions, string]>([
    ['nothing', {}, 'needs the checkoutUrl or the paymentId'],
    ['text that is no payment id', { paymentId: 'abc' }, 'needs the checkoutUrl or the paymentId'],
    ['a link without a payment', { checkoutUrl: 'https://pay.zkpay.cc/' }, 'needs the checkoutUrl'],
    [
      'a link and an id of two payments',
      { checkoutUrl: CHECKOUT_URL, paymentId: 'zkpay1other' },
      'belong to different payments',
    ],
    ['a script', { checkoutUrl: 'javascript:alert(1)//p/zkpay1abc' }, 'https:// or http://'],
    [
      'a script as the origin',
      { paymentId: 'zkpay1abc', payOrigin: 'javascript:alert(1)//' },
      'https:// or http://',
    ],
  ])('opens nothing for %s', (_, options, message) => {
    expect(() => openZkpayCheckout(options)).toThrow(message);
    expect(assign).not.toHaveBeenCalled();
  });

  describe('as a popup', () => {
    const listeners = {
      onReady: vi.fn(),
      onSeen: vi.fn(),
      onPaid: vi.fn(),
      onDone: vi.fn(),
      onCancel: vi.fn(),
      onClose: vi.fn(),
    };
    let handle: CheckoutHandle | undefined;
    const openPopup = (
      checkoutUrl = CHECKOUT_URL,
      size: Pick<OpenZkpayCheckoutOptions, 'width' | 'height'> = {},
    ): CheckoutHandle => {
      handle = openZkpayCheckout({
        ...{ checkoutUrl, paymentId: 'zkpay1abc', mode: 'popup' },
        ...size,
        ...listeners,
      });
      return handle;
    };
    const send = (type: string, changes: Record<string, unknown> = {}): void => {
      const { paymentId = 'zkpay1abc', origin = 'https://pay.zkpay.cc', source = popup } = changes;
      const event = new Event('message');
      Object.assign(event, { data: { type: `zkpay:checkout:${type}`, paymentId }, origin, source });
      window.dispatchEvent(event);
    };

    afterEach(() => {
      handle?.close();
      handle = undefined;
    });

    it.each([
      [CHECKOUT_URL, `${CHECKOUT_URL}#mode=popup&opener=https%3A%2F%2Fshop.example`],
      [
        'https://pay.zkpay.cc/#/p/zkpay1abc?lang=de',
        'https://pay.zkpay.cc/#/p/zkpay1abc?lang=de&mode=popup&opener=https%3A%2F%2Fshop.example',
      ],
    ])('tells the checkout which page opened it: %s', (checkoutUrl, expected) => {
      expect(openPopup(checkoutUrl).checkoutUrl).toBe(expected);
      expect(open.mock.calls[0]?.[0]).toBe(expected);
    });

    it.each([
      ['of 480 x 760', {}, 'width=480,height=760,left=500,top=100'],
      ['as large as the page says', { width: 600, height: 700 }, 'width=600,height=700,left=440,top=130'],
      ['on the screen when it is larger than the page', { width: 2_000, height: 2_000 }, 'width=2000,height=2000,left=0,top=0'],
    ])('opens a window in the middle of the page, %s', (_, size, place) => {
      const page = { screenX: 100, screenY: 50, outerWidth: 1280, outerHeight: 860 };
      for (const [name, value] of Object.entries(page)) vi.stubGlobal(name, value);
      openPopup(CHECKOUT_URL, size);

      expect(open.mock.calls[0]?.[2]).toBe(`popup=yes,${place}`);
    });

    it.each([
      ['ready', listeners.onReady],
      ['seen', listeners.onSeen],
      ['paid', listeners.onPaid],
    ])('passes on that the payment is %s and stays open', (type, listener) => {
      openPopup();
      send(type);

      expect(listener).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ type: `zkpay:checkout:${type}`, paymentId: 'zkpay1abc' }),
      );
      expect(popup.close).not.toHaveBeenCalled();
    });

    it.each([
      ['done', listeners.onDone],
      ['cancelled', listeners.onCancel],
    ])('closes when the customer is %s', async (type, listener) => {
      const { closed } = openPopup();
      send(type);
      await closed;

      expect(listener).toHaveBeenCalledOnce();
      expect(popup.close).toHaveBeenCalledOnce();
      expect(listeners.onClose).toHaveBeenCalledOnce();
    });

    it.each([
      ['another site', { origin: 'https://evil.example' }],
      ['another window', { source: { closed: false } }],
      ['another payment', { paymentId: 'zkpay1other' }],
    ])('does not listen to %s', (_, changes) => {
      openPopup();
      send('paid', changes);

      expect(listeners.onPaid).not.toHaveBeenCalled();
    });

    it('listens to the checkout that a link of the shop leads to', () => {
      openPopup('https://shop.example/checkout/4411');
      send('paid');

      expect(listeners.onPaid).toHaveBeenCalledOnce();
    });

    it('reports once when the customer opens the checkout again in the same window', async () => {
      const first = openPopup();
      openPopup();
      await first.closed;
      send('paid');

      expect(listeners.onPaid).toHaveBeenCalledOnce();
    });

    it('listens to the second checkout also when the page fails on the end of the first', () => {
      openPopup();
      listeners.onClose.mockImplementationOnce(() => {
        throw new Error('A bug of the page');
      });

      expect(() => openPopup()).toThrow('A bug of the page');
      send('paid');
      expect(listeners.onPaid).toHaveBeenCalledOnce();
      send('done');
    });

    it('cannot close the second checkout with the handle of the first', () => {
      const first = openPopup();
      openPopup();
      first.close();

      expect(popup.close).not.toHaveBeenCalled();
    });

    it('notices that the customer closed the window, and then stops listening', async () => {
      const { closed } = openPopup();
      popup.closed = true;
      await vi.advanceTimersByTimeAsync(300);
      await closed;
      send('paid');
      await vi.advanceTimersByTimeAsync(3_000);

      expect(listeners.onClose).toHaveBeenCalledOnce();
      expect(listeners.onPaid).not.toHaveBeenCalled();
      expect(vi.getTimerCount()).toBe(0);
    });

    it('ends once when the customer closed the window and the page closes it too', async () => {
      const { close, closed } = openPopup();
      popup.closed = true;
      await vi.advanceTimersByTimeAsync(300);
      await closed;
      close();

      expect(listeners.onClose).toHaveBeenCalledOnce();
    });

    it('can be closed by the page', async () => {
      const { close, closed } = openPopup();
      close();
      await closed;

      expect(popup.close).toHaveBeenCalledOnce();
      expect(listeners.onClose).toHaveBeenCalledOnce();
    });
  });
});
