---
"@zkpay/checkout": minor
"@zkpay/sdk": minor
---

- `import '@zkpay/checkout/browser'` works in an app with a bundler. Bundlers dropped it before.
- `<zkpay-channel>` and `anchorFromRegistry` accept a contract that is closed for new payments, so a channel that exists keeps working.
- `watchZkpayPayment` connects again after its WebSocket closed, polls until then, and checks every answer against the payment id. It reports a failed read to `onError`.
- `<zkpay-channel>` shows the error of an invalid `channels` list, stops following when it leaves the page, and no longer gives a foreign token the name of the channel's asset.
- `openZkpayCheckout` opens only `https:` and `http:` links, and listens only to the window that it opened.
