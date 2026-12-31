import { markedGroup } from '@zkpay/core';
import { DEFAULT_ENDPOINTS, getAsset } from '@zkpay/registry';
import { formatAssetAmount, type PayerPayment, type PaymentTransfer } from '@zkpay/sdk';
import { escapeHtml } from '../html.js';
import { renderQrSvg } from '../qr.js';
import { watchZkpayPayment } from '../watch.js';
import { readChannelAddress, type ChannelAddress, type ChannelEntry } from './channel-address.js';
import {
  BaseElement,
  adoptEarlyProperty,
  emit,
  parseList,
  readText,
  type ListProperty,
} from './element.js';
import { applyStyles } from './styles.js';

const COPY_LABEL = 'Copy address';
const COPY_ANSWER_MS = 2_000;
const MOST_TRANSFERS = 5;

const TRANSFER_EVENTS: Readonly<Record<string, string>> = {
  detected: 'zkpay-transfer-seen',
  confirmed: 'zkpay-transfer-confirmed',
};

interface Money {
  readonly amountFormatted?: string;
  readonly assetSymbol?: string;
}

/** Anybody can send a worthless token with any amount, so only listed ones get a number and a name. */
function describeMoney({ amount, network, asset }: PaymentTransfer): Money {
  const listed = getAsset(asset);
  if (listed === undefined) return {};
  return {
    amountFormatted: formatAssetAmount(amount, network, asset),
    assetSymbol: listed.symbol,
  };
}

function renderAddress(address: string): string {
  const { groups, index } = markedGroup(address);
  return groups
    .map(escapeHtml)
    .map((group, position) => (position === index ? `<span class="mark">${group}</span>` : group))
    .join(' ');
}

function renderTabs(entries: readonly ChannelEntry[], active: number): string {
  if (entries.length < 2) return '';
  const tabs = entries.map(({ label = '' }, index) => {
    const text = escapeHtml(label === '' ? `Channel ${String(index + 1)}` : label);
    return `<button type="button" class="tab" data-tab="${String(index)}" aria-pressed="${String(index === active)}">${text}</button>`;
  });
  return `<div class="tabs" role="group" aria-label="Network">${tabs.join('')}</div>`;
}

function renderChannel(
  { paymentId, networkName, asset, depositAddress }: ChannelAddress,
  payOrigin: string,
): string {
  const network = escapeHtml(networkName);
  const coin = escapeHtml(asset);
  const page = escapeHtml(new URL(`/p/${paymentId}`, payOrigin).href);
  const qr = renderQrSvg(depositAddress, { label: `QR code for ${networkName} deposit address` });
  return `
    <div class="head">
      <span class="badge">${network} / ${coin}</span>
      <span class="badge" role="status" data-status></span>
    </div>
    <div class="body">
      <div class="qr">${qr}</div>
      <div class="addr-wrap">
        <p class="label">${network} deposit address</p>
        <p class="address">${renderAddress(depositAddress)}</p>
        <div class="row">
          <button type="button" class="btn outline" data-copy>${COPY_LABEL}</button>
          <a class="link" href="${page}" target="_blank" rel="noopener noreferrer">Open full page</a>
        </div>
        <p class="note">No memo or tag needed. Send ${coin} on ${network} only.</p>
      </div>
    </div>
    <div class="transfers" data-transfers></div>`;
}

function renderStatus(payment?: PayerPayment): string {
  if (payment === undefined) return '<span class="dot" aria-hidden="true"></span>Checking';
  const isWaiting = payment.transfers.some(({ status }) => status === 'detected');
  const [dot, label] = isWaiting ? ['confirming', 'Confirming'] : ['live', 'Live'];
  return `<span class="dot ${dot}" aria-hidden="true"></span>${label}`;
}

function renderTransfer(transfer: PaymentTransfer): string {
  const { amountFormatted, assetSymbol } = describeMoney(transfer);
  const money =
    amountFormatted === undefined ? 'Another token' : `+${amountFormatted} ${assetSymbol ?? ''}`;
  const [pill, label] =
    transfer.status === 'confirmed' ? ['ok', 'Confirmed'] : ['pending', 'Confirming'];
  return `<div class="tx"><strong>${escapeHtml(money)}</strong><span class="pill ${pill}">${label}</span></div>`;
}

function renderTransfers({ transfers }: PayerPayment): string {
  return transfers
    .filter(({ status }) => status !== 'dropped')
    .slice(-MOST_TRANSFERS)
    .toReversed()
    .map(renderTransfer)
    .join('');
}

