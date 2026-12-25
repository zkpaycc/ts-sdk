import type { components } from './types.gen.js';

type Schemas = components['schemas'];

export type Payment = Schemas['PaymentResponseDto'];
export type PaymentTransfer = Schemas['PayerTransferDto'];
export type PaymentSettlement = Schemas['PayerSettlementDto'];
export type PaymentOwner = Schemas['PaymentOwnerBlockDto'];
export type RegisterPaymentRequest = Schemas['RegisterPaymentRequestDto'];
export type ListPaymentsResponse = Schemas['PaymentListResponseDto'];
export type ForwardLedgerItem = Schemas['ForwardLedgerItemDto'];
export type ForwardListResponse = Schemas['ForwardListResponseDto'];
export type ApiErrorBody = Schemas['ApiErrorBodyDto'];
/** The payment inside a webhook. */
export type WebhookPayment = Schemas['PaymentEventPaymentDto'];
