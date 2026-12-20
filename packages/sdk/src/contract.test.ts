import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NETWORKS, type Snapshot } from '@zkpay/registry';
import { describe, expect, it } from 'vitest';
import {
  ZkpayApiError,
  createZkpay,
  type CreateOrderRequest,
  type OpenApiComponents,
  type Order,
  type Payment,
  type RegisterPaymentRequest,
} from './index.js';

const here = dirname(fileURLToPath(import.meta.url));
const openApiPath = resolve(here, '../openapi/openapi.json');

describe('SDK-11 OpenAPI 3.1.0 generated types & live API contract test', () => {
  it('binds exported SDK DTOs directly to OpenAPI 3.1.0 generated components', () => {
    const raw = JSON.parse(readFileSync(openApiPath, 'utf8')) as {
      openapi: string;
      paths: Record<string, unknown>;
      webhooks: Record<string, unknown>;
      components: { schemas: Record<string, unknown> };
    };
    expect(raw.openapi).toBe('3.1.0');
    expect('/v2/payments' in raw.paths).toBe(true);
    expect('/v2/orders' in raw.paths).toBe(true);
    expect('/v2/forwards' in raw.paths).toBe(true);
    expect('payment.confirmed' in raw.webhooks).toBe(true);
    expect('PaymentResponseDto' in raw.components.schemas).toBe(true);
    expect('OrderResponseDto' in raw.components.schemas).toBe(true);

    // Compile-time equivalence checks: if OpenAPI removes or retypes fields, tsc fails immediately
    const _checkPay: Payment extends OpenApiComponents['schemas']['PaymentResponseDto'] ? true : never = true;
    const _checkOrd: Order extends OpenApiComponents['schemas']['OrderResponseDto'] ? true : never = true;
    const _checkReg: RegisterPaymentRequest extends OpenApiComponents['schemas']['RegisterPaymentRequestDto']
      ? true
      : never = true;
    const _checkCreOrd: CreateOrderRequest extends OpenApiComponents['schemas']['CreateOrderRequestDto']
      ? true
      : never = true;
    expect([_checkPay, _checkOrd, _checkReg, _checkCreOrd]).toEqual([true, true, true, true]);
  });

  const apiBaseUrl = process.env['ZKPAY_CONTRACT_API_URL'];
  const liveApiKey = process.env['ZKPAY_CONTRACT_LIVE_API_KEY'];
  const testApiKey = process.env['ZKPAY_CONTRACT_TEST_API_KEY'];
  const evmDestination = process.env['ZKPAY_CONTRACT_EVM_DESTINATION'];

  const describeLive = apiBaseUrl !== undefined && apiBaseUrl.length > 0 ? describe : describe.skip;

  describeLive('live apps/api contract suite (Postgres 18.6 + Redis 8.12.2)', () => {
    it('registers, reads, lists payments, creates orders, and enforces D-175 key mode isolation against running apps/api', async () => {
      if (
        apiBaseUrl === undefined ||
        liveApiKey === undefined ||
        testApiKey === undefined ||
        evmDestination === undefined
      ) {
        throw new Error('Missing ZKPAY_CONTRACT_* env vars for live contract test');
      }

      // Fetch the exact loaded registry snapshot from the running API server
      const regResp = await fetch(`${apiBaseUrl}/v2/registry`);
      expect(regResp.status).toBe(200);
      const snapshot = (await regResp.json()) as Snapshot;

      const liveSdk = createZkpay({
        apiKey: liveApiKey,
        baseUrl: apiBaseUrl,
        orderSecret: 'contract-test-order-secret-minimum-32-bytes!',
        destinations: { eip155: evmDestination },
        snapshot,
      });

      // 1. Register a live Base Mainnet USDC payment
      const created = await liveSdk.createPayment({
        network: NETWORKS.BASE,
        asset: 'USDC',
        amount: '12.50',
        orderId: `CONTRACT-${String(Date.now())}`,
        merchantReference: 'SDK11-REF-1',
        metadata: { suite: 'sdk-11' },
      });
      expect(created.payment.livemode).toBe(true);
      expect(created.payment.owner?.merchant_reference).toBe('SDK11-REF-1');
      expect(created.payment.amount).toBe('12500000');

      // 2. Read back by digest and verify local decode + deposit match
      const fetched = await liveSdk.getPayment(created.payment.digest);
      expect(fetched.id).toBe(created.payment.id);
      expect(fetched.deposit_address).toBe(created.payment.deposit_address);

      // 3. List payments under live key
      const listed = await liveSdk.listPayments({ limit: 10 });
      expect(listed.data.some((p) => p.digest === created.payment.digest)).toBe(true);

      // 4. Create a multi-payment order against real /v2/orders
      const order = await liveSdk.createOrder({
        orderId: `CONTRACT-ORD-${String(Date.now())}`,
        label: 'SDK-11 Contract Order',
        options: [
          { network: NETWORKS.BASE, asset: 'USDC', amount: '5.00' },
          { network: NETWORKS.ETHEREUM, asset: 'USDC', amount: '5.00' },
        ],
      });
      expect(order.handle).toMatch(/^[0-9A-HJKMNP-TV-Z]{12}$/);
      expect(order.status).toBe('open');
      expect(order.payments).toHaveLength(2);
      expect(order.short_url).toContain(`/o/${order.handle}`);

      // 5. D-175: test key MUST fail with 403 forbidden (key_mode_mismatch) on mainnet
      const testSdk = createZkpay({
        apiKey: testApiKey,
        baseUrl: apiBaseUrl,
        destinations: { eip155: evmDestination },
        snapshot,
      });
      try {
        await testSdk.createPayment({
          network: NETWORKS.BASE,
          asset: 'USDC',
          amount: '1.00',
        });
        expect.fail('Expected 403 key_mode_mismatch');
      } catch (err) {
        expect(err).toBeInstanceOf(ZkpayApiError);
        const apiErr = err as ZkpayApiError;
        expect(apiErr.status).toBe(403);
        expect(apiErr.details?.['reason']).toBe('key_mode_mismatch');
      }
    });
  });
});
