---
"@zkpay/checkout": minor
"@zkpay/sdk": minor
---

`<zkpay-channel>`, `<zkpay-pay-button>` and `watchZkpayPayment` keep working where they stopped before:

- `import '@zkpay/checkout/browser'` works in an app with a bundler. Bundlers dropped it before.
- `<zkpay-channel>` accepts a contract that is closed for new payments, so a channel that exists keeps working. So does `anchorFromRegistry`: ask `isServed` from `@zkpay/registry` before you pay. No payment is created on a closed contract, also not with `anchorOverrides`.
- `watchZkpayPayment` connects again after it lost its WebSocket or the server stopped answering, and polls until it has read the payment once more. It asks less often while the API fails, waits as `Retry-After` says for up to a minute, and ends its request when you stop it.
- An address that somebody selects and copies by hand has no spaces.
- `<zkpay-channel>` keeps the keyboard on the chosen network.
- A popup also reports back when `checkoutUrl` is a link of your own that leads to the checkout. Opening a second checkout ends the first, so each event comes once.
- `<zkpay-channel>` and `<zkpay-pay-button>` report an invalid list or entry with `zkpay-error`. They ignore a list that is equal to the last one, so a page that renders again no longer closes the choice of networks or changes the tab.

What changes for your code:

- The callbacks of `watchZkpayPayment` get a `PayerPayment` instead of a `Payment`. Every answer is checked against the payment id, and text that is no payment id throws.
- Every failed request reaches `onError` and `zkpay-error` as a `TransportError`. HTTP errors were silent before.
- `expected-destination=""` is an error, and so is an entry of `channels` whose `expectedDestination` has no value. Both turned the check off before.
- `<zkpay-channel>` marks money on another network or in another token. The event for a token that zkpay doesn't list has no `amountFormatted` and no `assetSymbol`.
- `element.channels` and `element.options` return what was set last, which is text when that was the attribute.
- `openZkpayCheckout` opens only `https:` and `http:` links, needs a link with a payment id or the `paymentId`, refuses the two when they belong to different payments, and listens only to the window that it opened.
- An option of `<zkpay-pay-button>` without a payment no longer opens the button's own payment.
