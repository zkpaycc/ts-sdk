import { ZkpayChannelElement } from './elements/channel-element.js';
import { ZkpayPayButtonElement } from './elements/pay-button-element.js';

export type { ChannelEntry } from './elements/channel-element.js';
export type { PayOption } from './elements/pay-button-element.js';
export { ZkpayChannelElement, ZkpayPayButtonElement };

const ELEMENTS = {
  'zkpay-channel': ZkpayChannelElement,
  'zkpay-pay-button': ZkpayPayButtonElement,
};

export function registerZkpayElements(): void {
  if (typeof customElements === 'undefined') return;
  for (const [name, element] of Object.entries(ELEMENTS)) {
    if (customElements.get(name) === undefined) customElements.define(name, element);
  }
}
