---
'@zkpay/checkout': patch
---

`openZkpayCheckout` takes the promise of a link as `checkoutUrl`. The popup opens at the click, before your server has created the payment, so no browser blocks it. If the promise fails, the popup closes and the call rejects with the same error. `<zkpay-pay-button mode="popup">` opens it at the click too when an option has a `createPayment`.

- `onUpdate` hears of every change of the payment, also when only a part was paid.
- `onClose`, `closed` and the `detail` of `zkpay-close` have the last message of the checkout, which tells how far the payment was when the popup closed.
- The popup is 800 pixels wide by default instead of 480, so that the address and the QR code fit side by side. Set `width: 480` for the old size.
