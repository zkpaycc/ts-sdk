/**
 * API v2 request and response types derived exclusively from the OpenAPI 3.1.0 generated file
 * (`./types.gen.ts`, `SDK-11`). Zero hand-written DTOs; open enums stay `string`.
 */
import type { components, paths, webhooks } from './types.gen.js';

export type OpenApiPaths = paths;
export type OpenApiComponents = components;
export type OpenApiWebhooks = webhooks;

export type PaymentTransfer = components['schemas']['PayerTransferDto'];
export type PaymentSettlement = components['schemas']['PayerSettlementDto'];
export type PaymentOwner = components['schemas']['PaymentOwnerBlockDto'];
export type Payment = components['schemas']['PaymentResponseDto'];
export type RegisterPaymentRequest = components['schemas']['RegisterPaymentRequestDto'];
export type CreateOrderRequest = components['schemas']['CreateOrderRequestDto'];
export type Order = components['schemas']['OrderResponseDto'];
export type OrderListResponse = components['schemas']['OrderListResponseDto'];
export type ListPaymentsResponse = components['schemas']['PaymentListResponseDto'];
export type ForwardLedgerItem = components['schemas']['ForwardLedgerItemDto'];
export type ForwardListResponse = components['schemas']['ForwardListResponseDto'];
export type ApiErrorBody = components['schemas']['ApiErrorBodyDto'];
export type ApiErrorEnvelope = Partial<components['schemas']['ApiErrorEnvelopeDto']>;
