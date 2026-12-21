export const CORE_PACKAGE_NAME = '@zkpay/core' as const;
export const CORE_PROTOCOL_FORMAT = 0x02 as const;

export {
  AddressError,
  IdError,
  UnsupportedAnchorError,
  UnsupportedFamilyError,
  UnsupportedSchemeError,
  ZkpayError,
  type AddressErrorCode,
  type AnchorFailure,
  type IdErrorCode,
} from './errors.js';

export {
  CORE_TERM_TAGS,
  FAMILIES,
  FAMILY_CODES,
  FAMILY_CODES_BY_NAME,
  FAMILY_NAMES_BY_CODE,
  familyNameByCode,
  type Candidate,
  type DecodedId,
  type DecodedTerms,
  type FamilyName,
  type FamilyStatus,
  type FamilyTableEntry,
  type IdFields,
  type KnownFamilyName,
  type ParseResult,
  type Term,
  type UnknownTerm,
} from './id/types.js';

export {
  FORMAT_VERSION_V2,
  MAX_PAYLOAD_BYTES,
  NONCE_BYTES,
  decodePayload,
  encodePayload,
  encodeTerms,
} from './id/payload.js';

export {
  ID_HRP,
  MAX_ID_TEXT_LENGTH,
  MIN_ID_TEXT_LENGTH,
  decodeId,
  encodeId,
} from './id/text.js';

export {
  MAX_PARSE_INPUT_BYTES,
  parse,
} from './id/parse.js';

export {
  digest,
  digestHex,
  markedGroup,
  orderNonce,
  parsePaymentRef,
  paymentRef,
  randomNonce,
} from './id/digest.js';

export {
  fromCaip2,
  toCaip10,
  toCaip19,
  toCaip2,
  type ParsedCaip2,
  type SuiNetworkRefMap,
} from './id/caip.js';

export {
  DESTINATION_REFUSAL_CODES,
  createAdapterSet,
  type AdapterSet,
  type AnchorCheck,
  type AnyFamilyAdapter,
  type AssetRef,
  type Balance,
  type Deposit,
  type DepositExtras,
  type DestinationCheck,
  type Eip155Reader,
  type Eip155StateOverrideEntry,
  type FamilyAdapter,
  type FamilyReader,
  type FamilyReaderMap,
  type KnownDestinationRefusalCode,
  type NearAccountView,
  type NearReader,
  type PaymentRequest,
  type SchemeConstants,
  type SolanaAccountInfo,
  type SolanaReader,
  type SuiBalanceBreakdown,
  type SuiCoinObject,
  type SuiObjectInfo,
  type SuiPackageInfo,
  type SuiReader,
  type SweepAssetSummary,
  type SweepBatchItem,
  type SweepOptions,
  type TronReader,
  type TvmReader,
  type UnsignedSweep,
  type VerifiedAnchor,
  type VerifiedAnchorFields,
} from './adapter.js';
