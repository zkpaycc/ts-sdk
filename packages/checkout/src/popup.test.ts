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
  const popup = { closed: false, close: vi.fn(), location: { replace: vi.fn() } };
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
      onUpdate: vi.fn(),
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
      const { paymentId = 'zkpay1abc', origin = 'https://pay.zkpay.cc', source = popup, ...payment } = changes;
      const event = new Event('message');
      const data = { type: `zkpay:checkout:${type}`, paymentId, ...payment };
      Object.assign(event, { data, origin, source });
      window.dispatchEvent(event);
    };
    const closeByHand = async (): Promise<void> => {
      popup.closed = true;
      await vi.advanceTimersByTimeAsync(300);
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
      ['of 800 x 760', {}, 'width=800,height=760,left=340,top=100'],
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
      ['status', listeners.onUpdate],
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

    it.each<[string, readonly [string, string | undefined][], string, string | undefined]>([
      ['before the checkout knew the payment', [['ready', undefined]], 'ready', undefined],
      ['without paying', [['ready', undefined], ['status', 'waiting']], 'status', 'waiting'],
      ['after a part was paid', [['status', 'waiting'], ['status', 'partial']], 'status', 'partial'],
      ['by going back', [['status', 'waiting'], ['cancelled', 'waiting']], 'cancelled', 'waiting'],
    ])('says what the checkout last said when it ends %s', async (_, messages, type, status) => {
      const { closed } = openPopup();
      for (const [message, change] of messages) send(message, { status: change });
      await closeByHand();

      const last = expect.objectContaining({ type: `zkpay:checkout:${type}`, status }) as unknown;
      expect(await closed).toEqual(last);
      expect(listeners.onClose).toHaveBeenCalledExactlyOnceWith(last);
    });

    it('notices that the customer closed the window, and then stops listening', async () => {
      const { closed } = openPopup();
      await closeByHand();
      await closed;
      send('paid');
      await vi.advanceTimersByTimeAsync(3_000);

      expect(listeners.onClose).toHaveBeenCalledOnce();
      expect(listeners.onPaid).not.toHaveBeenCalled();
      expect(vi.getTimerCount()).toBe(0);
    });

    it('ends once when the customer closed the window and the page closes it too', async () => {
      const { close, closed } = openPopup();
      await closeByHand();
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

    describe('that opens before the shop has its link', () => {
      const OPENING = 'https://pay.zkpay.cc/p/opening';
      const POPUP_URL = `${CHECKOUT_URL}#mode=popup&opener=https%3A%2F%2Fshop.example`;
      let order: PromiseWithResolvers<string>;
      const openEarly = (options: Partial<OpenZkpayCheckoutOptions> = {}): Promise<CheckoutHandle> =>
        openZkpayCheckout({ mode: 'popup', ...options, ...listeners, checkoutUrl: order.promise });

      beforeEach(() => {
        order = Promise.withResolvers();
      });

      it('opens the window at the click, and goes on once the link is there', async () => {
        const opening = openEarly();
        expect(open.mock.calls[0]?.[0]).toBe(OPENING);
        expect(popup.location.replace).not.toHaveBeenCalled();

        order.resolve(CHECKOUT_URL);
        handle = await opening;

        expect(handle).toMatchObject({ mode: 'popup', paymentId: 'zkpay1abc', checkoutUrl: POPUP_URL });
        expect(popup.location.replace).toHaveBeenCalledExactlyOnceWith(POPUP_URL);
        send('paid');
        expect(listeners.onPaid).toHaveBeenCalledOnce();
      });

      it('opens the window at the checkout that the shop uses', async () => {
        const opening = openEarly({ payOrigin: 'https://pay.example' });
        order.resolve('https://pay.example/p/zkpay1abc');
        handle = await opening;

        expect(open.mock.calls[0]?.[0]).toBe('https://pay.example/p/opening');
      });

      it.each<[string, () => void, string]>([
        ['the shop has no link', () => { order.reject(new Error('Out of stock')); }, 'Out of stock'],
        ['the link leads to no payment', () => { order.resolve('https://pay.zkpay.cc/'); }, 'needs the checkoutUrl'],
      ])('closes the window and fails when %s', async (_, settle, message) => {
        const opening = openEarly();
        settle();

        await expect(opening).rejects.toThrow(message);
        expect(popup.close).toHaveBeenCalledOnce();
        expect(listeners.onClose).toHaveBeenCalledExactlyOnceWith(undefined);
        expect(assign).not.toHaveBeenCalled();
      });

      it('takes the customer nowhere when they closed the window in the meantime', async () => {
        const opening = openEarly();
        await closeByHand();
        expect(listeners.onClose).toHaveBeenCalledOnce();

        order.resolve(CHECKOUT_URL);
        const { closed } = await opening;
        await closed;

        expect(popup.location.replace).not.toHaveBeenCalled();
        expect(assign).not.toHaveBeenCalled();
      });

      it('leaves the window to a second checkout that opened in the meantime', async () => {
        const opening = openEarly();
        openPopup();
        order.resolve(CHECKOUT_URL);
        await opening;

        expect(popup.location.replace).not.toHaveBeenCalled();
        send('paid');
        expect(listeners.onPaid).toHaveBeenCalledOnce();
      });

      it.each<[string, () => void, Partial<OpenZkpayCheckoutOptions>]>([
        ['by default', () => undefined, { mode: undefined }],
        ['in a narrow window', () => { vi.stubGlobal('innerWidth', 390); }, {}],
        ['when the browser blocks the popup', () => { open.mockReturnValueOnce(null); }, {}],
      ])('waits for the link and then redirects %s', async (_, prepare, options) => {
        prepare();
        const opening = openEarly(options);
        expect(assign).not.toHaveBeenCalled();
        order.resolve(CHECKOUT_URL);

        expect(await opening).toMatchObject({ mode: 'redirect', paymentId: 'zkpay1abc' });
        expect(assign).toHaveBeenCalledExactlyOnceWith(CHECKOUT_URL);
      });
    });
  });
});
