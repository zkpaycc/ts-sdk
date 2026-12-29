import {
  createAdapterSet,
  decodeId,
  familyNameByCode,
  markedGroup,
  toCaip19,
  toCaip2,
  type DecodedId,
} from '@zkpay/core';
import { bytesEqual } from '@zkpay/core/bytes';
import { DEFAULT_ENDPOINTS, SUI_NETWORK_REF_MAP, createRegistryClient, getSnapshot } from '@zkpay/registry';
import { formatAssetAmount, type Payment, type PaymentTransfer } from '@zkpay/sdk';
import { eip155Adapter } from '@zkpay/sdk/evm';
import { anchorFromRegistry } from '@zkpay/sdk/mint';
import { solanaAdapter } from '@zkpay/sdk/solana';
import { suiAdapter } from '@zkpay/sdk/sui';
import { openZkpayCheckout, type CheckoutMode } from './popup.js';
import { renderQrSvg } from './qr.js';
import { watchZkpayPayment } from './watch.js';

export interface ChannelEntry {
  readonly label?: string | undefined;
  readonly paymentId: string;
  readonly expectedDestination?: string | undefined;
}

export interface PayOption {
  readonly id: string;
  readonly label: string;
  readonly network: string;
  readonly asset: string;
  readonly checkoutUrl?: string | undefined;
  readonly paymentId?: string | undefined;
  readonly createPayment?: (() => Promise<{ readonly checkoutUrl?: string; readonly paymentId?: string }>) | undefined;
}

const DEFAULT_API_BASE_URL = DEFAULT_ENDPOINTS.api;
const DEFAULT_PAY_ORIGIN = DEFAULT_ENDPOINTS.pay;
const DEFAULT_REALTIME_BASE_URL = DEFAULT_ENDPOINTS.realtime;

const adapters = createAdapterSet([eip155Adapter, solanaAdapter, suiAdapter]);
const registry = createRegistryClient(getSnapshot());

