import { createZkpay } from '@zkpay/sdk';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { openZkpayCheckout } from './popup.js';
import { renderQrSvg } from './qr.js';
import { watchZkpayPayment } from './watch.js';

describe('renderQrSvg', () => {
  it('renders an accessible SVG with quiet zone', () => {
    const svg = renderQrSvg('0x1111111111111111111111111111111111111111', {
      label: 'Deposit address QR',
    });
    expect(svg).toContain('<svg ');
    expect(svg).toContain('role="img"');
    expect(svg).toContain('aria-label="Deposit address QR"');
    expect(svg).toContain('shape-rendering="crispEdges"');
  });
});

describe('openZkpayCheckout', () => {
  const originalWindow = globalThis.window;

  afterEach(() => {
    globalThis.window = originalWindow;
    vi.restoreAllMocks();
  });

  function setupWindow(options: { width?: number; open?: () => unknown } = {}) {
    const listeners = new Map<string, Set<EventListener>>();
    const assign = vi.fn();
    const fakeWindow = {
      innerWidth: options.width ?? 1280,
      outerWidth: 1280,
      outerHeight: 800,
      screenX: 0,
      screenY: 0,
      location: { origin: 'https://shop.example', assign },
      open: options.open ?? vi.fn(),
      addEventListener: (type: string, fn: EventListener) => {
        const set = listeners.get(type) ?? new Set<EventListener>();
        set.add(fn);
        listeners.set(type, set);
      },
      removeEventListener: (type: string, fn: EventListener) => {
        listeners.get(type)?.delete(fn);
      },
      setInterval: globalThis.setInterval.bind(globalThis),
      clearInterval: globalThis.clearInterval.bind(globalThis),
      dispatchMessage: (event: { origin: string; data: unknown }) => {
        for (const fn of listeners.get('message') ?? []) {
          fn(event as unknown as Event);
        }
      },
    };
    globalThis.window = fakeWindow as unknown as Window & typeof globalThis;
    return { fakeWindow, assign, listeners };
  }

  it('defaults to full-page redirect without opening a popup', () => {
    const open = vi.fn();
    const { assign } = setupWindow({ width: 1280, open });

    const handle = openZkpayCheckout({
      checkoutUrl: 'https://pay.zkpay.cc/p/zkpay1abc',
    });

    expect(handle.mode).toBe('redirect');
    expect(assign).toHaveBeenCalledWith('https://pay.zkpay.cc/p/zkpay1abc');
    expect(open).not.toHaveBeenCalled();
  });

  it('opens popup with fragment mode/opener when mode is popup and only accepts matching origin + paymentId', async () => {
    const popup = { closed: false, close: vi.fn() };
    const open = vi.fn(() => popup);
    const { fakeWindow } = setupWindow({ open });
    const onReady = vi.fn();
    const onSeen = vi.fn();
    const onPaid = vi.fn();
    const onDone = vi.fn();
    const onCancel = vi.fn();
    const onClose = vi.fn();

    const handle = openZkpayCheckout({
      checkoutUrl: 'https://pay.zkpay.cc/p/zkpay1abc',
      mode: 'popup',
      onReady,
      onSeen,
      onPaid,
      onDone,
      onCancel,
      onClose,
    });

    expect(handle.mode).toBe('popup');
    expect(handle.checkoutUrl).toBe(
      'https://pay.zkpay.cc/p/zkpay1abc#mode=popup&opener=https%3A%2F%2Fshop.example',
    );
    expect(open).toHaveBeenCalledOnce();

    fakeWindow.dispatchMessage({
      origin: 'https://evil.example',
      data: { type: 'zkpay:checkout:paid', paymentId: 'zkpay1abc' },
    });
    expect(onPaid).not.toHaveBeenCalled();

    fakeWindow.dispatchMessage({
      origin: 'https://pay.zkpay.cc',
      data: { type: 'zkpay:checkout:paid', paymentId: 'zkpay1other' },
    });
    expect(onPaid).not.toHaveBeenCalled();

    fakeWindow.dispatchMessage({
      origin: 'https://pay.zkpay.cc',
      data: { type: 'zkpay:checkout:ready', paymentId: 'zkpay1abc' },
    });
    expect(onReady).toHaveBeenCalledOnce();

    fakeWindow.dispatchMessage({
      origin: 'https://pay.zkpay.cc',
      data: { type: 'zkpay:checkout:seen', paymentId: 'zkpay1abc', sequence: 1 },
    });
    expect(onSeen).toHaveBeenCalledOnce();

    fakeWindow.dispatchMessage({
      origin: 'https://pay.zkpay.cc',
      data: { type: 'zkpay:checkout:paid', paymentId: 'zkpay1abc', sequence: 2 },
    });
    expect(onPaid).toHaveBeenCalledOnce();

    fakeWindow.dispatchMessage({
      origin: 'https://pay.zkpay.cc',
      data: { type: 'zkpay:checkout:done', paymentId: 'zkpay1abc', sequence: 2 },
    });
    expect(onDone).toHaveBeenCalledOnce();
    expect(popup.close).toHaveBeenCalledTimes(1);
    await handle.closed;
    expect(onClose).toHaveBeenCalledOnce();

    const cancelPopup = { closed: false, close: vi.fn() };
    const cancelWindow = setupWindow({ open: vi.fn(() => cancelPopup) });
    const cancelHandle = openZkpayCheckout({
      checkoutUrl: 'https://pay.zkpay.cc/p/zkpay1abc',
      mode: 'popup',
      onCancel,
    });
    cancelWindow.fakeWindow.dispatchMessage({
      origin: 'https://pay.zkpay.cc',
      data: { type: 'zkpay:checkout:cancelled', paymentId: 'zkpay1abc' },
    });
    expect(onCancel).toHaveBeenCalledOnce();
    expect(cancelPopup.close).toHaveBeenCalledOnce();
    await cancelHandle.closed;
  });

  it('falls back to redirect on narrow mobile viewports or blocked popups when mode is popup', () => {
    const mobile = setupWindow({ width: 390 });
    const mobileHandle = openZkpayCheckout({
      checkoutUrl: 'https://pay.zkpay.cc/p/zkpay1abc',
      mode: 'popup',
    });
    expect(mobileHandle.mode).toBe('redirect');
    expect(mobile.assign).toHaveBeenCalledWith('https://pay.zkpay.cc/p/zkpay1abc');

    const blocked = setupWindow({ width: 1280, open: () => null });
    const blockedHandle = openZkpayCheckout({
      checkoutUrl: 'https://pay.zkpay.cc/p/zkpay1abc',
      mode: 'popup',
    });
    expect(blockedHandle.mode).toBe('redirect');
    expect(blocked.assign).toHaveBeenCalledWith('https://pay.zkpay.cc/p/zkpay1abc');
  });
});

