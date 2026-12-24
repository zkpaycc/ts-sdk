import fs from 'node:fs';
import path from 'node:path';
import { build as esbuild } from 'esbuild';
import { afterEach, describe, expect, it, vi } from 'vitest';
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
} from './evm/index.js';
import {
  formatSolanaAddress,
  schemeConstants as solanaSchemeConstants,
} from './solana/index.js';
import {
  formatSuiAddress,
  schemeConstants as suiSchemeConstants,
} from './sui/index.js';
import { NETWORKS, getSnapshot, type Snapshot } from '@zkpay/registry';
import { getPublicRpcs } from '@zkpay/registry/public-rpcs';
import {
  API_ERROR_CODES,
  AmountError,
  DestinationMismatchError,
  DestinationRefusedError,
  SdkConfigError,
  ZkpayApiError,
  createZkpay,
  formatAmount,
  parseAmount,
  type Order,
  type Payment,
} from './index.js';
import { ApiTransport } from './api/client.js';
import { anchorFromRegistry, mintId } from './mint.js';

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
  it('validates config at construction', () => {
    // Invalid EVM address rejected upfront
    expect(() =>
      createZkpay({ destinations: { evm: '0xnotanaddress' } }),
    ).toThrow(AddressError);

    // @ts-expect-error eip155 is not a destination
    expect(() => createZkpay({ destinations: { eip155: EVM_DEST } })).toThrow(
      'Unknown destination "eip155". Use one of: evm, solana, sui',
    );
    expect(() => createZkpay({ destinations: { evm: '' } })).toThrow('destinations.evm is empty');
    expect(() =>
      // @ts-expect-error bsae is not a network name
      createZkpay({ destinations: { evm: EVM_DEST }, rpcs: { bsae: 'https://rpc.example' } }),
    ).toThrow('Unknown network "bsae"');

    // Short orderSecret (< 32 bytes) rejected upfront
    expect(() =>
      createZkpay({
        destinations: { evm: EVM_DEST },
        orderSecret: 'too-short',
      }),
    ).toThrow(SdkConfigError);
  });

  it('registers nothing when one option of an order cannot be created', async () => {
    const fetchFn = vi.fn<typeof fetch>();
    const zkpay = createZkpay({ destinations: { evm: EVM_DEST }, fetch: fetchFn });

    await expect(
      zkpay.createOrder({ orderId: 'ORD-1', networks: ['base-sepolia', 'solana-devnet'] }),
    ).rejects.toThrow('Set destinations.solana in createZkpay');
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('names the open networks when a network is not open for payments', async () => {
    const snapshot = structuredClone(getSnapshot());
    for (const deployment of snapshot.schemeDeployments) {
      deployment.status = deployment.caip2 === NETWORKS.BASE_SEPOLIA ? 'active' : 'planned';
    }
    const zkpay = createZkpay({ destinations: { evm: EVM_DEST }, snapshot });

    await expect(zkpay.mintId({ network: 'base' })).rejects.toThrow(
      'cannot create payments on Base yet. Networks that are open: Base Sepolia',
    );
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
        evm: EVM_DEST,
        solana: SOL_DEST,
        sui: SUI_DEST,
      },
      orderSecret: TEST_ORDER_SECRET,
      snapshot,
    });

    // Official EVM USDC with deterministic HMAC retry
    const evm1 = await zkpay.mintId({
      network: 'base',
      asset: 'USDC',
      amount: '25.00',
      orderId: 'ORD-42',
    });
    const evm2 = await zkpay.mintId({
      network: 'base',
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
      network: 'solana',
      asset: 'USDC',
      amount: '10.5',
      orderId: 'SOL-1',
    });
    expect(decodeId(solUsdc.id).fields.family).toBe(FAMILY_CODES.solana);
    expect(decodeId(solUsdc.id).terms.amount).toBe(10_500_000n);

    // Sui native + USDC
    const suiUsdc = await zkpay.mintId({
      network: 'sui',
      asset: 'USDC',
      amount: '5',
      orderId: 'SUI-1',
    });
    expect(decodeId(suiUsdc.id).fields.family).toBe(FAMILY_CODES.sui);
    expect(decodeId(suiUsdc.id).terms.amount).toBe(5_000_000n);

    // Custom ERC-20 token with bigint atomic amount
    const customTokenAddr = '0x4200000000000000000000000000000000000042';
    const customBigint = await zkpay.mintId({
      network: 'base',
      asset: { address: customTokenAddr },
      amount: 123_456n,
    });
    expect(decodeId(customBigint.id).terms.amount).toBe(123_456n);

    // Custom ERC-20 token with { address, decimals } decimal string
    const customDec = await zkpay.mintId({
      network: 'base',
      asset: { address: customTokenAddr, decimals: 18 },
      amount: '1.5',
    });
    expect(decodeId(customDec.id).terms.amount).toBe(1_500_000_000_000_000_000n);

    // Custom token with decimal string and NO decimals MUST throw AmountError
    await expect(
      zkpay.mintId({
        network: 'base',
        asset: { address: customTokenAddr },
        amount: '1.5',
      }),
    ).rejects.toBeInstanceOf(AmountError);

    // Custom Solana Token-2022 & custom Sui coin
    const customSol = await zkpay.mintId({
      network: 'solana',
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
      network: 'sui',
      asset: {
        address: '0x000000000000000000000000000000000000000000000000000000000000abcd::meme::MEME',
        decimals: 8,
      },
      amount: '3.0',
    });
    expect(decodeId(customSui.id).terms.amount).toBe(300_000_000n);

    // Without orderSecret, two calls with same orderId produce distinct random nonces
    const noSecret = createZkpay({ destinations: { evm: EVM_DEST }, snapshot });
    const r1 = await noSecret.mintId({ network: 'base', orderId: 'SAME' });
    const r2 = await noSecret.mintId({ network: 'base', orderId: 'SAME' });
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
        destinations: { evm: EVM_DEST },
        snapshot,
        fetch: fetchMock,
      });

      try {
        await zkpay.createPayment({
          network: 'base',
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

  it('runs pre-send checkDestination when the network has an RPC in the config and throws DestinationRefusedError with zero HTTP calls', async () => {
    const snapshot = makeActiveLaunchSnapshot();
    const fetchSpy = vi.fn<typeof globalThis.fetch>();
    const refusingReader: Eip155Reader = {
      getBalance: () => Promise.resolve(0n),
      getCode: () => Promise.resolve(new Uint8Array(0)),
      call: () => Promise.resolve(new Uint8Array([0x00])), // probe returned 0x00 -> refused
    };

    const zkpay = createZkpay({
      destinations: { evm: EVM_DEST },
      snapshot,
      fetch: fetchSpy,
      rpcs: { base: refusingReader },
    });

    await expect(
      zkpay.createPayment({
        network: 'base',
        asset: 'USDC',
        amount: '10',
      }),
    ).rejects.toSatisfy((err: unknown) => {
      return (
        err instanceof DestinationRefusedError &&
        err.reason === 'destination_rejects_native' &&
        err.network === 'base'
      );
    });
    expect(fetchSpy).not.toHaveBeenCalled();

    // Without an RPC, the API's own refusal arrives as a ZkpayApiError (including unknown open codes)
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
    const zkpayNoRpc = createZkpay({
      destinations: { evm: EVM_DEST },
      snapshot,
      fetch: apiRefuseFetch,
    });
    try {
      await zkpayNoRpc.createPayment({ network: 'base', amount: '1' });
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
      destinations: { evm: EVM_DEST },
      snapshot,
      fetch: fetchMock,
    });

    // Multi-asset order (USDC on Base + ETH on Ethereum)
    const { order: order1, checkoutUrl } = await zkpay.createOrder({
      orderId: 'CART-99',
      label: 'Order #99',
      options: [
        { network: 'base', asset: 'USDC', amount: '25.00' },
        { network: 'ethereum', amount: '0.01' },
      ],
    });
    const { order: order2 } = await zkpay.createOrder({
      orderId: 'CART-99',
      label: 'Order #99',
      options: [
        { network: 'base', asset: 'USDC', amount: '25.00' },
        { network: 'ethereum', amount: '0.01' },
      ],
    });
    expect(order1.payments).toHaveLength(2);
    expect(checkoutUrl).toBe(`https://pay.zkpay.cc/o#${order1.payments.map((p) => p.id).join(',')}`);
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
    const anon = createZkpay({ destinations: { evm: EVM_DEST }, snapshot, fetch: fetchMock });
    await expect(anon.listPayments()).rejects.toBeInstanceOf(SdkConfigError);
  });

  describe('reading the chain', () => {
    const CUSTOM_TOKEN = '0x4200000000000000000000000000000000000042';
    const PUBLIC_BASE_RPC = getPublicRpcs(NETWORKS.BASE)[0];

    function makeTokenReader(): Eip155Reader {
      const fortyTwo = new Uint8Array(32);
      fortyTwo[31] = 42;
      return {
        getBalance: () => Promise.resolve(0n),
        getCode: () => Promise.resolve(new Uint8Array(0)),
        call: ({ to }) =>
          Promise.resolve(to.toLowerCase() === CUSTOM_TOKEN ? fortyTwo : new Uint8Array(32)),
      };
    }

    function stubGlobalRpc(result: string): string[] {
      const urls: string[] = [];
      vi.stubGlobal('fetch', (url: string | URL) => {
        urls.push(String(url));
        return Promise.resolve(Response.json({ jsonrpc: '2.0', id: 1, result }));
      });
      return urls;
    }

    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it("readDeposit verifies the contract on chain and always reads the id's own token", async () => {
      const zkpay = createZkpay({
        destinations: { evm: EVM_DEST },
        snapshot: makeActiveLaunchSnapshot(),
        rpcs: { base: makeTokenReader() },
      });
      const minted = await zkpay.mintId({
        network: 'base',
        asset: { address: CUSTOM_TOKEN, decimals: 18 },
        amount: '1.0',
      });

      const { anchor, balances } = await zkpay.readDeposit(minted.id);

      expect(anchor).toMatchObject({ status: 'verified', anchor: { source: 'offline' } });
      const own = balances.find((b) => b.asset.caip19 === `${NETWORKS.BASE}/erc20:${CUSTOM_TOKEN}`);
      expect(own?.amount).toBe(42n);
    });

    it('readDeposit reads the assets it is asked for, by symbol or address', async () => {
      const zkpay = createZkpay({
        destinations: { evm: EVM_DEST },
        snapshot: makeActiveLaunchSnapshot(),
        rpcs: { base: makeTokenReader() },
      });
      const minted = await zkpay.mintId({ network: 'base', asset: 'USDC' });

      const { balances } = await zkpay.readDeposit(minted.id, {
        assets: ['USDC', { address: CUSTOM_TOKEN, decimals: 18 }],
      });

      expect(balances.map(({ asset, amount }) => [asset.caip19, asset.decimals, amount])).toEqual([
        [`${NETWORKS.BASE}/erc20:0x833589fcd6edb6e08f4c7c32d4f71b54bda02913`, 6, 0n],
        [`${NETWORKS.BASE}/erc20:${CUSTOM_TOKEN}`, 18, 42n],
      ]);
    });

    it('checkDestination uses a public RPC when the config has none', async () => {
      const urls = stubGlobalRpc('0x01');
      const zkpay = createZkpay({ destinations: { evm: EVM_DEST } });

      await expect(zkpay.checkDestination('base')).resolves.toEqual({ status: 'accepted' });
      expect(urls).toEqual([PUBLIC_BASE_RPC]);
    });

    it("checkDestination uses the merchant's RPC when there is one, and can check another address", async () => {
      const urls = stubGlobalRpc('0x00');
      const zkpay = createZkpay({
        destinations: { solana: SOL_DEST },
        rpcs: { [NETWORKS.BASE]: 'https://rpc.example' },
      });

      await expect(zkpay.checkDestination('base', EVM_DEST)).resolves.toEqual({
        status: 'refused',
        code: 'destination_rejects_native',
      });
      expect(urls).toEqual(['https://rpc.example']);
      await expect(zkpay.checkDestination('base')).rejects.toThrow(
        'No destination for Base. Set destinations.evm in createZkpay',
      );
    });

    it('createPayment never sends a destination to a public RPC', async () => {
      const urls = stubGlobalRpc('0x00');
      const zkpay = createZkpay({
        destinations: { evm: EVM_DEST },
        snapshot: makeActiveLaunchSnapshot(),
        fetch: () => Promise.resolve(new Response('{}', { status: 422 })),
      });

      await expect(zkpay.createPayment({ network: 'base' })).rejects.toBeInstanceOf(ZkpayApiError);
      expect(urls).toEqual([]);
    });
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

  it('never logs from a built file', () => {
    const distDir = path.resolve(import.meta.dirname, '../dist');
    const jsFiles = fs
      .readdirSync(distDir, { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith('.js'));
    expect(jsFiles).toContain(path.join('evm', 'sweep.js'));

    for (const file of jsFiles) {
      expect(fs.readFileSync(path.join(distDir, file), 'utf8')).not.toMatch(/\bconsole\./);
    }
  });

  it('keeps @zkpay/sdk/mint free of HTTP transport code', async () => {
    const bundle = await esbuild({
      entryPoints: [path.join(import.meta.dirname, 'mint.ts')],
      bundle: true,
      format: 'esm',
      platform: 'neutral',
      metafile: true,
      write: false,
    });
    const inputs = Object.keys(bundle.metafile.inputs);
    expect(inputs.some((file) => file.endsWith('src/mint.ts'))).toBe(true);
    expect(inputs.some((file) => file.includes('src/api/'))).toBe(false);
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
      destinations: { evm: EVM_DEST },
      snapshot,
      fetch: closedSchemeFetch,
    });

    try {
      await sdkWithClosedApi.createPayment({
        network: 'base',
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
        { network: 'base', asset: 'USDC', amount: '5.00' },
        { destination: EVM_DEST, snapshot: closedSnapshot },
      ),
    ).rejects.toThrow(/Update @zkpay\/sdk to the latest version/);

    await expect(
      mintId(
        { network: 'base', asset: 'USDC', amount: '5.00' },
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
        mintId({ network: 'sui' }, { destination: SUI_DEST, snapshot }),
      ).rejects.toThrow(UnsupportedAnchorError);
    },
  );
});
