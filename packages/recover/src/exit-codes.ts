/**
 * Canonical `zkpay-recover` exit codes (`docs/06-sdk.md` "zkpay-recover"):
 * - 0: done
 * - 1: usage error
 * - 2: payment ID invalid
 * - 3: anchor unsupported or not deployed
 * - 4: nothing to sweep
 * - 5: simulation failed, or it shows that nothing would be swept
 * - 6: transaction failed, or it landed without confirming every asset
 */
export const RECOVER_EXIT_CODES = Object.freeze({
  DONE: 0,
  USAGE: 1,
  INVALID_ID: 2,
  ANCHOR_UNSUPPORTED: 3,
  NOTHING_TO_SWEEP: 4,
  SIMULATION_FAILED: 5,
  TX_FAILED: 6,
} as const);

export type RecoverExitCode = (typeof RECOVER_EXIT_CODES)[keyof typeof RECOVER_EXIT_CODES];

export class RecoverCliError extends Error {
  readonly exitCode: RecoverExitCode;
  readonly details: Readonly<Record<string, unknown>> | undefined;

  constructor(
    exitCode: RecoverExitCode,
    message: string,
    details?: Readonly<Record<string, unknown>>,
  ) {
    super(message);
    this.name = 'RecoverCliError';
    this.exitCode = exitCode;
    this.details = details;
  }
}
