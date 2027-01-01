import type {
  AnyFamilyAdapter,
  AssetRef,
  Balance,
  DecodedId,
  Deposit,
  SweepOutcome,
  UnsignedSweep,
  VerifiedAnchor,
} from '@zkpay/core';
import type { SweepSimulation } from '@zkpay/sdk/evm/sweep';
import type { AssetNetwork } from '@zkpay/sdk/mint';
import type { TokenRef } from '../assets.js';
import type { SignedTransaction } from '../broadcast.js';
import type { Clock } from '../io.js';
import type { Report } from '../output.js';

export interface Endpoints {
  readonly rpc: string;
  readonly historyRpc: string | undefined;
}

export interface VerifiedPayment {
  readonly id: DecodedId;
  readonly anchor: VerifiedAnchor;
  readonly deposit: Deposit;
}

export interface Holding {
  readonly asset: AssetRef;
  readonly balances: readonly Balance[];
}

export interface Signer {
  readonly address: string;
  /**
   * Reads fees and expiry from the chain, so call it right before sending.
   * Throws a `SweepConflictError` when the sweep has to be planned again.
   */
  readonly sign: (sweep: UnsignedSweep) => Promise<SignedTransaction<SweepOutcome>>;
}

export interface SweepPlanOptions {
  /** Somebody else forwards the same money, so no small part of it may hold up a large one. */
  readonly isContested?: boolean;
}

export interface Sweeper {
  readonly plan: (
    holdings: readonly Holding[],
    sender: string,
    options?: SweepPlanOptions,
  ) => Promise<readonly UnsignedSweep[]>;
  readonly simulate: (sweep: UnsignedSweep) => Promise<SweepSimulation>;
  /** Can return fewer, because some have to wait until the one before them landed. */
  readonly exportUnsigned: (
    sweeps: readonly UnsignedSweep[],
  ) => Promise<readonly UnsignedTransaction[]>;
  readonly parseKey: (secret: string) => Signer | Promise<Signer>;
}

export type UnsignedTransaction = string | Readonly<Record<string, string>>;

export interface Connection {
  readonly reader: unknown;
  readonly requireNetwork: () => Promise<void>;
  readonly openSweeper: (payment: VerifiedPayment) => Promise<Sweeper>;

  readonly readTokenStandard?: (token: string) => Promise<string | null>;
  readonly readTokenAccount?: (
    account: string,
    token: TokenRef,
    deposit: Deposit,
  ) => Promise<Balance>;
  readonly listSignatures?: (address: string) => Promise<readonly string[]>;
  readonly deployAnchors?: (
    readKey: () => Promise<string>,
    output: DeployOutput,
  ) => Promise<Report>;
}

export interface DeployOutput {
  readonly clock: Clock;
  readonly stderr: (text: string) => void;
}

export interface Family {
  readonly adapter: AnyFamilyAdapter;
  readonly anySender?: string;
  readonly noDeployReason?: string;
  readonly connect: (network: AssetNetwork, endpoints: Endpoints) => Connection;
}
