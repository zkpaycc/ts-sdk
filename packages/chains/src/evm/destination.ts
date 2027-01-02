import {
  DESTINATION_REFUSAL_CODES,
  type DestinationAccountKind,
  type DestinationCheck,
} from '@zkpay/core';
import { hexToBytes } from '@zkpay/core/bytes';
import type { Eip155Reader } from '../types.js';
import { encodeBalanceOf } from './balances.js';

/** Nobody uses this address. The call puts the probe there and leaves the chain as it is. */
const PROBE_ADDRESS = '0x00000000000000000000000000000000007a6b70';
const PROBE_BALANCE = 1_000_000n;

const TOOK_THE_COIN = 0b001;
const IS_A_TOKEN = 0b010;
const IS_SMART_CONTRACT = 0b100;

/**
 * Gets `balanceOf(destination)` as its calldata. In one atomic call it:
 * - sends 1 wei to `destination` (bit 0 = acceptsNative)
 * - staticcalls `balanceOf(destination)` (bit 1 = returned exactly 32 bytes)
 * - checks `extcodesize > 0` excluding 23-byte `0xef0100` EIP-7702 delegations (bit 2 = isSmartContract)
 */
const PROBE = hexToBytes(
  '0x600080808060016004355af1366000803760008036816004355afa3d6020141660011b176004353b8015159060171460006000526003600060006004353c60005160e81c62ef01001416151660021b1760005360016000f3',
);

function readAnswer(answer: Uint8Array): DestinationCheck {
  if (answer.length !== 1) return { status: 'unchecked', reason: 'reader-failed' };
  const bits = answer[0] ?? 0;
  if (bits > (TOOK_THE_COIN | IS_A_TOKEN | IS_SMART_CONTRACT)) {
    return { status: 'unchecked', reason: 'reader-failed' };
  }
  const tookCoin = (bits & TOOK_THE_COIN) !== 0;
  const isToken = (bits & IS_A_TOKEN) !== 0;
  const isContract = (bits & IS_SMART_CONTRACT) !== 0;
  const { rejectsNative, isToken: isTokenCode } = DESTINATION_REFUSAL_CODES;
  const accountKind: DestinationAccountKind = isContract
    ? 'contract'
    : tookCoin && !isToken
      ? 'eoa'
      : 'delegated';

  if (isToken) return { status: 'refused', code: isTokenCode, accountKind };
  if (!tookCoin) return { status: 'refused', code: rejectsNative, accountKind };
  return { status: 'accepted', accountKind };
}

export async function checkDestination(
  destination: Uint8Array,
  reader: Eip155Reader,
): Promise<DestinationCheck> {
  try {
    const answer = await reader.call({
      to: PROBE_ADDRESS,
      data: encodeBalanceOf(destination),
      stateOverride: { [PROBE_ADDRESS]: { balance: PROBE_BALANCE, code: PROBE } },
    });
    return readAnswer(answer);
  } catch (cause: unknown) {
    return { status: 'unchecked', reason: 'reader-failed', cause };
  }
}
