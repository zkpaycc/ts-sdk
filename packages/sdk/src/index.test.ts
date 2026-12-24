import fs from 'node:fs';
import path from 'node:path';
import { build as esbuild } from 'esbuild';
import { describe, expect, it, vi } from 'vitest';
import {
  AddressError,
  CORE_TERM_TAGS,
  FAMILY_CODES,
  UnsupportedAnchorError,
  decodeId,
  encodeId,
  type Eip155Reader,
} from '@zkpay/core';
import {
  formatEip55Address,
  schemeConstants as evmSchemeConstants,
} from '@zkpay/family-evm';
import {
  formatSolanaAddress,
  schemeConstants as solanaSchemeConstants,
} from '@zkpay/family-solana';
import {
  formatSuiAddress,
  schemeConstants as suiSchemeConstants,
} from '@zkpay/family-sui';
import { getSnapshot, type Snapshot } from '@zkpay/registry';
import {
  API_ERROR_CODES,
  AmountError,
  DestinationMismatchError,
  DestinationRefusedError,
  NETWORKS,
  SDK_LAUNCH_FAMILIES,
  SdkConfigError,
  ZkpayApiError,
  anchorFromRegistry,
  createZkpay,
  formatAmount,
  mintId,
  parseAmount,
  type Order,
  type Payment,
} from './index.js';
import { ApiTransport } from './api/client.js';

const EVM_DEST = formatEip55Address(new Uint8Array(20).fill(0x11));
const EVM_FOREIGN_DEST = formatEip55Address(new Uint8Array(20).fill(0x99));
const SOL_DEST = formatSolanaAddress(new Uint8Array(32).fill(0x22));
const SUI_DEST = formatSuiAddress(new Uint8Array(32).fill(0x33));

const SOL_PROGRAM = formatSolanaAddress(new Uint8Array(32).fill(0x77));
const SUI_REGISTRY = formatSuiAddress(new Uint8Array(32).fill(0x88));

const TEST_ORDER_SECRET = 'super-secret-merchant-hmac-key-at-least-32-bytes!';

function makeActiveLaunchSnapshot(): Snapshot {
  const base = getSnapshot();
  const factory = evmSchemeConstants().factory;
  const evmTreasury = evmSchemeConstants().treasury;
  const solTreasury = solanaSchemeConstants().treasury;
  const suiTreasury = suiSchemeConstants().treasury;

  const activeDeployments = base.schemeDeployments.map((dep) => {
    if (dep.scheme === 'eip155/1') {
      return {
        ...dep,
        anchor: factory,
        status: 'active' as const,
        deployTx: '0x00',
        deployBlock: 1,
        treasury: evmTreasury,
      };
    }
    return dep;
  });

  return {
    ...base,
    schemeDeployments: [
      ...activeDeployments,
      {
        caip2: NETWORKS.SOLANA_MAINNET,
        scheme: 'solana/1',
        anchor: SOL_PROGRAM,
        status: 'active',
        deployTx: '1111',
        deployBlock: 1,
        treasury: solTreasury,
      },
      {
        caip2: NETWORKS.SUI_MAINNET,
        scheme: 'sui/1',
        anchor: SUI_REGISTRY,
        status: 'active',
        deployTx: '0x00',
        deployBlock: 1,
        treasury: suiTreasury,
      },
    ],
  };
}

function withSuiMainnetTreasury(treasury: string): Snapshot {
  const snapshot = makeActiveLaunchSnapshot();
  return {
    ...snapshot,
    schemeDeployments: snapshot.schemeDeployments.map((dep) =>
      dep.caip2 === NETWORKS.SUI_MAINNET ? { ...dep, treasury } : dep,
    ),
  };
}

