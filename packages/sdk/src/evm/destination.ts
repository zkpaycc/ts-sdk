import { DESTINATION_REFUSAL_CODES, type DestinationCheck, type Eip155Reader } from '@zkpay/core';
import { hexToBytes } from '@zkpay/core/bytes';
import { encodeBalanceOf } from './balances.js';

/** Nobody uses this address. The call puts the probe there and leaves the chain as it is. */
const PROBE_ADDRESS = '0x00000000000000000000000000000000007a6b70';
const PROBE_BALANCE = 1_000_000n;

const TOOK_THE_COIN = 0b01;
const IS_A_TOKEN = 0b10;

/**
 * Gets `balanceOf(destination)` as its calldata. It sends one unit of the coin to that address, asks
 * it the same question, and returns one byte: bit 0 when the coin went through, bit 1 when the
 * answer was one word. Both in one call, so that both are about the same block.
 *
 * PUSH1 0, DUP1, DUP1, DUP1, PUSH1 1, PUSH1 4, CALLDATALOAD, GAS, CALL,
 * CALLDATASIZE, PUSH1 0, DUP1, CALLDATACOPY,
 * PUSH1 0, DUP1, CALLDATASIZE, DUP2, PUSH1 4, CALLDATALOAD, GAS, STATICCALL,
 * RETURNDATASIZE, PUSH1 32, EQ, AND, PUSH1 1, SHL, OR,
 * PUSH1 0, MSTORE8, PUSH1 1, PUSH1 0, RETURN
 */
const PROBE = hexToBytes(
  '0x600080808060016004355af1366000803760008036816004355afa3d6020141660011b1760005360016000f3',
);

function readAnswer(answer: Uint8Array): DestinationCheck {
  const { rejectsNative, isToken } = DESTINATION_REFUSAL_CODES.eip155;
  switch (answer.length === 1 ? answer[0] : undefined) {
    case TOOK_THE_COIN:
      return { status: 'accepted' };
    case 0:
      return { status: 'refused', code: rejectsNative };
    case IS_A_TOKEN:
    case IS_A_TOKEN | TOOK_THE_COIN:
      return { status: 'refused', code: isToken };
    default:
      return { status: 'unchecked', reason: 'reader-failed' };
  }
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
