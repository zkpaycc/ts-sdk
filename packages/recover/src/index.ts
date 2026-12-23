import readline from 'node:readline/promises';
import {
  CORE_PACKAGE_NAME,
  createAdapterSet,
  digest,
  digestHex,
  familyNameByCode,
  parse as parsePaymentInput,
  paymentRef,
  toCaip19,
  toCaip2,
  type AdapterSet,
  type AnchorCheck,
  type AnyFamilyAdapter,
  type Balance,
  type DecodedId,
  type SolanaReader,
  type SweepAssetSummary,
  type VerifiedAnchor,
} from '@zkpay/core';
import { eip155Adapter } from '@zkpay/family-evm';
import { solanaAdapter } from '@zkpay/family-solana';
import { suiAdapter } from '@zkpay/family-sui';
import { createSuiGrpcReader } from '@zkpay/family-sui/grpc';
import { SUI_NETWORK_REF_MAP } from '@zkpay/registry';
import { formatMissingRpcMessage, resolveRecoverAssets, resolveSingleToken } from './assets.js';
import { RECOVER_EXIT_CODES, RecoverCliError, type RecoverExitCode } from './exit-codes.js';
import { deployEip155Anchors, sweepEip155 } from './families/eip155.js';
import {
  SOLANA_NOT_DEPLOYED_MESSAGE,
  formatUnconfirmed,
  readDepositTokenAccount,
  sweepSolana,
} from './families/solana.js';
import { resolveSuiGrpcNetwork, sweepSui } from './families/sui.js';
import {
  loadSecretFromSource,
  parseEip155Key,
  parseKeySource,
  parseSolanaKey,
  parseSuiKey,
  type KeySource,
} from './keys.js';

export const RECOVER_CLI_NAME = 'zkpay-recover' as const;
export const RECOVER_CORE = CORE_PACKAGE_NAME;

export {
  RECOVER_EXIT_CODES,
  RecoverCliError,
  SOLANA_NOT_DEPLOYED_MESSAGE,
  formatMissingRpcMessage,
  loadSecretFromSource,
  parseEip155Key,
  parseKeySource,
  parseSolanaKey,
  parseSuiKey,
  type KeySource,
  type RecoverExitCode,
};

export const RECOVER_LAUNCH_ADAPTERS: readonly AnyFamilyAdapter[] = Object.freeze([
  eip155Adapter,
  solanaAdapter,
  suiAdapter,
]);

export interface RecoverIo {
  readonly stdout?: (line: string) => void;
  readonly stderr?: (line: string) => void;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly promptSecret?: (label: string) => Promise<string>;
  readonly confirm?: (summaryText: string) => Promise<boolean>;
}

export interface RecoverRunResult {
  readonly exitCode: RecoverExitCode;
  readonly data?: unknown;
}

interface ParsedCliArgs {
  readonly command: string | undefined;
  readonly idText: string | undefined;
  readonly rpc: string | undefined;
  readonly key: string | undefined;
  readonly sender: string | undefined;
  readonly assets: readonly string[];
  readonly tokenAccount: string | undefined;
  readonly yes: boolean;
  readonly printUnsigned: boolean;
  readonly json: boolean;
  readonly help: boolean;
}

function bytesToHex(bytes: Uint8Array): string {
  let out = '0x';
  for (const b of bytes) {
    out += b.toString(16).padStart(2, '0');
  }
  return out;
}

function formatUsage(): string {
  return [
    'zkpay-recover — Permissionless zkpay v2 recovery CLI (requires no zkpay server)',
    '',
    'Commands:',
    '  zkpay-recover show <id> [--json]',
    '  zkpay-recover address <id> [--rpc <url>] [--json]',
    '  zkpay-recover balances <id> --rpc <url> [--asset <caip19|symbol>]... [--json]',
    '  zkpay-recover deploy-anchors <id> --rpc <url> --key <source> [--json]',
    '  zkpay-recover sweep <id> --rpc <url> [--key <source>] [--sender <addr>] [--asset <caip19|symbol>]... [--token-account <addr>] [--yes] [--print-unsigned] [--json]',
    '',
    'Solana token accounts (--token-account):',
    '  Sweeps one token account of the deposit instead of its associated token accounts.',
    '  The mint is the one in the payment ID, or the one passed with --asset.',
    '',
    'Key sources (--key):',
    '  file:<path>   Read key from a local file',
    '  env:<VAR>     Read key from an environment variable',
    '  prompt        Prompt interactively with hidden input',
    '  (Raw keys in argv are strictly refused.)',
    '',
    'Exit codes:',
    '  0 done | 1 usage | 2 id invalid | 3 anchor unsupported | 4 nothing to sweep | 5 simulation failed | 6 tx failed',
  ].join('\n');
}