const BASE_STYLES = `
:host {
  --zkpay-bg: #ffffff;
  --zkpay-surface: #f7f7f8;
  --zkpay-fg: #09090b;
  --zkpay-muted: #52525b;
  --zkpay-border: #e4e4e7;
  --zkpay-primary: #18181b;
  --zkpay-primary-fg: #fafafa;
  --zkpay-success: #15803d;
  --zkpay-success-bg: #dcfce7;
  --zkpay-warning: #a16207;
  --zkpay-warning-bg: #fef9c3;
  --zkpay-danger: #b91c1c;
  --zkpay-danger-bg: #fee2e2;
  --zkpay-radius: 14px;
  --zkpay-font: ui-sans-serif, system-ui, -apple-system, sans-serif;
  display: block;
  font-family: var(--zkpay-font);
  color: var(--zkpay-fg);
}
:host([theme="dark"]) {
  --zkpay-bg: #0f0f12;
  --zkpay-surface: #18181d;
  --zkpay-fg: #f4f4f5;
  --zkpay-muted: #a1a1aa;
  --zkpay-border: #27272a;
  --zkpay-primary: #f4f4f5;
  --zkpay-primary-fg: #09090b;
  --zkpay-success: #4ade80;
  --zkpay-success-bg: rgba(21,128,61,0.22);
  --zkpay-warning: #facc15;
  --zkpay-warning-bg: rgba(161,98,7,0.22);
  --zkpay-danger: #f87171;
  --zkpay-danger-bg: rgba(185,28,28,0.22);
}
@media (prefers-color-scheme: dark) {
  :host([theme="auto"]), :host(:not([theme])) {
    --zkpay-bg: #0f0f12;
    --zkpay-surface: #18181d;
    --zkpay-fg: #f4f4f5;
    --zkpay-muted: #a1a1aa;
    --zkpay-border: #27272a;
    --zkpay-primary: #f4f4f5;
    --zkpay-primary-fg: #09090b;
    --zkpay-success: #4ade80;
    --zkpay-success-bg: rgba(21,128,61,0.22);
    --zkpay-warning: #facc15;
    --zkpay-warning-bg: rgba(161,98,7,0.22);
    --zkpay-danger: #f87171;
    --zkpay-danger-bg: rgba(185,28,28,0.22);
  }
}
* { box-sizing: border-box; }
.card {
  background: var(--zkpay-bg);
  border: 1px solid var(--zkpay-border);
  border-radius: var(--zkpay-radius);
  padding: 18px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.tab {
  appearance: none;
  border: 1px solid var(--zkpay-border);
  background: var(--zkpay-surface);
  color: var(--zkpay-muted);
  border-radius: 999px;
  padding: 6px 12px;
  font: inherit;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
}
.tab[aria-pressed="true"] {
  background: var(--zkpay-primary);
  color: var(--zkpay-primary-fg);
  border-color: var(--zkpay-primary);
}
.head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}
.badge {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 10px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 600;
  background: var(--zkpay-surface);
  border: 1px solid var(--zkpay-border);
}
.dot {
  width: 8px;
  height: 8px;
  border-radius: 999px;
  background: var(--zkpay-muted);
}
.dot.live { background: var(--zkpay-success); }
.dot.confirming { background: var(--zkpay-warning); }
.body {
  display: grid;
  grid-template-columns: 140px minmax(0, 1fr);
  gap: 16px;
  align-items: center;
}
@media (max-width: 480px) {
  .body { grid-template-columns: 1fr; }
  .qr { max-width: 168px; margin: 0 auto; }
}
.qr {
  width: 100%;
  aspect-ratio: 1;
  border-radius: 10px;
  overflow: hidden;
  border: 1px solid var(--zkpay-border);
  background: #ffffff;
}
.qr svg { display: block; width: 100%; height: 100%; }
.addr-wrap {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
}
.label { font-size: 12px; font-weight: 500; color: var(--zkpay-muted); margin: 0; }
.address {
  margin: 0;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 13px;
  line-height: 1.6;
  background: var(--zkpay-surface);
  border: 1px solid var(--zkpay-border);
  border-radius: 10px;
  padding: 10px 12px;
  overflow-wrap: anywhere;
}
.mark {
  background: color-mix(in srgb, var(--zkpay-primary) 12%, transparent);
  border-bottom: 2px solid var(--zkpay-primary);
  border-radius: 3px;
  padding: 0 2px;
  font-weight: 700;
}
.row { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; }
.btn {
  appearance: none;
  border: 1px solid var(--zkpay-primary);
  background: var(--zkpay-primary);
  color: var(--zkpay-primary-fg);
  border-radius: 10px;
  padding: 9px 14px;
  font: inherit;
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  min-height: 40px;
}
.btn:disabled { opacity: 0.55; cursor: not-allowed; }
.btn.outline {
  background: transparent;
  color: var(--zkpay-fg);
  border-color: var(--zkpay-border);
}
.link {
  color: var(--zkpay-fg);
  font-size: 13px;
  font-weight: 500;
  text-decoration: underline;
  text-underline-offset: 3px;
}
.note { margin: 0; font-size: 12px; color: var(--zkpay-muted); }
.error {
  border-radius: 10px;
  background: var(--zkpay-danger-bg);
  color: var(--zkpay-danger);
  padding: 12px;
  font-size: 13px;
  font-weight: 500;
}
.transfers {
  border-top: 1px solid var(--zkpay-border);
  padding-top: 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.tx {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  padding: 8px 10px;
  border-radius: 8px;
  background: var(--zkpay-surface);
}
.pill {
  font-size: 11px;
  font-weight: 600;
  padding: 2px 8px;
  border-radius: 999px;
}
.pill.ok { background: var(--zkpay-success-bg); color: var(--zkpay-success); }
.pill.pending { background: var(--zkpay-warning-bg); color: var(--zkpay-warning); }
dialog {
  border: 1px solid var(--zkpay-border);
  border-radius: var(--zkpay-radius);
  background: var(--zkpay-bg);
  color: var(--zkpay-fg);
  padding: 18px;
  max-width: 380px;
  width: calc(100% - 32px);
}
dialog::backdrop { background: rgba(0, 0, 0, 0.45); }
.dialog-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 12px;
}
.dialog-title { font-size: 16px; font-weight: 600; margin: 0; }
.opt-list { display: flex; flex-direction: column; gap: 8px; }
.opt {
  appearance: none;
  width: 100%;
  text-align: start;
  border: 1px solid var(--zkpay-border);
  background: var(--zkpay-surface);
  color: var(--zkpay-fg);
  border-radius: 10px;
  padding: 12px;
  font: inherit;
  cursor: pointer;
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
}
.opt strong { font-size: 14px; }
.opt span { font-size: 12px; color: var(--zkpay-muted); }
`;

