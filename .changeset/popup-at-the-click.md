---
'@zkpay/checkout': patch
---

`openZkpayCheckout` takes a promise as `checkoutUrl`, of the link or of `{ checkoutUrl, paymentId }`. The popup opens at the click, before your server has created the payment, while the browser still allows it. If the promise fails, the popup closes and the call rejects with the same error. `<zkpay-pay-button mode="popup">` opens it at the click too when an option has a `createPayment`.

- `onUpdate` hears of every change of the payment, also when only a part was paid.
- `onClose`, `closed` and the `detail` of `zkpay-close` have the last message of the checkout, which tells how far the payment was when the popup closed. `closed` was a `Promise<void>` before, so a variable of that type needs the new one.
- An error in your `onClose` goes to `reportError` and no longer stops a new checkout.
- The popup is 800 pixels wide by default instead of 480, so that the address and the QR code fit side by side. Set `width: 480` for the old size.
