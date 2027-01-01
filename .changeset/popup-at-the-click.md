---
'@zkpay/checkout': patch
---

`openZkpayCheckout` takes the promise of a link as `checkoutUrl`. The popup opens at the click, before your server has created the payment, so no browser blocks it. If the promise fails, the popup closes and the call rejects with the same error.

- `onUpdate` hears of every change of the payment, also when only a part was paid.
- `onClose`, `closed` and the `detail` of `zkpay-close` have the last message of the checkout, which tells whether the customer paid nothing, a part or everything.
- The popup is 800 pixels wide by default instead of 480, so that the address and the QR code fit side by side. Set `width: 480` for the old size.
