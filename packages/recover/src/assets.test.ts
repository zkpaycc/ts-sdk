import { hexToBytes, utf8ToBytes } from '@zkpay/core/bytes';
import { TOKEN_2022_PROGRAM_ID, encodeSolanaAssetTerm } from '@zkpay/chains/solana';
import { describe, expect, it } from 'vitest';
import { makeEvmId } from '../../chains/test/evm/payment.js';
import { USDC_MINT, makeSolanaId } from '../../chains/test/solana/payment.js';
import { makeSuiId } from '../../chains/test/sui/payment.js';
import { selectAssets, selectToken, type AssetSource } from './assets.js';
import { eip155 } from './families/eip155/index.js';
import { solana } from './families/solana/index.js';
import { sui } from './families/sui/index.js';
import { networkOfPayment, parseEvmNetwork } from './network.js';

const TOKEN = '0x4200000000000000000000000000000000000006';
const SEPOLIA_USDC = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';
const DEVNET = 'solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1';
const SUI_COIN = `0x${'ab'.repeat(32)}::meme::MEME`;

const evmId = makeEvmId({ chainId: 11_155_111n });
const solanaId = makeSolanaId();
const suiId = makeSuiId();

const onEvm: AssetSource = {
  ...{ id: evmId, adapter: eip155.adapter, network: networkOfPayment(evmId) },
  isNetworkOfPayment: true,
};
const onSolana: AssetSource = {
  ...{ id: solanaId, adapter: solana.adapter, network: networkOfPayment(solanaId) },
  isNetworkOfPayment: true,
  readTokenStandard: () => Promise.resolve('token-2022'),
};
const onSui: AssetSource = {
  ...{ id: suiId, adapter: sui.adapter, network: networkOfPayment(suiId) },
  isNetworkOfPayment: true,
};

describe('--asset', () => {
  it.each<[string, AssetSource, string]>([
    ['EVM', onEvm, 'eip155:11155111/slip44:60'],
    ['Solana', onSolana, `${DEVNET}/slip44:501`],
    ['Sui', onSui, 'sui:testnet/slip44:784'],
  ])('takes the CAIP-19 id of the native coin on %s', async (_name, source, caip19) => {
    await expect(selectAssets(source, [caip19])).resolves.toMatchObject([{ caip19, raw: null }]);
  });

  it.each<[string, AssetSource, string, string]>([
    ['a symbol', onEvm, 'usdc', `eip155:11155111/erc20:${SEPOLIA_USDC}`],
    ['a contract', onEvm, TOKEN, `eip155:11155111/erc20:${TOKEN}`],
    ['the CAIP-19 id of a contract', onEvm, `eip155:11155111/erc20:${TOKEN}`, `eip155:11155111/erc20:${TOKEN}`],
    ['a coin type', onSui, SUI_COIN, `sui:testnet/coin:${encodeURIComponent(SUI_COIN)}`],
  ])('takes %s', async (_name, source, text, caip19) => {
    const [asset] = await selectAssets(source, [text]);
    expect(asset?.caip19.toLowerCase()).toBe(caip19.toLowerCase());
    expect(asset?.raw).toBeInstanceOf(Uint8Array);
  });

  it.each([USDC_MINT, `${DEVNET}/token:${USDC_MINT}`])(
    'asks the chain which program the mint %s belongs to',
    async (text) => {
      const [asset] = await selectAssets(onSolana, [text]);
      expect(asset?.raw).toEqual(encodeSolanaAssetTerm('token-2022', USDC_MINT));
    },
  );

  it('counts an asset once that two texts name', async () => {
    await expect(selectAssets(onEvm, [SEPOLIA_USDC, 'USDC'])).resolves.toHaveLength(1);
  });

  it.each<[string, AssetSource, string]>([
    ['a symbol that nobody listed', onEvm, 'DOGE'],
    ['the native coin of another family', onEvm, 'eip155:11155111/slip44:501'],
    ['a token on another network', onEvm, `eip155:1/erc20:${TOKEN}`],
    ['another kind of token', onEvm, `eip155:11155111/erc721:${TOKEN}`],
    ['no coin type', onSui, 'sui:testnet/coin:abc'],
    ['no mint', { ...onSolana, readTokenStandard: () => Promise.resolve(null) }, USDC_MINT],
  ])('refuses %s', async (_name, source, text) => {
    await expect(selectAssets(source, [text])).rejects.toMatchObject({
      exitCode: 1,
      message: expect.stringMatching(/^--asset does not match any asset on /) as string,
    });
  });

  it('names what it would take', async () => {
    await expect(selectAssets(onEvm, ['DOGE'])).rejects.toThrow(/Use one of: .*USDC.*, a token address/);
  });
});

describe('without --asset', () => {
  const names = async (source: AssetSource) =>
    (await selectAssets(source, [])).map(({ caip19 }) => caip19.toLowerCase());
  const forToken = makeEvmId({ chainId: 11_155_111n, asset: hexToBytes(TOKEN) });

  it('are the native coin, the token of the payment and every listed one', async () => {
    const found = await names({ ...onEvm, id: forToken });
    expect(found.slice(0, 2)).toEqual([
      'eip155:11155111/slip44:60',
      `eip155:11155111/erc20:${TOKEN}`,
    ]);
    expect(found).toContain(`eip155:11155111/erc20:${SEPOLIA_USDC.toLowerCase()}`);
    expect(new Set(found).size).toBe(found.length);
  });

  it('has the coin type of a Sui payment as the id holds it', async () => {
    const id = makeSuiId({ coinType: SUI_COIN });
    const [, coin] = await selectAssets({ ...onSui, id }, []);
    expect(coin?.raw).toEqual(utf8ToBytes(SUI_COIN));
  });

  it('is only the native coin on a network where nothing is listed', async () => {
    const network = parseEvmNetwork('eip155:137');
    const elsewhere = { ...onEvm, id: forToken, network, isNetworkOfPayment: false };
    await expect(names(elsewhere)).resolves.toEqual(['eip155:137/slip44:60']);
  });
});

describe('the token of a token account', () => {
  const forToken = makeSolanaId({ asset: encodeSolanaAssetTerm('token', USDC_MINT) });

  it('is the one of the payment', async () => {
    const { raw } = await selectToken({ ...onSolana, id: forToken }, []);
    expect(raw).toEqual(forToken.terms.asset);
  });

  it('is the one that --asset names', async () => {
    const { raw } = await selectToken(onSolana, [USDC_MINT]);
    expect(raw).toEqual(encodeSolanaAssetTerm('token-2022', USDC_MINT));
  });

  it.each<[string, readonly string[]]>([
    ['the native coin of the payment', []],
    ['the native coin', [`${DEVNET}/slip44:501`]],
    ['two tokens', [USDC_MINT, TOKEN_2022_PROGRAM_ID]],
  ])('is not %s', async (_name, texts) => {
    await expect(selectToken(onSolana, texts)).rejects.toThrow('--token-account needs one token');
  });
});
