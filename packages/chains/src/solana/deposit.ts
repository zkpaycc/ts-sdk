import { digest, toCaip19, type DecodedId, type Deposit, type VerifiedAnchor } from '@zkpay/core';
import { assertVerifiedAnchorForId } from '@zkpay/core/adapter-internal';
import { formatSolanaAddress } from './address.js';
import { decodeSolanaAssetTerm } from './asset-term.js';
import { deriveSolanaAta, deriveSolanaDepositPda } from './pda.js';

export function deriveDeposit(id: DecodedId, anchor: VerifiedAnchor): Deposit {
  assertVerifiedAnchorForId(id, anchor, 'solana');
  const { fields, terms, payload } = id;
  const { address, addressBytes, bump } = deriveSolanaDepositPda(
    fields.anchor,
    fields.destination,
    digest(payload),
  );
  return {
    family: 'solana',
    scheme: fields.scheme,
    address,
    raw: addressBytes,
    extras: {
      bump,
      programId: formatSolanaAddress(fields.anchor),
      ...describeTokenAccount(id, addressBytes, terms.asset),
    },
  };
}

function describeTokenAccount(
  { fields }: DecodedId,
  deposit: Uint8Array,
  term: Uint8Array | undefined,
): Deposit['extras'] {
  if (term === undefined) return { tokenAccounts: {} };
  const { tokenProgramBytes, tokenProgramId, mintBytes, mint } = decodeSolanaAssetTerm(term);
  const account = deriveSolanaAta(deposit, tokenProgramBytes, mintBytes);
  const assetId = toCaip19(fields.family, fields.networkRef, term);
  return {
    tokenAccounts: assetId === undefined ? {} : { [assetId]: account.address },
    mint,
    tokenProgram: tokenProgramId,
    depositAta: account.address,
    depositAtaBump: account.bump,
  };
}
