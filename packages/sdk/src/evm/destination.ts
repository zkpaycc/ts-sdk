import { DESTINATION_REFUSAL_CODES, type DestinationCheck, type Eip155Reader } from '@zkpay/core';
import { concatBytes } from '@zkpay/core/bytes';

/** Nobody uses this address. The call puts the probe there and leaves the chain as it is. */
const PROBE_ADDRESS = '0x00000000000000000000000000000000007a6b70';
const PROBE_BALANCE = 1_000_000n;

const TOOK_THE_COIN = 0b01;
const IS_A_TOKEN = 0b10;

/** PUSH1 0, DUP1, DUP1, DUP1, PUSH1 1, PUSH20 */
const BEFORE_PAYING = Uint8Array.of(0x60, 0x00, 0x80, 0x80, 0x80, 0x60, 0x01, 0x73);
/** GAS, CALL */
const PAY = Uint8Array.of(0x5a, 0xf1);

/** PUSH4 balanceOf(address), PUSH1 224, SHL, PUSH1 0, MSTORE, ADDRESS, PUSH1 4, MSTORE */
const WRITE_QUESTION = Uint8Array.of(
  0x63, 0x70, 0xa0, 0x82, 0x31, 0x60, 0xe0, 0x1b, 0x60, 0x00, 0x52, 0x30, 0x60, 0x04, 0x52,
);
/** PUSH1 0, DUP1, PUSH1 36, DUP2, PUSH20 */
const BEFORE_ASKING = Uint8Array.of(0x60, 0x00, 0x80, 0x60, 0x24, 0x81, 0x73);
/** GAS, STATICCALL */
const ASK = Uint8Array.of(0x5a, 0xfa);
/** RETURNDATASIZE, PUSH1 32, EQ, AND */
const IS_ONE_WORD = Uint8Array.of(0x3d, 0x60, 0x20, 0x14, 0x16);

/** PUSH1 1, SHL, OR, PUSH1 0, MSTORE8, PUSH1 1, PUSH1 0, RETURN */
const RETURN_BOTH_ANSWERS = Uint8Array.of(
  0x60, 0x01, 0x1b, 0x17, 0x60, 0x00, 0x53, 0x60, 0x01, 0x60, 0x00, 0xf3,
);

/**
 * Both questions go in one call. A second call could not tell a wallet that refuses `balanceOf`
 * from a node that fails.
 */
function buildProbe(destination: Uint8Array): Uint8Array {
  return concatBytes([
    BEFORE_PAYING,
    destination,
    PAY,
    WRITE_QUESTION,
    BEFORE_ASKING,
    destination,
    ASK,
    IS_ONE_WORD,
    RETURN_BOTH_ANSWERS,
  ]);
}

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

/** Refuses a token contract too, because money that is sent to one is lost. */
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
    return readAnswer(answer);
  } catch (cause: unknown) {
    return { status: 'unchecked', reason: 'reader-failed', cause };
  }
}
