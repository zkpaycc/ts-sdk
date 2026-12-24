import type { AnchorCheck, AnyFamilyAdapter, DecodedId, VerifiedAnchor } from '@zkpay/core';
import { formatMissingRpcMessage, isSuiGraphqlUrl } from './assets.js';
import { RECOVER_EXIT_CODES, RecoverCliError } from './exit-codes.js';
import { SOLANA_NOT_DEPLOYED_MESSAGE } from './families/solana.js';
import { createSuiReader } from './families/sui.js';

export interface RecoverEndpoints {
  readonly rpc: string | undefined;
  readonly historyRpc: string | undefined;
}

function createReader(
  adapter: AnyFamilyAdapter,
  caip2: string | undefined,
  { rpc, historyRpc }: RecoverEndpoints,
): unknown {
  if (historyRpc !== undefined && adapter.family !== 'sui') {
    throw new RecoverCliError(
      RECOVER_EXIT_CODES.USAGE,
      `--history-rpc applies to Sui payment IDs only, not to family "${adapter.family}"`,
    );
  }
  if (rpc === undefined) return undefined;
  return adapter.family === 'sui'
    ? createSuiReader(rpc, historyRpc, caip2)
    : adapter.createReader(rpc);
}

function anchorCheckMessage(
  adapter: AnyFamilyAdapter,
  caip2: string | undefined,
  rpc: string | undefined,
  check: Exclude<AnchorCheck, { readonly status: 'verified' }>,
): string {
  if (check.reason === 'no-reader') return formatMissingRpcMessage(caip2);
  if (check.reason === 'reader-failed') {
    const cause = check.cause instanceof Error ? `: ${check.cause.message}` : '';
    const usesHistoryRpc = adapter.family === 'sui' && rpc !== undefined && !isSuiGraphqlUrl(rpc);
    const options = usesHistoryRpc ? '--rpc and --history-rpc' : '--rpc';
    return `Unable to verify anchor via RPC (reader-failed)${cause}. Check ${options} connectivity and retry; nothing sent.`;
  }
  if (adapter.family === 'solana' && check.reason === 'not-deployed') {
    return SOLANA_NOT_DEPLOYED_MESSAGE;
  }
  return `Anchor check failed (${check.status}: ${check.reason}). Not a verified zkpay anchor; nothing sent.`;
}

export async function verifyAnchorOrThrow(
  decoded: DecodedId,
  adapter: AnyFamilyAdapter,
  caip2: string | undefined,
  endpoints: RecoverEndpoints,
): Promise<{ readonly anchor: VerifiedAnchor; readonly reader: unknown }> {
  const reader = createReader(adapter, caip2, endpoints);
  const check = await adapter.checkAnchor(decoded, reader !== undefined ? { reader } : undefined);
  if (check.status === 'verified') return { anchor: check.anchor, reader };

  const message = anchorCheckMessage(adapter, caip2, endpoints.rpc, check);
  if (check.reason === 'no-reader') throw new RecoverCliError(RECOVER_EXIT_CODES.USAGE, message);
  throw new RecoverCliError(RECOVER_EXIT_CODES.ANCHOR_UNSUPPORTED, message, {
    status: check.status,
    reason: check.reason,
  });
}
