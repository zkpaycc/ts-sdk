// @vitest-environment happy-dom
import { decodeId, encodeId } from '@zkpay/core';
import * as registry from '@zkpay/registry';
import type { MintedId, Payment } from '@zkpay/sdk';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FOREIGN_WALLET, WALLETS, withStatus } from '../../../sdk/test/merchant.js';
import { FakeSocket, FakeWebSocket } from '../../test/fake-socket.js';
import { mint, toPayment, toTransfer } from '../../test/payment.js';
import { ZkpayChannelElement, registerZkpayElements } from '../elements.js';
import { renderQrSvg } from '../qr.js';

/** What the browser makes of it, which writes some tags in its own way. */
function toMarkup(html: string): string {
  const place = document.createElement('div');
  place.innerHTML = html;
  return place.innerHTML;
}

registerZkpayElements();

describe('<zkpay-channel>', () => {
  let minted: MintedId;
  let element: ZkpayChannelElement;
  const events: CustomEvent<Record<string, unknown>>[] = [];

  const create = (attributes: Readonly<Record<string, string>> = {}): ZkpayChannelElement => {
    const created = new ZkpayChannelElement();
    for (const [name, value] of Object.entries(attributes)) created.setAttribute(name, value);
    for (const type of ['zkpay-transfer-seen', 'zkpay-transfer-confirmed', 'zkpay-error']) {
      created.addEventListener(type, (event) => {
        events.push(event as CustomEvent<Record<string, unknown>>);
      });
    }
    return created;
  };
  const show = async (attributes: Readonly<Record<string, string>>): Promise<void> => {
    element = create(attributes);
    document.body.append(element);
    await settle();
  };
  const settle = () => vi.advanceTimersByTimeAsync(0);
  const textOf = (selector: string): string | undefined =>
    element.shadowRoot?.querySelector(selector)?.textContent.trim();
  const findLink = () => element.shadowRoot?.querySelector('a');
  const shownAddress = (): string | undefined => textOf('.address');
  const shownQr = () => element.shadowRoot?.querySelector('.qr')?.innerHTML;
  const receive = (changes: Partial<Payment>): void => {
    FakeSocket.latest.receive({ payment: toPayment(minted, changes) });
  };

  beforeEach(async () => {
    minted = await mint();
    vi.useFakeTimers();
    vi.stubGlobal('WebSocket', FakeWebSocket);
    vi.stubGlobal('fetch', () => new Promise<Response>(() => undefined));
    FakeSocket.opened = [];
    FakeSocket.isBlocked = false;
    events.length = 0;
  });

  afterEach(() => {
    document.body.replaceChildren();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it.each([
    ['base-sepolia', WALLETS.evm, 'Base Sepolia'],
    ['solana-devnet', WALLETS.solana, 'Solana Devnet'],
    ['sui-testnet', WALLETS.sui, 'Sui Testnet'],
  ])('shows the address of a payment on %s', async (network, destination, name) => {
    const { id, deposit } = await mint({ network, destination });
    await show({ 'payment-id': id, 'expected-destination': destination });

    expect(shownAddress()).toBe(deposit.address);
    expect(textOf('.badge')).toBe(`${name} / USDC`);
    expect(shownQr()).toBe(toMarkup(renderQrSvg(deposit.address, { label: `QR code for ${name} deposit address` })));
    expect(findLink()?.href).toBe(`https://pay.zkpay.cc/p/${id}`);
    expect(events).toEqual([]);
  });

  describe('when the contract is not open for new payments', () => {
    const setStatus = (status: string): void => {
      const snapshot = withStatus(registry.NETWORKS.BASE_SEPOLIA, status);
      const { getSchemeDeployment } = registry.createRegistryClient(snapshot);
      vi.spyOn(registry, 'getSnapshot').mockReturnValue(snapshot);
      vi.spyOn(registry, 'getSchemeDeployment').mockImplementation(getSchemeDeployment);
    };

    it('still shows the address of a channel that exists', async () => {
      setStatus('issuance-closed');
      await show({ 'payment-id': minted.id, 'expected-destination': WALLETS.evm });

      expect(shownAddress()).toBe(minted.deposit.address);
    });

    it('shows no address when zkpay no longer forwards the money', async () => {
      setStatus('recovery-only');
      await show({ 'payment-id': minted.id, 'expected-destination': WALLETS.evm });

      expect(shownAddress()).toBeUndefined();
      expect(textOf('.error')).toBe('zkpay does not forward payments to this address');
    });
  });

  it('shows no address when the payment pays another wallet', async () => {
    await show({ 'payment-id': minted.id, 'expected-destination': FOREIGN_WALLET });

    expect(shownAddress()).toBeUndefined();
    expect(textOf('[role=alert]')).toBe('This payment id does not pay the expected wallet');
    expect(events[0]?.detail).toMatchObject({ paymentId: minted.id });
    expect(FakeSocket.opened).toHaveLength(0);
  });

  it('takes blanks around the expected wallet', async () => {
    await show({ 'payment-id': minted.id, 'expected-destination': ` ${WALLETS.evm}\n` });

    expect(shownAddress()).toBe(minted.deposit.address);
  });

  it.each([
    ['', 'The wallet that has to get the money is missing'],
    [' ', 'The wallet that has to get the money is missing'],
    ['<img src=x>', 'Invalid EVM address "<img src=x>" (expected 0x followed by 40 hex characters)'],
  ])('shows no address when the expected wallet is "%s"', async (wallet, message) => {
    await show({ 'payment-id': minted.id, 'expected-destination': wallet });

    expect(shownAddress()).toBeUndefined();
    expect(textOf('[role=alert]')).toBe(message);
  });

  it.each([
    ['another contract', { anchor: new Uint8Array(20).fill(7) }, 'does not belong to a zkpay contract'],
    ['a term it has to understand', { terms: [{ tag: 0x80, value: new Uint8Array([1]) }] }, 'needs a newer version'],
  ])('shows no address for a payment id with %s', async (_, change, message) => {
    const { family, scheme, networkRef, anchor, destination, nonce } = decodeId(minted.id).fields;
    const fields = { family, scheme, networkRef, anchor, destination, nonce, terms: [] };
    await show({ 'payment-id': encodeId({ ...fields, ...change }) });

    expect(shownAddress()).toBeUndefined();
    expect(textOf('[role=alert]')).toContain(message);
  });

  it('shows an error for text that is no payment id', async () => {
    await show({ 'payment-id': 'zkpay1abc' });

    expect(textOf('[role=alert]')).toBe('A payment id has 52 to 832 characters, not 9');
    expect(events.map(({ type }) => type)).toEqual(['zkpay-error']);
  });

  it('shows the address also when the browser does not allow the socket', async () => {
    FakeSocket.isBlocked = true;
    await show({ 'payment-id': minted.id });

    expect(shownAddress()).toBe(minted.deposit.address);
    expect(events).toEqual([]);
  });

  it('asks the servers that the page names', async () => {
    const fetchPayment = vi.fn(() => Promise.resolve(new Response('{}', { status: 503 })));
    vi.stubGlobal('fetch', fetchPayment);
    await show({
      'payment-id': minted.id,
      'api-base-url': 'https://api.example',
      'realtime-base-url': 'https://rt.example',
      'pay-origin': 'https://shop.example/pay',
    });

    expect(fetchPayment.mock.calls).toEqual([
      [`https://api.example/v2/payments/${minted.id}`, expect.anything()],
    ]);
    expect(FakeSocket.latest.url).toBe(`wss://rt.example/v2/payments/${minted.id}/ws`);
    expect(findLink()?.href).toBe(`https://shop.example/pay/p/${minted.id}`);
    expect(events.map(({ detail }) => detail)).toEqual([
      { paymentId: minted.id, error: expect.objectContaining({ name: 'TransportError' }) as Error },
    ]);
  });

  it.each(['pay.example', 'javascript:alert(1)//'])(
    'leaves out only the link when the page of the checkout cannot be opened: %s',
    async (origin) => {
      await show({ 'payment-id': minted.id, 'pay-origin': origin });

      expect(shownAddress()).toBe(minted.deposit.address);
      expect(findLink()).toBeNull();
      expect(events.map(({ type }) => type)).toEqual(['zkpay-error']);
    },
  );

  it.each([
    ['[null]', 'Every entry of "channels" needs "paymentId"'],
    ['[{"label":"Base"}]', 'Every entry of "channels" needs "paymentId"'],
    ['{}', '"channels" has to be a list'],
  ])('shows what is wrong with the list %s', async (channels, message) => {
    await show({ channels });

    expect(textOf('[role=alert]')).toBe(message);
    expect(events.map(({ type }) => type)).toEqual(['zkpay-error']);
  });

  it('shows the error of an invalid list until it gets a valid one', async () => {
    await show({ channels: '[{' });
    expect(textOf('[role=alert]')).toBe('"channels" is not valid JSON');

    element.setAttribute('channels', JSON.stringify([{ paymentId: minted.id }]));
    await settle();
    expect(textOf('[role=alert]')).toBeUndefined();
    expect(shownAddress()).toBe(minted.deposit.address);
  });

  describe('with several channels', () => {
    let other: MintedId;

    beforeEach(async () => {
      other = await mint({ network: 'solana-devnet', destination: WALLETS.solana });
      await show({
        channels: JSON.stringify([
          { label: 'Base', paymentId: minted.id, expectedDestination: WALLETS.evm },
          { label: '<b>Solana</b>', paymentId: other.id, expectedDestination: WALLETS.solana },
        ]),
      });
    });

    const tabs = () => [...(element.shadowRoot?.querySelectorAll('button.tab') ?? [])];
    const choose = async (index: number): Promise<void> => {
      (tabs()[index] as HTMLButtonElement).click();
      await settle();
    };

    it('starts with the first and names each', () => {
      expect(tabs().map(({ textContent }) => textContent)).toEqual(['Base', '<b>Solana</b>']);
      expect(tabs().map((tab) => tab.getAttribute('aria-pressed'))).toEqual(['true', 'false']);
      expect(shownAddress()).toBe(minted.deposit.address);
    });

    it('shows the one that the customer chooses and follows only that one', async () => {
      const first = FakeSocket.latest;
      await choose(1);

      expect(shownAddress()).toBe(other.deposit.address);
      expect(first.isClosed).toBe(true);
      expect(FakeSocket.latest.url).toContain(other.id);
    });

    it('leaves the keyboard on the tab that the customer chose', async () => {
      (tabs()[1] as HTMLButtonElement).focus();
      await choose(1);

      expect(element.shadowRoot?.activeElement).toBe(tabs()[1]);
    });

    it('numbers those without a name', async () => {
      element.setAttribute(
        'channels',
        JSON.stringify([{ label: null, paymentId: minted.id }, { label: ' ', paymentId: other.id }]),
      );
      await settle();

      expect(tabs().map(({ textContent }) => textContent)).toEqual(['Channel 1', 'Channel 2']);
      expect(shownAddress()).toBe(minted.deposit.address);
    });

    it('keeps the choice of the customer when the page sets the list again', async () => {
      const list = () => [{ paymentId: minted.id }, { paymentId: other.id }];
      element.channels = list();
      await settle();
      await choose(1);
      const following = FakeSocket.latest;
      element.channels = list();
      await settle();
      expect(FakeSocket.latest).toBe(following);
      expect(following.isClosed).toBe(false);

      element.channels = list().toReversed();
      await settle();
      expect(shownAddress()).toBe(other.deposit.address);
    });

    it.each([null, undefined, ''])('shows no address when the expected wallet of an entry is %j', async (wallet) => {
      element.setAttribute('expected-destination', WALLETS.evm);
      element.channels = [{ paymentId: minted.id, expectedDestination: wallet as string }];
      await settle();

      expect(shownAddress()).toBeUndefined();
      expect(textOf('[role=alert]')).toBe('The wallet that has to get the money is missing');
    });

    it('checks an entry without a wallet against the one of the element', async () => {
      element.setAttribute('expected-destination', FOREIGN_WALLET);
      element.channels = [{ paymentId: minted.id }];
      await settle();

      expect(shownAddress()).toBeUndefined();
      expect(textOf('[role=alert]')).toBe('This payment id does not pay the expected wallet');
    });

    it('takes whichever of the attribute and the property was set last', async () => {
      element.channels = [{ paymentId: other.id }];
      await settle();
      expect(shownAddress()).toBe(other.deposit.address);

      element.setAttribute('channels', JSON.stringify([{ paymentId: minted.id }]));
      await settle();
      expect(shownAddress()).toBe(minted.deposit.address);
    });

    it('keeps following when the customer chooses the one that is shown', async () => {
      await choose(0);

      expect(FakeSocket.opened).toHaveLength(1);
      expect(FakeSocket.latest.isClosed).toBe(false);
    });

    it('keeps the tabs when one of them fails, so that the customer can leave it', async () => {
      element.channels = [
        { paymentId: minted.id, expectedDestination: FOREIGN_WALLET },
        { paymentId: other.id },
      ];
      await settle();
      expect(textOf('[role=alert]')).toBeDefined();

      await choose(1);
      expect(shownAddress()).toBe(other.deposit.address);
    });
  });

  it('takes a list that the page set before the element was registered', async () => {
    element = create();
    Object.defineProperty(element, 'channels', {
      value: [{ paymentId: minted.id }],
      configurable: true,
      writable: true,
    });
    document.body.append(element);
    await settle();

    expect(shownAddress()).toBe(minted.deposit.address);
  });

  it('follows nothing before it is on the page', async () => {
    element = create();
    element.channels = [{ paymentId: minted.id }];
    await settle();

    expect(FakeSocket.opened).toHaveLength(0);
  });

  it('follows nothing when it left the page while it was loading', async () => {
    element = create({ 'payment-id': minted.id });
    document.body.append(element);
    await Promise.resolve();
    expect(textOf('.note')).toBe('Checking the payment address...');
    element.remove();
    await settle();

    expect(FakeSocket.opened.filter(({ isClosed }) => !isClosed)).toHaveLength(0);
  });

  it('follows nothing when the page removes it because of an error', async () => {
    element = create({ 'payment-id': minted.id, 'pay-origin': 'pay.example' });
    element.addEventListener('zkpay-error', () => {
      element.remove();
    });
    document.body.append(element);
    await settle();

    expect(events).toHaveLength(1);
    expect(FakeSocket.opened).toHaveLength(0);
  });

  it('reports no error once it left the page', async () => {
    element = create({ 'payment-id': minted.id, 'expected-destination': FOREIGN_WALLET });
    document.body.append(element);
    await Promise.resolve();
    element.remove();
    await settle();

    expect(events).toEqual([]);
  });

  it('loads and follows again when the page puts it back', async () => {
    await show({ 'payment-id': minted.id });
    element.remove();
    document.body.append(element);
    await settle();

    expect(shownAddress()).toBe(minted.deposit.address);
    expect(FakeSocket.opened.map(({ isClosed }) => isClosed)).toEqual([true, false]);
  });

  it('stops following when it leaves the page', async () => {
    await show({ 'payment-id': minted.id });
    element.remove();

    expect(FakeSocket.latest.isClosed).toBe(true);
  });

  it.each([
    ['the theme changes', 'theme', () => 'dark'],
    ['an attribute gets the value that it has', 'payment-id', () => minted.id],
  ])('does not load again when %s', async (_, name, valueOf) => {
    await show({ 'payment-id': minted.id });
    element.setAttribute(name, valueOf());
    await settle();

    expect(FakeSocket.opened).toHaveLength(1);
  });

  it('loads once when the page sets several attributes', async () => {
    await show({ channels: '[{' });
    events.length = 0;
    element.setAttribute('expected-destination', WALLETS.evm);
    element.setAttribute('pay-origin', 'https://pay.example');
    await settle();

    expect(events).toHaveLength(1);
  });

  describe('when transfers arrive', () => {
    beforeEach(() => show({ 'payment-id': minted.id, 'expected-destination': WALLETS.evm }));

    it('shows them and reports each', () => {
      receive({ sequence: 1, transfers: [toTransfer()] });
      expect(textOf('[data-status]')).toBe('Confirming');
      expect(textOf('.tx')).toBe('+10.00 USDCConfirming');

      const transfers = [toTransfer({ status: 'confirmed' })];
      receive({ sequence: 2, transfers });
      expect(textOf('[data-status]')).toBe('Live');
      expect(textOf('.tx')).toBe('+10.00 USDCConfirmed');
      expect(events.map(({ type }) => type)).toEqual([
        'zkpay-transfer-seen',
        'zkpay-transfer-confirmed',
      ]);
      expect(events[1]?.detail).toMatchObject({
        paymentId: minted.id,
        amountSmallestUnits: '10000000',
        amountFormatted: '10.00',
        assetSymbol: 'USDC',
      });
    });

    it('gives another token no amount and no name of the channel', () => {
      const asset = `eip155:84532/erc20:0x${'11'.repeat(20)}`;
      const transfers = [toTransfer({ asset, match: 'wrong_asset', amount: '999999999999' })];
      receive({ sequence: 1, transfers });

      expect(textOf('.tx strong')).toBe('Another token');
      expect(events[0]?.detail).not.toHaveProperty('assetSymbol');
    });

    it.each([
      ['wrong_network', registry.NETWORKS.SEPOLIA, 'Wrong network'],
      ['wrong_asset', registry.NETWORKS.BASE_SEPOLIA, 'Wrong token'],
    ])('does not call money confirmed that does not count: %s', (match, network, label) => {
      const asset = `${network}/slip44:60`;
      const transfer = { network, asset, match, amount: '1000000000000000000' };
      receive({ sequence: 1, transfers: [toTransfer({ ...transfer, status: 'detected' })] });
      expect(textOf('[data-status]')).toBe('Live');

      receive({ sequence: 2, transfers: [toTransfer({ ...transfer, status: 'confirmed' })] });
      expect(textOf('.tx .pill')).toBe(label);
      expect(events.at(-1)?.detail).toMatchObject({ transfer: { match } });
    });

    it('names the token of the channel also when this version does not list it', async () => {
      const address = `0x${'11'.repeat(20)}`;
      minted = await mint({ asset: { address, decimals: 6 } });
      element.setAttribute('payment-id', minted.id);
      await settle();
      const asset = `eip155:84532/erc20:${address}`;
      receive({ sequence: 1, transfers: [toTransfer({ asset })] });

      expect(textOf('.tx strong')).toBe(`erc20:${address}`);
    });

    it('lists the newest five, the newest first', () => {
      const transfers = [1, 2, 3, 4, 5, 6].map((coins) =>
        toTransfer({ tx_hash: `0x${String(coins)}`, amount: String(coins * 1_000_000) }),
      );
      receive({ sequence: 1, transfers });

      const amounts = [...(element.shadowRoot?.querySelectorAll('.tx strong') ?? [])];
      expect(amounts.map(({ textContent }) => textContent)).toEqual(
        [6, 5, 4, 3, 2].map((coins) => `+${String(coins)}.00 USDC`),
      );
    });

    it('hides a transfer that the chain dropped', () => {
      const transfers = [toTransfer({ status: 'dropped' })];
      receive({ sequence: 1, transfers });

      expect(textOf('.tx')).toBeUndefined();
      expect(events).toEqual([]);
    });
  });

  describe('the copy button', () => {
    const copy = async (writeText: () => Promise<void>): Promise<string | undefined> => {
      vi.stubGlobal('navigator', { clipboard: { writeText } });
      await show({ 'payment-id': minted.id });
      element.shadowRoot?.querySelector<HTMLButtonElement>('[data-copy]')?.click();
      await settle();
      return textOf('[data-copy]');
    };

    it('copies the address and says so for a moment', async () => {
      const writeText = vi.fn(() => Promise.resolve());
      expect(await copy(writeText)).toBe('Copied');
      expect(writeText).toHaveBeenCalledWith(minted.deposit.address);

      await vi.advanceTimersByTimeAsync(2_000);
      expect(textOf('[data-copy]')).toBe('Copy address');
    });

    it('asks to select the address when the browser refuses', async () => {
      expect(await copy(() => Promise.reject(new Error('NotAllowedError')))).toBe(
        'Select the address to copy it',
      );
    });
  });
});
