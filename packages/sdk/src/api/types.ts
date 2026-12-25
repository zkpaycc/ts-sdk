import type { components } from './types.gen.js';

type Schemas = components['schemas'];

/** A payment as its payer sees it: in webhooks, in live updates and without your `apiKey`. */
export type PayerPayment = Schemas['PaymentEventPaymentDto'];
export type Payment = Schemas['PaymentResponseDto'] & PayerPayment;
export type PaymentTransfer = Schemas['PayerTransferDto'];
export type PaymentSettlement = Schemas['PayerSettlementDto'];
export type PaymentOwner = Schemas['PaymentOwnerBlockDto'];
export type RegisterPaymentRequest = Schemas['RegisterPaymentRequestDto'];
export type ListPaymentsResponse = Omit<Schemas['PaymentListResponseDto'], 'data'> & {
  readonly data: readonly Payment[];
};
export type ForwardLedgerItem = Schemas['ForwardLedgerItemDto'];
export type ForwardListResponse = Schemas['ForwardListResponseDto'];
export type ApiErrorBody = Schemas['ApiErrorBodyDto'];
