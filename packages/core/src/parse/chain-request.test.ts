import { describe, expect, it } from 'vitest';
import { parse, type ParseResult } from '../index.js';

const TOKEN = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
const RECIPIENT = '0x7e55C921bF5146Fa41C81F8fcE3019b3bC3187D1';
const SUI_RECIPIENT = `0x${'14d6e16379a9f57b'.repeat(4)}`;
const SOLANA_RECIPIENT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const TON_RECIPIENT = `UQ${'A'.repeat(43)}JKZ`;
const TRON_RECIPIENT = 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t';

function request(family: string, address: string, raw: string, network?: string): ParseResult {
  const chain = network === undefined ? {} : { network };
  return { kind: 'candidates', items: [{ kind: 'chainRequest', family, address, ...chain, raw }] };
}

describe('the payment link of an Ethereum wallet', () => {
  it.each([
    ['a payment in the native coin', `ethereum:${RECIPIENT}?value=1`, undefined],
    ['a payment on a named chain', `ethereum:${RECIPIENT}@8453?value=1`, 'eip155:8453'],
    ['the pay- prefix', `ethereum:pay-${RECIPIENT}@1`, 'eip155:1'],
    ['a link in capitals', `ETHEREUM:${RECIPIENT}`, undefined],
    [
      'a token transfer',
      `ethereum:${TOKEN}@8453/transfer?address=${RECIPIENT}&uint256=100000000`,
      'eip155:8453',
    ],
    [
      'a token transfer without a chain',
      `ethereum:${TOKEN}/transfer?uint256=1&address=${RECIPIENT}`,
      undefined,
    ],
  ])('names the recipient of %s', (_case, link, network) => {
    expect(parse(link)).toEqual(request('eip155', RECIPIENT, link, network));
  });

  it.each([
    ['a token transfer without a recipient', `ethereum:${TOKEN}@8453/transfer?uint256=1`],
    ['a token transfer to a name', `ethereum:${TOKEN}@8453/transfer?address=shop.eth&uint256=1`],
    ['a token transfer to a shortened address', `ethereum:${TOKEN}/transfer?address=${RECIPIENT.slice(0, -1)}`],
    ['a token transfer to two recipients', `ethereum:${TOKEN}/transfer?address=${RECIPIENT}&address=${TOKEN}`],
    ['an approval', `ethereum:${TOKEN}@8453/approve?address=${RECIPIENT}&uint256=1`],
    ['transferFrom', `ethereum:${TOKEN}@8453/transferFrom?address=${RECIPIENT}&address=${TOKEN}&uint256=1`],
    ['an address with a digit too many', `ethereum:${RECIPIENT}1`],
    ['a name in place of the address', 'ethereum:shop.eth@1'],
    ['a chain id that is no number', `ethereum:${RECIPIENT}@0x1`],
    ['chain 0', `ethereum:${RECIPIENT}@0`],
  ])('names nobody for %s', (_case, link) => {
    expect(parse(link)).toEqual({ kind: 'unknown' });
  });
});

describe('the payment link of another chain', () => {
  it.each([
    ['solana', SOLANA_RECIPIENT, `solana:${SOLANA_RECIPIENT}?amount=1`],
    ['solana', SOLANA_RECIPIENT, `SOLANA:${SOLANA_RECIPIENT}`],
    ['tvm', TON_RECIPIENT, `ton://transfer/${TON_RECIPIENT}?amount=1000000000`],
    ['tron', TRON_RECIPIENT, `tron:${TRON_RECIPIENT}?amount=5`],
    ['sui', SUI_RECIPIENT, `sui:pay?receiver=${SUI_RECIPIENT}&amount=1000`],
    ['sui', SUI_RECIPIENT, `sui:${SUI_RECIPIENT}`],
    ['near', 'merchant.near', 'near:merchant.near'],
  ])('names the %s recipient %s in %s', (family, address, link) => {
    expect(parse(link)).toEqual(request(family, address, link));
  });

  it.each([
    ['a Solana transaction request', 'solana:https%3A%2F%2Fshop.example%2Fpay'],
    ['a TON address that is too short', `ton://transfer/${TON_RECIPIENT.slice(1)}`],
    ['a TON address without a transfer', `ton:${TON_RECIPIENT}`],
    ['a Sui payment without a recipient', 'sui:pay?amount=1000'],
    ['a Sui payment to two recipients', `sui:pay?receiver=${SUI_RECIPIENT}&receiver=0x${'1'.repeat(64)}`],
    ['a Sui address next to another one', `sui:${SUI_RECIPIENT}?address=0x${'1'.repeat(64)}`],
    ['a Sui address next to a receiver', `sui:${SUI_RECIPIENT}?receiver=0x${'1'.repeat(64)}`],
    ['a Sui link that is no payment', `sui:stake?receiver=${SUI_RECIPIENT}`],
    ['a NEAR account in capitals', 'near:Merchant.near'],
    ['a chain nobody knows', 'bitcoin:bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq'],
  ])('names nobody for %s', (_case, link) => {
    expect(parse(link)).toEqual({ kind: 'unknown' });
  });
});