function stubPaymentResponse(params: {
  readonly id: string;
  readonly digest: string;
  readonly ref: string;
  readonly depositAddress: string;
  readonly network?: string;
  readonly asset?: string;
  readonly amount?: string | null;
}): Payment {
  return {
    id: params.id,
    digest: params.digest,
    ref: params.ref,
    scheme: 'eip155/1',
    network: params.network ?? NETWORKS.BASE,
    anchor: `${NETWORKS.BASE}:${evmSchemeConstants().factory}`,
    destination: `${NETWORKS.BASE}:${EVM_DEST}`,
    deposit_address: params.depositAddress,
    asset: params.asset ?? `${NETWORKS.BASE}/erc20:0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913`,
    amount: params.amount ?? '25000000',
    quote_expiry: null,
    kind: 'single',
    livemode: true,
    status: 'pending',
    amount_status: 'unpaid',
    settlement_status: 'none',
    destination_retired_at: null,
    tolerance_bps: 100,
    received: { confirmed: '0', pending: '0' },
    transfers: [],
    settlements: [],
    exceptions: [],
    metadata: {},
    redirect_url: null,
    order: null,
    created_at: '2026-12-20T00:00:00Z',
  };
}

describe('SDK-09 @zkpay/sdk merchant SDK v2', () => {
  it('auto-wires all 3 launch pure-JS family roots and validates config at construction', () => {
    expect(SDK_LAUNCH_FAMILIES).toEqual(['eip155', 'solana', 'sui']);
    expect(NETWORKS.BASE).toBe('eip155:8453');
    expect(NETWORKS.SOLANA_MAINNET).toBe('solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp');
    expect(NETWORKS.SUI_MAINNET).toBe('sui:mainnet');

    // Invalid EVM address rejected upfront
    expect(() =>
      createZkpay({ destinations: { eip155: '0xnotanaddress' } }),
    ).toThrow(AddressError);

    // Unknown family rejected upfront
    expect(() =>
      createZkpay({ destinations: { nonexistent: 'abc' } }),
    ).toThrow(SdkConfigError);

    // Short orderSecret (< 32 bytes) rejected upfront
    expect(() =>
      createZkpay({
        destinations: { eip155: EVM_DEST },
        orderSecret: 'too-short',
      }),
    ).toThrow(SdkConfigError);
  });

  it('parses and formats amounts strictly with zero floating-point rounding', () => {
    expect(parseAmount('25.00', 6)).toBe(25_000_000n);
    expect(parseAmount('0.000001', 6)).toBe(1n);
    expect(parseAmount(100n)).toBe(100n);
    expect(formatAmount(25_000_000n, 6)).toBe('25');
    expect(formatAmount(25_050_000n, 6)).toBe('25.05');

    // Excess fractional digits rejected
    expect(() => parseAmount('0.1234567', 6)).toThrow(AmountError);
    // JS number rejected at runtime
    expect(() => parseAmount(25 as unknown as bigint, 6)).toThrow(AmountError);
    // Signs, commas, whitespace, exponents, zero rejected
    for (const bad of ['-1', '+1', '1,000', '1e6', ' 25', '25 ', '0', '0.00', '.5', '5.']) {
      expect(() => parseAmount(bad, 6)).toThrow(AmountError);
    }
    expect(() => parseAmount(0n)).toThrow(AmountError);
    // Decimal string without decimals rejected (custom token rule)
    expect(() => parseAmount('10.0')).toThrow(AmountError);
  });

  it('mints valid v2 IDs offline across eip155, solana, and sui including custom tokens (D-174)', async () => {
    const snapshot = makeActiveLaunchSnapshot();
    const zkpay = createZkpay({
      destinations: {
        eip155: EVM_DEST,
        solana: SOL_DEST,
        sui: SUI_DEST,
      },
      orderSecret: TEST_ORDER_SECRET,
      snapshot,
    });

    // Official EVM USDC with deterministic HMAC retry
    const evm1 = await zkpay.mintId({
      network: NETWORKS.BASE,
      asset: 'USDC',
      amount: '25.00',
      orderId: 'ORD-42',
    });
    const evm2 = await zkpay.mintId({
      network: NETWORKS.BASE,
      asset: 'USDC',
      amount: '25.00',
      orderId: 'ORD-42',
    });
    expect(evm1.id).toBe(evm2.id);
    expect(evm1.deposit.address).toBe(evm2.deposit.address);
    expect(evm1.checkoutUrl).toBe(`https://pay.zkpay.cc/p/${evm1.id}`);
    expect(decodeId(evm1.id).terms.amount).toBe(25_000_000n);

    // Solana native + USDC
    const solUsdc = await zkpay.mintId({
      network: NETWORKS.SOLANA_MAINNET,
      asset: 'USDC',
      amount: '10.5',
      orderId: 'SOL-1',
    });
    expect(decodeId(solUsdc.id).fields.family).toBe(FAMILY_CODES.solana);
    expect(decodeId(solUsdc.id).terms.amount).toBe(10_500_000n);

    // Sui native + USDC
    const suiUsdc = await zkpay.mintId({
      network: NETWORKS.SUI_MAINNET,
      asset: 'USDC',
      amount: '5',
      orderId: 'SUI-1',
    });
    expect(decodeId(suiUsdc.id).fields.family).toBe(FAMILY_CODES.sui);
    expect(decodeId(suiUsdc.id).terms.amount).toBe(5_000_000n);

    // Custom ERC-20 token with bigint atomic amount
    const customTokenAddr = '0x4200000000000000000000000000000000000042';
    const customBigint = await zkpay.mintId({
      network: NETWORKS.BASE,
      asset: { address: customTokenAddr },
      amount: 123_456n,
    });
    expect(decodeId(customBigint.id).terms.amount).toBe(123_456n);

    // Custom ERC-20 token with { address, decimals } decimal string
    const customDec = await zkpay.mintId({
      network: NETWORKS.BASE,
      asset: { address: customTokenAddr, decimals: 18 },
      amount: '1.5',
    });
    expect(decodeId(customDec.id).terms.amount).toBe(1_500_000_000_000_000_000n);

    // Custom token with decimal string and NO decimals MUST throw AmountError
    await expect(
      zkpay.mintId({
        network: NETWORKS.BASE,
        asset: { address: customTokenAddr },
        amount: '1.5',
      }),
    ).rejects.toBeInstanceOf(AmountError);

    // Custom Solana Token-2022 & custom Sui coin
    const customSol = await zkpay.mintId({
      network: NETWORKS.SOLANA_MAINNET,
      asset: {
        address: formatSolanaAddress(new Uint8Array(32).fill(0x55)),
        standard: 'token-2022',
        decimals: 6,
      },
      amount: '2.25',
    });
    expect(decodeId(customSol.id).terms.asset?.[0]).toBe(0x01);
    expect(decodeId(customSol.id).terms.amount).toBe(2_250_000n);

    const customSui = await zkpay.mintId({
      network: NETWORKS.SUI_MAINNET,
      asset: {
        address: '0x000000000000000000000000000000000000000000000000000000000000abcd::meme::MEME',
        decimals: 8,
      },
      amount: '3.0',
    });
    expect(decodeId(customSui.id).terms.amount).toBe(300_000_000n);

    // Without orderSecret, two calls with same orderId produce distinct random nonces
    const noSecret = createZkpay({ destinations: { eip155: EVM_DEST }, snapshot });
    const r1 = await noSecret.mintId({ network: NETWORKS.BASE, orderId: 'SAME' });
    const r2 = await noSecret.mintId({ network: NETWORKS.BASE, orderId: 'SAME' });
    expect(r1.id).not.toBe(r2.id);
  });

  it('throws DestinationMismatchError on all 4 decode-and-assert golden tamper cases', async () => {
    const snapshot = makeActiveLaunchSnapshot();

    async function runWithMutatedResponse(
      mutate: (sent: { id: string; deposit_address: string }, decoded: ReturnType<typeof decodeId>) => Payment,
      expectedField: string,
    ): Promise<void> {
      const fetchMock: typeof globalThis.fetch = (_url, init) => {
    const rawBody = typeof init?.body === 'string' ? init.body : '';
        const sent = JSON.parse(rawBody) as { id: string; deposit_address: string };
        const decoded = decodeId(sent.id);
        const body = mutate(sent, decoded);
        return Promise.resolve(
          new Response(JSON.stringify(body), {
            status: 201,
            headers: { 'content-type': 'application/json' },
          }),
        );
      };

      const zkpay = createZkpay({
        destinations: { eip155: EVM_DEST },
        snapshot,
        fetch: fetchMock,
      });

      try {
        await zkpay.createPayment({
          network: NETWORKS.BASE,
          asset: 'USDC',
          amount: '25.00',
        });
        expect.fail(`Expected DestinationMismatchError("${expectedField}")`);
      } catch (err) {
        expect(err).toBeInstanceOf(DestinationMismatchError);
        expect((err as DestinationMismatchError).field).toBe(expectedField);
      }
    }

    // 1. Foreign destination
    await runWithMutatedResponse((sent, d) => {
      const evilId = encodeId({
        family: d.fields.family,
        scheme: d.fields.scheme,
        networkRef: d.fields.networkRef,
        anchor: d.fields.anchor,
        destination: new Uint8Array(20).fill(0x99),
        nonce: d.fields.nonce,
        terms: d.fields.terms,
      });
      return stubPaymentResponse({
        id: evilId,
        digest: '00'.repeat(32),
        ref: 'AAAAA-BBBBB',
        depositAddress: sent.deposit_address,
      });
    }, 'destination');

    // 2. Foreign anchor
    await runWithMutatedResponse((sent, d) => {
      const evilAnchor = d.fields.anchor.slice();
      evilAnchor[19] = (evilAnchor[19] ?? 0) ^ 0xff;
      const evilId = encodeId({
        family: d.fields.family,
        scheme: d.fields.scheme,
        networkRef: d.fields.networkRef,
        anchor: evilAnchor,
        destination: d.fields.destination,
        nonce: d.fields.nonce,
        terms: d.fields.terms,
      });
      return stubPaymentResponse({
        id: evilId,
        digest: '00'.repeat(32),
        ref: 'AAAAA-BBBBB',
        depositAddress: sent.deposit_address,
      });
    }, 'anchor');

    // 3. Changed amount term (destination & anchor still valid!)
    await runWithMutatedResponse((sent, d) => {
      const evilTerms = d.fields.terms.map((t) =>
        t.tag === CORE_TERM_TAGS.amount ? { tag: t.tag, value: new Uint8Array([0x01]) } : t,
      );
      const evilId = encodeId({
        family: d.fields.family,
        scheme: d.fields.scheme,
        networkRef: d.fields.networkRef,
        anchor: d.fields.anchor,
        destination: d.fields.destination,
        nonce: d.fields.nonce,
        terms: evilTerms,
      });
      return stubPaymentResponse({
        id: evilId,
        digest: '00'.repeat(32),
        ref: 'AAAAA-BBBBB',
        depositAddress: sent.deposit_address,
      });
    }, 'amount');

    // 4. Different deposit_address
    await runWithMutatedResponse(
      (sent) =>
        stubPaymentResponse({
          id: sent.id,
          digest: '00'.repeat(32),
          ref: 'AAAAA-BBBBB',
          depositAddress: EVM_FOREIGN_DEST,
        }),
      'deposit_address',
    );
  });

  it('runs pre-send checkDestination when reader/rpc is present and throws DestinationRefusedError with zero HTTP calls', async () => {
    const snapshot = makeActiveLaunchSnapshot();
    const fetchSpy = vi.fn<typeof globalThis.fetch>();
    const refusingReader: Eip155Reader = {
      getBalance: () => Promise.resolve(0n),
      getCode: () => Promise.resolve(new Uint8Array(0)),
      call: () => Promise.resolve(new Uint8Array([0x00])), // probe returned 0x00 -> refused
    };

    const zkpay = createZkpay({
      destinations: { eip155: EVM_DEST },
      snapshot,
      fetch: fetchSpy,
    });

    await expect(
      zkpay.createPayment({
        network: NETWORKS.BASE,
        asset: 'USDC',
        amount: '10',
        reader: refusingReader,
      }),
    ).rejects.toSatisfy((err: unknown) => {
      return (
        err instanceof DestinationRefusedError &&
        err.reason === 'destination_rejects_native' &&
        err.network === NETWORKS.BASE
      );
    });
    expect(fetchSpy).not.toHaveBeenCalled();

    // Without reader, the API's own refusal arrives as a ZkpayApiError (including unknown open codes)
    const apiRefuseFetch: typeof globalThis.fetch = () =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            error: {
              code: 'future_custom_policy_code',
              message: 'Destination rejected by API',
              param: 'id',
              request_id: 'req_123',
            },
          }),
          { status: 422, headers: { 'content-type': 'application/json' } },
        ),
      );
    const zkpayNoReader = createZkpay({
      destinations: { eip155: EVM_DEST },
      snapshot,
      fetch: apiRefuseFetch,
    });
    try {
      await zkpayNoReader.createPayment({ network: NETWORKS.BASE, amount: '1' });
      expect.fail('Expected ZkpayApiError');
    } catch (err) {
      expect(err).toBeInstanceOf(ZkpayApiError);
      const apiErr = err as ZkpayApiError;
      expect(apiErr.status).toBe(422);
      expect(apiErr.code).toBe('future_custom_policy_code');
      expect(apiErr.requestId).toBe('req_123');
      expect(API_ERROR_CODES.keyModeMismatch).toBe('key_mode_mismatch');
    }
  });

  it('registers payments and multi-asset orders with Idempotency-Key, Authorization, and deterministic retries', async () => {
    const snapshot = makeActiveLaunchSnapshot();
    const calls: Array<{ url: string; method: string; headers: Record<string, string>; body: unknown }> = [];
    const registeredPayments = new Map<string, Payment>();

    const fetchMock: typeof globalThis.fetch = (url, init) => {
      const method = init?.method ?? 'GET';
      const headers = (init?.headers ?? {}) as Record<string, string>;
      const parsedBody =
        typeof init?.body === 'string'
          ? (JSON.parse(init.body) as Record<string, unknown>)
          : undefined;
      const urlStr = typeof url === 'string' ? url : url instanceof URL ? url.toString() : url.url;
      calls.push({ url: urlStr, method, headers, body: parsedBody });

      if (method === 'POST' && urlStr.endsWith('/v2/payments')) {
        const id = String(parsedBody?.['id']);
        const depositAddress = String(parsedBody?.['deposit_address']);
        const digest = headers['idempotency-key'] ?? '00'.repeat(32);
        const p = stubPaymentResponse({ id, digest, ref: 'REF-1', depositAddress });
        registeredPayments.set(id, p);
        return Promise.resolve(
          new Response(JSON.stringify(p), {
            status: 201,
            headers: { 'content-type': 'application/json' },
          }),
        );
      }

      if (method === 'POST' && urlStr.endsWith('/v2/orders')) {
        const rawPayments = parsedBody?.['payments'];
        const paymentIds = Array.isArray(rawPayments) ? (rawPayments as string[]) : [];
        const order: Order = {
          handle: '01H9X3Y5Z7K2',
          status: 'open',
          label: typeof parsedBody?.['label'] === 'string' ? parsedBody['label'] : null,
          line_items: [],
          fiat: null,
          due_date: null,
          short_url: 'https://pay.zkpay.cc/o/01H9X3Y5Z7K2',
          payments: paymentIds.flatMap((id) => {
            const found = registeredPayments.get(id);
            return found !== undefined ? [found] : [];
          }),
          created_at: '2026-12-20T00:00:00Z',
        };
        return Promise.resolve(
          new Response(JSON.stringify(order), {
            status: 201,
            headers: { 'content-type': 'application/json' },
          }),
        );
      }

      if (method === 'GET' && urlStr.includes('/v2/payments?')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({ data: [...registeredPayments.values()], next_cursor: null }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          ),
        );
      }

      if (method === 'GET' && urlStr.includes('/v2/payments/')) {
        const first = [...registeredPayments.values()][0];
        return Promise.resolve(
          new Response(JSON.stringify(first), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }),
        );
      }

      return Promise.resolve(new Response('{}', { status: 404 }));
    };

    const zkpay = createZkpay({
      apiKey: 'zk_live_testkey',
      orderSecret: TEST_ORDER_SECRET,
      destinations: { eip155: EVM_DEST },
      snapshot,
      fetch: fetchMock,
    });

    // Multi-asset order (USDC on Base + ETH on Ethereum)
    const order1 = await zkpay.createOrder({
      orderId: 'CART-99',
      label: 'Order #99',
      options: [
        { network: NETWORKS.BASE, asset: 'USDC', amount: '25.00' },
        { network: NETWORKS.ETHEREUM, amount: '0.01' },
      ],
    });
    const order2 = await zkpay.createOrder({
      orderId: 'CART-99',
      label: 'Order #99',
      options: [
        { network: NETWORKS.BASE, asset: 'USDC', amount: '25.00' },
        { network: NETWORKS.ETHEREUM, amount: '0.01' },
      ],
    });
    expect(order1.payments).toHaveLength(2);
    expect(order1.payments.map((p) => p.id)).toEqual(order2.payments.map((p) => p.id));
    expect(calls[0]?.headers['authorization']).toBe('Bearer zk_live_testkey');
    expect(calls[0]?.headers['idempotency-key']).toBe(order1.payments[0]?.digest);

    // getPayment + listPayments decode-and-assert cleanly
    const firstOrderPayment = order1.payments[0];
    expect(firstOrderPayment).toBeDefined();
    if (firstOrderPayment === undefined) {
      throw new Error('Expected first order payment');
    }
    const fetched = await zkpay.getPayment(firstOrderPayment.id);
    expect(fetched.id).toBe(firstOrderPayment.id);
    const listed = await zkpay.listPayments({ limit: 10 });
    expect(listed.data.length).toBe(2);
    expect(listed.nextCursor).toBeNull();

    // listPayments without apiKey throws SdkConfigError
    const anon = createZkpay({ destinations: { eip155: EVM_DEST }, snapshot, fetch: fetchMock });
    await expect(anon.listPayments()).rejects.toBeInstanceOf(SdkConfigError);
  });

  it('readDeposit verifies anchor via chain path and always includes an unlisted custom token balance', async () => {
    const snapshot = makeActiveLaunchSnapshot();
    const zkpay = createZkpay({
      destinations: { eip155: EVM_DEST },
      snapshot,
    });
    const customToken = '0x4200000000000000000000000000000000000042';
    const minted = await zkpay.mintId({
      network: NETWORKS.BASE,
      asset: { address: customToken, decimals: 18 },
      amount: '1.0',
    });

    const balanceWord = new Uint8Array(32);
    balanceWord[31] = 0x2a; // 42 wei
    const mockReader: Eip155Reader = {
      getBalance: () => Promise.resolve(0n),
      getCode: () => Promise.resolve(new Uint8Array(0)), // no Multicall3 -> direct calls
      call: ({ to }) =>
        Promise.resolve(
          to.toLowerCase() === customToken.toLowerCase() ? balanceWord : new Uint8Array(32),
        ),
    };

    const res = await zkpay.readDeposit(minted.id, { reader: mockReader });
    expect(res.anchor.status).toBe('verified');
    if (res.anchor.status === 'verified') {
      expect(res.anchor.anchor.source).toBe('offline'); // never 'registry'
    }
    const customBal = res.balances.find(
      (b) => b.asset.caip19.toLowerCase() === `${NETWORKS.BASE}/erc20:${customToken}`.toLowerCase(),
    );
    expect(customBal?.amount).toBe(42n);
  });

  it('retries GET and idempotent POST on 429/5xx respecting Retry-After, and never retries non-idempotent POST', async () => {
    const sleepCalls: number[] = [];
    let attempts = 0;

    const transport = new ApiTransport({
      baseUrl: 'https://api.example',
      sleep: (ms) => {
        sleepCalls.push(ms);
        return Promise.resolve();
      },
      fetch: () => {
        attempts += 1;
        if (attempts === 1) {
          return Promise.resolve(
            new Response('{"error":{"code":"rate_limited","message":"slow down"}}', {
              status: 429,
              headers: { 'retry-after': '2' },
            }),
          );
        }
        if (attempts === 2) {
          return Promise.resolve(
            new Response('{"error":{"code":"internal_error","message":"oops"}}', {
              status: 503,
            }),
          );
        }
        return Promise.resolve(new Response('{"ok":true}', { status: 200 }));
      },
    });

    const ok = await transport.request<{ ok: boolean }>({
      method: 'POST',
      path: '/v2/payments',
      body: { id: 'x' },
      idempotencyKey: 'idem-1',
    });
    expect(ok.ok).toBe(true);
    expect(attempts).toBe(3);
    expect(sleepCalls[0]).toBe(2000);

    // Non-idempotent POST does NOT retry on 503
    let nonIdemAttempts = 0;
    const noRetryTransport = new ApiTransport({
      baseUrl: 'https://api.example',
      sleep: () => Promise.resolve(),
      fetch: () => {
        nonIdemAttempts += 1;
        return Promise.resolve(new Response('{"error":{"code":"service_unavailable","message":"down"}}', { status: 503 }));
      },
    });
    await expect(
      noRetryTransport.request({ method: 'POST', path: '/v2/other', body: {} }),
    ).rejects.toBeInstanceOf(ZkpayApiError);
    expect(nonIdemAttempts).toBe(1);
  });

  it('has zero console. calls and zero viem, @solana/kit, @mysten/sui, or ethers in built dist bundles', async () => {
    const distDir = path.resolve(import.meta.dirname, '../dist');
    const jsFiles = fs.readdirSync(distDir).filter((f) => f.endsWith('.js'));
    expect(jsFiles.length).toBeGreaterThan(0);

    for (const file of jsFiles) {
      const content = fs.readFileSync(path.join(distDir, file), 'utf8');
      expect(content).not.toMatch(/\bconsole\./);
      for (const forbidden of ['viem', '@solana/kit', '@mysten/sui', 'ethers']) {
        expect(content).not.toContain(`'${forbidden}'`);
        expect(content).not.toContain(`"${forbidden}"`);
      }
    }

    // Verify @zkpay/sdk/mint pulls zero HTTP transport code
    const mintBundle = await esbuild({
      entryPoints: [path.join(distDir, 'mint.js')],
      bundle: true,
      format: 'esm',
      platform: 'neutral',
      metafile: true,
      write: false,
    });
    const mintInputs = Object.keys(mintBundle.metafile.inputs);
    expect(mintInputs.some((p) => p.includes('api/client'))).toBe(false);
  });

  it('D-180 scheme rotation: exposes scheme_issuance_closed, surfaces SDK-upgrade API errors, and rejects closed schemes locally', async () => {
    expect(API_ERROR_CODES.schemeIssuanceClosed).toBe('scheme_issuance_closed');

    const snapshot = makeActiveLaunchSnapshot();

    const closedSchemeFetch: typeof globalThis.fetch = () =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            error: {
              code: API_ERROR_CODES.schemeIssuanceClosed,
              message:
                'Scheme "eip155/1" on "eip155:8453" is closed for new payments (superseded by "eip155/2"). Update @zkpay/sdk to the latest version. Existing registered payments remain active and sweepable.',
              param: 'id',
              request_id: 'req_01ROTATE',
              details: {
                scheme: 'eip155/1',
                network: NETWORKS.BASE,
                status: 'issuance-closed',
                replacement_scheme: 'eip155/2',
                action: 'upgrade_sdk',
                package: '@zkpay/sdk',
              },
            },
          }),
          { status: 422, headers: { 'content-type': 'application/json' } },
        ),
      );

    const sdkWithClosedApi = createZkpay({
      destinations: { eip155: EVM_DEST },
      snapshot,
      fetch: closedSchemeFetch,
    });

    try {
      await sdkWithClosedApi.createPayment({
        network: NETWORKS.BASE,
        asset: 'USDC',
        amount: '10.00',
      });
      expect.fail('Expected ZkpayApiError for scheme_issuance_closed');
    } catch (err) {
      expect(err).toBeInstanceOf(ZkpayApiError);
      const apiErr = err as ZkpayApiError;
      expect(apiErr.status).toBe(422);
      expect(apiErr.code).toBe(API_ERROR_CODES.schemeIssuanceClosed);
      expect(apiErr.message).toContain('Update @zkpay/sdk to the latest version.');
      expect(apiErr.details?.['replacement_scheme']).toBe('eip155/2');
      expect(apiErr.details?.['action']).toBe('upgrade_sdk');
    }

    const closedSnapshot: Snapshot = {
      ...snapshot,
      schemeDeployments: snapshot.schemeDeployments.map((dep) =>
        dep.caip2 === NETWORKS.BASE && dep.scheme === 'eip155/1'
          ? { ...dep, status: 'issuance-closed' }
          : dep,
      ),
    };

    expect(() =>
      anchorFromRegistry(closedSnapshot, 'eip155', 1, NETWORKS.BASE),
    ).toThrow(UnsupportedAnchorError);
    expect(() =>
      anchorFromRegistry(closedSnapshot, 'eip155', 1, NETWORKS.BASE),
    ).toThrow(/Update @zkpay\/sdk to the latest version/);

    await expect(
      mintId(
        { network: NETWORKS.BASE, asset: 'USDC', amount: '5.00' },
        { destination: EVM_DEST, snapshot: closedSnapshot },
      ),
    ).rejects.toThrow(/Update @zkpay\/sdk to the latest version/);

    await expect(
      mintId(
        { network: NETWORKS.BASE, asset: 'USDC', amount: '5.00' },
        { destination: EVM_DEST, snapshot: closedSnapshot, scheme: 1 },
      ),
    ).rejects.toThrow(/Update @zkpay\/sdk to the latest version/);
  });

  it('issues a sui/1 registry anchor when the deployment names the scheme treasury', () => {
    const { treasury } = suiSchemeConstants();
    const anchor = anchorFromRegistry(
      withSuiMainnetTreasury(treasury),
      'sui',
      1,
      NETWORKS.SUI_MAINNET,
    );

    expect(anchor.constants['treasury']).toBe(treasury);
  });

  it.each([`0x${'22'.repeat(32)}`, ''])(
    'refuses a sui/1 deployment whose treasury is "%s"',
    async (treasury) => {
      const snapshot = withSuiMainnetTreasury(treasury);

      expect(() => anchorFromRegistry(snapshot, 'sui', 1, NETWORKS.SUI_MAINNET)).toThrow(
        expect.objectContaining({ reason: 'anchor-mismatch' }) as Error,
      );
      await expect(
        mintId({ network: NETWORKS.SUI_MAINNET }, { destination: SUI_DEST, snapshot }),
      ).rejects.toThrow(UnsupportedAnchorError);
    },
  );
});
