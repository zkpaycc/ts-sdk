import { markedGroup } from '@zkpay/core';
import { DEFAULT_ENDPOINTS, createRegistryClient, getSnapshot } from '@zkpay/registry';
import { formatAssetAmount, type PayerPayment, type PaymentTransfer } from '@zkpay/sdk';
import { escapeHtml } from '../html.js';
import { renderQrSvg } from '../qr.js';
import { watchZkpayPayment } from '../watch.js';
import { readChannelAddress, type ChannelAddress } from './channel-address.js';
import {
  BaseElement,
  adoptEarlyProperty,
  afterChanges,
  emit,
  readList,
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

const registry = createRegistryClient(getSnapshot());

export interface ChannelEntry {
  readonly label?: string | undefined;
  readonly paymentId: string;
  readonly expectedDestination?: string | undefined;
}

interface Money {
  readonly amountFormatted: string;
  readonly assetSymbol: string;
}

/** Anybody can send a worthless token with any amount, so only listed ones get a number and a name. */
function describeMoney({ amount, network, asset }: PaymentTransfer): Money | undefined {
  const listed = registry.getAsset(asset);
  if (listed === undefined) return undefined;
  return {
    amountFormatted: formatAssetAmount(amount, network, asset, registry),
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
    return `<button type="button" class="tab" aria-pressed="${String(index === active)}">${text}</button>`;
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
      <span class="badge" role="status" data-status>${renderStatus()}</span>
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
  const isConfirming = payment.transfers.some(({ status }) => status === 'detected');
  const [dot, label] = isConfirming ? ['confirming', 'Confirming'] : ['live', 'Live'];
  return `<span class="dot ${dot}" aria-hidden="true"></span>${label}`;
}

function nameTransfer(transfer: PaymentTransfer, channelAsset: string): string {
  const money = describeMoney(transfer);
  if (money !== undefined) return `+${money.amountFormatted} ${money.assetSymbol}`;
  return transfer.match === 'expected' ? channelAsset : 'Another token';
}

function renderTransfer(transfer: PaymentTransfer, channelAsset: string): string {
  const [pill, label] =
    transfer.status === 'confirmed' ? ['ok', 'Confirmed'] : ['pending', 'Confirming'];
  return `<div class="tx"><strong>${escapeHtml(nameTransfer(transfer, channelAsset))}</strong><span class="pill ${pill}">${label}</span></div>`;
}

function renderTransfers({ transfers }: PayerPayment, channelAsset: string): string {
  return transfers
    .filter(({ status }) => status !== 'dropped')
    .slice(-MOST_TRANSFERS)
    .toReversed()
    .map((transfer) => renderTransfer(transfer, channelAsset))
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
  private loading = new AbortController();
  private readonly update = afterChanges(() => {
    this.reload();
  });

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
    this.update();
  }

  connectedCallback(): void {
    adoptEarlyProperty(this, 'channels');
    this.update();
  }

  disconnectedCallback(): void {
    this.loading.abort();
  }

  attributeChangedCallback(_name: string, before: string | null, after: string | null): void {
    if (before !== after) this.update();
  }

  private readEntries(): readonly ChannelEntry[] {
    const list = readList(this, 'channels', this.ownChannels);
    if (list !== undefined) return list;
    const paymentId = readText(this, 'payment-id');
    return paymentId === undefined ? [] : [{ paymentId }];
  }

  private reload(): void {
    this.loading.abort();
    if (!this.isConnected) return;
    this.loading = new AbortController();
    void this.load(this.loading.signal);
  }

  private async load(signal: AbortSignal): Promise<void> {
    let entries: readonly ChannelEntry[] = [];
    try {
      entries = this.readEntries();
      if (this.active >= entries.length) this.active = 0;
      const entry = entries[this.active];
      this.show(entries, '<p class="note">Checking the payment address...</p>');
      if (entry === undefined) return;

      const channel = await readChannelAddress(
        entry.paymentId,
        entry.expectedDestination ?? readText(this, 'expected-destination'),
      );
      if (signal.aborted) return;
      this.showChannel(entries, channel);
      this.watch(channel, signal);
    } catch (error: unknown) {
      if (!signal.aborted) this.showError(entries, error);
    }
  }

  private watch({ paymentId, asset }: ChannelAddress, signal: AbortSignal): void {
    const stop = watchZkpayPayment({
      paymentId,
      apiBaseUrl: readText(this, 'api-base-url'),
      realtimeBaseUrl: readText(this, 'realtime-base-url'),
      onUpdate: (payment) => {
        this.fill('[data-status]', renderStatus(payment));
        this.fill('[data-transfers]', renderTransfers(payment, asset));
      },
      onTransfer: (transfer, payment) => {
        const type = TRANSFER_EVENTS[transfer.status];
        if (type === undefined) return;
        emit(this, type, {
          paymentId,
          transfer,
          amountSmallestUnits: transfer.amount,
          ...describeMoney(transfer),
          payment,
        });
      },
      onError: (error) => {
        emit(this, 'zkpay-error', { error, paymentId });
      },
    });
    signal.addEventListener('abort', stop);
  }

  private show(entries: readonly ChannelEntry[], body: string): void {
    this.root.innerHTML = `<div class="card">${renderTabs(entries, this.active)}${body}</div>`;
    for (const [index, tab] of this.root.querySelectorAll('.tab').entries()) {
      tab.addEventListener('click', () => {
        if (index === this.active) return;
        this.active = index;
        this.reload();
      });
    }
  }

  private showChannel(entries: readonly ChannelEntry[], channel: ChannelAddress): void {
    this.show(
      entries,
      renderChannel(channel, readText(this, 'pay-origin') ?? DEFAULT_ENDPOINTS.pay),
    );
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