function parseCliArgs(argv: readonly string[]): ParsedCliArgs {
  let command: string | undefined;
  let idText: string | undefined;
  let rpc: string | undefined;
  let key: string | undefined;
  let sender: string | undefined;
  const assets: string[] = [];
  let tokenAccount: string | undefined;
  let yes = false;
  let printUnsigned = false;
  let json = false;
  let help = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === undefined) continue;

    if (arg === '-h' || arg === '--help') {
      help = true;
      continue;
    }
    if (arg === '--yes' || arg === '-y') {
      yes = true;
      continue;
    }
    if (arg === '--print-unsigned') {
      printUnsigned = true;
      continue;
    }
    if (arg === '--json') {
      json = true;
      continue;
    }
    if (arg === '--rpc') {
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) {
        throw new RecoverCliError(RECOVER_EXIT_CODES.USAGE, 'Option --rpc requires a URL value');
      }
      rpc = next;
      i += 1;
      continue;
    }
    if (arg.startsWith('--rpc=')) {
      rpc = arg.slice('--rpc='.length);
      continue;
    }
    if (arg === '--key') {
      const next = argv[i + 1];
      if (next === undefined) {
        throw new RecoverCliError(
          RECOVER_EXIT_CODES.USAGE,
          'Option --key requires file:<path>, env:<VAR>, or prompt',
        );
      }
      key = next;
      i += 1;
      continue;
    }
    if (arg.startsWith('--key=')) {
      key = arg.slice('--key='.length);
      continue;
    }
    if (arg === '--sender') {
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) {
        throw new RecoverCliError(RECOVER_EXIT_CODES.USAGE, 'Option --sender requires an address');
      }
      sender = next;
      i += 1;
      continue;
    }
    if (arg.startsWith('--sender=')) {
      sender = arg.slice('--sender='.length);
      continue;
    }
    if (arg === '--asset') {
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) {
        throw new RecoverCliError(RECOVER_EXIT_CODES.USAGE, 'Option --asset requires a value');
      }
      assets.push(next);
      i += 1;
      continue;
    }
    if (arg.startsWith('--asset=')) {
      assets.push(arg.slice('--asset='.length));
      continue;
    }
    if (arg === '--token-account') {
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) {
        throw new RecoverCliError(
          RECOVER_EXIT_CODES.USAGE,
          'Option --token-account requires an address',
        );
      }
      tokenAccount = next;
      i += 1;
      continue;
    }
    if (arg.startsWith('--token-account=')) {
      tokenAccount = arg.slice('--token-account='.length);
      continue;
    }
    if (arg.startsWith('-')) {
      throw new RecoverCliError(RECOVER_EXIT_CODES.USAGE, `Unknown option: ${arg}`);
    }

    if (command === undefined) {
      command = arg;
    } else if (idText === undefined) {
      idText = arg;
    } else {
      throw new RecoverCliError(RECOVER_EXIT_CODES.USAGE, `Unexpected extra argument: ${arg}`);
    }
  }

  return {
    command,
    idText,
    rpc,
    key,
    sender,
    assets,
    tokenAccount,
    yes,
    printUnsigned,
    json,
    help,
  };
}

// RFC 3339 upper bound (`9999-12-31T23:59:59Z`) for safe ISO-8601 Date formatting.
const MAX_RFC3339_EPOCH_SECONDS = 253_402_300_799n;

