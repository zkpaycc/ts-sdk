# @zkpay/checkout

## 2.13.0

### Minor Changes

- Pass payment ID anchor into `anchorFromRegistry` so `<zkpay-channel>` accepts future Sui `Registry` shards derived from the listed `Root`.

## 2.12.1

### Patch Changes

- 5e00927: `openZkpayCheckout` takes a promise as `checkoutUrl`, of the link or of `{ checkoutUrl, paymentId }`. The popup opens at the click, before your server has created the payment, while the browser still allows it. If the promise fails, the popup closes and the call rejects with the same error. `<zkpay-pay-button mode="popup">` opens it at the click too when an option has a `createPayment`.
  
  - `onUpdate` hears of every change of the payment, also when only a part was paid.
  - `onClose`, `closed` and the `detail` of `zkpay-close` have the last message of the checkout, which tells how far the payment was when the popup closed. `closed` was a `Promise<void>` before, so a variable of that type needs the new one.
  - An error in your `onClose` goes to `reportError` and no longer stops a new checkout.
  - The popup is 800 pixels wide by default instead of 480, so that the address and the QR code fit side by side. Set `width: 480` for the old size.

## 2.12.0

### Minor Changes

- 6583714: `<zkpay-channel>`, `<zkpay-pay-button>` and `watchZkpayPayment` keep working where they stopped before:
  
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

### Patch Changes

- Updated dependencies [190b24a]
- Updated dependencies [256666b]
- Updated dependencies [f758049]
- Updated dependencies [fddcc18]
- Updated dependencies [6583714]
- Updated dependencies [044c6b2]
  - @zkpay/sdk@2.12.0
  - @zkpay/core@2.12.0
  - @zkpay/registry@2.12.0

## 2.11.0

### Minor Changes

- The packages use a new zkpay contract on Sui testnet, `0xc5917c590dc622e957c1f83c6e888c81be8822aa5111312d7d460eb07f8e1788`. The fees stay in the contract, so the issuer of a coin can't stop a payment to a merchant by blocking the address that gets them.
  
  - Earlier versions don't work with this contract, and this version refuses Sui payments that were made for the one before. Update all five packages together and make new payments.
  - Every payment that goes straight to the contract now changes its shared `Registry`. When too many of them arrive at the same moment, Sui cancels some. That costs only gas and moves no money: pay again, or send the coins to the payment address, which has no such limit.

### Patch Changes

- Updated dependencies
  - @zkpay/core@2.11.0
  - @zkpay/registry@2.11.0
  - @zkpay/sdk@2.11.0

## 2.10.0

### Minor Changes

- Synchronized release with `@zkpay/sdk` and `zkpay-recover` for Sui party-object exclusion and receive-conflict recovery (`SWP-19`).

### Patch Changes

- Updated dependencies
  - @zkpay/sdk@2.10.0
  - @zkpay/core@2.10.0
  - @zkpay/registry@2.10.0

## 2.9.0

### Minor Changes

- The packages use the new zkpay contracts on the testnets:
  
  | Network | Contract |
  | --- | --- |
  | Sepolia, Base Sepolia, BNB testnet | `0xcE00271F04389E6A20b228Fb740EE9d5c7f45EB0` |
  | Solana devnet | `5aWmXKYqdefpqHNAjMrg4pSJVrMP85ikTDQvE4xE4PNq` |
  | Sui testnet | `0x4f25506780b22ca4b606a11bd32e787de3f49a99403f71af7f6c86e6400c0f51` |
  
  - This version refuses payments that were made for the earlier test contracts. `zkpay-recover@2.8.0` still sweeps them.
  - Older versions still use the earlier contracts, so on these networks their `createPayment` fails with `unsupported_anchor`, or with a `DestinationMismatchError` if you set an `apiKey`. Update if you use one of them.

### Patch Changes

- Updated dependencies
  - @zkpay/sdk@2.9.0
  - @zkpay/core@2.9.0
  - @zkpay/registry@2.9.0
