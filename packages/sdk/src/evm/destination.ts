import { DESTINATION_REFUSAL_CODES, type DestinationCheck, type Eip155Reader } from '@zkpay/core';
import { concatBytes } from '@zkpay/core/bytes';

/** An address that nobody uses. The call puts the probe there and leaves the chain as it is. */
const PROBE_ADDRESS = '0x00000000000000000000000000000000007a6b70';
const PROBE_BALANCE = 1_000_000n;
const TOOK_THE_COIN = 0x01;
const REFUSED_THE_COIN = 0x00;

/** PUSH1 0, DUP1, DUP1, DUP1, PUSH1 1, PUSH20 */
const BEFORE_DESTINATION = Uint8Array.of(0x60, 0x00, 0x80, 0x80, 0x80, 0x60, 0x01, 0x73);
/** GAS, CALL, PUSH1 0, MSTORE8, PUSH1 1, PUSH1 0, RETURN */
const AFTER_DESTINATION = Uint8Array.of(
  0x5a, 0xf1, 0x60, 0x00, 0x53, 0x60, 0x01, 0x60, 0x00, 0xf3,
);

/**
 * Sends 1 wei to the destination and returns one byte: whether it took it. A node that ignores the
 * state override returns nothing, which then does not look like an answer.
 */
function buildProbe(destination: Uint8Array): Uint8Array {
  return concatBytes([BEFORE_DESTINATION, destination, AFTER_DESTINATION]);
}

export async function checkDestination(
  destination: Uint8Array,
  reader: Eip155Reader,
): Promise<DestinationCheck> {
  try {
    const answer = await reader.call({
      to: PROBE_ADDRESS,
      data: new Uint8Array(),
      stateOverride: {
        [PROBE_ADDRESS]: { balance: PROBE_BALANCE, code: buildProbe(destination) },
      },
    });
    if (answer.length === 1 && answer[0] === TOOK_THE_COIN) return { status: 'accepted' };
    if (answer.length === 1 && answer[0] === REFUSED_THE_COIN) {
      return { status: 'refused', code: DESTINATION_REFUSAL_CODES.eip155.rejectsNative };
    }
  } catch (cause: unknown) {
    return { status: 'unchecked', reason: 'reader-failed', cause };
  }
  return { status: 'unchecked', reason: 'reader-failed' };
}
