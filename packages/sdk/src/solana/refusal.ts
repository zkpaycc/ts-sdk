import {
  SOLANA_ERROR__TRANSACTION_ERROR__ACCOUNT_NOT_FOUND,
  SOLANA_ERROR__TRANSACTION_ERROR__BLOCKHASH_NOT_FOUND,
  SOLANA_ERROR__TRANSACTION_ERROR__INSUFFICIENT_FUNDS_FOR_FEE,
  SOLANA_ERROR__TRANSACTION_ERROR__INSUFFICIENT_FUNDS_FOR_RENT,
  SOLANA_ERROR__TRANSACTION_ERROR__INVALID_ACCOUNT_FOR_FEE,
  getSolanaErrorFromTransactionError,
  isSolanaError,
} from '@solana/kit';
import { PaymentRefusedError, type PaymentRefusalReason } from '../errors.js';
import {
  ZKPAY_ERROR__DESTINATION_FROZEN,
  ZKPAY_ERROR__INSUFFICIENT_BALANCE,
  ZKPAY_ERROR__WRONG_PAYER_TOKEN_ACCOUNT,
} from './generated/errors/index.js';
import {
  findFailure,
  programErrorOf,
  type SimulationResult,
  type TransactionError,
} from './simulation.js';

const PAYER_INDEX = 0;
/** Means the same in the System program and in both token programs. */
const NOT_ENOUGH_TO_TRANSFER = 1;

const REASON_OF_PROGRAM_ERROR: ReadonlyMap<number | undefined, PaymentRefusalReason> = new Map([
  [NOT_ENOUGH_TO_TRANSFER, 'insufficient_funds'],
  [ZKPAY_ERROR__INSUFFICIENT_BALANCE, 'insufficient_funds'],
  [ZKPAY_ERROR__WRONG_PAYER_TOKEN_ACCOUNT, 'insufficient_funds'],
  [ZKPAY_ERROR__DESTINATION_FROZEN, 'destination_frozen'],
]);

const WORDS: Readonly<Partial<Record<PaymentRefusalReason, string>>> = {
  insufficient_funds: 'the payer does not have enough',
  amount_too_small: 'the amount is too small for the account it goes to',
  destination_frozen: 'the token account of the merchant is frozen',
  expired: 'it was signed too long ago',
};

/** Agave 4.5 says that an empty wallet is an invalid account for the fee, LiteSVM that it is not found. */
const CANNOT_PAY_THE_FEE = [
  SOLANA_ERROR__TRANSACTION_ERROR__ACCOUNT_NOT_FOUND,
  SOLANA_ERROR__TRANSACTION_ERROR__INVALID_ACCOUNT_FOR_FEE,
  SOLANA_ERROR__TRANSACTION_ERROR__INSUFFICIENT_FUNDS_FOR_FEE,
] as const;

function reasonOf(err: TransactionError): PaymentRefusalReason {
  const error = getSolanaErrorFromTransactionError(err);
  if (CANNOT_PAY_THE_FEE.some((code) => isSolanaError(error, code))) return 'insufficient_funds';
  if (isSolanaError(error, SOLANA_ERROR__TRANSACTION_ERROR__INSUFFICIENT_FUNDS_FOR_RENT)) {
    return error.context.accountIndex === PAYER_INDEX ? 'insufficient_funds' : 'amount_too_small';
  }
  if (isSolanaError(error, SOLANA_ERROR__TRANSACTION_ERROR__BLOCKHASH_NOT_FOUND)) return 'expired';
  return REASON_OF_PROGRAM_ERROR.get(programErrorOf(err)) ?? 'other';
}

/** Kit leaves its own words out of production builds. */
export function quoteNetwork(trial: SimulationResult): string {
  const toJsonValue = (_key: string, value: unknown): unknown =>
    typeof value === 'bigint' ? Number(value) : value;
  return findFailure(trial) ?? JSON.stringify(trial.err, toJsonValue);
}

export function requireSuccess(trial: SimulationResult): void {
  if (trial.err === null) return;
  const reason = reasonOf(trial.err);
  const words = WORDS[reason];
  const quote = quoteNetwork(trial);
  throw new PaymentRefusedError(reason, words === undefined ? quote : `${words} (${quote})`);
}
