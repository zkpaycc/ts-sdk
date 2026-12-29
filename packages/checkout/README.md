# `@zkpay/checkout`

Zero-framework browser helpers and custom elements for zkpay v2 checkouts and reusable payment channels.

```sh
npm install @zkpay/checkout
```

Or load the self-contained browser bundle directly from a `<script type="module">` tag with zero bundler required:

```html
<script type="module" src="https://unpkg.com/@zkpay/checkout/dist/browser.js"></script>
```

## Entry points

| Subpath | Contents |
| --- | --- |
| `@zkpay/checkout` | `openZkpayCheckout`, `watchZkpayPayment`, `renderQrSvg` |
| `@zkpay/checkout/elements` | `registerZkpayElements`, `ZkpayChannelElement`, `ZkpayPayButtonElement` |
| `@zkpay/checkout/browser` | Self-contained bundle that registers `<zkpay-channel>` and `<zkpay-pay-button>` automatically |

## Redirect checkout (default) and optional popup mode

`openZkpayCheckout` and `<zkpay-pay-button>` default to full-page redirect (`mode: 'redirect'`) for the cleanest wallet extension focus, mobile support, and back-button behavior. With Fast Return enabled, `pay.zkpay.cc` returns the buyer to your `redirect_url` seconds after the transfer is detected on chain.

```ts
import { openZkpayCheckout, watchZkpayPayment } from '@zkpay/checkout';

// Default: full-page redirect to pay.zkpay.cc
openZkpayCheckout({
  checkoutUrl: 'https://pay.zkpay.cc/p/zkpay1...',
});

// Optional: desktop popup overlay (falls back to redirect on mobile < 640px or blocked popups)
watchZkpayPayment({
  paymentId: 'zkpay1...',
  onSeen: (payment) => console.log('Detected on chain', payment.id),
  onPaid: (payment) => console.log('Confirmed', payment.id),
});

openZkpayCheckout({
  checkoutUrl: 'https://pay.zkpay.cc/p/zkpay1...',
  mode: 'popup',
  onSeen: () => console.log('Buyer can return (Fast Return)'),
  onPaid: () => console.log('Confirmed'),
  onDone: () => console.log('Checkout finished and popup closed'),
});
```

When using `mode: 'popup'`, ensure your merchant page does **not** send `Cross-Origin-Opener-Policy: same-origin` (use `same-origin-allow-popups` or `unsafe-none`) so `window.opener` stays intact across origins, and keep `watchZkpayPayment` running after `onClose` if you want to keep tracking confirmation.

`watchZkpayPayment` connects to `wss://rt.zkpay.cc/v2/payments/{id}/ws` and falls back to polling `GET /v2/payments/{id}` when a socket closes or fails. Always fulfill orders on the server from verified webhooks or `isPaid(await zkpay.getPayment(id))`, never from browser callbacks.

## Custom elements

Register once in JavaScript (`registerZkpayElements()`) or load `@zkpay/checkout/browser`:

```html
<zkpay-pay-button
  payment-id="zkpay1..."
  display-amount="25.00"
  asset="USDC"
></zkpay-pay-button>

<zkpay-channel
  payment-id="zkpay1..."
  expected-destination="0x1111111111111111111111111111111111111111"
></zkpay-channel>
```

- **Local destination verification:** `<zkpay-channel>` decodes the `zkpay1...` payment ID in the browser, verifies the contract anchor against `@zkpay/registry`, compares the embedded recipient against `expected-destination`, and derives the deposit address locally. Mismatches refuse to render an address and emit `zkpay-error`.
- **Strict CSP compatibility:** Shadow DOM styles use constructable stylesheets (`adoptedStyleSheets`) so both elements render cleanly under `style-src 'self'` without `'unsafe-inline'`, falling back to `<style>` only on runtimes that lack `adoptedStyleSheets`.
- **Formatted live transfers:** Incoming transfers are formatted with `@zkpay/registry` decimals (including checksummed EVM CAIP-19 asset IDs) and emit `zkpay-transfer-seen` / `zkpay-transfer-confirmed` events.

In Vue 3, configure `isCustomElement: (tag) => tag.startsWith('zkpay-')` so Vue passes attributes straight through to the custom elements.

## License

Apache-2.0.
