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
  digest,
  digestHex,
  encodeId,
  paymentRef,
  toCaip19,
  toCaip2,
  type AnyFamilyAdapter,
  type Eip155Reader,
  type VerifiedAnchor,
} from '@zkpay/core';
import {
  eip155Adapter,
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
import {
  NETWORKS,
  SUI_NETWORK_REF_MAP,
  createRegistryClient,
  getNetwork,
  getSnapshot,
  type Snapshot,
} from '@zkpay/registry';
import { getPublicRpcs } from '@zkpay/registry/public-rpcs';
import {
  API_ERROR_CODES,
  AmountError,
  DestinationMismatchError,
  DestinationRefusedError,
  SdkConfigError,
  ZkpayApiError,
  createZkpay,
  isPaid,
  type AssetInput,
  type MintParams,
  type NetworkName,
  type Payment,
  type ZkpayClient,
} from './index.js';
import { ApiTransport } from './api/client.js';
import { anchorFromRegistry, mintId, resolveAssetInput } from './mint.js';

const EVM_DEST = formatEip55Address(new Uint8Array(20).fill(0x11));
const EVM_FOREIGN_DEST = formatEip55Address(new Uint8Array(20).fill(0x99));
const SOL_DEST = formatSolanaAddress(new Uint8Array(32).fill(0x22));
const SUI_DEST = formatSuiAddress(new Uint8Array(32).fill(0x33));

const SOL_PROGRAM = formatSolanaAddress(new Uint8Array(32).fill(0x77));
const SUI_REGISTRY = formatSuiAddress(new Uint8Array(32).fill(0x88));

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

const FORMAT_DESTINATION: Readonly<Record<string, (bytes: Uint8Array) => string>> = {
  eip155: formatEip55Address,
  solana: formatSolanaAddress,
  sui: formatSuiAddress,
};

function stubPayment(id: string, depositAddress: string, overrides: Partial<Payment> = {}): Payment {
  const { familyName, fields, terms, payload } = decodeId(id);
  const network = toCaip2(fields.family, fields.networkRef, SUI_NETWORK_REF_MAP) ?? '';
  const asset = toCaip19(fields.family, fields.networkRef, terms.asset, SUI_NETWORK_REF_MAP) ?? '';
  const destination = FORMAT_DESTINATION[familyName ?? '']?.(fields.destination) ?? '';
  return {
    id,
    digest: digestHex(payload),
    ref: paymentRef(digest(payload)),
    scheme: `${String(familyName)}/${String(fields.scheme)}`,
    network,
    anchor: `${network}:anchor`,
    destination: `${network}:${destination}`,
    deposit_address: depositAddress,
    asset,
    amount: terms.amount?.toString() ?? null,
    quote_expiry: null,
    kind: 'single',
    livemode: true,
    status: 'waiting',
    amount_status: 'waiting',
    settlement_status: 'none',
    destination_retired_at: null,
    tolerance_bps: 100,
    received: { confirmed: '0', pending: '0' },
    transfers: [],
    settlements: [],
    exceptions: [],
    metadata: {},
    redirect_url: null,
    checkout_url: `https://pay.zkpay.cc/p/${id}`,
    created_at: '2026-12-20T00:00:00Z',
    ...overrides,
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
    expect(() =>
      createZkpay({
        destinations: { evm: EVM_DEST },
        rpcs: { base: 'https://a.example', 'eip155:8453': 'https://b.example' },
      }),
    ).toThrow('rpcs has two entries for Base');
  });

  it('refuses two destinations for the same chains', () => {
    const adapters = [eip155Adapter as unknown as AnyFamilyAdapter];

    expect(() =>
      createZkpay({ destinations: { evm: EVM_DEST, eip155: EVM_FOREIGN_DEST }, adapters }),
    ).toThrow('destinations.evm and destinations.eip155 are for the same chains');
  });

  describe('an anchor override', () => {
    const snapshot = makeActiveLaunchSnapshot();
    const anchorOn = (family: string, network: string): VerifiedAnchor =>
      anchorFromRegistry(snapshot, family, 1, network);

    it('is used on its own network', async () => {
      const anchorOverrides = { base: anchorOn('eip155', NETWORKS.BASE) };
      const zkpay = createZkpay({ destinations: { evm: EVM_DEST }, anchorOverrides });

      const { id } = await zkpay.createPaymentId({ network: 'base', asset: 'USDC' });

      expect(zkpay.assertOwnId(id).fields.networkRef).toEqual(anchorOverrides.base.network);
    });

    it.each([
      ['network', anchorOn('eip155', NETWORKS.SEPOLIA)],
      ['family', anchorOn('sui', NETWORKS.SUI_MAINNET)],
    ])('is refused for another %s', async (_label, anchor) => {
      const message = 'The anchor override for Base belongs to another network';

      expect(() =>
        createZkpay({ destinations: { evm: EVM_DEST }, anchorOverrides: { base: anchor } }),
      ).toThrow(message);
      await expect(
        mintId(
          { network: 'base', asset: 'USDC' },
          { destination: EVM_DEST, snapshot, anchorOverride: anchor },
        ),
      ).rejects.toThrow(message);
    });
  });

  describe('assets', () => {
    const zkpay = createZkpay({
      destinations: { evm: EVM_DEST, solana: SOL_DEST, sui: SUI_DEST },
      snapshot: getSnapshot(),
    });
    const TOKEN = '0x4200000000000000000000000000000000000006';
    const MINT = formatSolanaAddress(new Uint8Array(32).fill(0x55));
    const COIN = `0x${'ab'.repeat(32)}::meme::MEME`;

    it.each<[NetworkName, string, string]>([
      ['base-sepolia', 'USDX', 'Unknown asset "USDX" on Base Sepolia. Use one of: USDC, ETH'],
      ['bnb-testnet', 'BNB', 'Unknown asset "BNB" on BNB Smart Chain Testnet. Use one of: tBNB'],
    ])('on %s, %s is unknown and the error lists the symbols', async (network, asset, message) => {
      const created = zkpay.createPaymentId({ network, asset });

      await expect(created).rejects.toBeInstanceOf(SdkConfigError);
      await expect(created).rejects.toThrow(message);
      await expect(created).rejects.not.toThrow(/D-174|eip155:/);
    });

    const REFUSED: readonly [NetworkName, string][] = [
      ['base-sepolia', 'eip155:84532/slip44:501'],
      ['base-sepolia', 'eip155:84532/slip44:usdc'],
      ['base-sepolia', 'eip155:84532/slip44:'],
      ['base-sepolia', `eip155:84532/erc721:${TOKEN}`],
      ['base-sepolia', `eip155:84532/token:${TOKEN}`],
      ['base-sepolia', 'eip155:84532/erc20:0x1234'],
      ['base-sepolia', `eip155:84532/erc20:0x${'00'.repeat(20)}`],
      ['base-sepolia', 'eip155:84532/erc20'],
      ['base-sepolia', '/'],
      ['base-sepolia', `eip155:8453/erc20:${TOKEN}`],
      ['base-sepolia', 'eip155:8453/slip44:60'],
      ['solana-devnet', `${NETWORKS.SOLANA_DEVNET}/slip44:60`],
      ['solana-devnet', `${NETWORKS.SOLANA_DEVNET}/erc20:${MINT}`],
      ['solana-devnet', `${NETWORKS.SOLANA_DEVNET}/token:abc`],
      ['sui-testnet', 'sui:testnet/slip44:60'],
      ['sui-testnet', 'sui:testnet/coin:abc'],
      ['sui-testnet', 'sui:testnet/coin:%ZZ'],
      ['sui-testnet', `sui:testnet/token:${encodeURIComponent(COIN)}`],
    ];

    it.each(REFUSED)('on %s, refuses the id %s', async (network, caip19) => {
      for (const asset of [caip19, { caip19 }]) {
        const created = zkpay.createPaymentId({ network, asset, amount: '1000' });

        await expect(created).rejects.toBeInstanceOf(SdkConfigError);
        await expect(created).rejects.toThrow(`Unknown asset "${caip19}" on `);
      }
    });

    it.each<[NetworkName, { address: string; standard?: string }]>([
      ['base-sepolia', { address: '0x1234' }],
      ['base-sepolia', { address: TOKEN, standard: 'erc721' }],
      ['base-sepolia', { address: TOKEN, standard: 'slip44' }],
      ['solana-devnet', { address: 'abc' }],
      ['solana-devnet', { address: MINT, standard: 'token-2023' }],
      ['sui-testnet', { address: 'abc' }],
    ])('on %s, refuses the token %j', async (network, asset) => {
      const created = zkpay.createPaymentId({ network, asset });

      await expect(created).rejects.toBeInstanceOf(SdkConfigError);
      await expect(created).rejects.toThrow(`Unknown asset "${asset.address}" on `);
    });

    it('refuses a slip44 id on a chain from a custom adapter too', () => {
      const base = getNetwork(NETWORKS.BASE);
      if (base === undefined) throw new Error('Base is not in the registry');
      const network = { ...base, family: 'near', caip2: 'near:testnet', name: 'NEAR Testnet' };
      const adapter = { code: FAMILY_CODES.near } as AnyFamilyAdapter;
      const registry = createRegistryClient(getSnapshot());

      expect(() =>
        resolveAssetInput(network, 'near:testnet/slip44:397', registry, adapter),
      ).toThrow('Unknown asset "near:testnet/slip44:397" on NEAR Testnet');
    });

    it.each<[NetworkName, string, AssetInput]>([
      ['base-sepolia', `eip155:84532/erc20:${TOKEN}`, { address: TOKEN, standard: 'ERC20' }],
      ['solana-devnet', `${NETWORKS.SOLANA_DEVNET}/token:${MINT}`, { address: MINT, standard: 'spl' }],
      ['sui-testnet', `sui:testnet/coin:${encodeURIComponent(COIN)}`, { address: COIN, standard: 'sui-coin' }],
    ])('on %s, takes %s in every form', async (network, caip19, address) => {
      for (const asset of [caip19, { caip19 }, address]) {
        const { fields, terms } = decodeId((await zkpay.createPaymentId({ network, asset })).id);

        expect(toCaip19(fields.family, fields.networkRef, terms.asset, SUI_NETWORK_REF_MAP)).toBe(
          caip19,
        );
      }
    });

    it.each<[NetworkName, string]>([
      ['base-sepolia', 'eip155:84532/slip44:60'],
      ['solana-devnet', `${NETWORKS.SOLANA_DEVNET}/slip44:501`],
      ['sui-testnet', 'sui:testnet/slip44:784'],
    ])("on %s, takes the network's own coin as %s", async (network, caip19) => {
      for (const asset of [caip19, { caip19 }]) {
        const { id } = await zkpay.createPaymentId({ network, asset });

        expect(decodeId(id).terms.asset).toBeUndefined();
      }
    });
  });

  describe('what the API answers about a payment', () => {
    const snapshot = makeActiveLaunchSnapshot();
    const PARAMS = { network: 'base', asset: 'USDC', amount: '25000000' } as const;

    function clientAnswering(answer: (sent: Payment | undefined) => unknown): ZkpayClient {
      return createZkpay({
        apiKey: 'zk_live_testkey',
        destinations: { evm: EVM_DEST, solana: SOL_DEST, sui: SUI_DEST },
        snapshot,
        fetch: (_url, init) => {
          const sent =
            typeof init?.body === 'string'
              ? (JSON.parse(init.body) as { id: string; deposit_address: string })
              : undefined;
          return Promise.resolve(
            Response.json(answer(sent && stubPayment(sent.id, sent.deposit_address))),
          );
        },
      });
    }

    const mintOwn = async (params: MintParams = PARAMS): Promise<Payment> => {
      const { id, deposit } = await clientAnswering(() => null).createPaymentId(params);
      return stubPayment(id, deposit.address);
    };

    const TAMPERED: readonly [string, Partial<Payment>][] = [
      ['network', { network: NETWORKS.ETHEREUM }],
      ['asset', { asset: `${NETWORKS.BASE}/slip44:60` }],
      ['amount', { amount: '1' }],
      ['amount', { amount: null }],
      ['destination', { destination: `${NETWORKS.BASE}:${EVM_FOREIGN_DEST}` }],
      ['destination', { destination: `${NETWORKS.ETHEREUM}:${EVM_DEST}` }],
      ['destination', { destination: `${NETWORKS.BASE}:nonsense` }],
      ['deposit_address', { deposit_address: EVM_FOREIGN_DEST }],
      ['digest', { digest: '00'.repeat(32) }],
      ['ref', { ref: 'AAAAA-BBBBB' }],
    ];

    it.each(TAMPERED)('getPayment, createPayment and listPayments refuse another %s: %j', async (field, change) => {
      const payment = await mintOwn();
      const mismatch = { name: 'DestinationMismatchError', field };

      await expect(
        clientAnswering(() => ({ ...payment, ...change })).getPayment(payment.id),
      ).rejects.toMatchObject(mismatch);
      await expect(
        clientAnswering((sent) => ({ ...sent, ...change })).createPayment(PARAMS),
      ).rejects.toMatchObject(mismatch);
      await expect(
        clientAnswering(() => ({
          data: [payment, { ...payment, ...change }],
          next_cursor: null,
        })).listPayments(),
      ).rejects.toMatchObject(mismatch);
    });

    it('getPayment refuses another payment to the same wallet, by id and by digest', async () => {
      const asked = await mintOwn();
      const other = { ...(await mintOwn()), amount_status: 'paid' };
      const zkpay = clientAnswering(() => other);

      for (const key of [asked.id, asked.digest, 'nonsense']) {
        await expect(zkpay.getPayment(key)).rejects.toMatchObject({
          name: 'DestinationMismatchError',
          field: 'id',
        });
      }
    });

    it('getPayment finds the payment by id in either case and by digest', async () => {
      const payment = await mintOwn();
      const zkpay = clientAnswering(() => payment);

      for (const key of [payment.id, payment.id.toUpperCase(), payment.digest]) {
        expect((await zkpay.getPayment(key)).id).toBe(payment.id);
      }
    });

    const openNetworks = new Set(
      snapshot.schemeDeployments.filter((d) => d.status === 'active').map((d) => d.caip2),
    );
    it.each(snapshot.assets.filter((a) => openNetworks.has(a.network)).map((a) => [a.id, a] as const))(
      'accepts %s as the registry spells it',
      async (_id, { network, id: asset }) => {
        const payment = { ...(await mintOwn({ network, asset, amount: '5' })), asset };

        expect((await clientAnswering(() => payment).getPayment(payment.id)).asset).toBe(asset);
      },
    );

    it('accepts a payment without an amount', async () => {
      const payment = await mintOwn({ network: 'base', asset: 'ETH' });

      expect((await clientAnswering(() => payment).getPayment(payment.id)).amount).toBeNull();
    });
  });

  it('names the open networks when a network is not open for payments', async () => {
    const snapshot = structuredClone(getSnapshot());
    for (const deployment of snapshot.schemeDeployments) {
      deployment.status = deployment.caip2 === NETWORKS.BASE_SEPOLIA ? 'active' : 'planned';
    }
    const zkpay = createZkpay({ destinations: { evm: EVM_DEST }, snapshot });

    await expect(zkpay.createPaymentId({ network: 'base', asset: 'USDC' })).rejects.toThrow(
      'cannot create payments on Base yet. Networks that are open: Base Sepolia',
    );
  });

  describe('amounts', () => {
    const zkpay = createZkpay({
      destinations: { evm: EVM_DEST },
      snapshot: makeActiveLaunchSnapshot(),
    });

    it.each<[NetworkName, string]>([
      ['base', '25000000'],
      ['bnb', '25000000000000000000'],
    ])('uses the amount as it is on %s, whatever the decimals', async (network, amount) => {
      const { id } = await zkpay.createPaymentId({ network, asset: 'USDC', amount });

      expect(decodeId(id).terms.amount).toBe(BigInt(amount));
    });

    it.each(['25.00', '25.', '.5', '-1', '+1', '0', '007', '1,000', '1e6', ' 25', '', 0n, -1n, 2n ** 256n])(
      'refuses "%s" and explains the unit',
      async (amount) => {
        const created = zkpay.createPaymentId({ network: 'base', asset: 'USDC', amount });

        await expect(created).rejects.toBeInstanceOf(AmountError);
        await expect(created).rejects.toThrow("25 USDC on Base is '25000000'");
      },
    );

    it('refuses a JavaScript number', async () => {
      const created = zkpay.createPaymentId({
        network: 'base',
        asset: 'USDC',
        // @ts-expect-error a number can lose digits
        amount: 25_000_000,
      });

      await expect(created).rejects.toBeInstanceOf(AmountError);
    });

    it.each<[NetworkName, string]>([
      ['base', 'USDC'],
      ['base', 'ETH'],
      ['bnb', 'BNB'],
    ])('accepts any amount on %s in %s when there is none', async (network, asset) => {
      const { id } = await zkpay.createPaymentId({ network, asset });

      expect(decodeId(id).terms.amount).toBeUndefined();
    });

    it('needs an asset, and names the ones on the network', async () => {
      // @ts-expect-error asset is required
      const created = zkpay.createPaymentId({ network: 'base', amount: '25000000' });

      await expect(created).rejects.toThrow('asset is required. On Base, use one of: USDC, ETH');
    });
  });

  describe('isPaid', () => {
    it.each(['paid', 'paid_within_tolerance', 'overpaid', 'paid_late'])('is true for %s', (status) => {
      expect(isPaid({ amount_status: status })).toBe(true);
    });

    it.each([
      'waiting',
      'seen',
      'below_minimum',
      'partial',
      'wrong_asset',
      'wrong_network',
      'arrivals',
      'a_new_status',
      undefined,
    ])('is false for %s', (status) => {
      expect(isPaid(status !== undefined ? { amount_status: status } : {})).toBe(false);
    });

    it('stays true while the payout to the merchant is held', () => {
      const held = { status: 'held', amount_status: 'paid' };

      expect(isPaid(held)).toBe(true);
    });
  });

  it('mints valid v2 IDs offline across eip155, solana, and sui including custom tokens (D-174)', async () => {
    const snapshot = makeActiveLaunchSnapshot();
    const zkpay = createZkpay({
      destinations: {
        evm: EVM_DEST,
        solana: SOL_DEST,
        sui: SUI_DEST,
      },
      snapshot,
    });

    const evm1 = await zkpay.createPaymentId({ network: 'base', asset: 'USDC', amount: '25000000' });
    const evm2 = await zkpay.createPaymentId({ network: 'base', asset: 'USDC', amount: '25000000' });
    expect(evm1.id).not.toBe(evm2.id);
    expect(evm1.deposit.address).not.toBe(evm2.deposit.address);
    expect(evm1.checkoutUrl).toBe(`https://pay.zkpay.cc/p/${evm1.id}`);
    expect(decodeId(evm1.id).terms.amount).toBe(25_000_000n);

    // Solana native + USDC
    const solUsdc = await zkpay.createPaymentId({
      network: 'solana',
      asset: 'USDC',
      amount: '10500000',
    });
    expect(decodeId(solUsdc.id).fields.family).toBe(FAMILY_CODES.solana);
    expect(decodeId(solUsdc.id).terms.amount).toBe(10_500_000n);

    // Sui native + USDC
    const suiUsdc = await zkpay.createPaymentId({
      network: 'sui',
      asset: 'USDC',
      amount: '5000000',
    });
    expect(decodeId(suiUsdc.id).fields.family).toBe(FAMILY_CODES.sui);
    expect(decodeId(suiUsdc.id).terms.amount).toBe(5_000_000n);

    // Custom ERC-20 token with bigint atomic amount
    const customTokenAddr = '0x4200000000000000000000000000000000000042';
    const customBigint = await zkpay.createPaymentId({
      network: 'base',
      asset: { address: customTokenAddr },
      amount: 123_456n,
    });
    expect(decodeId(customBigint.id).terms.amount).toBe(123_456n);

    // Custom Solana Token-2022 & custom Sui coin
    const customSol = await zkpay.createPaymentId({
      network: 'solana',
      asset: {
        address: formatSolanaAddress(new Uint8Array(32).fill(0x55)),
        standard: 'token-2022',
        decimals: 6,
      },
      amount: '2250000',
    });
    expect(decodeId(customSol.id).terms.asset?.[0]).toBe(0x01);
    expect(decodeId(customSol.id).terms.amount).toBe(2_250_000n);

    const customSui = await zkpay.createPaymentId({
      network: 'sui',
      asset: {
        address: '0x000000000000000000000000000000000000000000000000000000000000abcd::meme::MEME',
        decimals: 8,
      },
      amount: '300000000',
    });
    expect(decodeId(customSui.id).terms.amount).toBe(300_000_000n);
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
          amount: '25000000',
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
      return stubPayment(evilId, sent.deposit_address);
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
      return stubPayment(evilId, sent.deposit_address);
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
      return stubPayment(evilId, sent.deposit_address);
    }, 'amount');

    // 4. Different deposit_address
    await runWithMutatedResponse(
      (sent) => stubPayment(sent.id, EVM_FOREIGN_DEST),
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
        amount: '10000000',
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
      await zkpayNoRpc.createPayment({ network: 'base', asset: 'ETH', amount: '1' });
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

  it('registers, reads and lists payments with the key, the label and an Idempotency-Key', async () => {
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
        const p = stubPayment(id, depositAddress);
        registeredPayments.set(id, p);
        return Promise.resolve(
          new Response(JSON.stringify(p), {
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
      destinations: { evm: EVM_DEST },
      snapshot,
      fetch: fetchMock,
    });

    const { payment, checkoutUrl } = await zkpay.createPayment({
      network: 'base',
      asset: 'USDC',
      amount: '25000000',
      referenceId: 'ORD-99',
    });
    const { payment: second } = await zkpay.createPayment({
      network: 'base',
      asset: 'USDC',
      amount: '25000000',
      referenceId: 'ORD-99',
    });
    expect(checkoutUrl).toBe(`https://pay.zkpay.cc/p/${payment.id}`);
    expect(second.id).not.toBe(payment.id);
    expect(calls[0]?.headers['authorization']).toBe('Bearer zk_live_testkey');
    expect(calls[0]?.headers['idempotency-key']).toBe(payment.digest);
    expect(calls[0]?.body).toMatchObject({ id: payment.id, reference_id: 'ORD-99' });

    const fetched = await zkpay.getPayment(payment.id);
    expect(fetched.id).toBe(payment.id);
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
      const minted = await zkpay.createPaymentId({
        network: 'base',
        asset: { address: CUSTOM_TOKEN, decimals: 18 },
        amount: '1000000000000000000',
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
      const minted = await zkpay.createPaymentId({ network: 'base', asset: 'USDC' });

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

      await expect(zkpay.createPayment({ network: 'base', asset: 'ETH' })).rejects.toBeInstanceOf(ZkpayApiError);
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
        amount: '10000000',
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
        { network: 'base', asset: 'USDC', amount: '5000000' },
        { destination: EVM_DEST, snapshot: closedSnapshot },
      ),
    ).rejects.toThrow(/Update @zkpay\/sdk to the latest version/);

    await expect(
      mintId(
        { network: 'base', asset: 'USDC', amount: '5000000' },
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
        mintId({ network: 'sui', asset: 'SUI' }, { destination: SUI_DEST, snapshot }),
      ).rejects.toThrow(UnsupportedAnchorError);
    },
  );
});
