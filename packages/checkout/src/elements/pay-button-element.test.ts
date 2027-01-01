// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ZkpayPayButtonElement, registerZkpayElements } from '../elements.js';

const CHECKOUT_URL = 'https://pay.zkpay.cc/p/zkpay1abc';
const OPTION = { label: 'Base', network: 'Base', asset: 'USDC' };

registerZkpayElements();

describe('<zkpay-pay-button>', () => {
  let element: ZkpayPayButtonElement;
  const assign = vi.fn();
  const onError = vi.fn();

  const flush = () => new Promise((resolve) => setTimeout(resolve));
  const show = async (attributes: Readonly<Record<string, string>> = {}): Promise<void> => {
    element = new ZkpayPayButtonElement();
    for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
    element.addEventListener('zkpay-error', (event) => {
      onError((event as CustomEvent<{ error: Error }>).detail.error.message);
    });
    document.body.append(element);
    await flush();
  };
  const findButton = (selector: string): HTMLButtonElement => {
    const button = element.shadowRoot?.querySelector<HTMLButtonElement>(selector);
    if (button == null) throw new Error(`No button matches ${selector}`);
    return button;
  };
  const isChoosing = (): boolean | undefined => element.shadowRoot?.querySelector('dialog')?.open;
  const click = async (selector: string): Promise<void> => {
    findButton(selector).click();
    await flush();
  };

  beforeEach(() => {
    vi.stubGlobal('location', { origin: 'https://shop.example', assign });
  });

  afterEach(() => {
    document.body.replaceChildren();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it.each([
    [{}, 'Pay with zkpay'],
    [{ 'display-amount': '25.00', asset: 'USDC' }, 'Pay 25.00 USDC'],
    [{ 'display-amount': '25.00' }, 'Pay with zkpay'],
    [{ label: '<b>Buy</b>' }, '<b>Buy</b>'],
  ])('is labelled for %j', async (attributes, label) => {
    await show(attributes);

    expect(findButton('[data-pay]').textContent).toBe(label);
  });

  it('opens the checkout of its payment', async () => {
    await show({ 'checkout-url': CHECKOUT_URL });
    await click('[data-pay]');

    expect(assign).toHaveBeenCalledWith(CHECKOUT_URL);
  });

  it('makes the link from a payment id', async () => {
    await show({ 'payment-id': 'zkpay1abc', 'pay-origin': 'https://pay.example' });
    await click('[data-pay]');

    expect(assign).toHaveBeenCalledWith('https://pay.example/p/zkpay1abc');
  });

  it('opens a popup and passes its news on', async () => {
    const popup = { closed: false, close: vi.fn() };
    vi.stubGlobal('open', vi.fn(() => popup));
    vi.stubGlobal('innerWidth', 1280);
    await show({ mode: 'popup', 'checkout-url': CHECKOUT_URL });
    const news = ['zkpay-seen', 'zkpay-paid', 'zkpay-done', 'zkpay-cancel', 'zkpay-close'];
    const heard: string[] = [];
    for (const type of news) element.addEventListener(type, () => heard.push(type));
    const onClose = vi.fn<(event: Event) => void>();
    element.addEventListener('zkpay-close', onClose);
    const tell = (type: string): void => {
      const data = { type: `zkpay:checkout:${type}`, paymentId: 'zkpay1abc' };
      const message = Object.assign(new Event('message'), {
        data,
        origin: 'https://pay.zkpay.cc',
        source: popup,
      });
      window.dispatchEvent(message);
    };

    await click('[data-pay]');
    for (const type of ['seen', 'paid', 'done']) tell(type);
    await click('[data-pay]');
    tell('cancelled');

    expect(assign).not.toHaveBeenCalled();
    expect(heard).toEqual([
      'zkpay-seen',
      'zkpay-paid',
      'zkpay-done',
      'zkpay-close',
      'zkpay-cancel',
      'zkpay-close',
    ]);
    const lastMessages = onClose.mock.calls.map(([event]) => (event as CustomEvent<{ type: string }>).detail.type);
    expect(lastMessages).toEqual(['zkpay:checkout:done', 'zkpay:checkout:cancelled']);
  });

  it('reports that it has no payment', async () => {
    await show();
    await click('[data-pay]');

    expect(assign).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledWith(
      'openZkpayCheckout needs the checkoutUrl or the paymentId of a payment',
    );
  });

  it('can be heard around it, also from inside a component of the page', async () => {
    await show();
    const component = document.createElement('div');
    component.attachShadow({ mode: 'open' }).append(element);
    document.body.append(component);
    const onPage = vi.fn();
    document.body.addEventListener('zkpay-error', onPage, { once: true });
    await click('[data-pay]');

    expect(onPage).toHaveBeenCalledOnce();
  });

  it('does nothing while it is disabled', async () => {
    await show({ disabled: '', 'checkout-url': CHECKOUT_URL });

    expect(findButton('[data-pay]').disabled).toBe(true);
  });

  it('leaves its attributes to a framework that sets a property when there is one', async () => {
    await show();

    for (const name of ['label', 'display-amount', 'asset']) expect(name in element).toBe(false);
  });

  describe('with options', () => {
    it('lets the customer choose one first', async () => {
      await show({ options: JSON.stringify([{ ...OPTION, checkoutUrl: CHECKOUT_URL }]) });
      await click('[data-pay]');
      expect(isChoosing()).toBe(true);
      expect(assign).not.toHaveBeenCalled();

      await click('[data-option="0"]');
      expect(isChoosing()).toBe(false);
      expect(assign).toHaveBeenCalledWith(CHECKOUT_URL);
    });

    it('creates the payment only once it is chosen, and is busy until then', async () => {
      const { promise, resolve } = Promise.withResolvers<{ checkoutUrl: string }>();
      const createPayment = vi.fn(() => promise);
      await show();
      element.options = [{ ...OPTION, createPayment }];
      await flush();
      await click('[data-pay]');
      expect(createPayment).not.toHaveBeenCalled();

      await click('[data-option="0"]');
      expect(findButton('[data-pay]').disabled).toBe(true);
      expect(findButton('[data-pay]').textContent).toBe('Opening checkout...');

      resolve({ checkoutUrl: CHECKOUT_URL });
      await vi.waitFor(() => {
        expect(assign).toHaveBeenCalledWith(CHECKOUT_URL);
      });
      expect(findButton('[data-pay]').disabled).toBe(false);
    });

    it('opens a link of the shop when the answer says which payment that is', async () => {
      const checkoutUrl = 'https://shop.example/checkout/4411';
      await show();
      element.options = [{ ...OPTION, createPayment: () => Promise.resolve({ checkoutUrl, paymentId: 'zkpay1abc' }) }];
      await flush();
      await click('[data-option="0"]');

      await vi.waitFor(() => {
        expect(assign).toHaveBeenCalledWith(checkoutUrl);
      });
      expect(onError).not.toHaveBeenCalled();
    });

    describe('in a popup', () => {
      const popup = { closed: false, close: vi.fn(), location: { replace: vi.fn() } };
      const open = vi.fn(() => popup);
      const choose = async (
        createPayment: () => Promise<object>,
        attributes: Readonly<Record<string, string>> = {},
      ): Promise<void> => {
        await show({ mode: 'popup', ...attributes });
        element.options = [{ ...OPTION, createPayment }];
        await flush();
        findButton('[data-option="0"]').click();
      };

      beforeEach(() => {
        vi.stubGlobal('open', open);
        vi.stubGlobal('innerWidth', 1280);
      });

      it('opens the window at the click, before the shop has the payment', async () => {
        const { promise, resolve } = Promise.withResolvers<object>();
        await choose(() => promise);
        expect(open).toHaveBeenCalledWith(
          expect.stringMatching('^https://pay.zkpay.cc/p/opening#mode=popup'),
          expect.anything(),
          expect.anything(),
        );

        resolve({ paymentId: 'zkpay1abc' });

        await vi.waitFor(() => {
          expect(popup.location.replace).toHaveBeenCalledWith(expect.stringMatching(`^${CHECKOUT_URL}#mode=popup`));
        });
        expect(findButton('[data-pay]').disabled).toBe(false);
      });

      it('opens a payment of the checkout that the page names', async () => {
        await choose(() => Promise.resolve({ paymentId: 'zkpay1abc' }), { 'pay-origin': 'https://pay.example' });

        await vi.waitFor(() => {
          expect(popup.location.replace).toHaveBeenCalledWith(
            expect.stringMatching('^https://pay.example/p/zkpay1abc#mode=popup'),
          );
        });
      });

      it.each([
        ['the shop has no answer', () => Promise.reject(new Error('No answer from the shop')), /^No answer from the shop$/],
        ['the shop answers without a payment', () => Promise.resolve({}), /needs the checkoutUrl or the paymentId/],
        [
          'its answer names two payments',
          () => Promise.resolve({ checkoutUrl: CHECKOUT_URL, paymentId: 'zkpay1xyz' }),
          /belong to different payments/,
        ],
      ])('closes the window again when %s', async (_what, createPayment, message) => {
        await choose(createPayment);

        await vi.waitFor(() => {
          expect(onError).toHaveBeenCalledWith(expect.stringMatching(message));
        });
        expect(popup.close).toHaveBeenCalledOnce();
      });
    });

    it.each([{ checkoutUrl: CHECKOUT_URL }, { paymentId: 'zkpay1abc' }])(
      'creates no second payment for an option that has one: %j',
      async (link) => {
        const createPayment = vi.fn(() => Promise.resolve({}));
        await show();
        element.options = [{ ...OPTION, ...link, createPayment }];
        await flush();
        await click('[data-option="0"]');

        expect(createPayment).not.toHaveBeenCalled();
        expect(assign).toHaveBeenCalledWith(CHECKOUT_URL);
      },
    );

    it('takes options that the page set before the element was registered', async () => {
      element = new ZkpayPayButtonElement();
      Object.defineProperty(element, 'options', {
        value: [{ ...OPTION, checkoutUrl: CHECKOUT_URL }],
        configurable: true,
        writable: true,
      });
      document.body.append(element);
      await flush();
      await click('[data-option="0"]');

      expect(assign).toHaveBeenCalledWith(CHECKOUT_URL);
    });

    it('never opens its own payment for an option that has none', async () => {
      await show({ 'checkout-url': CHECKOUT_URL, options: JSON.stringify([OPTION]) });
      await click('[data-pay]');
      await click('[data-option="0"]');

      expect(assign).not.toHaveBeenCalled();
      expect(onError).toHaveBeenCalledWith(
        'openZkpayCheckout needs the checkoutUrl or the paymentId of a payment',
      );
    });

    it('stays open when the page sets the same options again, and uses the new ones', async () => {
      const createOld = vi.fn(() => Promise.resolve({ checkoutUrl: 'https://old.example' }));
      const createNew = vi.fn(() => Promise.resolve({ checkoutUrl: CHECKOUT_URL }));
      await show();
      element.options = [{ ...OPTION, createPayment: createOld }];
      await flush();
      await click('[data-pay]');
      element.options = [{ ...OPTION, createPayment: createNew }];
      await flush();
      expect(isChoosing()).toBe(true);

      await click('[data-option="0"]');
      expect(createOld).not.toHaveBeenCalled();
      expect(assign).toHaveBeenCalledWith(CHECKOUT_URL);
    });

    it('uses the attribute when that is set after the property', async () => {
      await show();
      element.options = [{ ...OPTION, checkoutUrl: 'https://old.example' }];
      element.setAttribute('options', JSON.stringify([{ ...OPTION, checkoutUrl: CHECKOUT_URL }]));
      await flush();
      await click('[data-option="0"]');

      expect(assign).toHaveBeenCalledWith(CHECKOUT_URL);
    });

    it('shows their names as text', async () => {
      const name = '<img src=x>';
      await show({ options: JSON.stringify([{ label: name, network: name, asset: name }]) });

      expect(findButton('[data-option="0"]').textContent).toBe(`${name}${name} / ${name}`);
    });

    it('can be used again after a payment could not be created', async () => {
      await show();
      const createPayment = () => Promise.reject(new Error('No answer from the shop'));
      element.options = [{ ...OPTION, createPayment }];
      await flush();
      await click('[data-option="0"]');

      expect(onError).toHaveBeenCalledWith('No answer from the shop');
      expect(findButton('[data-pay]').disabled).toBe(false);
    });

    it('reports a mistake once, however many attributes the page sets', async () => {
      await show({ label: 'Buy', asset: 'USDC', 'display-amount': '25.00', options: '[{' });

      expect(onError).toHaveBeenCalledOnce();
    });

    it('reports a mistake again when it comes back', async () => {
      await show();
      for (const options of ['[{', '[]', '[{']) {
        element.setAttribute('options', options);
        await flush();
      }

      expect(onError).toHaveBeenCalledTimes(2);
    });

    it.each([
      ['[{', '"options" is not valid JSON'],
      ['{}', '"options" has to be a list'],
      ['[null]', 'Every entry of "options" needs "label"'],
      ['[{"label":"Base","network":"Base"}]', 'Every entry of "options" needs "asset"'],
    ])('reports a list that it cannot read: %s', async (options, message) => {
      await show({ options });

      expect(onError).toHaveBeenCalledExactlyOnceWith(message);
      expect(findButton('[data-pay]').textContent).toBe('Pay with zkpay');
    });

    it('reports the same mistake once, so that a page which answers it with a change ends', async () => {
      await show();
      const broken = () => [{ ...OPTION, asset: '' }];
      element.addEventListener('zkpay-error', () => {
        element.options = broken();
      });
      element.options = broken();
      await flush();

      expect(onError).toHaveBeenCalledOnce();
    });
  });
});