let sharedSheet: CSSStyleSheet | null | undefined;

function applyShadowStyles(root: ShadowRoot): string {
  if (sharedSheet === undefined) {
    if (
      typeof CSSStyleSheet === 'function' &&
      'replaceSync' in CSSStyleSheet.prototype &&
      'adoptedStyleSheets' in root
    ) {
      try {
        const sheet = new CSSStyleSheet();
        sheet.replaceSync(BASE_STYLES);
        sharedSheet = sheet;
      } catch {
        sharedSheet = null;
      }
    } else {
      sharedSheet = null;
    }
  }
  if (sharedSheet !== null && 'adoptedStyleSheets' in root) {
    if (!root.adoptedStyleSheets.includes(sharedSheet)) {
      root.adoptedStyleSheets = [...root.adoptedStyleSheets, sharedSheet];
    }
    return '';
  }
  return `<style>${BASE_STYLES}</style>`;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function formatGroupedAddress(address: string): string {
  const { groups, index } = markedGroup(address);
  return groups
    .map((group, position) =>
      position === index ? `<span class="mark">${escapeHtml(group)}</span>` : escapeHtml(group),
    )
    .join(' ');
}

interface VerifiedChannel {
  readonly paymentId: string;
  readonly decoded: DecodedId;
  readonly networkCaip2: string;
  readonly networkName: string;
  readonly assetSymbol: string;
  readonly depositAddress: string;
}

function verifyChannel(paymentId: string, expectedDestination?: string): VerifiedChannel {
  const decoded = decodeId(paymentId);
  const family = familyNameByCode(decoded.fields.family);
  if (family === undefined) throw new Error('Unsupported network family');
  const adapter = adapters.forId(decoded);
  const networkCaip2 = toCaip2(decoded.fields.family, decoded.fields.networkRef, SUI_NETWORK_REF_MAP);
  if (networkCaip2 === undefined) throw new Error('Unknown network in payment id');
  const network = registry.getNetwork(networkCaip2);
  if (network === undefined) throw new Error(`Unknown network ${networkCaip2}`);
  if (expectedDestination !== undefined && expectedDestination.trim() !== '') {
    const expectedBytes = adapter.parseAddress(expectedDestination.trim());
    if (!bytesEqual(expectedBytes, decoded.fields.destination)) {
      throw new Error('This payment id does not pay the expected wallet');
    }
  }
  const anchor = anchorFromRegistry(
    registry.getSnapshot(),
    family,
    decoded.fields.scheme,
    networkCaip2,
  );
  if (!bytesEqual(anchor.anchor, decoded.fields.anchor)) {
    throw new Error('This payment id does not belong to a zkpay contract that is open for payments');
  }
  const caip19 = toCaip19(
    decoded.fields.family,
    decoded.fields.networkRef,
    decoded.terms.asset,
    SUI_NETWORK_REF_MAP,
  );
  const matchedAsset = caip19 === undefined ? undefined : registry.getAsset(caip19);
  return {
    paymentId: paymentId.toLowerCase(),
    decoded,
    networkCaip2,
    networkName: network.name,
    assetSymbol: matchedAsset?.symbol ?? 'Asset',
    depositAddress: '',
    ...({ anchor } as object),
  };
}

async function resolveVerifiedChannel(
  paymentId: string,
  expectedDestination?: string,
): Promise<VerifiedChannel> {
  const base = verifyChannel(paymentId, expectedDestination);
  const adapter = adapters.forId(base.decoded);
  const anchor = (base as VerifiedChannel & { readonly anchor: Parameters<typeof adapter.deriveDeposit>[1] }).anchor;
  const deposit = await adapter.deriveDeposit(base.decoded, anchor);
  return {
    paymentId: base.paymentId,
    decoded: base.decoded,
    networkCaip2: base.networkCaip2,
    networkName: base.networkName,
    assetSymbol: base.assetSymbol,
    depositAddress: deposit.address,
  };
}

// eslint-disable-next-line @typescript-eslint/no-extraneous-class
const BaseElement: typeof HTMLElement = typeof HTMLElement === 'function' ? HTMLElement : (class {} as typeof HTMLElement);

export class ZkpayChannelElement extends BaseElement {
  static observedAttributes = [
    'payment-id',
    'expected-destination',
    'channels',
    'api-base-url',
    'realtime-base-url',
    'pay-origin',
    'theme',
  ];

  private readonly root: ShadowRoot;
  private channelList: readonly ChannelEntry[] = [];
  private activeIndex = 0;
  private stopWatching: (() => void) | undefined;
  private latestPayment: Payment | undefined;
  private activeChannel: VerifiedChannel | undefined;
  private errorMessage: string | undefined;
  private copied = false;
  private renderToken = 0;

  constructor() {
    super();
    this.root = this.attachShadow({ mode: 'open' });
  }

  get channels(): readonly ChannelEntry[] {
    return this.channelList;
  }

  set channels(value: readonly ChannelEntry[]) {
    this.channelList = value;
    this.activeIndex = 0;
    void this.loadActive();
  }

  connectedCallback(): void {
    this.syncChannelsFromAttributes();
    void this.loadActive();
  }

  disconnectedCallback(): void {
    this.stopWatching?.();
    this.stopWatching = undefined;
  }

  attributeChangedCallback(): void {
    if (!this.isConnected) return;
    this.syncChannelsFromAttributes();
    void this.loadActive();
  }

  private syncChannelsFromAttributes(): void {
    const raw = this.getAttribute('channels');
    if (raw !== null && raw.trim() !== '') {
      try {
        const parsed = JSON.parse(raw) as ChannelEntry[];
        if (Array.isArray(parsed)) {
          this.channelList = parsed;
          return;
        }
      } catch {
        this.errorMessage = 'Invalid channels attribute JSON';
      }
    }
    const id = this.getAttribute('payment-id');
    if (id !== null && id.trim() !== '') {
      this.channelList = [
        {
          paymentId: id.trim(),
          expectedDestination: this.getAttribute('expected-destination') ?? undefined,
        },
      ];
    }
  }

  private async loadActive(): Promise<void> {
    this.stopWatching?.();
    this.stopWatching = undefined;
    this.latestPayment = undefined;
    this.activeChannel = undefined;
    this.errorMessage = undefined;
    this.copied = false;

    const entry = this.channelList[this.activeIndex] ?? this.channelList[0];
    if (entry === undefined) {
      this.render();
      return;
    }

    const token = ++this.renderToken;
    this.render();

    try {
      const verified = await resolveVerifiedChannel(
        entry.paymentId,
        entry.expectedDestination ?? this.getAttribute('expected-destination') ?? undefined,
      );
      if (token !== this.renderToken) return;
      this.activeChannel = verified;
      this.render();

      const apiBaseUrl = this.getAttribute('api-base-url') ?? DEFAULT_API_BASE_URL;
      const realtimeBaseUrl = this.getAttribute('realtime-base-url') ?? DEFAULT_REALTIME_BASE_URL;
      this.stopWatching = watchZkpayPayment({
        paymentId: verified.paymentId,
        apiBaseUrl,
        realtimeBaseUrl,
        onUpdate: (payment) => {
          if (token !== this.renderToken) return;
          this.latestPayment = payment;
          this.render();
        },
        onTransfer: (transfer, payment) => {
          this.emitTransferEvent(verified, transfer, payment);
        },
        onError: (error) => {
          this.dispatchEvent(new CustomEvent('zkpay-error', { detail: { error }, bubbles: true, composed: true }));
        },
      });
    } catch (error) {
      if (token !== this.renderToken) return;
      this.errorMessage = error instanceof Error ? error.message : 'Unable to verify payment channel';
      this.render();
      this.dispatchEvent(
        new CustomEvent('zkpay-error', {
          detail: { error, paymentId: entry.paymentId },
          bubbles: true,
          composed: true,
        }),
      );
    }
  }

  private emitTransferEvent(
    channel: VerifiedChannel,
    transfer: PaymentTransfer,
    payment: Payment,
  ): void {
    const eventName =
      transfer.status === 'confirmed'
        ? 'zkpay-transfer-confirmed'
        : transfer.status === 'detected'
          ? 'zkpay-transfer-seen'
          : undefined;
    if (eventName === undefined) return;
    let amountFormatted: string;
    try {
      amountFormatted = formatAssetAmount(
        transfer.amount,
        channel.networkCaip2,
        transfer.asset,
        registry,
      );
    } catch {
      amountFormatted = transfer.amount;
    }
    this.dispatchEvent(
      new CustomEvent(eventName, {
        detail: {
          paymentId: channel.paymentId,
          transfer,
          amountSmallestUnits: transfer.amount,
          amountFormatted,
          assetSymbol: channel.assetSymbol,
          payment,
        },
        bubbles: true,
        composed: true,
      }),
    );
  }

  private render(): void {
    const channel = this.activeChannel;
    const payOrigin = (this.getAttribute('pay-origin') ?? DEFAULT_PAY_ORIGIN).replace(/\/+$/, '');
    const tabsHtml =
      this.channelList.length > 1
        ? `<div class="tabs" role="group" aria-label="Network">${this.channelList
            .map(
              (entry, idx) =>
                `<button type="button" class="tab" data-idx="${String(idx)}" aria-pressed="${idx === this.activeIndex ? 'true' : 'false'}">${escapeHtml(entry.label ?? `Channel ${String(idx + 1)}`)}</button>`,
            )
            .join('')}</div>`
        : '';

    let bodyHtml: string;
    if (this.errorMessage !== undefined) {
      bodyHtml = `<div class="error" role="alert">${escapeHtml(this.errorMessage)}</div>`;
    } else if (channel === undefined) {
      bodyHtml = `<p class="note">Checking the payment address...</p>`;
    } else {
      const transfers = (this.latestPayment?.transfers ?? []).filter((tx) => tx.status !== 'dropped');
      const hasPending = transfers.some((tx) => tx.status === 'detected');
      const statusClass = this.latestPayment === undefined ? '' : hasPending ? 'confirming' : 'live';
      const statusLabel =
        this.latestPayment === undefined ? 'Checking' : hasPending ? 'Confirming' : 'Live';
      const qr = renderQrSvg(channel.depositAddress, {
        label: `QR code for ${channel.networkName} deposit address`,
      });
      const transferRows =
        transfers.length === 0
          ? ''
          : `<div class="transfers">${transfers
              .slice(-5)
              .reverse()
              .map((tx) => {
                let amount: string;
                try {
                  amount = formatAssetAmount(tx.amount, channel.networkCaip2, tx.asset, registry);
                } catch {
                  amount = tx.amount;
                }
                const pillClass = tx.status === 'confirmed' ? 'ok' : 'pending';
                const pillLabel = tx.status === 'confirmed' ? 'Confirmed' : 'Confirming';
                return `<div class="tx"><strong>+${escapeHtml(amount)} ${escapeHtml(channel.assetSymbol)}</strong><span class="pill ${pillClass}">${pillLabel}</span></div>`;
              })
              .join('')}</div>`;
      bodyHtml = `
        <div class="head">
          <span class="badge">${escapeHtml(channel.networkName)} / ${escapeHtml(channel.assetSymbol)}</span>
          <span class="badge"><span class="dot ${statusClass}" aria-hidden="true"></span>${statusLabel}</span>
        </div>
        <div class="body">
          <div class="qr">${qr}</div>
          <div class="addr-wrap">
            <p class="label">${escapeHtml(channel.networkName)} deposit address</p>
            <p class="address" data-address>${formatGroupedAddress(channel.depositAddress)}</p>
            <div class="row">
              <button type="button" class="btn outline" data-copy>${this.copied ? 'Copied' : 'Copy address'}</button>
              <a class="link" href="${escapeHtml(`${payOrigin}/p/${channel.paymentId}`)}" target="_blank" rel="noopener noreferrer">Open full page</a>
            </div>
            <p class="note">No memo or tag needed. Send ${escapeHtml(channel.assetSymbol)} on ${escapeHtml(channel.networkName)} only.</p>
          </div>
        </div>
        ${transferRows}
      `;
    }

    this.root.innerHTML = `${applyShadowStyles(this.root)}<div class="card">${tabsHtml}${bodyHtml}</div>`;

    for (const btn of this.root.querySelectorAll<HTMLButtonElement>('[data-idx]')) {
      btn.addEventListener('click', () => {
        const idx = Number(btn.getAttribute('data-idx'));
        if (Number.isInteger(idx) && idx !== this.activeIndex) {
          this.activeIndex = idx;
          void this.loadActive();
        }
      });
    }

    const copyBtn = this.root.querySelector<HTMLButtonElement>('[data-copy]');
    if (copyBtn !== null && channel !== undefined) {
      copyBtn.addEventListener('click', () => {
        void navigator.clipboard.writeText(channel.depositAddress).then(() => {
          this.copied = true;
          this.render();
          window.setTimeout(() => {
            this.copied = false;
            this.render();
          }, 2_000);
        });
      });
    }
  }
}

export class ZkpayPayButtonElement extends BaseElement {
  static observedAttributes = [
    'label',
    'display-amount',
    'asset',
    'checkout-url',
    'payment-id',
    'pay-origin',
    'mode',
    'theme',
    'disabled',
    'options',
  ];

  private readonly root: ShadowRoot;
  private optionList: readonly PayOption[] = [];
  private busy = false;

  constructor() {
    super();
    this.root = this.attachShadow({ mode: 'open' });
  }

  get options(): readonly PayOption[] {
    return this.optionList;
  }

  set options(value: readonly PayOption[]) {
    this.optionList = value;
    this.render();
  }

  connectedCallback(): void {
    this.syncOptionsFromAttribute();
    this.render();
  }

  attributeChangedCallback(name?: string): void {
    if (name === 'options') this.syncOptionsFromAttribute();
    if (this.isConnected) this.render();
  }

  private syncOptionsFromAttribute(): void {
    const raw = this.getAttribute('options');
    if (raw === null || raw.trim() === '') return;
    try {
      const parsed = JSON.parse(raw) as PayOption[];
      if (Array.isArray(parsed)) this.optionList = parsed;
    } catch {
      this.optionList = [];
    }
  }

  private launch(target: { readonly checkoutUrl?: string | undefined; readonly paymentId?: string | undefined }): void {
    const rawMode = this.getAttribute('mode');
    const mode: CheckoutMode = rawMode === 'popup' ? 'popup' : 'redirect';
    openZkpayCheckout({
      checkoutUrl: target.checkoutUrl,
      paymentId: target.paymentId,
      payOrigin: this.getAttribute('pay-origin') ?? undefined,
      mode,
      onSeen: (detail) => {
        this.dispatchEvent(new CustomEvent('zkpay-seen', { detail, bubbles: true, composed: true }));
      },
      onPaid: (detail) => {
        this.dispatchEvent(new CustomEvent('zkpay-paid', { detail, bubbles: true, composed: true }));
      },
      onDone: (detail) => {
        this.dispatchEvent(new CustomEvent('zkpay-done', { detail, bubbles: true, composed: true }));
      },
      onCancel: (detail) => {
        this.dispatchEvent(new CustomEvent('zkpay-cancel', { detail, bubbles: true, composed: true }));
      },
      onClose: () => {
        this.dispatchEvent(new CustomEvent('zkpay-close', { bubbles: true, composed: true }));
      },
    });
  }

  private async chooseOption(option: PayOption): Promise<void> {
    if (option.checkoutUrl !== undefined || option.paymentId !== undefined) {
      this.launch({ checkoutUrl: option.checkoutUrl, paymentId: option.paymentId });
      return;
    }
    if (option.createPayment === undefined) return;
    this.busy = true;
    this.render();
    try {
      const created = await option.createPayment();
      this.launch({ checkoutUrl: created.checkoutUrl, paymentId: created.paymentId });
    } catch (error) {
      this.dispatchEvent(new CustomEvent('zkpay-error', { detail: { error }, bubbles: true, composed: true }));
    } finally {
      this.busy = false;
      this.render();
    }
  }

  private render(): void {
    const amount = this.getAttribute('display-amount');
    const asset = this.getAttribute('asset');
    const defaultLabel =
      amount !== null && asset !== null ? `Pay ${amount} ${asset}` : 'Pay with zkpay';
    const label = this.getAttribute('label') ?? defaultLabel;
    const isDisabled = this.hasAttribute('disabled') || this.busy;
    const optionsHtml = this.optionList
      .map(
        (opt, idx) =>
          `<button type="button" class="opt" data-opt="${String(idx)}"><strong>${escapeHtml(opt.label)}</strong><span>${escapeHtml(opt.network)} / ${escapeHtml(opt.asset)}</span></button>`,
      )
      .join('');

    this.root.innerHTML = `
      ${applyShadowStyles(this.root)}
      <button type="button" class="btn" data-trigger ${isDisabled ? 'disabled' : ''}>${escapeHtml(this.busy ? 'Opening checkout...' : label)}</button>
      <dialog data-dialog>
        <div class="dialog-head">
          <h2 class="dialog-title">Choose network</h2>
          <button type="button" class="btn outline" data-close>Close</button>
        </div>
        <div class="opt-list">${optionsHtml}</div>
      </dialog>
    `;

    const trigger = this.root.querySelector<HTMLButtonElement>('[data-trigger]');
    const dialog = this.root.querySelector<HTMLDialogElement>('[data-dialog]');
    const closeBtn = this.root.querySelector<HTMLButtonElement>('[data-close]');

    trigger?.addEventListener('click', () => {
      if (this.optionList.length > 0 && dialog !== null) {
        if (typeof dialog.showModal === 'function') dialog.showModal();
        else dialog.setAttribute('open', '');
        return;
      }
      this.launch({
        checkoutUrl: this.getAttribute('checkout-url') ?? undefined,
        paymentId: this.getAttribute('payment-id') ?? undefined,
      });
    });

    closeBtn?.addEventListener('click', () => {
      if (dialog === null) return;
      if (typeof dialog.close === 'function') dialog.close();
      else dialog.removeAttribute('open');
    });

    for (const optBtn of this.root.querySelectorAll<HTMLButtonElement>('[data-opt]')) {
      optBtn.addEventListener('click', () => {
        const idx = Number(optBtn.getAttribute('data-opt'));
        const opt = this.optionList[idx];
        if (opt === undefined) return;
        if (dialog !== null) {
          if (typeof dialog.close === 'function') dialog.close();
          else dialog.removeAttribute('open');
        }
        void this.chooseOption(opt);
      });
    }
  }
}

export function registerZkpayElements(): void {
  if (typeof customElements === 'undefined') return;
  if (customElements.get('zkpay-channel') === undefined) {
    customElements.define('zkpay-channel', ZkpayChannelElement);
  }
  if (customElements.get('zkpay-pay-button') === undefined) {
    customElements.define('zkpay-pay-button', ZkpayPayButtonElement);
  }
}