function decodePaymentIdOrThrow(idText: string | undefined): DecodedId {
  if (idText === undefined || idText.trim().length === 0) {
    throw new RecoverCliError(RECOVER_EXIT_CODES.USAGE, 'Missing required <id> argument');
  }
  const parsed = parsePaymentInput(idText);
  if (parsed.kind === 'id') {
    return parsed.id;
  }
  if (parsed.kind === 'error') {
    const err = parsed.error;
    throw new RecoverCliError(
      RECOVER_EXIT_CODES.INVALID_ID,
      `Invalid payment ID: ${err.message}`,
      { code: err.code, ...(err.rule !== undefined ? { rule: err.rule } : {}) },
    );
  }
  throw new RecoverCliError(
    RECOVER_EXIT_CODES.INVALID_ID,
    'Invalid payment ID: expected a zkpay1... ID or /p/<id> /x/<id> URL',
  );
}

function createFamilyReaderForRecover(
  adapter: AnyFamilyAdapter,
  rpcUrl: string,
  caip2: string | undefined,
): unknown {
  if (adapter.family === 'sui') {
    // Sui fullnodes expose gRPC on the RPC port (and `sui start` localnet uses gRPC).
    // Use GraphQL only when caller explicitly passes a /graphql endpoint.
    if (rpcUrl.endsWith('/graphql')) {
      return adapter.createReader(rpcUrl);
    }
    return createSuiGrpcReader(rpcUrl, { network: resolveSuiGrpcNetwork(caip2) });
  }
  return adapter.createReader(rpcUrl);
}

async function verifyAnchorOrThrow(
  decoded: DecodedId,
  adapter: AnyFamilyAdapter,
  rpcUrl: string | undefined,
  caip2: string | undefined,
): Promise<{ readonly anchor: VerifiedAnchor; readonly reader: unknown }> {
  const reader =
    rpcUrl !== undefined ? createFamilyReaderForRecover(adapter, rpcUrl, caip2) : undefined;
  const check: AnchorCheck = await adapter.checkAnchor(
    decoded,
    reader !== undefined ? { reader } : undefined,
  );

  if (check.status === 'verified') {
    return { anchor: check.anchor, reader };
  }

  if (check.status === 'unchecked' && check.reason === 'no-reader') {
    throw new RecoverCliError(RECOVER_EXIT_CODES.USAGE, formatMissingRpcMessage(caip2));
  }

  if (adapter.family === 'solana' && check.status === 'unsupported' && check.reason === 'not-deployed') {
    throw new RecoverCliError(
      RECOVER_EXIT_CODES.ANCHOR_UNSUPPORTED,
      SOLANA_NOT_DEPLOYED_MESSAGE,
      { status: check.status, reason: check.reason },
    );
  }

  if (check.status === 'unchecked' && check.reason === 'reader-failed') {
    throw new RecoverCliError(
      RECOVER_EXIT_CODES.ANCHOR_UNSUPPORTED,
      `Unable to verify anchor via RPC (reader-failed). Check --rpc connectivity and retry; nothing sent.`,
      { status: check.status, reason: check.reason },
    );
  }

  throw new RecoverCliError(
    RECOVER_EXIT_CODES.ANCHOR_UNSUPPORTED,
    `Anchor check failed (${check.status}: ${check.reason}). Not a verified zkpay anchor; nothing sent.`,
    { status: check.status, reason: check.reason },
  );
}

async function defaultConfirm(summaryText: string): Promise<boolean> {
  if (!process.stdin.isTTY) {
    throw new RecoverCliError(
      RECOVER_EXIT_CODES.USAGE,
      'Non-interactive stdin: pass --yes to execute sweep without prompt, or --print-unsigned to inspect',
    );
  }
  process.stderr.write(`${summaryText}\n`);
  const rl = readline.createInterface({ input: process.stdin, output: process.stderr });
  try {
    const answer = (await rl.question('Type "sweep" to sign and broadcast: ')).trim();
    return answer.toLowerCase() === 'sweep';
  } finally {
    rl.close();
  }
}

function serializeBalance(b: Balance): Record<string, unknown> {
  return {
    asset: b.asset.caip19,
    decimals: b.asset.decimals,
    amount: b.amount.toString(10),
    ...(b.form !== undefined ? { form: b.form } : {}),
    ...(b.account !== undefined ? { account: b.account } : {}),
  };
}

function serializeSummaryAsset(a: SweepAssetSummary): Record<string, unknown> {
  return {
    asset: a.asset.caip19,
    decimals: a.asset.decimals,
    amount: a.amount.toString(10),
    merchant: a.merchant.toString(10),
    fee: a.fee.toString(10),
  };
}