describe('watchZkpayPayment', () => {
  it('enforces monotonic sequence and deduplicates transfer notifications', async () => {
    const basePayment = {
      id: 'zkpay1abc',
      kind: 'single',
      amount: '10000000',
      amount_status: 'waiting',
      status: 'waiting',
      tolerance_bps: 0,
      received: { confirmed: '0', pending: '0' },
      transfers: [],
      sequence: 0,
    };
    const seenPayment = {
      ...basePayment,
      status: 'seen',
      received: { confirmed: '0', pending: '10000000' },
      transfers: [
        {
          network: 'eip155:84532',
          tx_hash: '0xaa',
          source: 'log:0',
          asset: 'USDC',
          amount: '10000000',
          from: null,
          status: 'detected',
          block_number: '1',
          block_time: '2026-01-01T00:00:00Z',
          match: 'expected',
        },
      ],
      sequence: 1,
    };
    const paidPayment = {
      ...seenPayment,
      status: 'paid',
      amount_status: 'paid',
      received: { confirmed: '10000000', pending: '0' },
      transfers: [
        {
          network: 'eip155:84532',
          tx_hash: '0xaa',
          source: 'log:0',
          asset: 'USDC',
          amount: '10000000',
          from: null,
          status: 'confirmed',
          block_number: '1',
          block_time: '2026-01-01T00:00:00Z',
          match: 'expected',
        },
      ],
      sequence: 2,
    };

    const onUpdate = vi.fn();
    const onSeen = vi.fn();
    const onPaid = vi.fn();
    const onTransfer = vi.fn();

    let messageListener: ((event: { data: string }) => void) | undefined;
    const openedUrls: string[] = [];
    class FakeWebSocket {
      readyState = 1;
      constructor(url: string) {
        openedUrls.push(url);
      }
      addEventListener(type: string, fn: (event: { data: string }) => void) {
        if (type === 'message') messageListener = fn;
      }
      send() {}
      close() {}
    }

    const fetchFn = vi.fn(() =>
      Promise.resolve(
        new Response(JSON.stringify(basePayment), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      ),
    );

    const stop = watchZkpayPayment({
      paymentId: 'zkpay1abc',
      apiBaseUrl: 'http://127.0.0.1:3000',
      realtimeBaseUrl: 'http://127.0.0.1:3000',
      fetchFn,
      WebSocketCtor: FakeWebSocket as unknown as typeof WebSocket,
      onUpdate,
      onSeen,
      onPaid,
      onTransfer,
    });

    expect(openedUrls).toEqual(['ws://127.0.0.1:3000/v2/payments/zkpay1abc/ws']);

    await vi.waitFor(() => {
      expect(onUpdate).toHaveBeenCalledTimes(1);
    });

    messageListener?.({ data: JSON.stringify({ payment: seenPayment }) });
    messageListener?.({ data: JSON.stringify({ payment: basePayment }) });
    messageListener?.({ data: JSON.stringify({ payment: paidPayment }) });
    messageListener?.({ data: JSON.stringify({ payment: paidPayment }) });

    expect(onUpdate).toHaveBeenCalledTimes(3);
    expect(onSeen).toHaveBeenCalledTimes(1);
    expect(onPaid).toHaveBeenCalledTimes(1);
    expect(onTransfer).toHaveBeenCalledTimes(2);
    stop();
  });

  it('defaults realtime WebSocket host to wss://rt.zkpay.cc/v2/payments/{id}/ws', () => {
    const openedUrls: string[] = [];
    class FakeWebSocket {
      readyState = 1;
      constructor(url: string) {
        openedUrls.push(url);
      }
      addEventListener() {}
      send() {}
      close() {}
    }
    const stop = watchZkpayPayment({
      paymentId: 'zkpay1xyz',
      fetchFn: vi.fn(() => Promise.resolve(new Response('{}', { status: 404 }))),
      WebSocketCtor: FakeWebSocket as unknown as typeof WebSocket,
    });
    expect(openedUrls).toEqual(['wss://rt.zkpay.cc/v2/payments/zkpay1xyz/ws']);
    stop();
  });
});

interface FakeButton {
  attrs: Record<string, string>;
  listeners: Record<string, (() => void)[]>;
  getAttribute(name: string): string | null;
  addEventListener(type: string, fn: () => void): void;
  click(): void;
}

class FakeShadowRoot {
  html = '';
  buttons: Record<string, FakeButton[]> = {};
  dialog = {
    open: false,
    showModal() {
      this.open = true;
    },
    close() {
      this.open = false;
    },
    setAttribute(name: string) {
      if (name === 'open') this.open = true;
    },
    removeAttribute(name: string) {
      if (name === 'open') this.open = false;
    },
  };

  get innerHTML(): string {
    return this.html;
  }

  set innerHTML(value: string) {
    this.html = value;
    this.buttons = {};
    const buttonRe = /<button[^>]*data-(idx|opt|copy|trigger|close)(?:="([^"]*)")?[^>]*>/g;
    for (const match of value.matchAll(buttonRe)) {
      const kind = match[1] ?? '';
      const val = match[2] ?? '';
      const key = `data-${kind}`;
      const btn: FakeButton = {
        attrs: { [key]: val },
        listeners: {},
        getAttribute: (name: string) => btn.attrs[name] ?? null,
        addEventListener: (type: string, fn: () => void) => {
          btn.listeners[type] = [...(btn.listeners[type] ?? []), fn];
        },
        click: () => {
          for (const fn of btn.listeners['click'] ?? []) fn();
        },
      };
      this.buttons[key] = [...(this.buttons[key] ?? []), btn];
    }
  }

  querySelector(selector: string): unknown {
    if (selector === '[data-dialog]') return this.dialog;
    const match = /^\[([a-z-]+)\]$/.exec(selector);
    if (match === null) return null;
    const list = this.buttons[match[1] ?? ''] ?? [];
    return list[0] ?? null;
  }

  querySelectorAll(selector: string): FakeButton[] {
    const match = /^\[([a-z-]+)\]$/.exec(selector);
    if (match === null) return [];
    return this.buttons[match[1] ?? ''] ?? [];
  }
}

