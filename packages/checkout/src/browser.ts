import { registerZkpayElements } from './elements.js';
import * as checkout from './index.js';

export * from './elements.js';
export * from './index.js';

registerZkpayElements();
Object.assign(globalThis, { zkpayCheckout: { ...checkout, registerZkpayElements } });