async function copyAddress(button: Element, address: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(address);
    button.textContent = 'Copied';
  } catch {
    button.textContent = 'Select the address to copy it';
  }
  setTimeout(() => {
    button.textContent = COPY_LABEL;
  }, COPY_ANSWER_MS);
}

export class ZkpayChannelElement extends BaseElement {
  static readonly observedAttributes = [
    'payment-id',
    'expected-destination',
    'channels',
    'api-base-url',
    'realtime-base-url',
    'pay-origin',
  ];

  private readonly root = this.attachShadow({ mode: 'open' });
  private ownChannels: ListProperty<ChannelEntry>;
  private active = 0;
  private stopLoading: () => void = () => undefined;

  constructor() {
    super();
    applyStyles(this.root);
  }

  get channels(): ListProperty<ChannelEntry> {
    return this.ownChannels;
  }

  set channels(list: ListProperty<ChannelEntry>) {
    this.ownChannels = list;
    this.active = 0;
    this.reload();
  }

  connectedCallback(): void {
    adoptEarlyProperty(this, 'channels');
    this.reload();
  }

  disconnectedCallback(): void {
    this.stopLoading();
  }

  attributeChangedCallback(): void {
    this.reload();
  }

  private readEntries(): readonly ChannelEntry[] {
    const list = this.ownChannels ?? readText(this, 'channels');
    if (list !== undefined) return parseList<ChannelEntry>(list, 'channels');
    const paymentId = readText(this, 'payment-id');
    return paymentId === undefined ? [] : [{ paymentId }];
  }

  private reload(): void {
    this.stopLoading();
    if (!this.isConnected) return;
    const loading = new AbortController();
    this.stopLoading = () => {
      loading.abort();
    };
    void this.load(loading.signal);
  }

  private async load(signal: AbortSignal): Promise<void> {
    let entries: readonly ChannelEntry[] = [];
    try {
      entries = this.readEntries();
      if (this.active >= entries.length) this.active = 0;
      const entry = entries[this.active];
      this.show(entries, '<p class="note">Checking the payment address...</p>');
      if (entry === undefined) return;

      const channel = await readChannelAddress({
        ...entry,
        expectedDestination: entry.expectedDestination ?? readText(this, 'expected-destination'),
      });
      if (signal.aborted) return;
      this.showChannel(entries, channel);
      this.watch(channel, signal);
    } catch (error: unknown) {
      if (!signal.aborted) this.showError(entries, error);
    }
  }

  private watch({ paymentId }: ChannelAddress, signal: AbortSignal): void {
    const stop = watchZkpayPayment({
      paymentId,
      apiBaseUrl: readText(this, 'api-base-url'),
      realtimeBaseUrl: readText(this, 'realtime-base-url'),
      onUpdate: (payment) => {
        this.fill('[data-status]', renderStatus(payment));
        this.fill('[data-transfers]', renderTransfers(payment));
      },
      onTransfer: (transfer, payment) => {
        const type = TRANSFER_EVENTS[transfer.status];
        if (type === undefined) return;
        const amountSmallestUnits = transfer.amount;
        const money = describeMoney(transfer);
        emit(this, type, { paymentId, transfer, amountSmallestUnits, ...money, payment });
      },
      onError: (error) => {
        emit(this, 'zkpay-error', { error, paymentId });
      },
    });
    signal.addEventListener('abort', stop);
  }

  private show(entries: readonly ChannelEntry[], body: string): void {
    this.root.innerHTML = `<div class="card">${renderTabs(entries, this.active)}${body}</div>`;
    for (const tab of this.root.querySelectorAll('[data-tab]')) {
      tab.addEventListener('click', () => {
        this.active = Number(tab.getAttribute('data-tab'));
        this.reload();
      });
    }
  }

  private showChannel(entries: readonly ChannelEntry[], channel: ChannelAddress): void {
    this.show(
      entries,
      renderChannel(channel, readText(this, 'pay-origin') ?? DEFAULT_ENDPOINTS.pay),
    );
    this.fill('[data-status]', renderStatus());
    const button = this.root.querySelector('[data-copy]');
    button?.addEventListener('click', () => void copyAddress(button, channel.depositAddress));
  }

  private showError(entries: readonly ChannelEntry[], error: unknown): void {
    const text = error instanceof Error ? error.message : 'The payment address could not be checked';
    this.show(entries, `<div class="error" role="alert">${escapeHtml(text)}</div>`);
    emit(this, 'zkpay-error', { error, paymentId: entries[this.active]?.paymentId });
  }

  private fill(selector: string, html: string): void {
    const place = this.root.querySelector(selector);
    if (place !== null) place.innerHTML = html;
  }
}
