# `@zkpay/checkout`

Opens the zkpay checkout from your site, follows a payment live, and shows pay buttons and payment addresses. It works with any framework or none, in Chrome 111, Firefox 115, Safari 16.4 and everything newer.

## Install

```sh
npm install @zkpay/checkout
```

Without a bundler, load the browser build. It registers both elements and puts the functions on `zkpayCheckout`:

```html
<script type="module" src="https://unpkg.com/@zkpay/checkout/dist/browser.js"></script>
```

## Open the checkout

Create the payment on your server with [`@zkpay/sdk`](https://github.com/zkpaycc/ts-sdk/tree/main/packages/sdk), then pass its `checkoutUrl` to the browser:

```ts
import { openZkpayCheckout } from '@zkpay/checkout';

openZkpayCheckout({ checkoutUrl: 'https://pay.zkpay.cc/p/zkpay1...' });
```

This leaves your page for the checkout, and the customer comes back to the payment's `redirectUrl`. To keep your page open, use a popup:

```ts
openZkpayCheckout({
  checkoutUrl: 'https://pay.zkpay.cc/p/zkpay1...',
  mode: 'popup',
  onPaid: ({ paymentId }) => console.log('Confirmed', paymentId),
  onDone: () => console.log('Finished, the popup closes'),
  onCancel: () => console.log('The customer went back'),
});
```

When the click still has to create the payment, pass a promise. The popup then opens at the click, shows that the checkout is on its way, and goes on once your server has answered. Browsers block a popup that opens seconds after a click.

```ts
async function createPayment(): Promise<{ checkoutUrl: string }> {
  const response = await fetch('/api/orders', { method: 'POST' });
  if (!response.ok) throw new Error('The order failed');
  return response.json();
}

await openZkpayCheckout({ checkoutUrl: createPayment(), mode: 'popup' });
```

The promise can also be of the link alone. If it fails, the popup closes and `openZkpayCheckout` rejects with the same error. Without a popup, it waits for the link and then redirects.

Ship only when your server says that the payment is paid, by a verified webhook or `isPaid`. Anyone can fake what a browser reports.

| Option | What it does |
| --- | --- |
| `checkoutUrl` or `paymentId` | Which payment to open. One of them is required. `checkoutUrl` can be a promise of the link, or of both in one object. Give both when the link is your own and doesn't contain the payment id |
| `mode` | `'redirect'` by default, or `'popup'`. A window narrower than 640px or a blocked popup still redirects |
| `width`, `height` | The size of the popup, 800 by 760 by default |
| `onReady` | Popup only, like all callbacks: checkout has loaded |
| `onUpdate` | The payment changed, for example to `partial`. The `status` of the message says to what |
| `onSeen`, `onPaid` | The payment was seen on chain, and it is confirmed |
| `onDone`, `onCancel` | The customer finished, or went back. The popup closes |
| `onClose` | The popup is closed, for any reason. It gets the last message of the checkout: a `status` of `partial` means that a part was paid, and `waiting` that zkpay had seen nothing by then. A payment can still be on its way after that, so let the webhook decide, and not this. `closed` of the handle resolves to the same. There is no message when the popup closed before the checkout had loaded |

A popup can't report back if your page sends `Cross-Origin-Opener-Policy: same-origin`, and one that opens before its link redirects your page to the checkout instead. Use `same-origin-allow-popups` there. Then a promised link has to lead straight to the checkout, because a popup that passes through a page of your own with this header can't report back either.

## Follow a payment

`watchZkpayPayment` listens over a WebSocket, and polls the API whenever that is not connected. It returns a function that stops it.

```ts
import { watchZkpayPayment } from '@zkpay/checkout';

const stop = watchZkpayPayment({
  paymentId: 'zkpay1...',
  onSeen: (payment) => console.log('Seen on chain', payment.id),
  onPaid: (payment) => console.log('Confirmed', payment.id),
  onError: (error) => console.error(error),
});
```

`onUpdate` gets every change, and `onTransfer` each transfer. `onError` gets a `TransportError` when the API can't be reached or refuses, and another error when an answer disagrees with the payment id. The watcher goes on after both, but asks less often with each failure, down to once a minute. Nothing checks `deposit_address` here, so don't show that one to a customer. The checkout page and `<zkpay-channel>` compute the address themselves. `pollIntervalMs` is 5000 by default.

## Elements

Register the elements once, or load the browser build, which does it for you:

```ts
import { registerZkpayElements } from '@zkpay/checkout/elements';

registerZkpayElements();
```

`<zkpay-pay-button>` opens the checkout of one payment:

```html
<zkpay-pay-button
  checkout-url="https://pay.zkpay.cc/p/zkpay1..."
  display-amount="25.00"
  asset="USDC"
></zkpay-pay-button>
```

`<zkpay-channel>` shows the address that a customer can pay again and again, with its QR code and the transfers as they arrive:

```html
<zkpay-channel
  payment-id="zkpay1..."
  expected-destination="0x1111111111111111111111111111111111111111"
></zkpay-channel>
```

It computes the address in the browser from the payment id. When the contract is not the zkpay one, or the id doesn't pay `expected-destination`, it shows an error and no address. Always set `expected-destination`, because without it nothing compares the id with your wallet. One without a value is an error, also in `channels`. A channel keeps working after its contract was replaced by a newer one.

| Element | Attributes | Events |
| --- | --- | --- |
| `<zkpay-pay-button>` | `checkout-url` or `payment-id`, `label`, `display-amount`, `asset`, `mode`, `theme`, `disabled`, `options` | `zkpay-seen`, `zkpay-paid`, `zkpay-done`, `zkpay-cancel`, `zkpay-close` (popup only), `zkpay-error` |
| `<zkpay-channel>` | `payment-id`, `expected-destination`, `channels`, `theme` | `zkpay-transfer-seen`, `zkpay-transfer-confirmed`, `zkpay-error` |

`options` is a JSON list of `{ label, network, asset, checkoutUrl }`, and the button then lets the customer choose one. Set as a property, an option can have a `createPayment` instead of the `checkoutUrl`: a function that asks your server for the payment once the customer has chosen, and returns a promise of `{ checkoutUrl }`. `channels` is a JSON list of `{ label, paymentId, expectedDestination }` for a customer with an address on several networks. Both can also be set as properties, and whichever was set last counts. `payment-id` is used when `channels` is empty. A list that can't be read, or an entry without its `paymentId` or its `label`, `network` and `asset`, fires `zkpay-error`.

The `detail` of a transfer event has the `transfer`. Its `match` is `expected` when the money counts for the channel. Anything else is another token or came over another network, and the element says so too. A transfer comes again after a reload, and when the customer goes back to its network. Its `tx_hash` and `source` tell whether you know it.

The `detail` of `zkpay-close` is the last message of the checkout, as for `onClose`, or `null`.

The `detail` of `zkpay-error` has the `error`. When `<zkpay-channel>` can't reach the API, that is a `TransportError`. The address stays, and the element tries again. `theme` is `light`, `dark` or `auto`.

Both elements also take `pay-origin`, and `<zkpay-channel>` takes `api-base-url` and `realtime-base-url`, for a zkpay that runs somewhere else, such as your own test setup. Its checkout needs the page `/p/opening`, where a popup waits for its payment.

Both elements work under a Content Security Policy with `style-src 'self'`. For `<zkpay-channel>` and `watchZkpayPayment`, `connect-src` needs `https://api.zkpay.cc` and `wss://rt.zkpay.cc`. Without the second one they poll. In Vue, set `isCustomElement: (tag) => tag.startsWith('zkpay-')`.

## Docs

- [Checkout and embed](https://docs.zkpay.cc/checkout-and-embed)
- [Framework integrations](https://docs.zkpay.cc/integrations)
- [Payment channels](https://docs.zkpay.cc/payment-channels)
- [Live demo](https://zkpay.cc/demo)

## License

Apache-2.0.
