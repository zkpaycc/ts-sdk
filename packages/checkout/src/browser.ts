import { formatAssetAmount, isDetectedInFull, isPaid, parseAssetAmount } from '@zkpay/sdk';
import {
  ZkpayChannelElement,
  ZkpayPayButtonElement,
  registerZkpayElements,
} from './elements.js';
import { openZkpayCheckout } from './popup.js';
import { renderQrSvg } from './qr.js';
import { watchZkpayPayment } from './watch.js';

export {
  ZkpayChannelElement,
  ZkpayPayButtonElement,
  formatAssetAmount,
  isDetectedInFull,
  isPaid,
  openZkpayCheckout,
  parseAssetAmount,
  registerZkpayElements,
  renderQrSvg,
  watchZkpayPayment,
};

registerZkpayElements();

const api = {
  openZkpayCheckout,
  watchZkpayPayment,
  parseAssetAmount,
  formatAssetAmount,
  isPaid,
  isDetectedInFull,
  renderQrSvg,
  registerZkpayElements,
};

(globalThis as { zkpayCheckout?: typeof api }).zkpayCheckout = api;
