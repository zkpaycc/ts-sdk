import { escapeHtml } from '../html.js';
import { openZkpayCheckout, type OpenZkpayCheckoutOptions } from '../popup.js';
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

type CheckoutLink = Pick<OpenZkpayCheckoutOptions, 'checkoutUrl' | 'paymentId'>;

export interface PayOption extends CheckoutLink {
  readonly id: string;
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
  private ownOptions: ListProperty<PayOption>;
  private isBusy = false;
  private readonly update = afterChanges(() => {
    this.render();
  });

  constructor() {
    super();
    applyStyles(this.root);
  }

  get options(): ListProperty<PayOption> {
    return this.ownOptions;
  }

  set options(list: ListProperty<PayOption>) {
    this.ownOptions = list;
    this.update();
  }

  connectedCallback(): void {
    adoptEarlyProperty(this, 'options');
    this.update();
  }

  attributeChangedCallback(_name: string, before: string | null, after: string | null): void {
    if (before !== after) this.update();
  }

  private describe(): string {
    if (this.isBusy) return 'Opening checkout...';
    const amount = readText(this, 'display-amount');
    const asset = readText(this, 'asset');
    const isPriced = amount !== undefined && asset !== undefined;
    return readText(this, 'label') ?? (isPriced ? `Pay ${amount} ${asset}` : 'Pay with zkpay');
  }

  private readOptions(): readonly PayOption[] {
    try {
      return readList(this, 'options', this.ownOptions) ?? [];
    } catch (error: unknown) {
      this.report(error);
      return [];
    }
  }

  private render(): void {
    if (!this.isConnected) return;
    const options = this.readOptions();
    const disabled = this.isBusy || this.hasAttribute('disabled') ? 'disabled' : '';
    this.root.innerHTML = `
      <button type="button" class="btn" data-pay ${disabled}>${escapeHtml(this.describe())}</button>
      <dialog aria-label="Choose network">
        <div class="dialog-head">
          <h2 class="dialog-title">Choose network</h2>
          <button type="button" class="btn outline" data-close>Close</button>
        </div>
        <div class="opt-list">${options.map(renderOption).join('')}</div>
      </dialog>`;

    const dialog = this.root.querySelector('dialog');
    this.onClick('[data-close]', () => dialog?.close());
    this.onClick('[data-pay]', () => {
      if (options.length > 0) dialog?.showModal();
      else void this.pay({});
    });
    for (const [index, option] of options.entries()) {
      this.onClick(`[data-option="${String(index)}"]`, () => {
        dialog?.close();
        void this.pay(option);
      });
    }
  }

  private onClick(selector: string, handle: () => void): void {
    this.root.querySelector(selector)?.addEventListener('click', handle);
  }

  private async pay(option: Partial<PayOption>): Promise<void> {
    try {
      this.open(await this.findLink(option));
    } catch (error: unknown) {
      this.report(error);
    }
  }

  private async findLink({ checkoutUrl, paymentId, createPayment }: Partial<PayOption>): Promise<CheckoutLink> {
    if (checkoutUrl !== undefined || paymentId !== undefined) return { checkoutUrl, paymentId };
    if (createPayment === undefined) {
      return { checkoutUrl: readText(this, 'checkout-url'), paymentId: readText(this, 'payment-id') };
    }
    this.setBusy(true);
    try {
      return await createPayment();
    } finally {
      this.setBusy(false);
    }
  }

  private setBusy(isBusy: boolean): void {
    this.isBusy = isBusy;
    this.render();
  }

  private open(link: CheckoutLink): void {
    const relay = (type: string) => (detail?: unknown) => {
      emit(this, type, detail);
    };
    openZkpayCheckout({
      checkoutUrl: link.checkoutUrl,
      paymentId: link.paymentId,
      payOrigin: readText(this, 'pay-origin'),
      mode: this.getAttribute('mode') === 'popup' ? 'popup' : 'redirect',
      onSeen: relay('zkpay-seen'),
      onPaid: relay('zkpay-paid'),
      onDone: relay('zkpay-done'),
      onCancel: relay('zkpay-cancel'),
      onClose: relay('zkpay-close'),
    });
  }

  private report(error: unknown): void {
    emit(this, 'zkpay-error', { error });
  }
}
