import { FAMILY_CODES, type AnyFamilyAdapter, type AssetRef } from '@zkpay/core';
import { bytesToHex } from '@zkpay/core/bytes';
import { createRegistryClient, getSnapshot, type RegistryClient } from '@zkpay/registry';
import { describe, expect, it } from 'vitest';
import { findAsset, resolveAsset, type AssetInput, type AssetNetwork } from './assets.js';
import { adapterOn, createChains } from './chains.js';
import { SdkConfigError } from './errors.js';
import { resolveNetwork, type NetworkName } from './networks.js';

const chains = createChains();
const { registry } = chains;

const TOKEN = '0x4200000000000000000000000000000000000006';
const MINT = '2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo';
const COIN = `0x${'ab'.repeat(32)}::meme::MEME`;
const COIN_ID = `sui:testnet/coin:${encodeURIComponent(COIN)}`;
const DEVNET = 'solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1';
const DEVNET_USDC = '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU';
const USDC = '0x036CbD53842c5426634e7929541eC2318f3dCF7e';

function resolve(network: NetworkName, asset: AssetInput, from: RegistryClient = registry): AssetRef {
  const found = resolveNetwork(from, network);
  return resolveAsset(asset, found, from, adapterOn(chains, found));
}

describe('resolveAsset', () => {
  it.each<[NetworkName, string, string, number]>([
    ['base-sepolia', 'USDC', 'eip155:84532/erc20:0x036cbd53842c5426634e7929541ec2318f3dcf7e', 6],
    ['base-sepolia', 'usdc', 'eip155:84532/erc20:0x036cbd53842c5426634e7929541ec2318f3dcf7e', 6],
    ['base-sepolia', 'ETH', 'eip155:84532/slip44:60', 18],
    ['bnb', 'USDC', 'eip155:56/erc20:0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d', 18],
    ['solana-devnet', 'USDC', `${DEVNET}/token:${DEVNET_USDC}`, 6],
    ['sui-testnet', 'SUI', 'sui:testnet/slip44:784', 9],
  ])('on %s, finds %s', (network, symbol, caip19, decimals) => {
    expect(resolve(network, symbol)).toMatchObject({ caip19, decimals });
  });

  it.each<[NetworkName, string, string]>([
    ['base-sepolia', 'USDX', 'Unknown asset "USDX" on Base Sepolia. Use one of: USDC, ETH'],
    ['bnb-testnet', 'BNB', 'Unknown asset "BNB" on BNB Smart Chain Testnet. Use one of: tBNB'],
  ])('on %s, %s is unknown and the error lists the symbols', (network, symbol, message) => {
    expect(() => resolve(network, symbol)).toThrow(new SdkConfigError(message));
  });

  it('needs an asset, and names the ones on the network', () => {
    expect(() => resolve('base-sepolia', undefined as unknown as string)).toThrow(
      new SdkConfigError('asset is required. On Base Sepolia, use one of: USDC, ETH'),
    );
  });

  it.each(registry.getSnapshot().assets.map(({ id, network }) => [id, network] as const))(
    'takes %s as the registry spells it',
    (id, network) => {
      expect(resolve(network as NetworkName, id).caip19).toBe(id);
    },
  );

  it.each<[NetworkName, string, AssetInput]>([
    ['base-sepolia', `eip155:84532/erc20:${TOKEN}`, { address: TOKEN }],
    ['base-sepolia', `eip155:84532/erc20:${TOKEN}`, { address: TOKEN, standard: 'ERC20' }],
    ['solana-devnet', `${DEVNET}/token:${MINT}`, { address: MINT, standard: 'spl' }],
    ['sui-testnet', COIN_ID, { address: COIN }],
    ['sui-testnet', COIN_ID, { address: COIN, standard: 'sui-coin' }],
    ['sui-testnet', COIN_ID, `sui:testnet/coin:${COIN}`],
  ])('on %s, an unlisted token is %s, also when it is %j', (network, caip19, asset) => {
    expect(resolve(network, asset)).toMatchObject({ caip19, decimals: undefined });
  });

  it('keeps the decimals that the caller knows of an unlisted token', () => {
    expect(resolve('base-sepolia', { address: TOKEN, decimals: 18 }).decimals).toBe(18);
  });

  it.each<[NetworkName, string]>([
    ['base-sepolia', 'eip155:84532/slip44:60'],
    ['solana-devnet', `${DEVNET}/slip44:501`],
    ['sui-testnet', 'sui:testnet/slip44:784'],
  ])("on %s, takes the network's own coin as %s", (network, caip19) => {
    expect(resolve(network, caip19).raw).toBeNull();
    expect(resolve(network, { caip19 }).raw).toBeNull();
  });

  it.each<[string, AssetInput]>([
    ['its address', { address: USDC }],
    ['its address without capitals', { address: USDC.toLowerCase() }],
    ['its id with capitals', `eip155:84532/erc20:${USDC}`],
    ['its id and what the registry knows', { address: USDC, decimals: 6, standard: 'erc20' }],
  ])('knows a listed token by %s', (_label, asset) => {
    expect(resolve('base-sepolia', asset)).toMatchObject({
      caip19: `eip155:84532/erc20:${USDC.toLowerCase()}`,
      decimals: 6,
    });
  });

  it('refuses decimals that the registry contradicts', () => {
    expect(() => resolve('base-sepolia', { address: USDC, decimals: 18 })).toThrow(
      new SdkConfigError('USDC has 6 decimals here, not 18'),
    );
  });

  it.each([-1, 6.5, 256, Number.NaN])('refuses %s decimals', (decimals) => {
    expect(() => resolve('base-sepolia', { address: TOKEN, decimals })).toThrow(
      new SdkConfigError('decimals must be a whole number, such as 6'),
    );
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
    ['solana-devnet', `${DEVNET}/slip44:60`],
    ['solana-devnet', `${DEVNET}/erc20:${MINT}`],
    ['solana-devnet', `${DEVNET}/token:abc`],
    ['sui-testnet', 'sui:testnet/slip44:60'],
    ['sui-testnet', 'sui:testnet/coin:abc'],
    ['sui-testnet', 'sui:testnet/coin:%ZZ'],
    ['sui-testnet', `sui:testnet/token:${encodeURIComponent(COIN)}`],
  ];

  it.each(REFUSED)('on %s, refuses the id %s', (network, caip19) => {
    const message = `Unknown asset "${caip19}" on `;

    expect(() => resolve(network, caip19)).toThrow(message);
    expect(() => resolve(network, { caip19 })).toThrow(message);
  });

  it.each<[NetworkName, string]>([
    ['base-sepolia', '0x1234'],
    ['solana-devnet', 'abc'],
    ['sui-testnet', 'abc'],
  ])('on %s, refuses the address %s', (network, address) => {
    expect(() => resolve(network, { address })).toThrow(`Unknown asset "${address}" on `);
  });

  it('refuses a network that the registry does not list an asset for', () => {
    const base = resolveNetwork(registry, 'base');
    const network: AssetNetwork = { ...base, caip2: 'near:testnet', name: 'NEAR Testnet' };
    const adapter = { code: FAMILY_CODES.near, tokenStandards: {} } as AnyFamilyAdapter;

    expect(() => resolveAsset('near:testnet/slip44:397', network, registry, adapter)).toThrow(
      new SdkConfigError('Unknown asset "near:testnet/slip44:397" on NEAR Testnet'),
    );
  });

  it('refuses a misspelled detail of a token', () => {
    expect(() =>
      resolve('base-sepolia', { address: TOKEN, decimal: 18 } as unknown as AssetInput),
    ).toThrow('asset has no option "decimal"');
  });

  describe('the standard of a token', () => {
    const programOf = ({ raw }: AssetRef): string => bytesToHex(raw ?? new Uint8Array()).slice(0, 2);

    it.each([
      ['spl', '00'],
      ['token-2022', '01'],
    ])('decides the Solana program: %s', (standard, program) => {
      expect(programOf(resolve('solana-devnet', { address: MINT, standard }))).toBe(program);
    });

    it.each<AssetInput>([{ address: MINT }, `${DEVNET}/token:${MINT}`])(
      'must be there for an unlisted Solana token: %j',
      (asset) => {
        expect(() => resolve('solana-devnet', asset)).toThrow(
          'so say which token standard it has. Set standard to spl or token-2022',
        );
      },
    );

    it('is known for a listed Solana token', () => {
      expect(programOf(resolve('solana-devnet', { address: DEVNET_USDC }))).toBe('00');
    });

    it('is refused when the registry contradicts it', () => {
      expect(() =>
        resolve('solana-devnet', { address: DEVNET_USDC, standard: 'token-2022' }),
      ).toThrow(new SdkConfigError('The standard of USDC is "spl", not "token-2022"'));
    });

    it.each<[NetworkName, string, string, string]>([
      ['base-sepolia', TOKEN, 'erc721', 'On Base Sepolia, use one of: erc20'],
      ['solana-devnet', MINT, 'token-2023', 'On Solana Devnet, use one of: spl, token-2022'],
      ['sui-testnet', COIN, 'toString', 'On Sui Testnet, use one of: sui-coin'],
    ])('on %s, %s cannot be %s', (network, address, standard, choices) => {
      expect(() => resolve(network, { address, standard })).toThrow(
        new SdkConfigError(`Unknown token standard "${standard}". ${choices}`),
      );
    });
  });

  it('finds a Sui coin in the registry in use, not in the bundled one', () => {
    const snapshot = getSnapshot();
    const listed = {
      ...snapshot.assets.find(({ id }) => id.startsWith('sui:testnet/coin:')),
      id: COIN_ID,
      contract: COIN,
      symbol: 'MEME',
    } as (typeof snapshot.assets)[number];
    const local = createRegistryClient({ ...snapshot, assets: [...snapshot.assets, listed] });

    expect(resolve('sui-testnet', 'MEME', local).caip19).toBe(COIN_ID);
  });
});

describe('findAsset', () => {
  const find = (asset: string): ReturnType<typeof findAsset> => {
    const network = resolveNetwork(registry, 'bnb');
    return findAsset(asset, network, registry, adapterOn(chains, network));
  };

  it('tells the id, the symbol and the decimals', () => {
    const usdc = {
      id: 'eip155:56/erc20:0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d',
      symbol: 'USDC',
      decimals: 18,
    };

    expect(find('USDC')).toEqual(usdc);
    expect(find(usdc.id)).toEqual(usdc);
  });

  it('does not know an unlisted token', () => {
    expect(() => find(`eip155:56/erc20:${TOKEN}`)).toThrow(SdkConfigError);
  });
});