function emitOutput(
  jsonMode: boolean,
  data: unknown,
  humanLines: readonly string[],
  stdout: (line: string) => void,
): void {
  if (jsonMode) {
    stdout(JSON.stringify(data, null, 2));
    return;
  }
  for (const line of humanLines) {
    stdout(line);
  }
}

/**
 * Executes `zkpay-recover` commands programmatically or from the CLI binary (`SDK-12`, `SDK-13`, `SDK-15`).
 * Zero zkpay server calls anywhere; routes every family through `AdapterSet`.
 */
export async function runRecoverCli(
  argv: readonly string[],
  io: RecoverIo = {},
  adapters: readonly AnyFamilyAdapter[] = RECOVER_LAUNCH_ADAPTERS,
): Promise<RecoverRunResult> {
  const stdout = io.stdout ?? ((line: string) => { console.log(line); });
  const stderr = io.stderr ?? ((line: string) => { console.error(line); });
  const adapterSet: AdapterSet = createAdapterSet(adapters);

  let parsed: ParsedCliArgs;
  try {
    parsed = parseCliArgs(argv);
  } catch (err) {
    const cliErr =
      err instanceof RecoverCliError
        ? err
        : new RecoverCliError(RECOVER_EXIT_CODES.USAGE, err instanceof Error ? err.message : String(err));
    stderr(cliErr.message);
    return { exitCode: cliErr.exitCode, data: { error: cliErr.message } };
  }

  if (parsed.help || parsed.command === undefined) {
    stdout(formatUsage());
    return { exitCode: parsed.help ? RECOVER_EXIT_CODES.DONE : RECOVER_EXIT_CODES.USAGE };
  }

  try {
    const decoded = decodePaymentIdOrThrow(parsed.idText);
    const family = familyNameByCode(decoded.fields.family);
    if (parsed.tokenAccount !== undefined && (parsed.command !== 'sweep' || family !== 'solana')) {
      throw new RecoverCliError(
        RECOVER_EXIT_CODES.USAGE,
        '--token-account works only with sweep on Solana',
      );
    }
    const caip2 = toCaip2(decoded.fields.family, decoded.fields.networkRef, SUI_NETWORK_REF_MAP);
    const assetCaip19 = toCaip19(
      decoded.fields.family,
      decoded.fields.networkRef,
      decoded.terms.asset,
      SUI_NETWORK_REF_MAP,
    );
    const idDigest = digestHex(decoded.payload);
    const ref = paymentRef(digest(decoded.payload));

    // ------------------------------------------------------------------
    // Command: show <id> (strictly offline, no network; works even on unknown family/scheme per SPEC.md §1)
    // ------------------------------------------------------------------
    if (parsed.command === 'show') {
      const maybeAdapter = adapterSet.getByCode(decoded.fields.family);
      const schemeSupported =
        maybeAdapter !== undefined && maybeAdapter.schemes.includes(decoded.fields.scheme);
      const familyLabel = family ?? maybeAdapter?.family ?? `0x${decoded.fields.family.toString(16)}`;
      const schemeSlug = `${familyLabel}/${String(decoded.fields.scheme)}`;
      const anchorDisplay =
        schemeSupported && decoded.schemeKnown
          ? maybeAdapter.formatAddress(decoded.fields.anchor, decoded.fields.networkRef)
          : bytesToHex(decoded.fields.anchor);
      const destDisplay =
        schemeSupported && decoded.schemeKnown
          ? maybeAdapter.formatAddress(decoded.fields.destination, decoded.fields.networkRef)
          : bytesToHex(decoded.fields.destination);
      const offlineAnchor: AnchorCheck = schemeSupported
        ? await maybeAdapter.checkAnchor(decoded)
        : {
            status: 'unsupported',
            reason: maybeAdapter === undefined ? 'anchor-mismatch' : 'unknown-scheme',
          };

      const quoteExpirySeconds =
        decoded.terms.quoteExpiry !== undefined ? decoded.terms.quoteExpiry.toString(10) : null;
      const quoteExpiryIso =
        decoded.terms.quoteExpiry !== undefined &&
        decoded.terms.quoteExpiry <= MAX_RFC3339_EPOCH_SECONDS
          ? new Date(Number(decoded.terms.quoteExpiry) * 1000).toISOString()
          : null;

      const unknownTerms = decoded.unknownTerms.map((t) => ({
        tag: t.tag,
        valueHex: bytesToHex(t.value),
        mustUnderstand: t.mustUnderstand,
      }));

      const data = {
        format: decoded.format,
        scheme: schemeSlug,
        family: familyLabel,
        familyCode: decoded.fields.family,
        familyKnown: decoded.familyKnown,
        schemeKnown: decoded.schemeKnown,
        payable: decoded.payable,
        network: caip2 ?? bytesToHex(decoded.fields.networkRef),
        networkRef: bytesToHex(decoded.fields.networkRef),
        anchor: anchorDisplay,
        destination: destDisplay,
        nonce: bytesToHex(decoded.fields.nonce),
        digest: idDigest,
        ref,
        terms: {
          asset:
            assetCaip19 ??
            (decoded.terms.asset !== undefined ? bytesToHex(decoded.terms.asset) : 'native'),
          amount: decoded.terms.amount !== undefined ? decoded.terms.amount.toString(10) : null,
          quoteExpiry: quoteExpiryIso,
          quoteExpirySeconds,
        },
        unknownTerms,
        offlineAnchor:
          offlineAnchor.status === 'verified'
            ? { status: 'verified', source: offlineAnchor.anchor.source }
            : { status: offlineAnchor.status, reason: offlineAnchor.reason },
      };

      const quoteExpDisplay =
        quoteExpiryIso !== null
          ? quoteExpiryIso
          : quoteExpirySeconds !== null
            ? `${quoteExpirySeconds}s (beyond RFC 3339 range)`
            : 'none';

      emitOutput(
        parsed.json,
        data,
        [
          `Scheme:      ${data.scheme}`,
          `Network:     ${data.network}`,
          `Anchor:      ${data.anchor}`,
          `Destination: ${data.destination}`,
          `Digest:      ${data.digest}`,
          `Payment Ref: ${data.ref}`,
          `Payable:     ${String(data.payable)}`,
          `Asset:       ${data.terms.asset}`,
          `Amount:      ${data.terms.amount ?? 'open'}`,
          `Quote Exp:   ${quoteExpDisplay}`,
          ...(unknownTerms.length > 0
            ? [
                `Unknown Terms: ${unknownTerms
                  .map(
                    (t) =>
                      `0x${t.tag.toString(16).padStart(2, '0')}${t.mustUnderstand ? ' (must-understand)' : ''}=${t.valueHex}`,
                  )
                  .join(', ')}`,
              ]
            : []),
          `Anchor (offline): ${offlineAnchor.status === 'verified' ? `verified (${offlineAnchor.anchor.source})` : `${offlineAnchor.status} (${offlineAnchor.reason})`}`,
        ],
        stdout,
      );
      return { exitCode: RECOVER_EXIT_CODES.DONE, data };
    }

    let adapter: AnyFamilyAdapter;
    try {
      adapter = adapterSet.forId(decoded);
    } catch (err) {
      throw new RecoverCliError(
        RECOVER_EXIT_CODES.ANCHOR_UNSUPPORTED,
        err instanceof Error ? err.message : String(err),
      );
    }

    const anchorDisplay = adapter.formatAddress(decoded.fields.anchor, decoded.fields.networkRef);
    const destDisplay = adapter.formatAddress(decoded.fields.destination, decoded.fields.networkRef);
    const schemeSlug = `${family ?? adapter.family}/${String(decoded.fields.scheme)}`;

    // ------------------------------------------------------------------
    // Command: address <id> [--rpc <url>]
    // ------------------------------------------------------------------
    if (parsed.command === 'address') {
      const { anchor } = await verifyAnchorOrThrow(decoded, adapter, parsed.rpc, caip2);
      const deposit = await adapter.deriveDeposit(decoded, anchor);
      const data = {
        scheme: schemeSlug,
        network: caip2 ?? bytesToHex(decoded.fields.networkRef),
        anchor: anchorDisplay,
        anchorSource: anchor.source,
        destination: destDisplay,
        depositAddress: deposit.address,
        extras: deposit.extras,
      };
      const lines = [
        `Anchor:      verified (${anchor.source})`,
        `Deposit:     ${deposit.address}`,
        `Destination: ${destDisplay}`,
      ];
      if (deposit.extras.tokenAccounts !== undefined) {
        for (const [k, v] of Object.entries(deposit.extras.tokenAccounts)) {
          lines.push(`Token ATA (${k}): ${v}`);
        }
      }
      if (typeof deposit.extras.registryId === 'string') {
        lines.push(`Registry ID: ${deposit.extras.registryId}`);
      }
      emitOutput(parsed.json, data, lines, stdout);
      return { exitCode: RECOVER_EXIT_CODES.DONE, data };
    }

    // ------------------------------------------------------------------
    // Commands requiring --rpc <url>: balances, deploy-anchors, sweep
    // ------------------------------------------------------------------
    if (parsed.rpc === undefined || parsed.rpc.trim().length === 0) {
      throw new RecoverCliError(RECOVER_EXIT_CODES.USAGE, formatMissingRpcMessage(caip2));
    }
    const rpcUrl = parsed.rpc.trim();

    if (parsed.command === 'balances') {
      const { anchor, reader } = await verifyAnchorOrThrow(decoded, adapter, rpcUrl, caip2);
      const deposit = await adapter.deriveDeposit(decoded, anchor);
      const assets = resolveRecoverAssets(decoded, adapter, parsed.assets);
      const balances = await adapter.readBalances(deposit, assets, reader);

      // On Solana, check signature history fallback so unknown mints are never silently invisible (SDK-13)
      let solanaSignatures: readonly string[] | undefined;
      if (adapter.family === 'solana' && reader !== undefined) {
        try {
          solanaSignatures = await (reader as SolanaReader).getSignaturesForAddress(deposit.address, {
            limit: 10,
          });
        } catch {
          solanaSignatures = undefined;
        }
      }

      const data = {
        scheme: schemeSlug,
        network: caip2 ?? bytesToHex(decoded.fields.networkRef),
        depositAddress: deposit.address,
        destination: destDisplay,
        balances: balances.map(serializeBalance),
        ...(solanaSignatures !== undefined ? { recentSignatures: solanaSignatures } : {}),
      };
      const lines = [
        `Deposit:     ${deposit.address}`,
        `Destination: ${destDisplay}`,
        ...balances.map((b) => {
          const formTag = b.form !== undefined ? ` [${b.form}]` : '';
          const acctTag = b.account !== undefined && b.account !== deposit.address ? ` (${b.account})` : '';
          return `  ${b.asset.caip19}${formTag}: ${b.amount.toString(10)}${acctTag}`;
        }),
      ];
      if (solanaSignatures !== undefined && solanaSignatures.length > 0) {
        lines.push(`Recent deposit signatures (fallback for unlisted mints): ${String(solanaSignatures.length)}`);
      }
      emitOutput(parsed.json, data, lines, stdout);
      return { exitCode: RECOVER_EXIT_CODES.DONE, data };
    }

    if (parsed.command === 'deploy-anchors') {
      if (adapter.family === 'solana') {
        throw new RecoverCliError(RECOVER_EXIT_CODES.USAGE, SOLANA_NOT_DEPLOYED_MESSAGE);
      }
      if (adapter.family === 'sui') {
        throw new RecoverCliError(
          RECOVER_EXIT_CODES.USAGE,
          'Sui anchors are immutable per-network packages with a fresh shared Registry object ID per publish; existing payment IDs bound to a specific Registry ID cannot be redeployed at the same object ID.',
        );
      }
      if (adapter.family !== 'eip155') {
        throw new RecoverCliError(
          RECOVER_EXIT_CODES.USAGE,
          `deploy-anchors is not supported for family "${adapter.family}"`,
        );
      }
      if (parsed.key === undefined) {
        throw new RecoverCliError(
          RECOVER_EXIT_CODES.USAGE,
          'Missing required --key <source> (file:<path>, env:<VAR>, or prompt)',
        );
      }
      const keySource = parseKeySource(parsed.key);
      const { anchor } = await verifyAnchorOrThrow(decoded, adapter, rpcUrl, caip2);
      const res = await deployEip155Anchors(anchor, rpcUrl, keySource, {
        ...(io.env !== undefined ? { env: io.env } : {}),
        ...(io.promptSecret !== undefined ? { promptSecret: io.promptSecret } : {}),
      });
      const lines = res.alreadyDeployed
        ? [
            `Anchors already deployed on chain:`,
            `  Factory:        ${res.factory}`,
            `  Implementation: ${res.implementation}`,
          ]
        : [
            `Deployed eip155/1 anchors in one transaction via Nick's proxy:`,
            `  Tx Hash:        ${res.txHash ?? ''}`,
            `  Factory:        ${res.factory}`,
            `  Implementation: ${res.implementation}`,
          ];
      emitOutput(parsed.json, res, lines, stdout);
      return { exitCode: RECOVER_EXIT_CODES.DONE, data: res };
    }

    if (parsed.command === 'sweep') {
      const keySource = parsed.key !== undefined ? parseKeySource(parsed.key) : undefined;
      const { anchor, reader } = await verifyAnchorOrThrow(decoded, adapter, rpcUrl, caip2);
      const deposit = await adapter.deriveDeposit(decoded, anchor);
      const balances =
        parsed.tokenAccount === undefined
          ? await adapter.readBalances(
              deposit,
              resolveRecoverAssets(decoded, adapter, parsed.assets),
              reader,
            )
          : [
              await readDepositTokenAccount(
                parsed.tokenAccount,
                resolveSingleToken(decoded, adapter, parsed.assets),
                deposit.address,
                reader as SolanaReader,
              ),
            ];
      const confirm = io.confirm ?? defaultConfirm;

      if (adapter.family === 'eip155') {
        const res = await sweepEip155(decoded, anchor, balances, rpcUrl, {
          ...(keySource !== undefined ? { keySource } : {}),
          ...(parsed.sender !== undefined ? { sender: parsed.sender } : {}),
          printUnsigned: parsed.printUnsigned,
          yes: parsed.yes,
          confirm,
          ...(io.env !== undefined ? { env: io.env } : {}),
          ...(io.promptSecret !== undefined ? { promptSecret: io.promptSecret } : {}),
        });
        const jsonOut = {
          family: res.family,
          destination: res.destination,
          assets: res.assets.map(serializeSummaryAsset),
          ...(res.unsigned !== undefined ? { unsigned: res.unsigned } : {}),
          ...(res.txHash !== undefined ? { txHash: res.txHash } : {}),
          ...(res.aborted === true ? { aborted: true } : {}),
        };
        const lines: string[] = [
          `Destination: ${res.destination}`,
          ...res.assets.map(
            (a) =>
              `  ${a.asset.caip19}: total=${a.amount.toString(10)} merchant=${a.merchant.toString(10)} fee=${a.fee.toString(10)}`,
          ),
        ];
        if (res.unsigned !== undefined) {
          lines.push(`Target (Factory): ${res.unsigned.to}`);
          lines.push(`Calldata:         ${res.unsigned.data}`);
          lines.push(`Value:            ${res.unsigned.value}`);
        } else if (res.aborted === true) {
          lines.push('Aborted; nothing sent.');
        } else if (res.txHash !== undefined) {
          lines.push(`Swept tx:         ${res.txHash}`);
        }
        emitOutput(parsed.json, jsonOut, lines, stdout);
        return { exitCode: RECOVER_EXIT_CODES.DONE, data: jsonOut };
      }

      if (adapter.family === 'solana') {
        const res = await sweepSolana(decoded, anchor, balances, rpcUrl, {
          ...(parsed.tokenAccount !== undefined ? { tokenAccount: parsed.tokenAccount } : {}),
          ...(keySource !== undefined ? { keySource } : {}),
          ...(parsed.sender !== undefined ? { sender: parsed.sender } : {}),
          printUnsigned: parsed.printUnsigned,
          yes: parsed.yes,
          confirm,
          ...(io.env !== undefined ? { env: io.env } : {}),
          ...(io.promptSecret !== undefined ? { promptSecret: io.promptSecret } : {}),
        });
        const jsonOut = {
          family: res.family,
          destination: res.destination,
          ...(parsed.tokenAccount !== undefined ? { tokenAccount: parsed.tokenAccount } : {}),
          assets: res.assets.map(serializeSummaryAsset),
          ...(res.unconfirmed.length > 0
            ? {
                unconfirmed: res.unconfirmed.map(({ asset, status }) => ({
                  asset: asset.caip19,
                  status,
                })),
              }
            : {}),
          ...(res.unsignedBase64 !== undefined ? { unsignedBase64: res.unsignedBase64 } : {}),
          ...(res.txHash !== undefined ? { txHash: res.txHash } : {}),
          ...(res.aborted === true ? { aborted: true } : {}),
        };
        const lines: string[] = [
          `Destination: ${res.destination}`,
          ...res.assets.map(
            (a) =>
              `  ${a.asset.caip19}: total=${a.amount.toString(10)} merchant=${a.merchant.toString(10)} fee=${a.fee.toString(10)}`,
          ),
          ...res.unconfirmed.map(formatUnconfirmed),
        ];
        if (res.unsignedBase64 !== undefined) {
          lines.push(`Unsigned v0 tx (base64): ${res.unsignedBase64}`);
        } else if (res.aborted === true) {
          lines.push('Aborted; nothing sent.');
        } else if (res.txHash !== undefined) {
          lines.push(`Swept signature: ${res.txHash}`);
        }
        emitOutput(parsed.json, jsonOut, lines, stdout);
        const incomplete = res.txHash !== undefined && res.unconfirmed.length > 0;
        return {
          exitCode: incomplete ? RECOVER_EXIT_CODES.TX_FAILED : RECOVER_EXIT_CODES.DONE,
          data: jsonOut,
        };
      }

      if (adapter.family === 'sui') {
        const res = await sweepSui(decoded, anchor, balances, rpcUrl, {
          caip2,
          ...(keySource !== undefined ? { keySource } : {}),
          ...(parsed.sender !== undefined ? { sender: parsed.sender } : {}),
          printUnsigned: parsed.printUnsigned,
          yes: parsed.yes,
          confirm,
          ...(io.env !== undefined ? { env: io.env } : {}),
          ...(io.promptSecret !== undefined ? { promptSecret: io.promptSecret } : {}),
        });
        const jsonOut = {
          family: res.family,
          destination: res.destination,
          assets: res.assets.map(serializeSummaryAsset),
          ...(res.unsignedBase64 !== undefined ? { unsignedBase64: res.unsignedBase64 } : {}),
          ...(res.txHashes !== undefined ? { txHashes: res.txHashes } : {}),
          ...(res.txHash !== undefined ? { txHash: res.txHash } : {}),
          ...(res.aborted === true ? { aborted: true } : {}),
        };
        const lines: string[] = [
          `Destination: ${res.destination}`,
          ...res.assets.map(
            (a) =>
              `  ${a.asset.caip19}: total=${a.amount.toString(10)} merchant=${a.merchant.toString(10)} fee=${a.fee.toString(10)}`,
          ),
        ];
        if (res.unsignedBase64 !== undefined) {
          for (const b64 of res.unsignedBase64) {
            lines.push(`Unsigned PTB (base64): ${b64}`);
          }
        } else if (res.aborted === true) {
          lines.push('Aborted; nothing sent.');
        } else if (res.txHashes !== undefined) {
          for (const h of res.txHashes) {
            lines.push(`Swept tx: ${h}`);
          }
        }
        emitOutput(parsed.json, jsonOut, lines, stdout);
        return { exitCode: RECOVER_EXIT_CODES.DONE, data: jsonOut };
      }

      throw new RecoverCliError(
        RECOVER_EXIT_CODES.ANCHOR_UNSUPPORTED,
        `Sweep is not implemented yet for family "${adapter.family}"`,
      );
    }

    throw new RecoverCliError(
      RECOVER_EXIT_CODES.USAGE,
      `Unknown command "${parsed.command}". Run with --help to see available commands.`,
    );
  } catch (err) {
    const cliErr =
      err instanceof RecoverCliError
        ? err
        : new RecoverCliError(
            RECOVER_EXIT_CODES.TX_FAILED,
            err instanceof Error ? err.message : String(err),
          );
    if (parsed.json) {
      stdout(
        JSON.stringify(
          {
            error: cliErr.message,
            exitCode: cliErr.exitCode,
            ...(cliErr.details !== undefined ? { details: cliErr.details } : {}),
          },
          null,
          2,
        ),
      );
    } else {
      stderr(cliErr.message);
    }
    return { exitCode: cliErr.exitCode, data: { error: cliErr.message, details: cliErr.details } };
  }
}