class FakeHTMLElement {
  isConnected = true;
  attrs = new Map<string, string>();
  shadow = new FakeShadowRoot();
  events: { type: string; detail?: unknown }[] = [];

  attachShadow(): ShadowRoot {
    return this.shadow as unknown as ShadowRoot;
  }

  getAttribute(name: string): string | null {
    return this.attrs.get(name) ?? null;
  }

  setAttribute(name: string, value: string): void {
    this.attrs.set(name, value);
    (this as { attributeChangedCallback?: (n?: string) => void }).attributeChangedCallback?.(name);
  }

  hasAttribute(name: string): boolean {
    return this.attrs.has(name);
  }

  dispatchEvent(event: Event): boolean {
    this.events.push({
      type: event.type,
      detail: (event as CustomEvent<unknown>).detail,
    });
    return true;
  }
}

const EVM_DEST = '0x1111111111111111111111111111111111111111';
const OTHER_EVM_DEST = '0x2222222222222222222222222222222222222222';
const SOL_DEST = '7v91N7iZ9mNicL8WfG6cgSCKyRXydQjLh6UYBWwm6y1Q';
const SUI_DEST = '0x0000000000000000000000000000000000000000000000000000000000000001';

describe('custom elements', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function loadElements() {
    vi.stubGlobal('HTMLElement', FakeHTMLElement);
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(new Response('{}', { status: 404 }))),
    );
    vi.stubGlobal(
      'WebSocket',
      class {
        readyState = 1;
        addEventListener() {}
        send() {}
        close() {}
      },
    );
    vi.resetModules();
    return import('./elements.js');
  }

  it('verifies EVM, Solana, and Sui channels locally and refuses destination mismatches', async () => {
    const { ZkpayChannelElement } = await loadElements();
    const evmSdk = createZkpay({ destinations: { evm: EVM_DEST } });
    const solSdk = createZkpay({ destinations: { solana: SOL_DEST } });
    const suiSdk = createZkpay({ destinations: { sui: SUI_DEST } });

    const evmMinted = await evmSdk.createPaymentId({ network: 'base-sepolia', asset: 'USDC' });
    const solMinted = await solSdk.createPaymentId({ network: 'solana-devnet', asset: 'USDC' });
    const suiMinted = await suiSdk.createPaymentId({ network: 'sui-testnet', asset: 'USDC' });

    const el = new ZkpayChannelElement() as unknown as FakeHTMLElement & {
      connectedCallback(): void;
      disconnectedCallback(): void;
    };
    el.setAttribute(
      'channels',
      JSON.stringify([
        { label: 'Base Sepolia', paymentId: evmMinted.id, expectedDestination: EVM_DEST },
        { label: 'Solana Devnet', paymentId: solMinted.id, expectedDestination: SOL_DEST },
        { label: 'Sui Testnet', paymentId: suiMinted.id, expectedDestination: SUI_DEST },
      ]),
    );
    el.connectedCallback();

    await vi.waitFor(() => {
      expect(el.shadow.html).toContain('Base Sepolia deposit address');
    });
    expect(el.shadow.html).toContain('<svg ');

    el.shadow.querySelectorAll('[data-idx]')[1]?.click();
    await vi.waitFor(() => {
      expect(el.shadow.html).toContain('Solana Devnet deposit address');
    });

    el.shadow.querySelectorAll('[data-idx]')[2]?.click();
    await vi.waitFor(() => {
      expect(el.shadow.html).toContain('Sui Testnet deposit address');
    });
    el.disconnectedCallback();

    const bad = new ZkpayChannelElement() as unknown as FakeHTMLElement & {
      connectedCallback(): void;
      disconnectedCallback(): void;
    };
    bad.setAttribute('payment-id', evmMinted.id);
    bad.setAttribute('expected-destination', OTHER_EVM_DEST);
    bad.connectedCallback();
    await vi.waitFor(() => {
      expect(bad.shadow.html).toContain('Channel destination does not match expected-destination');
    });
    expect(bad.events.some((e) => e.type === 'zkpay-error')).toBe(true);
    bad.disconnectedCallback();
  });

  it('defaults to redirect and launches popup when mode="popup" on ZkpayPayButtonElement', async () => {
    const assign = vi.fn();
    const open = vi.fn(() => ({ closed: false, close: vi.fn() }));
    vi.stubGlobal('window', {
      innerWidth: 1280,
      outerWidth: 1280,
      outerHeight: 800,
      screenX: 0,
      screenY: 0,
      location: { origin: 'https://shop.example', assign },
      open,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      setInterval: globalThis.setInterval.bind(globalThis),
      clearInterval: globalThis.clearInterval.bind(globalThis),
    });

    const { ZkpayPayButtonElement } = await loadElements();
    const direct = new ZkpayPayButtonElement() as unknown as FakeHTMLElement & {
      connectedCallback(): void;
    };
    direct.setAttribute('payment-id', 'zkpay1direct');
    direct.connectedCallback();
    (direct.shadow.querySelector('[data-trigger]') as FakeButton).click();
    expect(assign).toHaveBeenCalledWith('https://pay.zkpay.cc/p/zkpay1direct');
    expect(open).not.toHaveBeenCalled();

    const popupBtn = new ZkpayPayButtonElement() as unknown as FakeHTMLElement & {
      connectedCallback(): void;
    };
    popupBtn.setAttribute('payment-id', 'zkpay1popup');
    popupBtn.setAttribute('mode', 'popup');
    popupBtn.connectedCallback();
    (popupBtn.shadow.querySelector('[data-trigger]') as FakeButton).click();
    expect(open).toHaveBeenCalledTimes(1);
    expect(String((open.mock.calls[0] as unknown[])[0])).toContain('/p/zkpay1popup');

    const picker = new ZkpayPayButtonElement() as unknown as FakeHTMLElement & {
      connectedCallback(): void;
    };
    picker.setAttribute('mode', 'popup');
    picker.setAttribute(
      'options',
      JSON.stringify([
        { id: 'base', label: 'Base', network: 'Base Sepolia', asset: 'USDC', paymentId: 'zkpay1base' },
      ]),
    );
    picker.connectedCallback();
    (picker.shadow.querySelector('[data-trigger]') as FakeButton).click();
    expect(picker.shadow.dialog.open).toBe(true);
    picker.shadow.querySelectorAll('[data-opt]')[0]?.click();
    expect(picker.shadow.dialog.open).toBe(false);
    expect(open).toHaveBeenCalledTimes(2);
    expect(String((open.mock.calls[1] as unknown[])[0])).toContain('/p/zkpay1base');
  });
});
