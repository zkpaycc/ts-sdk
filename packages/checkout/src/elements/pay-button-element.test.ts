// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ZkpayPayButtonElement, registerZkpayElements } from '../elements.js';

const CHECKOUT_URL = 'https://pay.zkpay.cc/p/zkpay1abc';
const OPTION = { id: 'base', label: 'Base', network: 'Base', asset: 'USDC' };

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

  it('reports that it has no payment', async () => {
    await show();
    await click('[data-pay]');

    expect(assign).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledWith(
      'openZkpayCheckout needs the checkoutUrl or the paymentId of a payment',
    );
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

    it.each([
      ['[{', '"options" is not valid JSON'],
      ['{}', '"options" has to be a list'],
    ])('reports a list that it cannot read: %s', async (options, message) => {
      await show({ options });

      expect(onError).toHaveBeenCalledWith(message);
    });
  });
});
