import { escapeHtml } from '../html.js';
import { openZkpayCheckout, toCheckoutUrl, type OpenZkpayCheckoutOptions } from '../popup.js';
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

type CheckoutLink = Pick<OpenZkpayCheckoutOptions, 'checkoutUrl' | 'paymentId'>;

export interface PayOption extends CheckoutLink {
  readonly label: string;
  readonly network: string;
  readonly asset: string;
  readonly createPayment?: (() => Promise<CheckoutLink>) | undefined;
}

function renderOption({ label, network, asset }: PayOption, index: number): string {
  const place = `${escapeHtml(network)} / ${escapeHtml(asset)}`;
  return `<button type="button" class="opt" data-option="${String(index)}"><strong>${escapeHtml(label)}</strong><span>${place}</span></button>`;
}

export class ZkpayPayButtonElement extends BaseElement {
  static readonly observedAttributes = ['label', 'display-amount', 'asset', 'disabled', 'options'];

  private readonly root = this.attachShadow({ mode: 'open' });
  private list: ListProperty<PayOption>;
  private choices: readonly PayOption[] = [];
  private mistake: string | undefined;
  private shown: string | undefined;
  private isBusy = false;
  private readonly update = oncePerBatch(() => {
    if (!this.isConnected) return;
    this.readOptions();
    this.render();
  });

  constructor() {
    super();
    applyStyles(this.root);
  }

  get options(): ListProperty<PayOption> {
    return this.list;
  }

  set options(list: ListProperty<PayOption>) {
    this.list = list;
    this.update();
  }

  connectedCallback(): void {
    adoptEarlyProperty(this, 'options');
    this.update();
  }

  attributeChangedCallback(name: string, _before: string | null, after: string | null): void {
    if (name === 'options') this.list = after;
    this.update();
  }

  private describe(): string {
    if (this.isBusy) return 'Opening checkout...';
    const amount = readText(this, 'display-amount');
    const asset = readText(this, 'asset');
    const isPriced = amount !== undefined && asset !== undefined;
    return readText(this, 'label') ?? (isPriced ? `Pay ${amount} ${asset}` : 'Pay with zkpay');
  }

  private readOptions(): void {
    try {
      this.choices = readList('options', this.list, ['label', 'network', 'asset']);
      this.mistake = undefined;
    } catch (error: unknown) {
      this.choices = [];
      const mistake = String(error);
      if (mistake !== this.mistake) this.report(error);
      this.mistake = mistake;
    }
  }

  private render(): void {
    const disabled = this.isBusy || this.hasAttribute('disabled') ? 'disabled' : '';
    const html = `
      <button type="button" class="btn" data-pay ${disabled}>${escapeHtml(this.describe())}</button>
      <dialog aria-label="Choose network">
        <div class="dialog-head">
          <h2 class="dialog-title">Choose network</h2>
          <button type="button" class="btn outline" data-close>Close</button>
        </div>
        <div class="opt-list">${this.choices.map(renderOption).join('')}</div>
      </dialog>`;
    if (html === this.shown) return;
    this.shown = html;
    this.root.innerHTML = html;

    const dialog = this.root.querySelector('dialog');
    this.onClick('[data-close]', () => dialog?.close());
    this.onClick('[data-pay]', () => {
      if (this.choices.length > 0) dialog?.showModal();
      else void this.pay(this.readOwnLink());
    });
    for (const index of this.choices.keys()) {
      this.onClick(`[data-option="${String(index)}"]`, () => {
        dialog?.close();
        void this.pay(this.choices[index] ?? {});
      });
    }
  }

  private onClick(selector: string, handle: () => void): void {
    this.root.querySelector(selector)?.addEventListener('click', handle);
  }

  private async pay({ checkoutUrl, paymentId, createPayment }: Partial<PayOption>): Promise<void> {
    const settings = this.readSettings();
    try {
      if (createPayment === undefined || isText(checkoutUrl) || isText(paymentId)) {
        openZkpayCheckout({ ...settings, checkoutUrl, paymentId });
        return;
      }
      await openZkpayCheckout({ ...settings, checkoutUrl: this.createLink(createPayment) });
    } catch (error: unknown) {
      this.report(error);
    }
  }

  private readOwnLink(): CheckoutLink {
    return { checkoutUrl: readText(this, 'checkout-url'), paymentId: readText(this, 'payment-id') };
  }

  private async createLink(createPayment: () => Promise<CheckoutLink>): Promise<string> {
    this.setBusy(true);
    try {
      const { checkoutUrl, paymentId } = await createPayment();
      return toCheckoutUrl({ checkoutUrl, paymentId, payOrigin: readText(this, 'pay-origin') });
    } finally {
      this.setBusy(false);
    }
  }

  private setBusy(isBusy: boolean): void {
    this.isBusy = isBusy;
    this.render();
  }

  private readSettings(): Omit<OpenZkpayCheckoutOptions, keyof CheckoutLink> {
    const relay = (type: string) => (detail?: unknown) => {
      emit(this, type, detail);
    };
    return {
      payOrigin: readText(this, 'pay-origin'),
      mode: this.getAttribute('mode') === 'popup' ? 'popup' : 'redirect',
      onSeen: relay('zkpay-seen'),
      onPaid: relay('zkpay-paid'),
      onDone: relay('zkpay-done'),
      onCancel: relay('zkpay-cancel'),
      onClose: relay('zkpay-close'),
    };
  }

  private report(error: unknown): void {
    emit(this, 'zkpay-error', { error });
  }
}
