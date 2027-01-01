import { markedGroup } from '@zkpay/core';
import { getAsset } from '@zkpay/registry';
import { formatAssetAmount, type PayerPayment, type PaymentTransfer } from '@zkpay/sdk';
import { toPaymentPage } from '../checkout-page.js';
import { escapeHtml } from '../html.js';
import { renderQrSvg } from '../qr.js';
import { watchZkpayPayment } from '../watch.js';
import { readChannelAddress, type ChannelAddress } from './channel-address.js';
import {
  BaseElement,
  adoptEarlyProperty,
  emit,
  isText,
  oncePerBatch,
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

export interface ChannelEntry {
  readonly label?: string | null | undefined;
  readonly paymentId: string;
  readonly expectedDestination?: string;
}

const ENTRY_FIELDS = Object.keys({
  label: true,
  paymentId: true,
  expectedDestination: true,
} satisfies Record<keyof ChannelEntry, true>);

interface Tabs {
  readonly entries: readonly ChannelEntry[];
  readonly active: number;
}

interface Money {
  readonly amountFormatted: string;
  readonly assetSymbol: string;
}

/** Anybody can send a worthless token with any amount, so only listed ones get a number and a name. */
function describeMoney({ amount, network, asset }: PaymentTransfer): Money | undefined {
  const listed = getAsset(asset);
  if (listed === undefined) return undefined;
  return {
    amountFormatted: formatAssetAmount(amount, network, asset),
    assetSymbol: listed.symbol,
  };
}

function renderAddress(address: string): string {
  const { groups, index } = markedGroup(address);
  return groups
    .map(escapeHtml)
    .map((group, position) => `<span${position === index ? ' class="mark"' : ''}>${group}</span>`)
    .join('');
}

function renderTabs(entries: readonly ChannelEntry[], active: number): string {
  if (entries.length < 2) return '';
  const tabs = entries.map(({ label }, index) => {
    const text = escapeHtml(isText(label) ? label : `Channel ${String(index + 1)}`);
    return `<button type="button" class="tab" aria-pressed="${String(index === active)}">${text}</button>`;
  });
  return `<div class="tabs" role="group" aria-label="Network">${tabs.join('')}</div>`;
}

function renderChannel(
  { networkName, asset, depositAddress }: ChannelAddress,
  page: string | undefined,
): string {
  const network = escapeHtml(networkName);
  const coin = escapeHtml(asset);
  const link =
    page === undefined
      ? ''
      : `<a class="link" href="${escapeHtml(page)}" target="_blank" rel="noopener noreferrer">Open full page</a>`;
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
          ${link}
        </div>
        <p class="note">No memo or tag needed. Send ${coin} on ${network} only.</p>
      </div>
    </div>
    <div class="transfers" data-transfers></div>`;
}

function renderStatus(payment?: PayerPayment): string {
  if (payment === undefined) return '<span class="dot" aria-hidden="true"></span>Checking';
  const isConfirming = payment.transfers.some(
    ({ status, match }) => status === 'detected' && match === 'expected',
  );
  const [dot, label] = isConfirming ? ['confirming', 'Confirming'] : ['live', 'Live'];
  return `<span class="dot ${dot}" aria-hidden="true"></span>${label}`;
}

function nameTransfer(transfer: PaymentTransfer, channelAsset: string): string {
  const money = describeMoney(transfer);
  if (money !== undefined) return `+${money.amountFormatted} ${money.assetSymbol}`;
  return transfer.match === 'expected' ? channelAsset : 'Another token';
}

function rateTransfer({ match, status }: PaymentTransfer): readonly [pill: string, label: string] {
  if (match === 'wrong_network') return ['pending', 'Wrong network'];
  if (match !== 'expected') return ['pending', 'Wrong token'];
  return status === 'confirmed' ? ['ok', 'Confirmed'] : ['pending', 'Confirming'];
}

function renderTransfer(transfer: PaymentTransfer, channelAsset: string): string {
  const [pill, label] = rateTransfer(transfer);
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
  private list: ListProperty<ChannelEntry>;
  private activeId: string | undefined;
  private shownSettings: string | undefined;
  private loading = new AbortController();
  private readonly update = oncePerBatch(() => {
    const settings = this.describeSettings();
    if (!this.isConnected || settings === this.shownSettings) return;
    this.shownSettings = settings;
    this.reload();
  });

  constructor() {
    super();
    applyStyles(this.root);
  }

  get channels(): ListProperty<ChannelEntry> {
    return this.list;
  }

  set channels(list: ListProperty<ChannelEntry>) {
    this.list = list;
    this.update();
  }

  connectedCallback(): void {
    adoptEarlyProperty(this, 'channels');
    this.update();
  }

  disconnectedCallback(): void {
    this.shownSettings = undefined;
    this.loading.abort();
  }

  attributeChangedCallback(name: string, _before: string | null, after: string | null): void {
    if (name === 'channels') this.list = after;
    this.update();
  }

  private describeSettings(): string {
    const attributes = ZkpayChannelElement.observedAttributes.map((name) => this.getAttribute(name));
    return JSON.stringify([this.list, attributes], ENTRY_FIELDS);
  }

  private readEntries(): readonly ChannelEntry[] {
    const list = readList('channels', this.list, ['paymentId']);
    const paymentId = readText(this, 'payment-id');
    return list.length > 0 || paymentId === undefined ? list : [{ paymentId }];
  }

  /** An entry that names a wallet without a value is a mistake, and no wish to go without the check. */
  private findExpectedDestination(entry: ChannelEntry): string | undefined {
    if ('expectedDestination' in entry) return entry.expectedDestination ?? '';
    return this.getAttribute('expected-destination') ?? undefined;
  }

  private reload(): void {
    this.loading.abort();
    this.loading = new AbortController();
    void this.load(this.loading.signal);
  }

  private async load(signal: AbortSignal): Promise<void> {
    let tabs: Tabs = { entries: [], active: 0 };
    try {
      const entries = this.readEntries();
      const active = Math.max(0, entries.findIndex(({ paymentId }) => paymentId === this.activeId));
      tabs = { entries, active };
      this.show(tabs, '<p class="note">Checking the payment address...</p>');
      const entry = entries[active];
      if (entry === undefined) return;

      const channel = await readChannelAddress(entry.paymentId, this.findExpectedDestination(entry));
      if (signal.aborted) return;
      this.showChannel(tabs, channel);
      this.watch(channel, signal);
    } catch (error: unknown) {
      if (!signal.aborted) this.showError(tabs, error);
    }
  }

  private watch({ paymentId, asset }: ChannelAddress, signal: AbortSignal): void {
    if (signal.aborted) return;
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

  private show({ entries, active }: Tabs, body: string): void {
    const isOnTab = this.root.activeElement?.matches('.tab') ?? false;
    this.root.innerHTML = `<div class="card">${renderTabs(entries, active)}${body}</div>`;
    const tabs = [...this.root.querySelectorAll<HTMLElement>('.tab')];
    if (isOnTab) tabs[active]?.focus();
    for (const [index, tab] of tabs.entries()) {
      tab.addEventListener('click', () => {
        if (index === active) return;
        this.activeId = entries[index]?.paymentId;
        this.reload();
      });
    }
  }

  private showChannel(tabs: Tabs, channel: ChannelAddress): void {
    this.show(tabs, renderChannel(channel, this.findPage(channel)));
    const button = this.root.querySelector('[data-copy]');
    button?.addEventListener('click', () => void copyAddress(button, channel.depositAddress));
  }

  private findPage({ paymentId }: ChannelAddress): string | undefined {
    try {
      return toPaymentPage(paymentId, readText(this, 'pay-origin')).href;
    } catch (error: unknown) {
      emit(this, 'zkpay-error', { error, paymentId });
      return undefined;
    }
  }

  private showError({ entries, active }: Tabs, error: unknown): void {
    const text = error instanceof Error ? error.message : 'The payment address could not be checked';
    this.show({ entries, active }, `<div class="error" role="alert">${escapeHtml(text)}</div>`);
    emit(this, 'zkpay-error', { error, paymentId: entries[active]?.paymentId });
  }

  private fill(selector: string, html: string): void {
    const place = this.root.querySelector(selector);
    if (place !== null) place.innerHTML = html;
  }
}
