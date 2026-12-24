---
"@zkpay/sdk": patch
---

Update the API types to the current zkpay API. `POST /v2/payments/{id}/prefund` and the merchant alert email are gone, because the API no longer has them. zkpay does not open a deposit's token account for the payer; the payer's transaction does. Each payment listed in a forward has `fee_amount` and `merchant_amount`.
