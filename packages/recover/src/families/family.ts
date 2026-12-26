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

/** What a payment address holds of one asset. Sui keeps it in two forms. */
export interface Holding {
  readonly asset: AssetRef;
  readonly balances: readonly Balance[];
}

export interface Signer {
  readonly address: string;
  /** Reads fees and expiry from the chain, so call it right before sending. */
  readonly sign: (sweep: UnsignedSweep) => Promise<SignedTransaction<SweepOutcome>>;
}

/** Sweeps one payment on one network. */
export interface Sweeper {
  /** One entry for each transaction. The holdings are worth sweeping. */
  readonly plan: (
    holdings: readonly Holding[],
    sender: string,
  ) => Promise<readonly UnsignedSweep[]>;
  /** Throws when the chain cannot be read. */
  readonly simulate: (sweep: UnsignedSweep) => Promise<SweepSimulation>;
  /** What another wallet can sign now. Some have to wait until the one before them landed. */
  readonly exportUnsigned: (
    sweeps: readonly UnsignedSweep[],
  ) => Promise<readonly UnsignedTransaction[]>;
  /** Throws a usage error for a malformed key. */
  readonly parseKey: (secret: string) => Signer | Promise<Signer>;
}

export type UnsignedTransaction = string | Readonly<Record<string, string>>;

export interface Connection {
  /** Reads for the adapter. */
  readonly reader: unknown;
  /** Throws `WrongNetworkError` when the endpoint serves another network. */
  readonly requireNetwork: () => Promise<void>;
  /** Throws `CliError` when this network or endpoint cannot sweep. */
  readonly openSweeper: (payment: VerifiedPayment) => Promise<Sweeper>;

  readonly readTokenStandard?: (token: string) => Promise<string | null>;
  /** Reads one token account of the payment address. Throws a usage error for any other account. */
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

/** What the commands need from one chain family. */
export interface Family {
  readonly adapter: AnyFamilyAdapter;
  /** Stands for the wallet when `--print-unsigned` comes without one. Missing where it has to be known. */
  readonly anySender?: string;
  /** Why `deploy-anchors` cannot help. */
  readonly noDeployReason?: string;
  readonly connect: (network: AssetNetwork, endpoints: Endpoints) => Connection;
}
